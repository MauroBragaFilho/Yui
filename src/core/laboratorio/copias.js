// Laboratório da Yui, "cópia na hora" (plano: docs/fases/PLANO_LABORATORIO_NA_HORA_2026-12-14.md, PR A): o lado do YuiBot. Guarda o MODO de cada cópia (fixa ou temporária) e a última atividade,
// aplica os limites (tamanho, quantas temporárias ao mesmo tempo) e faz a LIMPEZA AUTOMÁTICA das temporárias. As rotas do Desktop (/v1/desktop/lab/copias) usam este gestor.
//
// Regras:
//  - tudo nasce desligado: YUI_LAB_COPIA_NA_HORA (aceitar cópias enviadas pelo Desktop) e YUI_LAB_LIMPEZA (apagar sozinho as temporárias);
//  - uma cópia que já existia no laboratório sem registro aqui (a do script de cópia, como o braga-boost) é FIXA e nunca sai sozinha; uma fixa continua fixa quando é atualizada;
//  - modo desconhecido = fixo (na dúvida nada é apagado sozinho);
//  - temporária sai (1) quando a última proposta aberta dela é aplicada ou descartada e não há análise em andamento, e (2) depois de YUI_LAB_LIMPEZA_DIAS dias sem atividade (a última cópia, análise ou
//    proposta). NUNCA sai com proposta aberta: o prazo vencido só mantém a cópia;
//  - o registro (<DATABASE_DIR>/lab-copias.json) tem só nome, modo, datas, contagens e hash: nenhum caminho de arquivo, nenhum conteúdo.
import fs from 'node:fs';
import path from 'node:path';
import { conferirListaDeArquivos, MAX_ARQUIVOS, MAX_PARTES_POR_LOTE } from './copiaNaHora.js';
import { MB } from './exclusoes.js';
import { criarPropostas, NOME_DE_PROJETO } from './servico.js';

export const ARQUIVO_DO_REGISTRO = 'lab-copias.json';
export const MODOS = Object.freeze(['fixo', 'temporario']);
export const PADRAO_MAX_MB = 100;
export const PADRAO_TEMPORARIAS = 3;
export const PADRAO_DIAS = 7;
const VALIDADE_DO_ENVIO_MS = 3 * 60 * 60_000;
const DIA_MS = 24 * 60 * 60_000;
const MAX_TEXTO_DO_LOTE = 4_300_000; // caracteres de base64 de todas as partes de um pedido (cabe no teto de 6 MB da fila)

