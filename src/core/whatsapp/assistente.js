/**
 * A conversa do WhatsApp: conectar e desconectar o aparelho, ler (pelo leitor), e do pedido à prévia e do "sim" ao envio. NADA sai sem o "sim" válido do dono.
 *
 * A pendência (uma por dono, só em RAM) é consumida por QUALQUER fala, de forma síncrona e antes de qualquer await: dois "sim" ao mesmo tempo
 * acham uma só, e uma fala nova sempre derruba o que esperava. O envio passa pela fachada, com o ticket do approvalManager preso ao destino e ao
 * texto. Nada de conteúdo, nome ou número vai para log nem para o ticket. As respostas saem SEM a marca: quem põe é o serviço.
 */
import crypto from 'node:crypto';
import { nivelDoWhatsApp } from './modo.js';
import { validarTexto, limparNome, rotuloDoContato, montarPrevia, MAX_TEXTO } from './texto.js';
import { reconhecerPedidoDeWhatsApp, classificarResposta, semODiz } from './pedido.js';
import { procurarContato } from './contatos.js';
import { ORIGINS } from '../security/permissionMatrix.js';
import { finalValido } from './adaptador.js';

export const VALIDADE_MS = 5 * 60_000;
export const PRAZO_DO_ENVIO_MS = 25_000;
const LIMITES = Object.freeze({ porHora: 10, porDia: 30 });
const GUARDAR_DESFECHOS = 20;
const HORA = 60 * 60_000;
const DIA = 24 * HORA;

export const TEXTOS = Object.freeze({
  naoEnviei: 'Tudo bem, não enviei.',
  soLeio: 'Enviar pelo WhatsApp está desligado. Por enquanto eu só leio.',
  semConexaoEnvio: 'O WhatsApp não está conectado, então não enviei nada.',
  desconectado: 'O WhatsApp não está conectado.',
  peloDesktop: 'Peça no Yui Desktop, no computador: o QR code aparece lá e você lê com o celular.',
  semEndereco: 'Por este caminho o link do QR code não abre. Peça no Yui Desktop do computador, ligado ao servidor pelo Tailscale.',
  voltando: 'Estou voltando a conectar o WhatsApp. Não precisa ler o QR code de novo.',
  espere: 'Foram muitas tentativas seguidas. Tente de novo mais tarde, para o WhatsApp não estranhar.',
  semBiblioteca: 'A parte que fala com o WhatsApp não está instalada neste servidor.',
  semPrograma: 'O programa do WhatsApp não respondeu agora. Tente de novo em um minuto.',
  naoConectei: 'Não consegui começar a conexão do WhatsApp agora. Tente de novo em um minuto.',
  desconectei: 'Desconectei o WhatsApp e parei de ler. As mensagens somem em até 7 dias; contatos e grupos ficam até você pedir "apaga o WhatsApp".',
  esqueci: 'Esqueci a conexão deste lado, mas não consegui avisar o WhatsApp. No celular, em Aparelhos conectados, remova o aparelho Yui.',
  naoDesconectei: 'Não consegui desconectar agora. Tente de novo.',
  proprio: 'Para você mesmo eu respondo por aqui.',
  varios: 'Mando para uma pessoa por vez. Para quem primeiro?',
  agendado: 'Ainda não agendo mensagem do WhatsApp. Se quiser mandar agora, peça sem o horário.',
  naoTexto: 'Por enquanto só mando texto pelo WhatsApp.',
  foraDaAgenda: 'Achei alguém com esse nome no WhatsApp, mas não está na sua agenda. Salve o contato no celular e peça de novo.',
  grande: `O texto passou de ${MAX_TEXTO} caracteres. Mande em partes.`,
  crases: 'Não consigo mostrar três crases seguidas na prévia, então não envio esse texto.',
  processando: 'Não consigo mostrar na prévia a palavra Processando seguida de três pontos. Escreva de outro jeito.',
  limite: 'Já mandei muitas mensagens agora. Espere um pouco para o WhatsApp não estranhar.',
  atropelada: 'Chegou outra mensagem sua antes de eu terminar, então não preparei o envio. Nada foi enviado.',
  semAutorizacao: 'Não posso enviar agora. Não enviei nada.',
  cabecaOutra: 'Entrou outra mensagem no meio, então ainda não enviei. Confira de novo:',
  cabecaSemVista: 'Não consegui conferir se o seu sim era para esta prévia, então ainda não enviei. Confira de novo:',
  cabecaAudio: 'Ainda não enviei: o sim tem de ser por escrito.',
  cabecaQuase: 'Ainda não enviei. Para enviar, responda **sim**.',
  quaseDemais: 'Não enviei: cancelei essa mensagem. Se ainda quiser mandar, peça de novo.',
  apaguei: 'Apaguei o que eu tinha guardado do WhatsApp. No seu celular nada mudou.',
  nadaGuardado: 'Não tenho nada guardado do WhatsApp.',
  naoApaguei: 'Não consegui apagar agora. Tente de novo.',
  incertoSemNome: 'Não sei se a mensagem saiu. Confira no WhatsApp antes de pedir de novo; eu não repito sozinha.',
});

