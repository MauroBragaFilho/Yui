/**
 * Dos eventos da biblioteca para os eventos neutros de regras.js (puro). A biblioteca chega por parâmetro. Lê só os campos da tabela:
 * citação, link, coordenada e vcard não têm por onde passar. A chave de mídia só sai por `fonteDoAudio`, com a transcrição ligada, e nunca
 * no evento. Nunca muda o objeto recebido nem lança: o torto é ignorado.
 */
import { RETENCAO_MS, idDeConversa, idDeMensagem } from './regras.js';

const MAX_JID = 200;
const MAX_DURACOES = 2000;
const MAX_NOS = 5000; // campos olhados por mensagem atrás de visualização única
const HISTORICOS = [0, 3, 4, 5];
const MAX_BYTES_DO_HISTORICO = 30 * 1024 * 1024;
export const MAX_BYTES_DO_AUDIO = 8 * 1024 * 1024;

// tipos de protocolMessage
const APAGAR = [0, 32];
const DURACAO = 3;
const EDITAR = 14;
const STUB_APAGADA = 1;

// invólucros que a normalização da biblioteca não abre
const INVOLUCROS = [
  'deviceSentMessage', 'lottieStickerMessage', 'groupMentionedMessage', 'spoilerMessage', 'botInvokeMessage', 'questionMessage',
  'questionReplyMessage', 'pollCreationMessageV4',
];
const MAX_INVOLUCROS = 5;

const MIDIA_DIRETA = {
  imageMessage: 'foto', videoMessage: 'video', ptvMessage: 'video', audioMessage: 'audio', documentMessage: 'documento',
  stickerMessage: 'figurinha', lottieStickerMessage: 'figurinha', stickerPackMessage: 'figurinha',
  locationMessage: 'localizacao', liveLocationMessage: 'localizacao',
  contactMessage: 'contato', contactsArrayMessage: 'contato',
  eventMessage: 'outra', groupInviteMessage: 'outra', productMessage: 'outra', orderMessage: 'outra',
};

const texto = (v) => (typeof v === 'string' ? v : '');
const tem = (o, campo) => Object.hasOwn(o, campo);
const lista = (v) => (Array.isArray(v) ? v : []);
const grupo = (id) => id.endsWith('@g.us');

export function aceitarHistorico(notificacao) {
  try {
    if (!HISTORICOS.includes(notificacao?.syncType)) return false;
    const t = notificacao.fileLength;
    if (t === null || t === undefined) return true; // a biblioteca também pergunta só com o tipo
    const bytes = typeof t === 'number' ? t : t.toNumber();
    return bytes >= 0 && bytes <= MAX_BYTES_DO_HISTORICO;
  } catch {
    return false;
  }
}

export const ignorarJid = (jid) => typeof jid === 'string' && /@(broadcast|newsletter|bot)$/.test(jid);

/**
 * Antes de normalizar, porque normalizar abre a visualização única. Olha todos os invólucros e a mídia, menos a citação
 * (contextInfo), que nunca é copiada. Grande demais para olhar inteira conta como única: na dúvida, não guarda.
 */
function examinar(mensagem) {
  const fila = [mensagem];
  let temporaria = false;
  for (let i = 0; i < fila.length; i += 1) {
    if (fila.length > MAX_NOS) return { unica: true };
    const no = fila[i];
    if (!no || typeof no !== 'object' || ArrayBuffer.isView(no)) continue;
    for (const campo of Object.keys(no)) {
      if (campo === 'contextInfo' || campo === 'messageContextInfo') continue;
      const v = no[campo];
      if (!v) continue;
      if (campo.startsWith('viewOnce') && (v === true || typeof v === 'object')) return { unica: true };
      if (campo === 'ephemeralMessage') temporaria = true;
      if (typeof v === 'object') fila.push(v);
    }
  }
  return { unica: false, temporaria };
}

