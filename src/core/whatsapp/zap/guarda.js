/**
 * A guarda cifrada: a cópia de 7 dias das mensagens. No disco em claro só há `quando`, `vence` e contagens; conversa, mensagem, autor e contato
 * viram HMAC, e o conteúdo vai em AES-256-GCM. Os erros levam só um código.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { RETENCAO_MS, MAX_TEXTO_GUARDADO, cortar, idDeConversa, idDeMensagem, prepararMensagem, prepararContato } from './regras.js';

export const NOME_DO_BANCO = 'guarda.db';
const VERSAO = 1;
const PROVA = 'yui-guarda';
const UNIVERSAL = Buffer.alloc(0); // lápide que vale para qualquer autor
const DIA_MS = 24 * 60 * 60_000;

const erro = (code) => Object.assign(new Error(code), { code });

export function idDoErroDoBanco(err) {
  if (err?.code === 'GUARDA_ESTRAGADA') return err.code;
  const primario = Number(err?.errcode) & 0xff; // 11 = SQLITE_CORRUPT, 26 = SQLITE_NOTADB
  return primario === 11 || primario === 26 ? 'GUARDA_ESTRAGADA' : 'GUARDA_INDISPONIVEL';
}

export function transacao(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* o sqlite já desfez sozinho */ }
    throw err;
  }
}

/** Apaga pelo `vence` em claro (serve também à limpeza, que não tem a chave). Devolve quantas mensagens saíram. */
export function varrerVencidas(db, agora) {
  return transacao(db, () => {
    db.prepare('DELETE FROM lapides WHERE vence <= ?').run(agora);
    db.prepare('DELETE FROM marcas WHERE vence <= ?').run(agora);
    return Number(db.prepare('DELETE FROM mensagens WHERE vence <= ?').run(agora).changes);
  });
}

/** Ainda há algo que valha manter? Além das mensagens, as marcas do que foi apagado: sem elas o histórico traria tudo de volta. */
export function aindaServe(db, agora) {
  return db.prepare(`SELECT EXISTS (SELECT 1 FROM mensagens) OR EXISTS (SELECT 1 FROM lapides) OR EXISTS (SELECT 1 FROM marcas)
    OR EXISTS (SELECT 1 FROM meta WHERE nome = 'apagado_ate' AND valor > ?) AS serve`).get(agora - RETENCAO_MS).serve === 1;
}

const ESQUEMA = `
  CREATE TABLE meta (nome TEXT PRIMARY KEY, valor BLOB);
  CREATE TABLE mensagens (conversa BLOB NOT NULL, id BLOB NOT NULL, autor BLOB NOT NULL, quando INTEGER NOT NULL, vence INTEGER NOT NULL,
    linha BLOB NOT NULL, dados BLOB NOT NULL, PRIMARY KEY (conversa, id));
  CREATE INDEX mensagens_quando ON mensagens (quando);
  CREATE INDEX mensagens_vence ON mensagens (vence);
  CREATE INDEX mensagens_autor ON mensagens (autor);
  CREATE TABLE lapides (conversa BLOB NOT NULL, id BLOB NOT NULL, por BLOB NOT NULL, vence INTEGER NOT NULL, PRIMARY KEY (conversa, id, por));
  CREATE TABLE marcas (conversa BLOB PRIMARY KEY, vence INTEGER NOT NULL);
  CREATE TABLE contatos (ordem INTEGER PRIMARY KEY AUTOINCREMENT, ref BLOB NOT NULL UNIQUE, dados BLOB NOT NULL);
`;