// o que responder a um "sim" que chega para uma prévia que já teve fim
const DESFECHOS = Object.freeze({
  enviando: 'Essa mensagem já está sendo enviada. Não mando de novo.',
  enviada: 'Essa mensagem já foi enviada. Não mando de novo.',
  incerta: 'Não sei se essa mensagem saiu. Confira no WhatsApp.',
  falhou: 'Essa mensagem não foi enviada. Peça de novo.',
  vencida: 'Essa prévia venceu (vale 5 minutos) e nada foi enviado. Peça de novo.',
  descartada: 'Essa prévia não vale mais e nada foi enviado. Peça de novo.',
  desconhecida: 'Essa prévia não vale mais. Agora não enviei nada; na dúvida, confira no WhatsApp.',
});

const MOTIVOS = Object.freeze({ 'sem-conexao': 'o WhatsApp não está conectado', 'sem-whatsapp': 'esse número não tem WhatsApp', 'so-leitura': 'por enquanto eu só leio', ocupado: 'havia outra mensagem saindo', erro: 'deu um erro antes de sair' });
const ESTADOS = ['entregue', 'enviado', 'falhou', 'incerto'];

// o que dizer quando não está conectado, pelo motivo que o programa informou (o resto: só "não está conectado")
const POR_MOTIVO = Object.freeze({
  'sem-pareamento': 'O WhatsApp não está conectado. Para conectar, peça "conecta o meu WhatsApp" no Yui Desktop.',
  abrindo: 'O WhatsApp está conectando agora.',
  qr: 'O WhatsApp está esperando você ler o QR code.',
  conectando: 'O WhatsApp está conectando agora.',
  esperando: 'A conexão do WhatsApp caiu e estou tentando de novo.',
  espere: 'Foram muitas tentativas seguidas. Estou esperando antes de tentar de novo, para o WhatsApp não estranhar.',
  venceu: 'O WhatsApp não está conectado: o QR code venceu. Para gerar outro, peça "conecta o meu WhatsApp" no Yui Desktop.',
  desvinculado: 'Parei porque o aparelho Yui foi removido no seu celular. Para voltar, peça "conecta o meu WhatsApp" no Yui Desktop.',
  recusado: 'Parei porque o WhatsApp recusou a conexão. Veja no celular se há algum aviso antes de conectar de novo.',
  substituido: 'Parei porque outra conexão assumiu o lugar da Yui. Confira os Aparelhos conectados no celular antes de conectar de novo.',
  desatualizado: 'Parei porque o WhatsApp não aceita mais esta versão. A Yui precisa ser atualizada antes de conectar de novo.',
  'sessao-perdida': 'Perdi a conexão salva do WhatsApp. Para ler o QR code de novo, peça "conecta o meu WhatsApp" no Yui Desktop.',
  'sem-biblioteca': TEXTOS.semBiblioteca,
  'sem-programa': TEXTOS.semPrograma,
});

const comFinal = (final) => (finalValido(final) ? ` (número com final ${final})` : '');

/** A frase sobre a conexão: a do "como está" e a do pedido de ler sem conexão. */
export function fraseDoEstado(e) {
  if (e?.conectado === true) return `O WhatsApp está conectado${comFinal(e.final)}.`;
  return Object.hasOwn(POR_MOTIVO, e?.motivo) ? POR_MOTIVO[e.motivo] : TEXTOS.desconectado;
}

// sem sessão ou com o QR ainda por ler, não há aparelho no celular para mandar remover
const SEM_APARELHO = new Set(['sem-pareamento', 'venceu', 'desvinculado', 'abrindo', 'qr']);