export function criarTradutor({ lib, meu, agora = Date.now, comAudio = false }) {
  const duracoes = new Map(); // conversa -> segundos
  const outroEndereco = new Map(); // número <-> LID: a duração chega por um e o envio pode ir pelo outro
  const originais = new WeakMap(); // mensagem da biblioteca -> como chegou, antes de ela escrever por cima
  const fontes = new WeakMap(); // evento -> de onde baixar o áudio: fora do evento, que segue para a guarda

  function lembrarOriginal(m) {
    try {
      if (originais.has(m)) return;
      const { key, message, messageTimestamp, messageStubType, participant, pushName, verifiedBizName, ephemeralDuration } = m;
      originais.set(m, { key, message, messageTimestamp, messageStubType, participant, pushName, verifiedBizName, ephemeralDuration });
    } catch { /* item torto: segue o que a biblioteca entregar */ }
  }

  const endereco = (jid) => {
    if (typeof jid !== 'string' || jid.length > MAX_JID) return null;
    return idDeConversa(lib.jidNormalizedUser(jid.replace(/@hosted\.lid$/, '@lid').replace(/@hosted$/, '@s.whatsapp.net')));
  };
  const numerico = (v) => Number(v && typeof v === 'object' ? lib.toNumber(v) : v);

  function dono() {
    try {
      const d = meu();
      return d ? [endereco(d.id), endereco(d.lid)].filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  const ehMeu = (id) => dono().includes(id);

  /** O par LID/número, ou null. Um endereço do dono só pode fazer par com outro dele. */
  function parDe(a, b) {
    const dois = [endereco(a), endereco(b)];
    const lid = dois.find((x) => x?.endsWith('@lid'));
    const pn = dois.find((x) => x?.endsWith('@s.whatsapp.net'));
    if (!lid || !pn || ehMeu(lid) !== ehMeu(pn)) return null;
    const numero = pn.split('@')[0];
    for (const [de, para] of [[pn, lid], [lid, pn]]) {
      outroEndereco.set(de, para);
      if (outroEndereco.size > 2 * MAX_DURACOES) outroEndereco.delete(outroEndereco.keys().next().value);
    }
    return { id: pn, lid, ...(/^\d+$/.test(numero) ? { numero } : {}) };
  }

  function lembrarDuracao(conversa, segundos) {
    if (!conversa) return;
    const s = numerico(segundos);
    duracoes.delete(conversa);
    duracoes.delete(outroEndereco.get(conversa));
    if (!(s > 0 && Number.isFinite(s))) return;
    duracoes.set(conversa, s);
    if (duracoes.size > MAX_DURACOES) duracoes.delete(duracoes.keys().next().value);
  }

  /** O que uma chamada devolve, na ordem. O mesmo contato repetido no lote sai uma vez só. */
  function novaSaida() {
    const eventos = [];
    const vistos = new Set();
    return {
      eventos,
      contatos(entradas, soConhecidos = false) {
        const novas = entradas.filter((c) => {
          if (!c) return false;
          const chave = `${soConhecidos}${JSON.stringify(c)}`;
          return !vistos.has(chave) && vistos.add(chave);
        });
        if (novas.length) eventos.push({ tipo: 'contatos', lista: novas, ...(soConhecidos ? { soConhecidos: true } : {}) });
      },
    };
  }

  /** Cada item por sua conta: um torto não leva os outros junto. */
  function cada(itens, fn) {
    try {
      for (const item of lista(itens)) {
        try {
          if (item) fn(item);
        } catch { /* evento torto */ }
      }
    } catch { /* lista torta */ }
  }

  function traduzir(fn) {
    const saida = novaSaida();
    try { fn(saida); } catch { /* evento torto */ }
    return saida.eventos;
  }

  /** O conteúdo por baixo dos invólucros, inclusive os que a normalização da biblioteca não abre. */
  function abrir(mensagem) {
    let c = lib.normalizeMessageContent(mensagem);
    for (let i = 0; i < MAX_INVOLUCROS; i += 1) {
      const campo = INVOLUCROS.find((k) => c?.[k]?.message);
      if (!campo) break;
      c = lib.normalizeMessageContent(c[campo].message);
    }
    return c;
  }

  /** `{ texto, midia }` do que a pessoa vê, ou null para o que não é mensagem (reação, voto, recibo...). */
  function conteudo(mensagem) {
    const c = abrir(mensagem);
    if (!c) return null;
    if (typeof c.conversation === 'string' && c.conversation) return { texto: c.conversation, midia: null };
    if (c.extendedTextMessage) return { texto: texto(c.extendedTextMessage.text), midia: null };

    for (const [campo, midia] of Object.entries(MIDIA_DIRETA)) {
      // só legenda: nome de arquivo, lugar e cartão de contato ficam de fora
      if (c[campo]) return { texto: ['foto', 'video', 'documento'].includes(midia) ? texto(c[campo].caption) : '', midia };
    }

    const enquete = Object.keys(c).find((k) => /^pollCreationMessage(V\d+)?$/.test(k) && c[k]);
    if (enquete) {
      const nome = texto(c[enquete].name);
      const opcoes = lista(c[enquete].options).slice(0, 20).map((o) => texto(o?.optionName)).filter(Boolean);
      return { texto: [nome, ...opcoes.map((o) => `- ${o}`)].filter(Boolean).join('\n'), midia: 'enquete' };
    }

    // botões, modelos, listas e as respostas a eles: só o texto visível
    const modelo = c.templateMessage?.hydratedTemplate ?? c.templateMessage?.hydratedFourRowTemplate;
    const interativa = c.interactiveMessage;
    const visivel = [
      c.buttonsMessage?.contentText, modelo?.hydratedContentText, c.listMessage?.description, c.listMessage?.title,
      interativa?.body?.text, c.interactiveResponseMessage?.body?.text, c.buttonsResponseMessage?.selectedDisplayText,
      c.templateButtonReplyMessage?.selectedDisplayText, c.listResponseMessage?.title, c.templateMessage?.interactiveMessageTemplate?.body?.text,
    ].find((t) => typeof t === 'string' && t) ?? '';
    const cabecalho = c.buttonsMessage ?? modelo ?? interativa?.header;
    const comMidia = cabecalho && ['imageMessage', 'videoMessage', 'documentMessage', 'locationMessage'].find((k) => cabecalho[k]);
    const midia = comMidia ? MIDIA_DIRETA[comMidia] : null;
    return visivel || midia ? { texto: visivel, midia } : null;
  }

  /** O que a biblioteca precisa para baixar uma mensagem de voz, ou null. Música encaminhada não é fala. */
  function fonteDe(audio) {
    const { mediaKey, directPath, url, mimetype, ptt, fileLength } = audio ?? {};
    if (ptt !== true && !/^audio\/ogg/i.test(texto(mimetype))) return null;
    if (!(mediaKey instanceof Uint8Array) || mediaKey.length !== 32 || !texto(directPath).startsWith('/') || directPath.length > 2000) return null;
    if (numerico(fileLength ?? 0) > MAX_BYTES_DO_AUDIO) return null;
    return { mediaKey, directPath, url: texto(url) };
  }

  /** Conversa e autor pelo ENVELOPE: é o único que diz quem mandou de verdade. */
  function envelope(m) {
    const { key } = m;
    const conversa = endereco(key?.remoteJid);
    const id = idDeMensagem(key?.id);
    if (!conversa || !id) return null;
    const minha = Boolean(key.fromMe);
    const emGrupo = grupo(conversa);
    const autor = minha ? 'eu' : endereco(key.participant || m.participant) ?? (emGrupo ? null : conversa);
    // sem meu() não dá para saber se o outro endereço de uma mensagem minha é o meu próprio
    const par = minha && !dono().length ? null
      : emGrupo ? parDe(key.participant || m.participant, key.participantAlt) : parDe(key.remoteJid, key.remoteJidAlt);
    return { conversa, id, minha, autor, par, emGrupo };
  }

  function daConversa(saida, recebida, { doHistorico = false } = {}) {
    const m = originais.get(recebida) ?? recebida;
    const env = envelope(m);
    if (!env || m.key.isViewOnce) return;
    const exame = examinar(m.message);
    if (exame.unica) return; // visualização única: nada, nem o par nem o nome
    const { conversa, minha, autor, par, emGrupo } = env;
    const emitir = (ev) => {
      saida.contatos([par]);
      saida.eventos.push(ev);
    };

    if (m.messageStubType === STUB_APAGADA) return emitir({ tipo: 'apagada-para-mim', conversa, id: env.id });

    const aberto = abrir(m.message);
    const p = aberto?.protocolMessage;
    if (p) {
      // no histórico vale a duração da conversa: um aviso velho não pode passar por cima dela
      if (p.type === DURACAO) return doHistorico ? undefined : lembrarDuracao(conversa, p.ephemeralExpiration);
      const alvo = idDeMensagem(p.key?.id);
      if (!alvo || !autor) return;
      if (APAGAR.includes(p.type)) {
        // o alvo nomeia outra pessoa: só um administrador faz isso
        const nomeado = endereco(p.key.participant);
        const proprios = [m.key.participant, m.key.participantAlt, m.participant].map(endereco).filter(Boolean);
        const admin = emGrupo && Boolean(nomeado) && !proprios.some((q) => lib.areJidsSameUser(q, nomeado)) && !(minha && ehMeu(nomeado));
        return emitir({ tipo: 'apagada', conversa, id: alvo, por: autor, admin });
      }
      if (p.type === EDITAR) {
        const novo = conteudo(p.editedMessage);
        if (novo) emitir({ tipo: 'editada', conversa, id: alvo, por: autor, texto: novo.texto });
      }
      return;
    }

    const c = conteudo(m.message);
    const quando = numerico(m.messageTimestamp) * 1000;
    if (!c || (!c.texto && !c.midia) || !autor || !(quando > 0 && Number.isFinite(quando))) return;
    const marcada = Object.values(aberto).map((v) => numerico(v?.contextInfo?.expiration)).find((s) => s > 0);
    const some = marcada || numerico(m.ephemeralDuration) || duracoes.get(conversa) || duracoes.get(endereco(m.key.remoteJidAlt)) || (exame.temporaria ? 86_400 : 0);
    const nome = minha ? null : texto(m.pushName) || texto(m.verifiedBizName) || null;
    // o nome público só de quem tem mensagem que ainda cabe na guarda: o histórico não gasta o teto de contatos à toa
    saida.contatos([par, nome && quando > agora() - RETENCAO_MS ? { id: autor, nomePublico: nome } : null]);
    const ev = {
      tipo: 'mensagem', conversa, id: env.id, minha, autor: { id: autor, nome }, quando, texto: c.texto, midia: c.midia,
      ...(some > 0 ? { somePorSegundos: some } : {}),
    };
    saida.eventos.push(ev);
    const fonte = comAudio && !doHistorico && c.midia === 'audio' ? fonteDe(aberto.audioMessage) : null;
    if (fonte) fontes.set(ev, fonte);
  }

  /** Um contato da biblioteca no formato neutro. `nome` só quando a propriedade veio: a ausência não apaga o que já se sabia. */
  function contatoNeutro(c) {
    const proprio = endereco(c.id);
    if (!proprio) return null;
    const pn = endereco(c.phoneNumber);
    const id = pn?.endsWith('@s.whatsapp.net') ? pn : proprio;
    const par = parDe(id, proprio.endsWith('@lid') ? proprio : c.lid);
    // um endereço do dono nunca puxa o de outra pessoa (nem o contrário)
    if (id !== proprio && ehMeu(id) !== ehMeu(proprio)) return null;
    const saida = { id, ...(par?.id === id ? par : {}) };
    if (id.endsWith('@s.whatsapp.net') && !saida.numero && /^\d+@/.test(id)) saida.numero = id.split('@')[0];
    if (grupo(id)) saida.grupo = true;
    if (tem(c, 'name')) saida.nome = texto(c.name) || null;
    if (tem(c, 'notify') || tem(c, 'verifiedName')) saida.nomePublico = texto(c.notify) || texto(c.verifiedName) || null;
    return saida;
  }

  function grupoNeutro(g, nome, participantes) {
    const id = endereco(g.id);
    if (!id || !grupo(id)) return null;
    return {
      id, grupo: true,
      ...(typeof nome === 'string' && nome ? { nome } : {}),
      ...(Array.isArray(participantes) && participantes.length ? { participantes: participantes.length } : {}),
    };
  }

  function historico(h) {
    return traduzir((saida) => {
      const nomeados = [];
      const resto = []; // só nome público: serve a quem já é conhecido
      const pares = [];

      cada(h.chats, (chat) => {
        const id = endereco(chat.id);
        if (tem(chat, 'ephemeralExpiration')) lembrarDuracao(id, chat.ephemeralExpiration);
        const g = grupoNeutro(chat, chat.name || chat.displayName, chat.participant);
        if (g) nomeados.push(g);
      });
      cada(h.contacts, (c) => {
        const neutro = contatoNeutro(c);
        if (!neutro) return;
        // aqui a biblioteca põe `name: undefined` em quem não tem nome: não é remoção
        if (!neutro.nome) delete neutro.nome;
        if (!neutro.nomePublico) delete neutro.nomePublico;
        if (neutro.nome) return void nomeados.push(neutro);
        if (neutro.lid) pares.push({ id: neutro.id, lid: neutro.lid, ...(neutro.numero ? { numero: neutro.numero } : {}) });
        if (neutro.nomePublico) resto.push({ id: neutro.id, nomePublico: neutro.nomePublico });
      });
      cada(h.lidPnMappings, (m) => {
        const par = parDe(m.lid, m.pn);
        if (par) pares.push(par);
      });

      // as mensagens são traduzidas antes para saber quem está no lote, mas saem por último
      const doLote = novaSaida();
      cada(h.messages, (m) => daConversa(doLote, m, { doHistorico: true }));

      const presentes = new Set();
      for (const ev of doLote.eventos) {
        for (const x of [ev.conversa, ev.autor?.id, ev.por]) if (x) presentes.add(x);
        for (const c of ev.lista ?? []) presentes.add(c.id).add(c.lid);
      }
      for (const c of nomeados) presentes.add(c.id).add(c.lid);
      presentes.delete(undefined);
      const toca = (par) => presentes.has(par.id) || presentes.has(par.lid);

      saida.contatos(nomeados);
      saida.contatos(pares.filter(toca));
      saida.contatos([...pares.filter((par) => !toca(par)), ...resto], true);
      saida.eventos.push(...doLote.eventos);
    });
  }

  return {
    historico,
    lembrarOriginal,
    fonteDoAudio: (ev) => fontes.get(ev) ?? null,

    /** Os segundos das mensagens temporárias da conversa, ou null. */
    duracao(jid) {
      const id = endereco(jid);
      return id ? duracoes.get(id) ?? duracoes.get(outroEndereco.get(id)) ?? null : null;
    },

    mensagens: (ev) => traduzir((saida) => cada(ev.messages, (m) => daConversa(saida, m))),

    /** `messages.delete`: o "apagar para mim" do celular. */
    apagadas: (ev) => traduzir((saida) => {
      if (ev.all === true) {
        const conversa = endereco(ev.jid);
        if (conversa) saida.eventos.push({ tipo: 'conversa-apagada', conversa, ate: null });
      }
      cada(ev.keys, (key) => {
        const conversa = endereco(key.remoteJid);
        const id = idDeMensagem(key.id);
        if (conversa && id) saida.eventos.push({ tipo: 'apagada-para-mim', conversa, id });
      });
    }),

    conversasApagadas: (ids) => traduzir((saida) => cada(ids, (jid) => {
      const conversa = endereco(jid);
      if (conversa) saida.eventos.push({ tipo: 'conversa-apagada', conversa, ate: null });
    })),

    contatos: (itens) => traduzir((saida) => {
      const comNome = [];
      const semNome = []; // a biblioteca avisa o nome público até de quem mandou visualização única: só atualiza quem já existe
      cada(itens, (c) => {
        const neutro = contatoNeutro(c);
        if (neutro) (neutro.nome || neutro.grupo ? comNome : semNome).push(neutro);
      });
      saida.contatos(comNome);
      saida.contatos(semNome, true);
    }),

    conversas: (chats) => traduzir((saida) => {
      const grupos = [];
      cada(chats, (chat) => {
        const id = endereco(chat.id);
        if (tem(chat, 'ephemeralExpiration')) lembrarDuracao(id, chat.ephemeralExpiration);
        const g = typeof chat.name === 'string' && chat.name ? grupoNeutro(chat, chat.name) : null;
        if (g) grupos.push(g);
      });
      saida.contatos(grupos);
    }),

    grupos: (itens) => traduzir((saida) => {
      const grupos = [];
      cada(itens, (g) => {
        if (tem(g, 'ephemeralDuration')) lembrarDuracao(endereco(g.id), g.ephemeralDuration);
        const neutro = grupoNeutro(g, g.subject, g.participants);
        if (neutro) grupos.push(neutro);
      });
      saida.contatos(grupos);
    }),

    /** `lid-mapping.update`, e o par do próprio dono na conexão. */
    par: (p) => traduzir((saida) => saida.contatos([parDe(p.lid, p.pn)])),

    /** `messages.update`: só a edição cifrada, que não passa pelo upsert. Apagar já vem por lá. */
    atualizacoes: (updates) => traduzir((saida) => cada(updates, ({ key, update }) => {
      const nova = update?.message?.editedMessage?.message;
      if (!nova) return;
      const env = envelope({ key });
      if (!env?.autor || examinar(update.message).unica) return;
      const c = conteudo(nova);
      if (!c) return;
      saida.contatos([env.par]);
      saida.eventos.push({ tipo: 'editada', conversa: env.conversa, id: env.id, por: env.autor, texto: c.texto });
    })),
  };
}