const ligada = (v) => ['true', '1', 'on', 'ativo', 'sim', 'yes'].includes(String(v ?? '').trim().toLowerCase());
/** YUI_LAB_COPIA_NA_HORA: aceitar cópias enviadas pelo Desktop (padrão false). */
export const copiaNaHoraLigada = (env = process.env) => ligada(env?.YUI_LAB_COPIA_NA_HORA);
/** YUI_LAB_LIMPEZA: apagar sozinho as cópias temporárias (padrão false). */
export const limpezaLigada = (env = process.env) => ligada(env?.YUI_LAB_LIMPEZA);
const inteiroEntre = (v, padrao, min, max) => { const n = Number.parseInt(String(v ?? '').trim(), 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao; };
/** Os limites das chaves, já conferidos: { maxMB, temporarias, dias }. */
export function limitesDeCopia(env = process.env) {
  return {
    maxMB: inteiroEntre(env?.YUI_LAB_COPIA_MAX_MB, PADRAO_MAX_MB, 1, 500),
    temporarias: inteiroEntre(env?.YUI_LAB_COPIAS_TEMPORARIAS_MAX, PADRAO_TEMPORARIAS, 1, 20),
    dias: inteiroEntre(env?.YUI_LAB_LIMPEZA_DIAS, PADRAO_DIAS, 1, 90),
  };
}

/** Um erro com o código que a rota devolve ao Desktop (`status` HTTP, `codigo`, mensagem em português simples). */
export class ErroDeCopia extends Error {
  constructor(status, codigo, mensagem) { super(mensagem); this.status = status; this.codigo = codigo; this.expor = true; }
}

const SEM_REGISTRO = () => ({ versao: 1, copias: {}, envios: {} });

/**
 * @param {object} [o]
 * @param {object} [o.env]
 * @param {object|(() => object)} [o.lab]  o serviço do laboratório (receberCopia, removerCopia, projetos, copias); padrão: o do processo
 * @param {object} [o.propostas]  o armazenamento das propostas (abertas, listar); padrão: criarPropostas
 * @param {() => Date} [o.agora]
 * @param {string} [o.arquivo]  (testes) o arquivo do registro
 * @param {(nivel: string, evento: string, dados?: object) => void} [o.registrar]
 */
export function criarGestorDeCopias({ env = process.env, lab = null, propostas = null, agora = () => new Date(), arquivo = null, registrar = () => {} } = {}) {
  const arq = arquivo ?? path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), ARQUIVO_DO_REGISTRO);
  const loja = propostas ?? criarPropostas({ env, agora });
  const emAnalise = new Set();
  let fila = Promise.resolve();
  const serializar = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };
  const labDe = async () => (typeof lab === 'function' ? lab() : lab ?? (await import('./ferramentas.js')).laboratorioDoProcesso(env));

  // ── o registro ──
  function lerRegistro() {
    try {
      const j = JSON.parse(fs.readFileSync(arq, 'utf8'));
      if (!j || typeof j !== 'object' || j.versao !== 1) return SEM_REGISTRO();
      const copias = {};
      for (const [nome, c] of Object.entries(j.copias ?? {})) if (NOME_DE_PROJETO.test(nome) && c && typeof c === 'object') copias[nome] = c;
      const envios = {};
      for (const [nome, c] of Object.entries(j.envios ?? {})) if (NOME_DE_PROJETO.test(nome) && c && typeof c === 'object') envios[nome] = c;
      return { versao: 1, copias, envios };
    } catch { return SEM_REGISTRO(); }
  }
  function gravarRegistro(r) {
    fs.mkdirSync(path.dirname(arq), { recursive: true });
    const tmp = `${arq}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(r, null, 2));
    fs.renameSync(tmp, arq);
  }
  const modoDe = (c) => (c?.modo === 'temporario' ? 'temporario' : 'fixo');

  // ── propostas ──
  const abertasDe = (projeto) => { try { return loja.abertas().filter((p) => p.projeto === projeto); } catch { return [{ id: 'erro' }]; } }; // na dúvida: aberta
  /** A última atividade da cópia: a mais recente entre a cópia, a análise (tocar) e qualquer proposta do projeto (criada, aplicada ou descartada). Em ms. */
  function atividadeDe(projeto, c) {
    let t = Math.max(Date.parse(c?.copiadaEm) || 0, Date.parse(c?.atividadeEm) || 0);
    try {
      for (const p of loja.listar()) {
        if (p.projeto !== projeto) continue;
        for (const k of ['criadaEm', 'aplicadaEm', 'descartadaEm']) t = Math.max(t, Date.parse(p[k]) || 0);
      }
    } catch { /* só a cópia e a análise contam */ }
    return t;
  }

  function conferirNome(projeto) {
    if (typeof projeto !== 'string' || !NOME_DE_PROJETO.test(projeto)) throw new ErroDeCopia(400, 'entrada-invalida', 'Nome de projeto inválido.');
    return projeto;
  }

  // ── o envio ──
  async function abrir(projetoBruto, corpo = {}) {
    const projeto = conferirNome(projetoBruto);
    const lim = limitesDeCopia(env);
    if (corpo.modo !== undefined && !MODOS.includes(corpo.modo)) throw new ErroDeCopia(400, 'entrada-invalida', '"modo" precisa ser "fixo" ou "temporario".');
    const origem = corpo.origemCommit === undefined || corpo.origemCommit === null ? '' : corpo.origemCommit;
    if (typeof origem !== 'string' || !/^(?:[0-9a-f]{40})?$/.test(origem)) throw new ErroDeCopia(400, 'entrada-invalida', '"origemCommit" precisa ser o commit de 40 caracteres hexadecimais (ou vazio).');
    if (corpo.titulo !== undefined && (typeof corpo.titulo !== 'string' || corpo.titulo.length > 120)) throw new ErroDeCopia(400, 'entrada-invalida', '"titulo" precisa ser um texto de até 120 caracteres.');
    if (corpo.foraTotal !== undefined && (!Number.isInteger(corpo.foraTotal) || corpo.foraTotal < 0 || corpo.foraTotal > 1_000_000_000)) throw new ErroDeCopia(400, 'entrada-invalida', '"foraTotal" precisa ser um número inteiro de 0 para cima.');
    const lista = conferirListaDeArquivos(corpo.arquivos, { projeto, maxBytes: lim.maxMB * MB });
    if (!lista.ok) throw new ErroDeCopia(422, 'copia-recusada', lista.erro);
    if (abertasDe(projeto).length) throw new ErroDeCopia(409, 'proposta-aberta', 'Esse projeto tem proposta aberta: decida a proposta antes de trocar a cópia.');
    return serializar(async () => {
      const L = await labDe();
      const existentes = await L.projetos();
      const reg = lerRegistro();
      const antes = reg.copias[projeto];
      const existe = existentes.includes(projeto);
      let modo = corpo.modo ?? 'temporario';
      if (existe && (!antes || modoDe(antes) === 'fixo')) modo = 'fixo'; // a cópia que já estava lá (feita pelo script) é fixa, e fixa continua fixa
      if (modo === 'temporario') {
        const t = agora().getTime();
        const emEnvio = Object.entries(reg.envios).filter(([n, e]) => n !== projeto && e.modo === 'temporario' && t - (Date.parse(e.abertoEm) || 0) < VALIDADE_DO_ENVIO_MS).map(([n]) => n);
        const prontas = Object.entries(reg.copias).filter(([n, c]) => n !== projeto && modoDe(c) === 'temporario' && existentes.includes(n)).map(([n]) => n);
        if (new Set([...emEnvio, ...prontas]).size >= lim.temporarias) throw new ErroDeCopia(409, 'limite-de-copias', `Já existem ${lim.temporarias} cópias temporárias no laboratório: remova uma antes de trazer outra.`);
      }
      const r = await L.receberCopia({
        fase: 'abrir', projeto, origemCommit: origem, titulo: typeof corpo.titulo === 'string' && corpo.titulo.trim() ? corpo.titulo.trim() : projeto,
        foraTotal: corpo.foraTotal ?? 0, maxBytes: lim.maxMB * MB, arquivos: lista.arquivos,
      });
      const t = agora().toISOString();
      for (const [n, e] of Object.entries(reg.envios)) if (agora().getTime() - (Date.parse(e.abertoEm) || 0) >= VALIDADE_DO_ENVIO_MS) delete reg.envios[n];
      reg.envios[projeto] = { modo, abertoEm: t };
      gravarRegistro(reg);
      return { ...r, modo };
    });
  }

  /** Um LOTE de partes: `corpo.partes` = [{ caminho, indice, sha256, dados }] (até 200; o texto de todas juntas cabe num pedido da fila). */
  async function parte(projetoBruto, corpo = {}) {
    const projeto = conferirNome(projetoBruto);
    const lote = corpo.partes;
    if (!Array.isArray(lote) || lote.length === 0 || lote.length > MAX_PARTES_POR_LOTE) throw new ErroDeCopia(400, 'entrada-invalida', `"partes" precisa ser uma lista de 1 a ${MAX_PARTES_POR_LOTE} partes.`);
    let texto = 0;
    const limpo = [];
    for (const p of lote) {
      if (!p || typeof p !== 'object' || Array.isArray(p)) throw new ErroDeCopia(400, 'entrada-invalida', 'Cada parte precisa ser um objeto { caminho, indice, sha256, dados }.');
      if (typeof p.caminho !== 'string' || p.caminho.length > 300) throw new ErroDeCopia(400, 'entrada-invalida', '"caminho" precisa ser um texto de até 300 caracteres.');
      if (!Number.isInteger(p.indice) || p.indice < 0 || p.indice > 100_000) throw new ErroDeCopia(400, 'entrada-invalida', '"indice" precisa ser um número inteiro de 0 para cima.');
      if (typeof p.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(p.sha256)) throw new ErroDeCopia(400, 'entrada-invalida', '"sha256" precisa ter 64 caracteres hexadecimais em minúsculas.');
      if (typeof p.dados !== 'string' || p.dados.length === 0) throw new ErroDeCopia(400, 'entrada-invalida', '"dados" precisa ser a parte do arquivo em base64.');
      texto += p.dados.length;
      if (texto > MAX_TEXTO_DO_LOTE) throw new ErroDeCopia(413, 'entrada-invalida', 'O lote de partes é grande demais: mande menos partes por pedido (até cerca de 3 MB).');
      limpo.push({ caminho: p.caminho, indice: p.indice, sha256: p.sha256, dados: p.dados });
    }
    const L = await labDe();
    return L.receberCopia({ fase: 'parte', projeto, lote: limpo });
  }

  async function fechar(projetoBruto) {
    const projeto = conferirNome(projetoBruto);
    return serializar(async () => {
      const L = await labDe();
      const r = await L.receberCopia({ fase: 'fechar', projeto });
      const reg = lerRegistro();
      const envio = reg.envios[projeto];
      const modo = envio ? modoDe(envio) : modoDe(reg.copias[projeto]); // sem registro do envio: na dúvida, fixo (nada sai sozinho)
      const t = agora().toISOString();
      delete reg.envios[projeto];
      reg.copias[projeto] = { modo, copiadaEm: t, atividadeEm: t, arquivos: r.arquivos, bytes: r.bytes, hashDaLista: r.hashDaLista };
      gravarRegistro(reg);
      return { ...r, modo };
    });
  }

  // ── remover e listar ──
  async function removerSemConferir(projeto) {
    const L = await labDe();
    const r = await L.removerCopia(projeto);
    const reg = lerRegistro();
    delete reg.copias[projeto]; delete reg.envios[projeto];
    gravarRegistro(reg);
    return r;
  }
  /** Remove a cópia a pedido do dono (qualquer modo). Nunca com proposta aberta. */
  async function remover(projetoBruto) {
    const projeto = conferirNome(projetoBruto);
    if (abertasDe(projeto).length) throw new ErroDeCopia(409, 'proposta-aberta', 'Essa cópia tem proposta aberta: decida a proposta antes de remover a cópia.');
    return serializar(() => removerSemConferir(projeto));
  }

  /** As cópias do laboratório com o modo, a última atividade e (temporária) quando sai. Sem nenhum caminho de arquivo. */
  async function listar() {
    const L = await labDe();
    const copias = await L.copias();
    const reg = lerRegistro();
    const lim = limitesDeCopia(env);
    return {
      copias: copias.map((c) => {
        const r = reg.copias[c.nome];
        const modo = modoDe(r);
        const atividade = r ? atividadeDe(c.nome, r) : 0;
        return {
          nome: c.nome, modo, arquivosCopiados: c.arquivosCopiados, foraTotal: c.foraTotal, data: c.data, bytes: Number(r?.bytes) || 0,
          propostasAbertas: abertasDe(c.nome).length,
          ...(r && atividade ? { atividadeEm: new Date(atividade).toISOString() } : {}),
          ...(modo === 'temporario' && atividade ? { saiEm: new Date(atividade + lim.dias * DIA_MS).toISOString() } : {}),
        };
      }),
      limites: { maxMB: lim.maxMB, arquivos: MAX_ARQUIVOS, temporarias: lim.temporarias, dias: lim.dias },
    };
  }

  // ── a limpeza automática (só com YUI_LAB_LIMPEZA ligada) ──
  /** A análise de um projeto começou ou terminou (a cópia não sai durante ela). */
  const marcarAnalise = (projeto) => { if (NOME_DE_PROJETO.test(String(projeto))) emAnalise.add(projeto); };
  const fimDaAnalise = (projeto) => { emAnalise.delete(projeto); };
  /** Registra a atividade (uma análise) numa cópia que o gestor conhece. Não faz nada com a cópia fixa nem desconhecida. */
  function tocar(projeto) {
    try {
      const reg = lerRegistro();
      if (!reg.copias[projeto]) return false;
      reg.copias[projeto].atividadeEm = agora().toISOString();
      gravarRegistro(reg);
      return true;
    } catch { return false; }
  }

  /** Depois de uma proposta aplicada ou descartada: se era a última aberta do projeto e a cópia é temporária, ela sai. */
  async function aposDecisao(projetoBruto) {
    if (!limpezaLigada(env)) return { removida: false, motivo: 'limpeza-desligada' };
    const projeto = conferirNome(projetoBruto);
    return serializar(async () => {
      const c = lerRegistro().copias[projeto];
      if (!c || modoDe(c) !== 'temporario') return { removida: false, motivo: 'nao-temporaria' };
      if (emAnalise.has(projeto)) return { removida: false, motivo: 'em-analise' };
      if (abertasDe(projeto).length) return { removida: false, motivo: 'proposta-aberta' };
      try { await removerSemConferir(projeto); } catch (err) {
        registrar('aviso', 'limpeza-falhou', { projeto, erro: String(err?.message ?? err).slice(0, 120) });
        return { removida: false, motivo: 'falhou' };
      }
      registrar('info', 'copia-temporaria-removida', { projeto, motivo: 'proposta-decidida' });
      return { removida: true, motivo: 'proposta-decidida' };
    });
  }

  /** O ciclo da limpeza por tempo: remove as temporárias paradas há `dias` dias, sem proposta aberta e sem análise. Fixas nunca. */
  async function limpar() {
    if (!limpezaLigada(env)) return { ligada: false, removidas: [], mantidas: [] };
    return serializar(async () => {
      const lim = limitesDeCopia(env);
      const reg = lerRegistro();
      const t = agora().getTime();
      const removidas = [];
      const mantidas = [];
      let mudou = false;
      for (const [n, e] of Object.entries(reg.envios)) if (t - (Date.parse(e.abertoEm) || 0) >= VALIDADE_DO_ENVIO_MS) { delete reg.envios[n]; mudou = true; }
      let existentes;
      try { existentes = await (await labDe()).projetos(); } catch { if (mudou) gravarRegistro(reg); return { ligada: true, removidas, mantidas, indisponivel: true }; }
      for (const [nome, c] of Object.entries(reg.copias)) {
        if (modoDe(c) !== 'temporario') continue;
        if (!existentes.includes(nome)) { delete reg.copias[nome]; mudou = true; continue; } // já não existe no laboratório: sai do registro
        if (emAnalise.has(nome)) { mantidas.push({ nome, motivo: 'em-analise' }); continue; }
        if (abertasDe(nome).length) { mantidas.push({ nome, motivo: 'proposta-aberta' }); continue; } // nunca sai com proposta aberta
        if (t - atividadeDe(nome, c) < lim.dias * DIA_MS) continue;
        try {
          await (await labDe()).removerCopia(nome);
          delete reg.copias[nome]; mudou = true;
          removidas.push(nome);
          registrar('info', 'copia-temporaria-removida', { projeto: nome, motivo: 'inatividade', dias: lim.dias });
        } catch (err) {
          mantidas.push({ nome, motivo: 'falhou' });
          registrar('aviso', 'limpeza-falhou', { projeto: nome, erro: String(err?.message ?? err).slice(0, 120) });
        }
      }
      if (mudou) gravarRegistro(reg);
      return { ligada: true, removidas, mantidas };
    });
  }

  return { abrir, parte, fechar, remover, listar, limpar, aposDecisao, tocar, marcarAnalise, fimDaAnalise, registro: lerRegistro, limites: () => limitesDeCopia(env) };
}

/** Um gestor por processo e por pasta de dados (a fila que serializa as operações precisa ser a mesma entre as rotas e o agendador). */
const gestores = new Map();
export function gestorDeCopiasDoProcesso(env = process.env) {
  const chave = `${env?.DATABASE_DIR ?? ''}|${env?.YUI_LAB_WORKER_CONFIG ?? ''}`;
  if (!gestores.has(chave)) gestores.set(chave, criarGestorDeCopias({ env }));
  return gestores.get(chave);
}
/** Só para teste. */
export const esquecerGestoresDoProcesso = () => gestores.clear();