/** A resposta ao "Qual deles?" pelo nome: só quando aponta UMA das opções. */
function escolhaPeloNome(contatos, fala) {
  // primeiro como veio: há nome que começa com artigo ("A Firma")
  for (const para of [fala, fala.trim().replace(/^[oa]\s+/iu, '')]) {
    const achado = procurarContato(contatos, { para, grupo: Boolean(contatos[0].grupo), exato: true });
    if (achado.tipo === 'um') return achado.contato;
  }
  return null;
}

// O que o executor viu, por objeto de parâmetros: é a prova de que o envio começou (ou não), mesmo que a fachada se perca depois.
const diario = new WeakMap();

/** O Runtime.execute da fachada: chama o adaptador UMA vez, com prazo, e nunca lança. O que não for resposta clara é "incerto". */
export function criarExecutorDeEnvio({ adaptador, prazoMs = PRAZO_DO_ENVIO_MS }) {
  return async (def, params) => {
    const visto = { estado: 'incerto' };
    diario.set(params, visto);
    let relogio = null;
    try {
      const prazo = new Promise((resolve) => { relogio = setTimeout(() => resolve(null), prazoMs); });
      const r = await Promise.race([adaptador.enviar({ destino: params.destino, texto: params.texto, chave: `whatsapp:${params.previa}` }), prazo]);
      if (ESTADOS.includes(r?.estado)) {
        visto.estado = r.estado;
        if (r.estado === 'falhou') visto.motivo = Object.hasOwn(MOTIVOS, r.motivo) ? r.motivo : 'recusado';
      }
    } catch { /* o erro do adaptador pode trazer texto ou número: não sai daqui */ } finally { clearTimeout(relogio); }
    return { ...visto };
  };
}

const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const idAleatorio = () => Array.from({ length: 4 }, () => LETRAS[crypto.randomInt(LETRAS.length)]).join('');

const NAO_TRATADO = Object.freeze({ handled: false });
const responder = (kind, text) => ({ handled: true, kind, text });

/**
 * @param {{ env?: object, adaptador: object, fachada: { pedirAutorizacao: Function, conduzir: Function }, aprovacoes: object,
 *           contexto: (userId: string, superficie: string) => object, pagina?: { abrir: () => string }, agora?: () => number, gerarId?: () => string, logger?: object,
 *           limites?: { porHora?: number, porDia?: number }, leitor: Function }} deps  `leitor`: o de criarLeitor (leitor.js)
 * O prazo do envio é do executor (`criarExecutorDeEnvio`), que quem monta a fachada passa a ela.
 */