export function abrirGuarda({ pasta, chave, agora = Date.now, limites } = {}) {
  const maxMensagens = limites?.mensagens ?? 50_000;
  const maxContatos = limites?.contatos ?? 5_000;
  // chave do tamanho errado é erro de quem chamou, não banco estragado: nada deve ser apagado por isso
  if (!Buffer.isBuffer(chave) || chave.length !== 32) throw erro('GUARDA_INDISPONIVEL');
  const derivar = (uso) => Buffer.from(crypto.hkdfSync('sha256', chave, Buffer.alloc(0), `yui-zap-${uso}`, 32));
  const paraCifrar = derivar('cifra');
  const paraIndice = derivar('indice');

  const hmac = (tipo, valor) => crypto.createHmac('sha256', paraIndice).update(`${tipo}\0${valor}`).digest();
  const cifrar = (aad, objeto) => {
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', paraCifrar, iv);
    c.setAAD(Buffer.from(aad));
    const corpo = Buffer.concat([c.update(JSON.stringify(objeto), 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), corpo]);
  };
  const ilegiveis = new Set();
  /** null (e conta) quando a linha não decifra. */
  const decifrar = (aad, blob) => {
    try {
      const b = Buffer.from(blob);
      const d = crypto.createDecipheriv('aes-256-gcm', paraCifrar, b.subarray(0, 12), { authTagLength: 16 });
      d.setAAD(Buffer.from(aad));
      d.setAuthTag(b.subarray(12, 28));
      return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
    } catch {
      ilegiveis.add(aad);
      return null;
    }
  };
  const aadDaMensagem = (linha) => `mensagem:${Buffer.from(linha).toString('hex')}`;
  const aadDoContato = (ref) => `contato:${Buffer.from(ref).toString('hex')}`;

  let db = null;
  const q = {};
  const apelidos = new Map(); // lid -> número
  const principal = (id) => apelidos.get(id) ?? id;

  try {
    fs.mkdirSync(pasta, { recursive: true });
    db = new DatabaseSync(path.join(pasta, NOME_DO_BANCO), { timeout: 2000 });
    db.exec('PRAGMA journal_mode=TRUNCATE; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; PRAGMA synchronous=NORMAL;');
    transacao(db, () => {
      if (db.prepare('SELECT COUNT(*) AS n FROM sqlite_master').get().n) return;
      db.exec(ESQUEMA);
      const gravar = db.prepare('INSERT INTO meta (nome, valor) VALUES (?, ?)');
      gravar.run('versao', VERSAO);
      gravar.run('prova', cifrar('prova', PROVA));
    });
    try {
      const meta = db.prepare('SELECT valor FROM meta WHERE nome = ?');
      if (meta.get('versao')?.valor !== VERSAO || decifrar('prova', meta.get('prova')?.valor) !== PROVA) throw erro('GUARDA_ESTRAGADA');
      const sql = {
        inserir: 'INSERT OR IGNORE INTO mensagens (conversa, id, autor, quando, vence, linha, dados) VALUES (?, ?, ?, ?, ?, ?, ?)',
        uma: 'SELECT autor, vence, linha, dados FROM mensagens WHERE conversa = ? AND id = ?',
        editar: 'UPDATE mensagens SET dados = ? WHERE conversa = ? AND id = ?',
        tirar: 'DELETE FROM mensagens WHERE conversa = ? AND id = ?',
        tirarDaConversa: 'DELETE FROM mensagens WHERE conversa = ? AND quando <= ?',
        tirarAte: 'DELETE FROM mensagens WHERE quando <= ?',
        contar: 'SELECT COUNT(*) AS n FROM mensagens',
        contarVivas: 'SELECT COUNT(*) AS n FROM mensagens WHERE vence > ?',
        aparar: 'DELETE FROM mensagens WHERE rowid IN (SELECT rowid FROM mensagens ORDER BY quando, rowid LIMIT ?)',
        ler: 'SELECT linha, dados, quando FROM mensagens WHERE vence > ? AND quando >= ? AND quando <= ? ORDER BY quando DESC, rowid DESC LIMIT ?',
        lerConversa: 'SELECT linha, dados, quando FROM mensagens WHERE conversa = ? AND vence > ? AND quando >= ? AND quando <= ? ORDER BY quando DESC, rowid DESC LIMIT ?',
        lapide: 'INSERT INTO lapides (conversa, id, por, vence) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET vence = max(vence, excluded.vence)',
        temLapide: 'SELECT 1 FROM lapides WHERE conversa = ? AND id = ? AND (length(por) = 0 OR por = ?) AND vence > ?',
        marcar: 'INSERT INTO marcas (conversa, vence) VALUES (?, ?) ON CONFLICT DO UPDATE SET vence = max(vence, excluded.vence)',
        marca: 'SELECT vence FROM marcas WHERE conversa = ?',
        meta: 'SELECT valor FROM meta WHERE nome = ?',
        apagadoAte: "INSERT INTO meta (nome, valor) VALUES ('apagado_ate', ?) ON CONFLICT DO UPDATE SET valor = max(valor, excluded.valor)",
        contato: 'SELECT dados FROM contatos WHERE ref = ?',
        gravarContato: 'INSERT INTO contatos (ref, dados) VALUES (?, ?) ON CONFLICT DO UPDATE SET dados = excluded.dados',
        tirarContato: 'DELETE FROM contatos WHERE ref = ?',
        contarContatos: 'SELECT COUNT(*) AS n FROM contatos',
        todosContatos: 'SELECT ref, dados FROM contatos',
        pagina: 'SELECT ordem, ref, dados FROM contatos WHERE ordem > ? ORDER BY ordem LIMIT ?',
      };
      for (const [nome, texto] of Object.entries(sql)) q[nome] = db.prepare(texto);
    } catch (err) {
      // o banco abre mas não tem as tabelas ou colunas esperadas (SQLITE_ERROR = 1)
      if (err?.errcode === 1) throw erro('GUARDA_ESTRAGADA');
      throw err;
    }
    for (const linha of db.prepare('SELECT ref, dados FROM contatos ORDER BY ordem').all()) {
      const c = decifrar(aadDoContato(linha.ref), linha.dados);
      for (const lid of c?.lids ?? []) if (!apelidos.has(lid)) apelidos.set(lid, c.id);
    }
  } catch (err) {
    try { db?.close(); } catch { /* já fechado */ }
    throw erro(idDoErroDoBanco(err));
  }

  const lerContato = (ref) => {
    const linha = q.contato.get(ref);
    return linha ? decifrar(aadDoContato(ref), linha.dados) : null;
  };

  /** O endereço antigo passa a ser o principal em tudo que já estava guardado. */
  function juntarEnderecos(lid, numero) {
    const de = hmac('c', lid);
    const para = hmac('c', numero);
    const pessoaDe = hmac('p', lid);
    const pessoaPara = hmac('p', numero);
    // OR IGNORE + DELETE: se a mesma linha existe nos dois endereços, fica a do principal
    for (const [tabela, coluna, a, b] of [['mensagens', 'conversa', de, para], ['lapides', 'conversa', de, para], ['lapides', 'por', pessoaDe, pessoaPara]]) {
      db.prepare(`UPDATE OR IGNORE ${tabela} SET ${coluna} = ? WHERE ${coluna} = ?`).run(b, a);
      db.prepare(`DELETE FROM ${tabela} WHERE ${coluna} = ?`).run(a);
    }
    db.prepare('UPDATE mensagens SET autor = ? WHERE autor = ?').run(pessoaPara, pessoaDe);
    const marca = q.marca.get(de);
    if (marca) q.marcar.run(para, marca.vence);
    db.prepare('DELETE FROM marcas WHERE conversa = ?').run(de);
    // juntas, lápides e marcas de um endereço podem alcançar mensagens do outro. Parte das lápides que mudaram: varrer as mensagens a cada
    // contato novo pararia o programa por minutos na primeira sincronização
    db.prepare(`DELETE FROM mensagens WHERE rowid IN (SELECT m.rowid FROM lapides l CROSS JOIN mensagens m ON m.conversa = l.conversa AND m.id = l.id
      WHERE (l.conversa = ? OR l.por = ?) AND (length(l.por) = 0 OR l.por = m.autor))`).run(para, pessoaPara);
    const junta = q.marca.get(para);
    if (junta) q.tirarDaConversa.run(para, junta.vence - RETENCAO_MS);
  }

  /** `soConhecidos` (nomes soltos do histórico) só completa quem já está na guarda: gente desconhecida não entra. */
  function guardarContato(bruto, soConhecidos) {
    const c = prepararContato(bruto);
    if (!c) return;
    const id = principal(c.id);
    const ref = hmac('c', id);
    let lid = id.endsWith('@s.whatsapp.net') ? c.lid : undefined;
    if (lid && apelidos.has(lid) && apelidos.get(lid) !== id) lid = undefined; // o lid não troca de dono
    const atual = lerContato(ref);
    const novoApelido = Boolean(lid) && !apelidos.has(lid);
    const doLid = novoApelido ? lerContato(hmac('c', lid)) : null;
    if (!q.contato.get(ref) && !doLid && (soConhecidos || q.contarContatos.get().n >= maxContatos)) return;
    // o que já se sabia pelo lid completa o que falta; o do número vale mais
    const junto = { nome: null, nomePublico: null, numero: null, lid: null, participantes: undefined, lids: [] };
    for (const fonte of [doLid, atual]) {
      for (const [k, v] of Object.entries(fonte ?? {})) if (v !== null) junto[k] = v;
    }
    for (const [k, v] of Object.entries(c)) if (k !== 'lid') junto[k] = v;
    if (lid !== undefined) junto.lid = lid;
    junto.id = id;
    junto.visto = agora();
    junto.grupo = id.endsWith('@g.us');
    if (lid) junto.lids = [...new Set([...junto.lids, lid])];
    if (novoApelido) {
      apelidos.set(lid, id);
      q.tirarContato.run(hmac('c', lid));
      juntarEnderecos(lid, id);
    }
    q.gravarContato.run(ref, cifrar(aadDoContato(ref), junto));
  }

  /** Quem não está na agenda nem é grupo, e não aparece há 7 dias, sai com os apelidos: as mensagens dele já venceram. */
  function varrerContatos() {
    for (const { ref, dados } of q.todosContatos.all()) {
      const c = decifrar(aadDoContato(ref), dados);
      if (!c || c.nome || c.grupo) continue;
      if (!c.visto) q.gravarContato.run(ref, cifrar(aadDoContato(ref), { ...c, visto: agora() })); // de antes do `visto`: conta daqui
      else if (c.visto <= agora() - RETENCAO_MS) {
        q.tirarContato.run(ref);
        for (const lid of c.lids ?? []) if (apelidos.get(lid) === c.id) apelidos.delete(lid);
      }
    }
  }

  function guardarMensagem(ev) {
    const m = prepararMensagem(ev, agora());
    if (!m) return 'ignorada';
    const conversa = principal(m.conversa);
    const autor = principal(m.autor);
    const ic = hmac('c', conversa);
    const im = hmac('m', m.id);
    const ia = hmac('p', autor);
    if (m.quando <= (q.meta.get('apagado_ate')?.valor ?? 0)) return 'ignorada';
    const marca = q.marca.get(ic);
    if (marca && m.quando <= marca.vence - RETENCAO_MS) return 'ignorada';
    if (q.temLapide.get(ic, im, ia, agora())) return 'ignorada';
    const linha = crypto.randomBytes(16);
    const dados = { conversa, id: m.id, autor, autorNome: m.autorNome, minha: m.minha, texto: m.texto, midia: m.midia, cortado: m.cortado };
    return q.inserir.run(ic, im, ia, m.quando, m.vence, linha, cifrar(aadDaMensagem(linha), dados)).changes ? 'guardada' : 'ignorada';
  }

  function editar(ev) {
    const conversa = idDeConversa(ev.conversa);
    const id = idDeMensagem(ev.id);
    const por = ev.por === 'eu' ? 'eu' : idDeConversa(ev.por);
    if (!conversa || !id || !por || typeof ev.texto !== 'string') return 'ignorada';
    const ic = hmac('c', principal(conversa));
    const im = hmac('m', id);
    const linha = q.uma.get(ic, im);
    if (!linha || linha.vence <= agora() || !hmac('p', principal(por)).equals(linha.autor)) return 'ignorada';
    const aad = aadDaMensagem(linha.linha);
    const dados = decifrar(aad, linha.dados);
    if (!dados || (!ev.texto && !dados.midia)) return 'ignorada';
    const texto = cortar(ev.texto, MAX_TEXTO_GUARDADO);
    q.editar.run(cifrar(aad, { ...dados, texto, cortado: texto.length < ev.texto.length }), ic, im);
    return 'editada';
  }

  /** O áudio guardado que ainda não tem texto: { ic, im, linha, dados }, ou null. */
  function audioSemTexto({ conversa: c, id: i }) {
    const conversa = idDeConversa(c);
    const id = idDeMensagem(i);
    if (!conversa || !id) return null;
    const ic = hmac('c', principal(conversa));
    const im = hmac('m', id);
    const linha = q.uma.get(ic, im);
    if (!linha || linha.vence <= agora()) return null;
    const dados = decifrar(aadDaMensagem(linha.linha), linha.dados);
    return dados?.midia === 'audio' && !dados.texto ? { ic, im, linha, dados } : null;
  }

  /** O texto do áudio entra na própria mensagem: vence e é apagado junto com ela. */
  function transcrever(ev) {
    const achado = typeof ev.texto === 'string' && ev.texto ? audioSemTexto(ev) : null;
    if (!achado) return 'ignorada';
    const { ic, im, linha, dados } = achado;
    const texto = cortar(ev.texto, MAX_TEXTO_GUARDADO);
    q.editar.run(cifrar(aadDaMensagem(linha.linha), { ...dados, texto, cortado: ev.cortado === true || texto.length < ev.texto.length }), ic, im);
    return 'editada';
  }

  function apagar(ev, paraMim) {
    const conversa = idDeConversa(ev.conversa);
    const id = idDeMensagem(ev.id);
    if (!conversa || !id) return 'ignorada';
    const universal = paraMim || (ev.admin === true && conversa.endsWith('@g.us'));
    const por = ev.por === 'eu' ? 'eu' : idDeConversa(ev.por);
    if (!universal && !por) return 'ignorada';
    const ic = hmac('c', principal(conversa));
    const im = hmac('m', id);
    const quem = universal ? UNIVERSAL : hmac('p', principal(por));
    // a lápide fica sempre: a mesma mensagem pode chegar depois (fora de ordem ou pelo histórico)
    q.lapide.run(ic, im, quem, agora() + RETENCAO_MS);
    const linha = q.uma.get(ic, im);
    if (!linha) return 'apagada';
    if (!universal && !quem.equals(linha.autor)) return 'ignorada';
    q.tirar.run(ic, im);
    return 'apagada';
  }

  function apagarConversa(ev) {
    const conversa = idDeConversa(ev.conversa);
    if (!conversa) return 'ignorada';
    const ate = Number.isFinite(ev.ate) ? Math.floor(Math.min(ev.ate, agora())) : agora();
    const ic = hmac('c', principal(conversa));
    q.tirarDaConversa.run(ic, ate);
    q.marcar.run(ic, ate + RETENCAO_MS); // o `ate` é o vence menos a retenção
    return 'apagada';
  }

  function um(ev) {
    switch (ev?.tipo) {
      case 'mensagem': return guardarMensagem(ev);
      case 'editada': return editar(ev);
      case 'transcrita': return transcrever(ev);
      case 'apagada': return apagar(ev, false);
      case 'apagada-para-mim': return apagar(ev, true);
      case 'conversa-apagada': return apagarConversa(ev);
      case 'contatos':
        if (!Array.isArray(ev.lista)) return 'ignorada';
        for (const c of ev.lista) guardarContato(c, ev.soConhecidos === true);
        return 'contatos';
      default: return 'ignorada';
    }
  }

  /** Nada do que o sqlite (ou um evento torto) disser sai daqui: só o código. */
  const seguro = (fn) => {
    try { return fn(); } catch (err) { throw erro(idDoErroDoBanco(err)); }
  };

  function gravando(fn) {
    return seguro(() => {
      const antes = new Map(apelidos);
      try {
        return transacao(db, () => {
          const r = fn();
          const sobra = q.contar.get().n - maxMensagens;
          if (sobra > 0) q.aparar.run(sobra);
          return r;
        });
      } catch (err) {
        apelidos.clear(); // o que foi desfeito no banco sai da memória também
        for (const [k, v] of antes) apelidos.set(k, v);
        throw err;
      }
    });
  }

  const positivo = (n, padrao) => (Number.isInteger(n) && n > 0 ? n : padrao);

  let contatosVarridos = -Infinity; // uma vez por dia basta, e a varredura abre contato por contato

  return {
    aplicar: (ev) => gravando(() => um(ev)),

    aplicarVarios: (eventos) => gravando(() => {
      const contagem = { guardada: 0, ignorada: 0, apagada: 0, editada: 0, contatos: 0 };
      for (const ev of eventos) contagem[um(ev)] += 1;
      return contagem;
    }),

    contatos: ({ depois = 0, limite = 400 } = {}) => seguro(() => {
      const max = positivo(limite, 400);
      const linhas = q.pagina.all(positivo(depois, 0), max + 1);
      const pagina = linhas.slice(0, max);
      const contatos = [];
      for (const linha of pagina) {
        const c = decifrar(aadDoContato(linha.ref), linha.dados);
        if (!c) continue;
        contatos.push({
          id: c.id, nome: c.nome, nomePublico: c.nomePublico, numero: c.numero, lid: c.lid, grupo: c.grupo,
          ...(Number.isInteger(c.participantes) ? { participantes: c.participantes } : {}),
        });
      }
      return { contatos, total: q.contarContatos.get().n, proximo: linhas.length > max ? pagina.at(-1).ordem : null };
    }),

    /** As `limite` mais recentes do intervalo, devolvidas em ordem de tempo. */
    mensagens: ({ conversa = null, desde = 0, ate = Infinity, limite = 500 } = {}) => seguro(() => {
      if (conversa !== null && !idDeConversa(conversa)) return [];
      const fim = Number.isFinite(ate) ? ate : Number.MAX_SAFE_INTEGER;
      const filtro = [agora(), Number.isFinite(desde) ? desde : 0, fim, positivo(limite, 500)];
      const linhas = conversa === null ? q.ler.all(...filtro) : q.lerConversa.all(hmac('c', principal(conversa)), ...filtro);
      const saida = [];
      for (const linha of linhas.reverse()) {
        const m = decifrar(aadDaMensagem(linha.linha), linha.dados);
        if (!m) continue;
        saida.push({
          conversa: principal(m.conversa), id: m.id, autor: principal(m.autor), autorNome: m.autorNome, minha: m.minha,
          quando: linha.quando, texto: m.texto, midia: m.midia, cortado: m.cortado,
        });
      }
      return saida;
    }),

    /** Ainda vale transcrever este áudio? Apagado, vencido, desconhecido ou já com texto: não. */
    faltaTexto: (chave) => seguro(() => audioSemTexto(chave) !== null),

    numeros: () => seguro(() => ({ mensagens: q.contarVivas.get(agora()).n, contatos: q.contarContatos.get().n, ilegiveis: ilegiveis.size })),

    limpar() {
      const saiu = seguro(() => varrerVencidas(db, agora()));
      if (agora() - contatosVarridos >= DIA_MS) {
        gravando(varrerContatos);
        contatosVarridos = agora();
      }
      return saiu;
    },

    /** Depois de apagar tudo: nada anterior a `ms` volta a entrar, nem pelo histórico. */
    marcarApagadoAte: (ms) => gravando(() => {
      if (!Number.isFinite(ms)) return;
      q.apagadoAte.run(Math.floor(ms));
      q.tirarAte.run(Math.floor(ms));
    }),

    fechar: () => {
      if (!db.isOpen) return;
      seguro(() => db.close());
    },
  };
}