export function criarAssistenteDoWhatsApp({ env = process.env, adaptador, fachada, aprovacoes, contexto, pagina = null, agora = Date.now, gerarId = idAleatorio, logger = null, limites = null, leitor }) {
  const lim = { ...LIMITES, ...limites };
  const pendentes = new Map(); // userId -> { tipo: 'previa'|'texto'|'escolha', id, conversa, expiraEm, contato, texto, params, ticketId, avisos }
  const desfechos = new Map(); // `${userId}:${id}` -> chave de DESFECHOS (só as últimas)
  const ultimos = new Map(); // userId -> { conversa, id, ate }: a prévia que ACABOU de ter fim; some na fala seguinte
  const vezes = new Map(); // userId -> número da fala mais nova: o que demorou e foi atropelado não cria pendência
  const envios = new Map(); // userId -> [quando saiu ou ficou incerto]

  const sessao = (uid) => `whatsapp:${uid}`;
  const novaVez = (uid) => { const v = (vezes.get(uid) ?? 0) + 1; vezes.set(uid, v); return v; };
  const anotar = (uid, id, como) => {
    const chave = `${uid}:${id}`;
    desfechos.delete(chave);
    desfechos.set(chave, como);
    while (desfechos.size > GUARDAR_DESFECHOS) desfechos.delete(desfechos.keys().next().value);
  };
  const codigoDoErro = (e) => (/^[A-Za-z0-9_]{1,30}$/.test(String(e?.code ?? '')) ? String(e.code) : 'ERRO');
  const registrar = (msg) => { try { logger?.info?.(`whatsapp: ${msg}`); } catch { /* o log nunca muda a resposta */ } };

  function cancelarTicket(uid) {
    try { aprovacoes.cancelPending?.(sessao(uid)); } catch (e) { registrar(`cancelar ${codigoDoErro(e)}`); }
  }
  /** A pendência já saiu do mapa: fecha o ticket e guarda o fim dela. */
  function encerrar(uid, p, como = 'descartada') {
    if (p.tipo !== 'previa') return;
    anotar(uid, p.id, como);
    cancelarTicket(uid);
  }

  /** Um segundo "sim" logo depois do fim, num app que não manda o histórico, ouve o fim dela em vez de ir para a IA (que poderia fingir um envio). */
  const lembrarFim = (f, p) => ultimos.set(f.uid, { conversa: f.conversa, id: p.id, ate: agora() + VALIDADE_MS });

  function descartar(userId) {
    const uid = String(userId);
    ultimos.delete(uid);
    novaVez(uid);
    const p = pendentes.get(uid);
    pendentes.delete(uid);
    if (p) encerrar(uid, p);
  }

  const pendente = (userId) => {
    const p = pendentes.get(String(userId));
    return Boolean(p) && agora() < p.expiraEm;
  };

  function doUltimo(uid, ms) {
    const t = agora();
    const lista = (envios.get(uid) ?? []).filter((q) => t - q < DIA);
    envios.set(uid, lista);
    return lista.filter((q) => t - q < ms).length;
  }
  const estourou = (uid) => doUltimo(uid, HORA) >= lim.porHora || doUltimo(uid, DIA) >= lim.porDia;

  function mostrar(p, cabeca) {
    const minutos = Math.max(1, Math.ceil((p.expiraEm - agora()) / 60_000));
    return responder('previa', montarPrevia({ contato: p.contato, texto: p.texto, id: p.id, minutos, cabeca }));
  }

  /** Abre o ticket (preso ao destino e ao texto) e guarda a pendência. `f` = a fala que pediu. */
  function abrirPrevia(f, contato, textoBruto, cabeca = null) {
    if (vezes.get(f.uid) !== f.vez) return responder('aviso', TEXTOS.atropelada);
    const v = validarTexto(textoBruto);
    if (!v.ok) return v.motivo === 'vazio' ? pedirTexto(f, contato) : responder('aviso', TEXTOS[v.motivo]);
    if (estourou(f.uid)) return responder('aviso', TEXTOS.limite);
    cancelarTicket(f.uid);
    // `previa` aleatória: o hash dos parâmetros vai para arquivo e não pode ser adivinhável
    const params = Object.freeze({ destino: String(contato.id), texto: v.texto, previa: crypto.randomBytes(16).toString('hex') });
    const r = fachada.pedirAutorizacao(contexto(f.uid, f.superficie), { toolId: 'whatsapp.enviar', params: { ...params }, resumo: 'Mensagem de WhatsApp', previa: '', sessionId: sessao(f.uid) });
    if (!r?.ok) { registrar('sem autorização'); return responder('falhou', TEXTOS.semAutorizacao); }
    let id = gerarId();
    for (let i = 0; i < 5 && desfechos.has(`${f.uid}:${id}`); i++) id = gerarId();
    const p = { tipo: 'previa', id, conversa: f.conversa, expiraEm: agora() + VALIDADE_MS, contato: Object.freeze({ ...contato }), texto: v.texto, params, ticketId: r.ticket.id, avisos: 0 };
    pendentes.set(f.uid, p);
    return mostrar(p, cabeca);
  }

  function pedirTexto(f, contato) {
    if (vezes.get(f.uid) !== f.vez) return responder('aviso', TEXTOS.atropelada);
    pendentes.set(f.uid, { tipo: 'texto', conversa: f.conversa, expiraEm: agora() + VALIDADE_MS, contato: Object.freeze({ ...contato }) });
    return responder('pergunta', `O que eu escrevo para ${rotuloDoContato(contato)}?`);
  }

  /** O "sim" válido. A pendência já foi consumida; aqui ainda não houve nenhum await. */
  async function enviar(f, p) {
    anotar(f.uid, p.id, 'enviando');
    lembrarFim(f, p);
    const para = rotuloDoContato(p.contato);
    const naoFoi = (motivo, como = 'falhou') => { anotar(f.uid, p.id, como); return responder('falhou', `Não enviei para ${para}: ${motivo}.`); };
    if (estourou(f.uid)) { cancelarTicket(f.uid); anotar(f.uid, p.id, 'descartada'); return responder('aviso', TEXTOS.limite); }
    const marca = agora();
    envios.get(f.uid).push(marca); // reservado já; sai se for certo que não foi
    const devolver = () => { const lista = envios.get(f.uid); const i = lista.indexOf(marca); if (i >= 0) lista.splice(i, 1); };
    const params = { ...p.params };
    let out = null;
    try {
      const ctx = contexto(f.uid, f.superficie);
      const approverOrigin = f.superficie === 'dm' ? ORIGINS.DISCORD_DM : ORIGINS.REMOTE;
      aprovacoes.decide(p.ticketId, { approve: true, approverId: f.uid, approverRole: 'OWNER', approverOrigin });
      out = await fachada.conduzir(ctx, { ponto: 'whatsapp.enviar', intencao: { id: 'whatsapp.enviar', fonte: 'rule' }, params, aprovacaoId: p.ticketId, idempotencyKey: `whatsapp:${p.ticketId}` }, { modo: 'ativo' });
    } catch (e) { registrar(`envio ${codigoDoErro(e)}`); }
    const visto = diario.get(params) ?? (out?.executou ? out.resultado ?? { estado: 'incerto' } : null);
    if (!visto) { devolver(); return naoFoi('a confirmação não vale mais, peça de novo'); }
    if (visto.estado === 'entregue' || visto.estado === 'enviado') {
      anotar(f.uid, p.id, 'enviada');
      return responder('enviada', `Enviei para ${para}. ${visto.estado === 'entregue' ? 'Já foi entregue.' : 'O WhatsApp ainda não confirmou a entrega.'}`);
    }
    if (visto.estado === 'falhou') { devolver(); return naoFoi(MOTIVOS[visto.motivo] ?? 'o WhatsApp recusou'); }
    anotar(f.uid, p.id, 'incerta');
    return responder('incerta', `Não sei se a mensagem para ${para} saiu. Confira no WhatsApp antes de pedir de novo; eu não repito sozinha.`);
  }

  /** O que a fala faz com a pendência consumida. null = não é resposta dela (segue para o resto). */
  function responderPendencia(f, p, resp, vista) {
    const mesma = p.conversa === f.conversa;
    const viva = agora() < p.expiraEm;
    if (p.tipo === 'previa') {
      if (!viva) {
        encerrar(f.uid, p, 'vencida');
        if (resp !== 'sim' || !mesma || vista.situacao !== 'desconhecida') return null;
        lembrarFim(f, p);
        return responder('vencida', DESFECHOS.vencida);
      }
      if (!mesma) { encerrar(f.uid, p); return null; }
      const vistaOk = (vista.situacao === 'previa' && vista.id === p.id) || (f.superficie !== 'dm' && vista.situacao === 'desconhecida');
      if (resp === 'sim') {
        if (nivelDoWhatsApp(env) !== 'ativo') { encerrar(f.uid, p); return responder('aviso', TEXTOS.soLeio); }
        if (f.origem !== 'digitado') { pendentes.set(f.uid, p); return mostrar(p, TEXTOS.cabecaAudio); }
        if (vistaOk) return enviar(f, p);
        encerrar(f.uid, p);
        return abrirPrevia(f, p.contato, p.texto, vista.situacao === 'desconhecida' ? TEXTOS.cabecaSemVista : TEXTOS.cabecaOutra);
      }
      if (resp === 'quase' && vistaOk) {
        p.avisos += 1;
        if (p.avisos >= 3) { encerrar(f.uid, p); lembrarFim(f, p); return responder('cancelada', TEXTOS.quaseDemais); }
        pendentes.set(f.uid, p);
        return mostrar(p, TEXTOS.cabecaQuase);
      }
      encerrar(f.uid, p);
      if (resp === 'nao') { lembrarFim(f, p); return responder('cancelada', TEXTOS.naoEnviei); }
      if (resp?.correcao) return corrigir(f, p, resp);
      if (resp?.novoTexto) return pedirTexto(f, p.contato);
      return null;
    }
    if (!mesma || !viva) return null;
    if (resp === 'nao') return responder('cancelada', TEXTOS.naoEnviei);
    if (p.tipo === 'texto' && resp?.novoTexto) return pedirTexto(f, p.contato);
    if (p.tipo === 'texto') return reconhecerPedidoDeWhatsApp(f.texto) ? null : abrirPrevia(f, p.contato, semODiz(f.texto));
    const contato = resp?.numero ? p.contatos[resp.numero - 1] : escolhaPeloNome(p.contatos, f.texto);
    if (!contato) {
      if (!resp?.numero) return null;
      pendentes.set(f.uid, p);
      return responder('pergunta', `Não tem o número ${resp.numero}. Responda um número de 1 a ${p.contatos.length} (ou não para cancelar).`);
    }
    return p.texto === null ? pedirTexto(f, contato) : abrirPrevia(f, contato, p.texto);
  }

  const naoAchei = (quem) => responder('aviso', `Não achei "${limparNome(quem)}" nos seus contatos do WhatsApp. Não enviei nada. Diga o nome como está salvo no celular, por exemplo: manda no WhatsApp para NOME: TEXTO`);

  /** O contato procurado virou um, vários ou nenhum: prévia, pergunta ou aviso. `texto` null = falta perguntar o que escrever. */
  function comAchado(f, achado, quem, texto) {
    if (achado.tipo === 'nenhum') return naoAchei(quem);
    if (achado.tipo === 'fora-da-agenda') return responder('aviso', TEXTOS.foraDaAgenda);
    if (achado.tipo === 'um') return texto === null ? pedirTexto(f, achado.contato) : abrirPrevia(f, achado.contato, texto);
    if (achado.total > achado.contatos.length) return responder('pergunta', `Achei ${achado.total} contatos com "${limparNome(quem)}". Diga mais do nome para eu achar só um.`);
    if (vezes.get(f.uid) !== f.vez) return responder('aviso', TEXTOS.atropelada);
    pendentes.set(f.uid, { tipo: 'escolha', conversa: f.conversa, expiraEm: agora() + VALIDADE_MS, contatos: achado.contatos.map((c) => Object.freeze({ ...c })), texto });
    return responder('pergunta', `Qual deles? Responda o número (ou não para cancelar):\n${achado.contatos.map((c, i) => `${i + 1}. ${rotuloDoContato(c)}`).join('\n')}`);
  }

  /** A correção troca o texto ou, quando é o nome de um contato ("troca para a Ana"), a pessoa. Sempre com prévia nova. */
  async function corrigir(f, p, { correcao, quem, certo }) {
    if (quem) {
      const achado = procurarContato(await adaptador.contatos(), { para: quem, grupo: false });
      if (certo || achado.tipo === 'um' || achado.tipo === 'varios') return comAchado(f, achado, quem, p.texto);
    }
    return abrirPrevia(f, p.contato, correcao);
  }

  const conectado = async () => (await adaptador.estado())?.conectado === true;

  async function pedidoDeEnvio(f, pedido) {
    const { forte } = pedido;
    const achar = async () => procurarContato(await adaptador.contatos(), { para: pedido.para, grupo: pedido.grupo });
    const serve = (r) => r.tipo === 'um' || r.tipo === 'varios';
    if (nivelDoWhatsApp(env) !== 'ativo') {
      if (!forte && !serve(await achar())) return NAO_TRATADO;
      return responder('aviso', TEXTOS.soLeio);
    }
    if (!forte && pedido.agendado) return NAO_TRATADO; // pode ser um lembrete
    if (!(await conectado())) return forte ? responder('falhou', TEXTOS.semConexaoEnvio) : NAO_TRATADO;
    let achado = null;
    if (!forte) { // fraco: só é nosso se o contato existe
      achado = await achar();
      if (!serve(achado)) return NAO_TRATADO;
    }
    if (pedido.proprio) return responder('aviso', TEXTOS.proprio);
    if (pedido.varios) return responder('pergunta', TEXTOS.varios);
    if (pedido.agendado) return responder('aviso', TEXTOS.agendado);
    if (pedido.naoTexto) return responder('aviso', TEXTOS.naoTexto);
    achado ??= await achar();
    return comAchado(f, achado, pedido.para, pedido.texto);
  }

  /** O QR só aparece no computador (é o celular que o lê); `f.endereco` é por onde o app chegou até aqui. */
  async function conectar(f) {
    const dizer = (texto) => responder('conectar', texto);
    const e = await adaptador.estado();
    if (e?.conectado === true) return dizer(`O WhatsApp já está conectado${comFinal(e.final)}.`);
    if (f.superficie !== 'desktop') return dizer(TEXTOS.peloDesktop);
    if (!f.endereco || !pagina) return dizer(TEXTOS.semEndereco);
    const fase = (await adaptador.parear())?.fase;
    if (fase === 'abrindo' || fase === 'qr') {
      return dizer(`[Abrir o QR code](${f.endereco}/v1/whatsapp/qr/${pagina.abrir()})\n\n`
        + 'No celular, abra o WhatsApp > Aparelhos conectados > Conectar um aparelho e aponte para o código da página.\n'
        + 'A página se atualiza sozinha e vale 5 minutos.');
    }
    if (fase === 'conectado') return dizer('O WhatsApp já está conectado.');
    if (fase === 'conectando' || fase === 'esperando') return dizer(TEXTOS.voltando);
    if (fase === 'espere') return dizer(TEXTOS.espere);
    if (fase === 'sem-biblioteca') return dizer(TEXTOS.semBiblioteca);
    if (fase === 'sem-programa' || fase === 'sem-conexao') return dizer(TEXTOS.semPrograma);
    return dizer(TEXTOS.naoConectei);
  }

  async function desconectar() {
    let antes = null;
    try { antes = await adaptador.estado(); } catch { /* sem o estado, vale a resposta do desconectar */ }
    let r = null; // chamado mesmo sem conexão: cancela um QR em curso
    try { r = await adaptador.desconectar(); } catch { r = null; }
    if (r?.ok !== true) return responder('desconectar', TEXTOS.naoDesconectei);
    if (r.noCelular === true) return responder('desconectar', TEXTOS.desconectei);
    return responder('desconectar', SEM_APARELHO.has(antes?.motivo) ? TEXTOS.desconectado : TEXTOS.esqueci);
  }

  async function tratarPedido(f) {
    const pedido = reconhecerPedidoDeWhatsApp(f.texto);
    if (!pedido) return NAO_TRATADO;
    if (pedido.tipo === 'enviar') return pedidoDeEnvio(f, pedido);
    if (pedido.tipo === 'estado') return responder('estado', fraseDoEstado(await adaptador.estado()));
    if (pedido.tipo === 'conectar') return conectar(f);
    if (pedido.tipo === 'desconectar') return desconectar();
    if (pedido.tipo === 'apagar') {
      let r = null;
      try { r = await adaptador.apagarGuardado(); } catch { r = null; }
      if (r?.ok !== true) return responder('apagar', TEXTOS.naoApaguei);
      return responder('apagar', r.mensagens > 0 || r.contatos > 0 ? TEXTOS.apaguei : TEXTOS.nadaGuardado);
    }
    // ler: quem confere a conexão e se o pedido fraco é nosso é o leitor (core/whatsapp/leitor.js)
    const lido = await leitor({ pedido, superficie: f.superficie });
    return lido.tratado ? responder('leitura', lido.texto) : NAO_TRATADO;
  }

  function tratar({ userId, texto, superficie, conversa, origem = 'outro', vista = null, endereco = null }) {
    if (nivelDoWhatsApp(env) === 'off' || !userId || !conversa) return NAO_TRATADO;
    const uid = String(userId);
    // consumo síncrono: nada pode ser aguardado antes disto
    const p = pendentes.get(uid) ?? null;
    pendentes.delete(uid);
    const ultimo = ultimos.get(uid) ?? null;
    ultimos.delete(uid);
    const f = { uid, texto: String(texto ?? ''), superficie, conversa: String(conversa), origem, endereco, vez: novaVez(uid) };
    // o que não veio da mão (ou da voz) do dono não pede nem confirma nada
    if (origem !== 'digitado' && origem !== 'audio') { if (p) encerrar(uid, p); return NAO_TRATADO; }
    const olhar = vista ?? { situacao: 'outra' };
    const resp = classificarResposta(f.texto);
    if (p) {
      const r = responderPendencia(f, p, resp, olhar);
      if (r) return r;
    }
    if (resp === 'sim' && olhar.situacao === 'previa') {
      const como = desfechos.get(`${uid}:${olhar.id}`) ?? 'desconhecida';
      return responder(como === 'vencida' ? 'vencida' : 'aviso', DESFECHOS[como]);
    }
    if (resp === 'sim' && ultimo && olhar.situacao === 'desconhecida' && ultimo.conversa === f.conversa && agora() < ultimo.ate) {
      ultimos.set(uid, ultimo);
      return responder('aviso', DESFECHOS[desfechos.get(`${uid}:${ultimo.id}`) ?? 'desconhecida']);
    }
    return tratarPedido(f);
  }

  async function rotear(p) {
    const r = await tratar(p);
    if (r.handled) registrar(r.kind);
    return r;
  }

  return { rotear, pendente, descartar };
}
