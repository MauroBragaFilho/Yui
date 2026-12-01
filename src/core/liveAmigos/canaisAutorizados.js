// O REGISTRO DE CANAIS AUTORIZADOS da entrada automática por moderação (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13). Sem Discord: só o dono (Braga) registra, por conversa ou pela API do painel.
//
// UM arquivo: <DATABASE_DIR>/canais-live-autorizados.json = { versao, canais: [{ codigo, canalId, responsavel, politicaVersao, registradoEm, autorizacaoConfirmada,
//   moderacao: { status: 'sim'|'nao'|'desconhecido', em: ISO|null }, perfil: { puxarAssunto, soChamado, evitar }, estado: 'ativo'|'revogado', revogadoEm? }] }
// MINIMIZAÇÃO: nada de nome do canal, título, texto de chat nem ID do Discord. O `responsavel` é um nome curto que o dono digitou; o `canalId` é público no YouTube. A auditoria e o orçamento usam só o
// `codigo` (amigo- + 16 letras, o mesmo formato do vínculo: o orçamento, os filtros e o perfil reaproveitam a chave).
// DONO ÚNICO e FORA DE TODO BACKUP (como os vínculos): só o cérebro (ou o processo único) abre; YUI_DB_OWNER_ROLE=bot recusa; nenhum nome daqui está nas listas do backup (um teste confere).
// VALIDADE (parecer da Liz, D6/D7): cada canal guarda `aceitoEm` (ms) e o `provedor` de IA aceito no registro. O canal só VALE com o aceite de menos de 365 dias (a mesma validade do consentimento do amigo)
// e com o provedor igual (normalizado) ao configurado AGORA em YUI_LIVE_AMIGOS_PROVEDOR: trocar o provedor invalida todos até novo registro. Registro antigo, sem um dos dois campos, continua legível mas NÃO vale.
// NOME DO MONITOR (A2): "autoriza o canal <nome>" não grava na hora: o registro devolve o nome achado e o UC abreviado e pede "confirmo o canal <código curto>" (10 min, só do dono, uma vez, só em memória).
// PROVA DE PROPRIEDADE (decisão da Liz, 01/12): três situações. PENDENTE (cadastrado pelo dono da Yui como candidato; nenhuma entrada, fora do avisador), VERIFICADO (o dono do canal provou) e REVOGADO.
// A prova é diferente do aceite (consentimento, provedor, política): o canal só VALE com as duas. A prova é um código aleatório de uso único (7 dias) que o responsável coloca na descrição do canal; o arquivo guarda só o
// HASH (sha256) e o vencimento, e o código em texto só aparece uma vez, na resposta ao dono. "confere o canal <código>" lê a descrição pela API do YouTube (função injetada), exige o MESMO ID de canal e um código cujo hash
// bate e que não venceu; usado, o hash some. Tirar o código da descrição depois não invalida nada. Registro antigo, ativo e sem prova, é tratado como PENDENTE (falha fechada). Revogado só volta com NOVO registro e NOVA prova.
// Leitura: só ENOENT é "vazio"; JSON inválido, grande demais ou de formato errado é ILEGÍVEL (falha fechada: nenhum canal vale), sem guardar cópia ".corrompido" (ela teria IDs).
// Troca de dono do canal = o dono REVOGA e REGISTRA DE NOVO (nova autorização, novo código): o registro antigo sai do arquivo e a linha dele sai do orçamento. Um canal revogado nunca volta sozinho.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { audit as auditPadrao } from '../audit.js';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { ROLES } from '../permissions.js';
import { RE_CODIGO } from './frases.js';
import { aplicarMudancas, CONSENTIMENTO_VALIDADE_MS, PERFIL_PADRAO, perfilValido, provedorConfigurado, resumoDoPerfil } from './perfil.js';
import { RE_CANAL_ID } from './canaisInternos.js';
import { alvoDoCanal, reconhecerFraseDeCanal } from './canaisFrases.js';
import { modoDaEntradaAuto } from './modo.js';

export const NOME_CANAIS = 'canais-live-autorizados.json';
/** A versão da política de privacidade da live que vale AGORA para o aceite do dono do canal (a v1.1 é a da entrada automática por moderação). Subiu: os registros antigos deixam de valer até serem refeitos. */
export const POLITICA_CANAIS_VERSAO = '1.1';
export const MAX_CANAIS_REGISTRADOS = 20;
/** Validade do código de prova da propriedade do canal e intervalo mínimo entre duas tentativas automáticas no mesmo canal. */
export const PROVA_VALIDADE_MS = 7 * 86_400_000;
export const PROVA_INTERVALO_AUTO_MS = 30 * 60_000;
const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
/** `yui-` + 10 caracteres aleatórios (50 bits) do alfabeto sem ambíguos: o código que o responsável põe na descrição do canal. */
function novoCodigoDeProva() {
  const bytes = crypto.randomBytes(10);
  let s = '';
  for (let i = 0; i < 10; i++) s += ALFABETO[bytes[i] & 31];
  return `yui-${s}`;
}
/** Os códigos de prova que aparecem num texto (minúsculas; no máximo 20, para um texto enorme não custar caro). */
const codigosNoTexto = (texto) => [...String(texto ?? '').toLowerCase().matchAll(/yui-[a-km-np-z2-9]{10}/g)].slice(0, 20).map((m) => m[0]);
/** Quanto tempo vale a confirmação "confirmo o canal <código>" depois que o servidor mostra o canal achado pelo nome. */
export const CONFIRMACAO_NOME_VALIDADE_MS = 10 * 60_000;
const VERSAO = 1;
const MAX_BYTES = 256 * 1024;
const ALFABETO = 'abcdefghijkmnpqrstuvwxyz23456789'; // sem l, o, 0 e 1
const RE_RESPONSAVEL = /^[\p{L}\p{N} ._'-]{2,40}$/u;
export const STATUS_MODERACAO = Object.freeze(['sim', 'nao', 'desconhecido']);

/** aplicarMudancas que nunca lança (um corpo da API com tipo errado vira perfil inválido, não erro). */
const aplicar = (base, mudancas) => { try { return aplicarMudancas(base, mudancas); } catch { return null; } };

export const arquivoDosCanais = (env = process.env) => path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), NOME_CANAIS);

/** `amigo-` + 16 caracteres aleatórios (80 bits). */
export function novoCodigoDeCanal() {
  const bytes = crypto.randomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) s += ALFABETO[bytes[i] & 31];
  return `amigo-${s}`;
}

/** O ID de canal mostrado em conversa: só começo e fim (o dono sabe qual é; a mensagem não vira lista de IDs). */
/** O código curto da confirmação pelo nome (5 caracteres aleatórios do mesmo alfabeto sem ambíguos). */
function novoCodigoCurto() {
  const bytes = crypto.randomBytes(5);
  let s = '';
  for (let i = 0; i < 5; i++) s += ALFABETO[bytes[i] & 31];
  return s;
}

export const canalAbreviado = (canalId) => (RE_CANAL_ID.test(String(canalId)) ? `${canalId.slice(0, 6)}…${canalId.slice(-4)}` : 'canal inválido');

export const TEXTOS_CANAIS = Object.freeze({
  'nao-e-o-dono': 'Só o dono da Yui pode fazer isso.',
  desligado: 'A entrada automática na live dos amigos está desligada (YUI_LIVE_ENTRADA_AUTO): não registro canais novos agora. Listar, mostrar, revogar e apagar continuam valendo.',
  'formato-invalido': 'Não entendi. Use: "registra o canal da live <ID do canal (UC...) ou link youtube.com/channel/...> responsavel <nome curto> politica 1.1 autorizacao sim", "lista os canais da live", "mostra o canal da live <código>", "revoga o canal da live <código>" ou "apaga o canal da live <código> confirmo".',
  'perfil-invalido': 'Não entendi o perfil. Só vale a lista: "puxar assunto (desligado, pouco ou padrao); so responder quando me chamam (sim ou nao); evitar (politica, religiao, spoilers, outros jogos ou nada)". Separe os itens com ponto e vírgula.',
  'sem-confirmacao': 'NÃO registrei: falta a confirmação de que o responsável pelo canal autorizou ("autorizacao sim"). Sem ela eu não registro.',
  'politica-desatualizada': `NÃO registrei: a política aceita precisa ser a versão ${POLITICA_CANAIS_VERSAO} (a vigente). Confira com o responsável e escreva "politica ${POLITICA_CANAIS_VERSAO}".`,
  'canal-invalido': 'Esse canal não é um ID de canal do YouTube (UC...) nem um link youtube.com/channel/...',
  'responsavel-invalido': 'O responsável precisa ser um nome curto (2 a 40 letras, números, espaço ou . _ \' -).',
  'sem-provedor': 'NÃO registrei: o provedor de IA da live dos amigos não está configurado (YUI_LIVE_AMIGOS_PROVEDOR). O aceite precisa dizer para quem o chat vai.',
  'sem-pendente': 'Não há nenhum canal esperando confirmação (ou o prazo de 10 minutos passou). Peça de novo o registro pelo nome do canal.',
  'confirmacao-errada': 'O código não confere com o canal que mostrei. Cancelei esse pedido: peça de novo o registro pelo nome do canal e repita o código que eu mostrar.',
  'sem-leitura': 'Não consigo ler a descrição de canais no YouTube agora (a leitura não está ligada). Nada foi verificado.',
  'leitura-falhou': 'Não consegui ler a descrição do canal no YouTube agora (sem resposta, sem chave ou erro). Nada foi verificado: tente de novo daqui a pouco.',
  'canal-inexistente': 'O YouTube diz que esse canal não existe. Nada foi verificado.',
  'outro-canal': 'O YouTube respondeu com OUTRO canal (o ID não é o registrado). Nada foi verificado.',
  'codigo-nao-encontrado': 'NÃO verifiquei: não achei na descrição do canal o código de prova deste registro (ou é o código de outro canal). Confira se o responsável salvou a descrição e se o código está certo.',
  'codigo-vencido': 'NÃO verifiquei: o código de prova venceu (vale 7 dias). Peça um novo: "gera novo código para o canal <código>".',
  'sem-codigo': 'Este canal não tem um código de prova aberto (registro antigo, código já usado ou ainda não gerado). Peça um novo: "gera novo código para o canal <código>".',
  'revogado-sem-prova': 'Esse canal está REVOGADO e não volta sozinho. Para reativar, registre de novo: sai um código novo e o responsável precisa prová-lo na descrição do canal.',
  'ja-verificado': 'Esse canal já está verificado.',
  'ja-registrado': 'Esse canal já está registrado e ativo. Para trocar o responsável (troca de dono do canal), revogue e registre de novo.',
  limite: `Já há ${MAX_CANAIS_REGISTRADOS} canais ativos: o limite. Revogue ou apague algum antes.`,
  'nao-encontrado': 'Não achei esse canal no registro.',
  indisponivel: 'O registro de canais está ilegível ou indisponível agora: nenhum canal vale até isso ser resolvido.',
  'apagar-sem-confirmo': 'Apagar tira o registro, a linha do orçamento e o canal do avisador, e não dá para desfazer. Para confirmar, repita a frase terminando com "confirmo".',
  'acao-desconhecida': 'Não entendi o pedido.',
});

/**
 * @param {{ env?: object, arquivo?: string, gravar?: (file: string, data: object) => void, agora?: () => number, auditFn?: Function,
 *   ehDono?: (id: string) => boolean, orcamento?: { apagarCodigo?: Function } | null, aoMudar?: () => void, logger?: object }} [o]
 */
export function criarRegistroDeCanais({
  env = process.env, arquivo = arquivoDosCanais(env), gravar = writeJsonAtomic, agora = Date.now, auditFn = auditPadrao,
  ehDono = () => false, orcamento = null, aoMudar = () => {}, logger = console, lerDescricaoDoCanal = null, avisarDono = null,
} = {}) {
  if (String(env?.YUI_DB_OWNER_ROLE ?? '').trim().toLowerCase() === 'bot') {
    const err = new Error('O registro de canais da live é do cérebro: o bot não abre este arquivo.');
    err.code = 'PAPEL_ERRADO';
    throw err;
  }
  const audit = auditFn;
  const orfaos = (() => {
    let n = 0;
    try {
      const base = path.basename(arquivo);
      for (const nome of fs.readdirSync(path.dirname(arquivo))) if (nome.startsWith(`${base}.`) && nome.endsWith('.tmp')) { try { fs.rmSync(path.join(path.dirname(arquivo), nome), { force: true }); n++; } catch { /* */ } }
    } catch { /* sem pasta, sem órfão */ }
    return n;
  })();
  const pausar = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* */ } };
  const ilegivel = () => Object.assign(new Error('registro de canais ilegível'), { code: 'ILEGIVEL' });

  const canalValido = (c) => c && typeof c === 'object' && RE_CODIGO.test(String(c.codigo)) && RE_CANAL_ID.test(String(c.canalId)) && typeof c.responsavel === 'string'
    && typeof c.politicaVersao === 'string' && typeof c.registradoEm === 'string' && typeof c.autorizacaoConfirmada === 'boolean' && ['ativo', 'revogado'].includes(c.estado)
    && c.moderacao && STATUS_MODERACAO.includes(c.moderacao.status) && perfilValido(c.perfil);

  /** Lê o arquivo. Ausente = []. Ilegível lança { code: 'ILEGIVEL' }. */
  function ler() {
    for (let tentativa = 1; ; tentativa++) {
      let texto;
      try {
        const st = fs.statSync(arquivo);
        if (st.size > MAX_BYTES) throw ilegivel();
        texto = fs.readFileSync(arquivo, 'utf8');
      } catch (err) {
        if (err?.code === 'ENOENT') return [];
        if (err?.code === 'ILEGIVEL') throw err;
        if (['EBUSY', 'EPERM', 'EACCES'].includes(err?.code) && tentativa < 4) { pausar(30 * tentativa); continue; }
        throw ilegivel();
      }
      let d;
      try { d = JSON.parse(texto); } catch { throw ilegivel(); }
      if (!d || d.versao !== VERSAO || !Array.isArray(d.canais) || !d.canais.every(canalValido)) throw ilegivel();
      return d.canais.map((c) => ({ ...c, moderacao: { ...c.moderacao }, perfil: { ...c.perfil, evitar: [...c.perfil.evitar] } }));
    }
  }
  const salvar = (lista) => gravar(arquivo, { versao: VERSAO, canais: lista });

  // A auditoria leva só o CÓDIGO (nunca o ID do canal, o nome do responsável nem o ID de quem pediu).
  const registrar = (evento, origem, campos) => {
    const ctx = { role: ROLES.OWNER, platform: origem === 'dm' ? 'discord' : 'api', channelKind: 'dm' };
    try {
      switch (evento) { // literais: o dicionário do painel (auditoriaLogic.ts) enxerga cada nome pelo prefixo live_amigos.
        case 'live_amigos.canal_registrar': audit('live_amigos.canal_registrar', ctx, campos); break;
        case 'live_amigos.canal_listar': audit('live_amigos.canal_listar', ctx, campos); break;
        case 'live_amigos.canal_mostrar': audit('live_amigos.canal_mostrar', ctx, campos); break;
        case 'live_amigos.canal_revogar': audit('live_amigos.canal_revogar', ctx, campos); break;
        case 'live_amigos.canal_apagar': audit('live_amigos.canal_apagar', ctx, campos); break;
        case 'live_amigos.canal_perfil': audit('live_amigos.canal_perfil', ctx, campos); break;
        case 'live_amigos.canal_verificar': audit('live_amigos.canal_verificar', ctx, campos); break;
        case 'live_amigos.canal_moderacao': audit('live_amigos.canal_moderacao', ctx, campos); break;
        default: audit('live_amigos.canal_negado', ctx, campos);
      }
    } catch { /* a auditoria nunca derruba a operação */ }
  };
  const negar = (acao, origem, motivo, extra = {}) => {
    registrar('live_amigos.canal_negado', origem, { acao, resultado: 'negado', motivo, ...extra });
    return { ok: false, motivo, texto: TEXTOS_CANAIS[motivo] ?? TEXTOS_CANAIS['acao-desconhecida'] };
  };
  const notificar = () => { try { aoMudar(); } catch { /* quem escuta nunca derruba a operação */ } };

  /** O canal vale para o avisador e para a verificação AGORA? (ativo, com a confirmação e com a política vigente) */
  const norm = (p) => String(p ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const provedorAgora = () => { try { const p = provedorConfigurado(env); return p ? norm(p) : null; } catch { return null; } };
  const aceiteMs = (c) => (Number.isFinite(c.aceitoEm) ? c.aceitoEm : null);
  /** Por que o canal NÃO vale agora (null = vale). Falha fechada: registro antigo (sem aceitoEm ou provedor), vencido, de outro provedor ou com data no futuro não valem. */
  const motivoDeNaoValer = (c) => {
    if (c.estado !== 'ativo') return 'revogado';
    if (c.prova?.estado !== 'verificada') return 'pendente'; // sem a prova do dono do canal nada entra (inclui o registro antigo, sem o campo)
    if (c.autorizacaoConfirmada !== true) return 'sem-confirmacao';
    if (c.politicaVersao !== POLITICA_CANAIS_VERSAO) return 'politica-desatualizada';
    const t = aceiteMs(c);
    if (t === null || typeof c.provedor !== 'string' || !norm(c.provedor)) return 'sem-aceite';
    if (agora() - t > CONSENTIMENTO_VALIDADE_MS) return 'vencido';
    if (t - agora() > 60_000) return 'sem-aceite'; // aceite "do futuro": relógio estranho, não vale
    const atual = provedorAgora();
    if (!atual) return 'sem-provedor';
    if (norm(c.provedor) !== atual) return 'provedor-diferente';
    return null;
  };
  const vale = (c) => motivoDeNaoValer(c) === null;
  const acharPor = (lista, alvo) => lista.find((c) => (alvo?.codigo ? c.codigo === alvo.codigo : alvo?.canalId ? c.canalId === alvo.canalId : false)) ?? null;
  const publico = (c) => ({
    codigo: c.codigo, canal: canalAbreviado(c.canalId), responsavel: c.responsavel, politicaVersao: c.politicaVersao, registradoEm: c.registradoEm, autorizacaoConfirmada: c.autorizacaoConfirmada,
    moderacao: { ...c.moderacao }, perfil: { ...c.perfil, evitar: [...c.perfil.evitar] }, estado: c.estado, vale: vale(c), ...(c.revogadoEm ? { revogadoEm: c.revogadoEm } : {}),
    // Por que não vale (sem dado pessoal; o nome do provedor não sai daqui): para o painel e a DM explicarem.
    situacao: c.estado === 'revogado' ? 'revogado' : c.prova?.estado === 'verificada' ? 'verificado' : 'pendente',
    ...(c.prova?.estado === 'pendente' && c.prova.hash && Number.isFinite(c.prova.venceEm) ? { provaVenceEm: new Date(c.prova.venceEm).toISOString(), provaVencida: agora() > c.prova.venceEm } : {}),
    motivoNaoVale: motivoDeNaoValer(c), vencido: motivoDeNaoValer(c) === 'vencido', provedorDiferente: motivoDeNaoValer(c) === 'provedor-diferente',
    ...(aceiteMs(c) !== null ? { aceitoEm: new Date(aceiteMs(c)).toISOString(), venceEm: new Date(aceiteMs(c) + CONSENTIMENTO_VALIDADE_MS).toISOString() } : {}),
  });
  /** Frase curta que explica ao dono por que o canal ativo não vale. */
  const explicacao = (m) => ({
    pendente: 'pendente: falta a prova do dono do canal (código na descrição)', 'politica-desatualizada': 'política desatualizada', 'sem-aceite': 'aceite antigo, sem data ou provedor: registre de novo', vencido: 'aceite vencido (mais de 365 dias): registre de novo',
    'provedor-diferente': 'o provedor de IA mudou: registre de novo', 'sem-provedor': 'provedor de IA não configurado', 'sem-confirmacao': 'sem confirmação',
  })[m] ?? 'não vale';
  const ultimaTentativa = new Map(); // codigo do canal -> ms da última tentativa automática de prova (só memória)
  const pendentes = new Map(); // userId -> { canalId, dados, codigo, expira }: a confirmação do registro pelo NOME do monitor (só em memória; reiniciar cancela)

  const api = {
    arquivo,
    orfaosApagados: orfaos,
    politicaVigente: POLITICA_CANAIS_VERSAO,

    /** Registra um canal. Recusa sem confirmação da autorização, com política que não é a vigente, canal repetido, perfil fora da lista ou acima do limite. */
    registrar({ canalId, responsavel, politicaVersao, autorizacao, perfil = null, origem = 'dm' } = {}) {
      const nome = String(responsavel ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
      if (!RE_CANAL_ID.test(String(canalId ?? ''))) return negar('registrar', origem, 'canal-invalido');
      if (!RE_RESPONSAVEL.test(nome)) return negar('registrar', origem, 'responsavel-invalido');
      if (autorizacao !== true) return negar('registrar', origem, 'sem-confirmacao');
      if (String(politicaVersao ?? '') !== POLITICA_CANAIS_VERSAO) return negar('registrar', origem, 'politica-desatualizada');
      let lista;
      try { lista = ler(); } catch { return negar('registrar', origem, 'indisponivel'); }
      const provedor = provedorAgora();
      if (!provedor) return negar('registrar', origem, 'sem-provedor');
      const existente = lista.find((c) => c.canalId === canalId);
      // Registrar de novo RENOVA o aceite de um canal ativo que deixou de valer (vencido, provedor trocado, registro antigo, política velha) do MESMO responsável; outro responsável = revogar e registrar.
      const renovavel = existente?.estado === 'ativo' && !vale(existente) && norm(existente.responsavel) === norm(nome);
      if (existente?.estado === 'ativo' && !renovavel) return negar('registrar', origem, 'ja-registrado');
      if (!renovavel && lista.filter((c) => c.estado === 'ativo').length >= MAX_CANAIS_REGISTRADOS) return negar('registrar', origem, 'limite');
      const perfilFinal = perfil ? aplicar(PERFIL_PADRAO, perfil) : { ...PERFIL_PADRAO, evitar: [] };
      if (!perfilFinal) return negar('registrar', origem, 'perfil-invalido');
      // A prova: canal novo (ou refeito depois de revogar) sempre ganha código novo; a renovação do aceite só gera outro se o canal ainda não foi verificado.
      const manterProva = renovavel && existente.prova?.estado === 'verificada';
      const codigoDeProva = manterProva ? null : novoCodigoDeProva();
      let codigo = renovavel ? existente.codigo : novoCodigoDeCanal();
      while (!renovavel && lista.some((c) => c.codigo === codigo)) codigo = novoCodigoDeCanal();
      const novo = {
        codigo, canalId, responsavel: nome, politicaVersao: POLITICA_CANAIS_VERSAO, registradoEm: new Date(agora()).toISOString(), autorizacaoConfirmada: true,
        aceitoEm: agora(), provedor,
        prova: manterProva ? { ...existente.prova } : { estado: 'pendente', hash: sha256(codigoDeProva), venceEm: agora() + PROVA_VALIDADE_MS },
        moderacao: renovavel ? { ...existente.moderacao } : { status: 'desconhecido', em: null }, perfil: renovavel && !perfil ? existente.perfil : perfilFinal, estado: 'ativo',
      };
      // Troca de dono: o registro revogado do mesmo canal sai do arquivo e a linha dele sai do orçamento (nada do dono anterior fica).
      const resto = lista.filter((c) => c !== existente);
      try { salvar([...resto, novo]); } catch { return negar('registrar', origem, 'indisponivel'); }
      if (existente && !renovavel) { try { orcamento?.apagarCodigo?.(existente.codigo); } catch { /* o orçamento tenta de novo na exclusão */ } }
      registrar('live_amigos.canal_registrar', origem, { resultado: 'permitido', canal: codigo, politica: POLITICA_CANAIS_VERSAO, ...(renovavel ? { renovado: true } : existente ? { trocaDeDono: true } : {}), ...(codigoDeProva ? { prova: 'pendente' } : {}) });
      notificar();
      const base = `${renovavel ? 'Renovei o aceite do canal' : 'Registrei o canal'} ${canalAbreviado(canalId)} (responsável: ${nome}) com o código ${codigo}. Política ${POLITICA_CANAIS_VERSAO} aceita e autorização confirmada, válida por 365 dias e enquanto o provedor de IA não mudar.`;
      if (manterProva) return { ok: true, canal: publico(novo), texto: `${base} O canal já estava verificado. A moderação só é conferida quando uma live desse canal começar (YUI_LIVE_ENTRADA_AUTO).` };
      return { ok: true, canal: publico(novo), codigoDeProva, texto: `${base} Ele está PENDENTE e não entra em nenhuma live até o responsável provar que o canal é dele. Mande ao responsável: coloque exatamente "${codigoDeProva}" na descrição do seu canal no YouTube (Personalizar canal, Informações) e salve. Depois diga aqui: confere o canal ${codigo}. O código vale 7 dias, é de uso único e eu só o mostro agora (guardo apenas o resumo dele).` };
    },

    /**
     * A PROVA de propriedade: lê a descrição do canal (função injetada, YouTube channels.list) e verifica o código. Nunca lança.
     * `automatico`: tentativa da retomada (não audita cada recusa, para não encher o log a cada 30 min).
     */
    async conferir(alvo, { origem = 'dm', automatico = false } = {}) {
      const falha = (motivo, extra = {}) => (automatico ? { ok: false, motivo, texto: TEXTOS_CANAIS[motivo] ?? '' } : negar('conferir', origem, motivo, extra));
      try {
        let lista;
        try { lista = ler(); } catch { return falha('indisponivel'); }
        const c = acharPor(lista, alvo);
        if (!c) return falha('nao-encontrado');
        if (c.estado === 'revogado') return falha('revogado-sem-prova', { canal: c.codigo });
        if (c.prova?.estado === 'verificada') return { ok: true, ja: true, canal: publico(c), texto: TEXTOS_CANAIS['ja-verificado'] };
        const p = c.prova;
        if (p?.estado !== 'pendente' || typeof p.hash !== 'string' || !p.hash) return falha('sem-codigo', { canal: c.codigo });
        if (!(agora() <= p.venceEm)) return falha('codigo-vencido', { canal: c.codigo });
        if (typeof lerDescricaoDoCanal !== 'function') return falha('sem-leitura', { canal: c.codigo });
        let r = null;
        try { r = await lerDescricaoDoCanal({ canalId: c.canalId }); } catch { r = null; }
        if (!r || r.ok !== true) return falha('leitura-falhou', { canal: c.codigo });
        if (r.existe !== true) return falha('canal-inexistente', { canal: c.codigo });
        if (r.canalId !== c.canalId) return falha('outro-canal', { canal: c.codigo }); // compara o ID imutável devolvido, nunca o nome
        if (!codigosNoTexto(r.descricao).some((x) => sha256(x) === p.hash)) return falha('codigo-nao-encontrado', { canal: c.codigo });
        // Depois da espera pela rede o arquivo pode ter mudado (revogado, apagado, outro código): relê e confere de novo antes de gravar.
        let lista2;
        try { lista2 = ler(); } catch { return falha('indisponivel'); }
        const c2 = lista2.find((x) => x.codigo === c.codigo);
        if (!c2 || c2.estado !== 'ativo' || c2.prova?.estado !== 'pendente' || c2.prova.hash !== p.hash || !(agora() <= c2.prova.venceEm)) return falha('sem-codigo', { canal: c.codigo });
        c2.prova = { estado: 'verificada', verificadaEm: new Date(agora()).toISOString() }; // o hash some: código de uso único
        try { salvar(lista2); } catch { return falha('indisponivel'); }
        registrar('live_amigos.canal_verificar', origem, { resultado: 'permitido', canal: c2.codigo, ...(automatico ? { automatico: true } : {}) });
        notificar();
        const pub = publico(c2);
        return { ok: true, canal: pub, texto: `Canal ${c2.codigo} VERIFICADO: o código estava na descrição do canal ${canalAbreviado(c2.canalId)}. ${pub.vale ? 'Ele já vale para a entrada automática (a moderação ainda é conferida a cada live).' : `Mas ainda não vale: ${explicacao(pub.motivoNaoVale)}.`} Pode tirar o código da descrição: a prova já foi registrada.` };
      } catch { return falha('indisponivel'); }
    },
    /** Novo código de prova para um canal pendente (ou antigo, sem prova): o anterior deixa de valer. Revogado não passa por aqui: registrar de novo. */
    novoCodigoDeProva(alvo, { origem = 'dm' } = {}) {
      let lista;
      try { lista = ler(); } catch { return negar('prova_nova', origem, 'indisponivel'); }
      const c = acharPor(lista, alvo);
      if (!c) return negar('prova_nova', origem, 'nao-encontrado');
      if (c.estado === 'revogado') return negar('prova_nova', origem, 'revogado-sem-prova', { canal: c.codigo });
      if (c.prova?.estado === 'verificada') return negar('prova_nova', origem, 'ja-verificado', { canal: c.codigo });
      const codigoDeProva = novoCodigoDeProva();
      c.prova = { estado: 'pendente', hash: sha256(codigoDeProva), venceEm: agora() + PROVA_VALIDADE_MS };
      try { salvar(lista); } catch { return negar('prova_nova', origem, 'indisponivel'); }
      registrar('live_amigos.canal_registrar', origem, { resultado: 'permitido', canal: c.codigo, prova: 'novo-codigo' });
      notificar();
      return { ok: true, canal: publico(c), codigoDeProva, texto: `Novo código para o canal ${c.codigo} (o anterior não vale mais). Mande ao responsável: coloque exatamente "${codigoDeProva}" na descrição do canal no YouTube e salve. Depois diga: confere o canal ${c.codigo}. Vale 7 dias, uso único, e eu só o mostro agora.` };
    },
    /** A retomada (a cada 10 min) tenta provar sozinha os pendentes: no máximo 1 vez a cada 30 min por canal e 5 canais por rodada. Nunca lança. @returns {Promise<number>} quantos foram verificados */
    async conferirPendentes() {
      let n = 0;
      try {
        if (typeof lerDescricaoDoCanal !== 'function' || modoDaEntradaAuto(env) === 'off') return 0;
        const alvos = ler().filter((c) => c.estado === 'ativo' && c.prova?.estado === 'pendente' && c.prova.hash && agora() <= c.prova.venceEm && agora() - (ultimaTentativa.get(c.codigo) ?? -Infinity) >= PROVA_INTERVALO_AUTO_MS).slice(0, 5);
        for (const c of alvos) {
          ultimaTentativa.set(c.codigo, agora());
          const r = await api.conferir({ codigo: c.codigo }, { origem: 'sistema', automatico: true });
          if (r.ok === true && !r.ja) {
            n++;
            try { await avisarDono?.(`O canal ${c.codigo} (${canalAbreviado(c.canalId)}) foi VERIFICADO sozinho: o código estava na descrição. ${r.canal?.vale ? 'Já vale para a entrada automática.' : `Ainda não vale: ${explicacao(r.canal?.motivoNaoVale)}.`}`, `canal-verificado-${c.codigo}`); } catch { /* o aviso nunca derruba a retomada */ }
          }
        }
      } catch { /* sem registro legível, sem tentativa */ }
      return n;
    },

    /** Os canais (visão pública: sem o ID inteiro). Ilegível lança. */
    listar({ origem = 'dm', auditar = true } = {}) {
      const lista = ler();
      if (auditar) registrar('live_amigos.canal_listar', origem, { resultado: 'permitido', quantidade: lista.length });
      return lista.map(publico);
    },
    mostrar(alvo, { origem = 'dm' } = {}) {
      let lista;
      try { lista = ler(); } catch { return negar('mostrar', origem, 'indisponivel'); }
      const c = acharPor(lista, alvo);
      if (!c) return negar('mostrar', origem, 'nao-encontrado');
      registrar('live_amigos.canal_mostrar', origem, { resultado: 'permitido', canal: c.codigo });
      return { ok: true, canal: publico(c) };
    },
    /** Revoga (para de valer na hora; a linha fica para a auditoria do dono ver). Já revogado: ok, igual. */
    revogar(alvo, { origem = 'dm' } = {}) {
      let lista;
      try { lista = ler(); } catch { return negar('revogar', origem, 'indisponivel'); }
      const c = acharPor(lista, alvo);
      if (!c) return negar('revogar', origem, 'nao-encontrado');
      if (c.estado !== 'revogado') {
        c.estado = 'revogado';
        c.revogadoEm = new Date(agora()).toISOString();
        try { salvar(lista); } catch { return negar('revogar', origem, 'indisponivel'); }
      }
      registrar('live_amigos.canal_revogar', origem, { resultado: 'permitido', canal: c.codigo });
      notificar();
      return { ok: true, canal: publico(c), texto: `Revoguei o canal ${c.codigo}. A Yui sai de qualquer verificação dele agora e ele não volta a valer sozinho. Para um novo responsável, registre de novo.` };
    },
    /** Apaga o registro, a linha do orçamento e o canal do avisador, e confere que nada sobrou. */
    apagar(alvo, { origem = 'dm' } = {}) {
      let lista;
      try { lista = ler(); } catch { return negar('apagar', origem, 'indisponivel'); }
      const c = acharPor(lista, alvo);
      if (!c) return negar('apagar', origem, 'nao-encontrado');
      try { salvar(lista.filter((x) => x !== c)); } catch { return negar('apagar', origem, 'indisponivel'); }
      let orcamentoOk = true;
      try { if (orcamento?.apagarCodigo) orcamentoOk = orcamento.apagarCodigo(c.codigo) !== false; } catch { orcamentoOk = false; }
      notificar();
      const resto = api.varrer({ codigo: c.codigo, canalId: c.canalId });
      const ok = orcamentoOk && resto.length === 0;
      registrar('live_amigos.canal_apagar', origem, { resultado: ok ? 'permitido' : 'incompleto', canal: c.codigo, ...(resto.length ? { resto } : {}) });
      return ok
        ? { ok: true, texto: `Apaguei o canal ${c.codigo}: registro, linha do orçamento e canal do avisador. Conferi os arquivos e nada sobrou.` }
        : { ok: false, motivo: 'incompleto', texto: `Apaguei o registro do canal ${c.codigo}, mas ainda resta algo em: ${[...resto, ...(orcamentoOk ? [] : ['orcamento'])].join(', ')}. Tente de novo.` };
    },
    /** Muda o perfil do canal (lista fechada; nenhuma preferência desliga avisos, filtros, orçamento ou privacidade). */
    mudarPerfil(alvo, mudancas, { origem = 'dm' } = {}) {
      let lista;
      try { lista = ler(); } catch { return negar('perfil', origem, 'indisponivel'); }
      const c = acharPor(lista, alvo);
      if (!c) return negar('perfil', origem, 'nao-encontrado');
      const novo = aplicar(c.perfil, mudancas);
      if (!novo) return negar('perfil', origem, 'perfil-invalido', { canal: c.codigo });
      c.perfil = novo;
      try { salvar(lista); } catch { return negar('perfil', origem, 'indisponivel'); }
      registrar('live_amigos.canal_perfil', origem, { resultado: 'permitido', canal: c.codigo });
      notificar();
      return { ok: true, canal: publico(c), texto: `Perfil do canal ${c.codigo} atualizado:\n${resumoDoPerfil(c.perfil)}\nValem a partir da próxima live. Nenhuma preferência desliga avisos, filtros, orçamento ou privacidade.` };
    },
    /** O verificador anota o último status de moderação (sem texto, sem ID de autor). `sim`, `nao` ou `desconhecido`. Nunca lança. @returns {boolean} */
    marcarModeracao(codigo, status, { origem = 'sistema' } = {}) {
      try {
        if (!STATUS_MODERACAO.includes(status)) return false;
        const lista = ler();
        const c = lista.find((x) => x.codigo === codigo);
        if (!c) return false;
        const antes = c.moderacao.status;
        c.moderacao = { status, em: new Date(agora()).toISOString() };
        salvar(lista);
        registrar('live_amigos.canal_moderacao', origem, { resultado: 'permitido', canal: codigo, status, ...(antes !== status ? { antes } : {}) });
        return true;
      } catch { return false; }
    },
    /** Os IDs dos canais que o avisador deve checar: ativos, com a confirmação e com a política vigente. Ilegível ou qualquer dúvida = lista vazia (falha fechada). */
    canaisParaOAvisador() {
      try { return ler().filter(vale).map((c) => c.canalId); } catch { return []; }
    },
    /** O registro (completo, para quem verifica) de um canal que vale agora, por ID de canal ou por código. null se não vale ou se o arquivo está ilegível. */
    valido(alvo) {
      try { const c = acharPor(ler(), typeof alvo === 'string' ? (RE_CODIGO.test(alvo) ? { codigo: alvo } : { canalId: alvo }) : alvo); return c && vale(c) ? { ...c } : null; } catch { return null; }
    },
    /** Onde ainda resta algo de um canal apagado (código ou ID): no texto cru do arquivo do registro, nos temporários e no orçamento. @returns {string[]} */
    varrer({ codigo, canalId }) {
      const chaves = [codigo, canalId].filter(Boolean);
      const tem = (txt) => chaves.some((k) => txt.includes(k));
      const lerTexto = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch (err) { if (err?.code === 'ENOENT') return ''; throw err; } };
      const resto = [];
      try { if (tem(lerTexto(arquivo))) resto.push('registro'); } catch { resto.push('registro-ilegivel'); }
      const orc = path.join(path.dirname(arquivo), 'orcamento-live.json');
      try { if (tem(lerTexto(orc))) resto.push('orcamento'); } catch { resto.push('orcamento-ilegivel'); }
      for (const f of [arquivo, orc]) {
        try { for (const nome of fs.readdirSync(path.dirname(f))) if (nome.startsWith(`${path.basename(f)}.`) && nome.endsWith('.tmp') && tem(lerTexto(path.join(path.dirname(f), nome)))) resto.push('temporario'); } catch { /* sem pasta */ }
      }
      return resto;
    },

    /**
     * As frases do dono (DM e app). Só o dono; registrar também pede YUI_LIVE_AMIGOS=true (as outras, que só tiram ou mostram, valem sempre, como o revogar da etapa 1).
     * Devolve { texto } ou null quando o texto não é uma frase deste registro. `sair`/`sairTodas` são entregues ao verificador por `aoSair`.
     */
    comando({ userId, texto, origem = 'dm', aoSair = null, canalIdResolvido = null, nomeAchado = null } = {}) {
      const frase = reconhecerFraseDeCanal(texto);
      if (!frase) return null;
      const uid = String(userId ?? '');
      if (!ehDono(uid)) return negar(frase.acao, origem, 'nao-e-o-dono');
      if (frase.acao === 'canal_confirmar') {
        const p = pendentes.get(uid);
        pendentes.delete(uid); // uma vez só: confirmou, errou ou venceu, o pedido some
        if (!p || p.expira < agora()) return negar('registrar', origem, 'sem-pendente');
        if (modoDaEntradaAuto(env) === 'off') return negar('registrar', origem, 'desligado');
        if (frase.codigoCurto !== p.codigoCurto) return negar('registrar', origem, 'confirmacao-errada');
        const r = api.registrar({ canalId: p.canalId, ...p.dados, origem });
        return { texto: r.texto };
      }
      if (frase.formatoInvalido) return { texto: frase.perfilInvalido ? TEXTOS_CANAIS['perfil-invalido'] : TEXTOS_CANAIS['formato-invalido'] };
      const alvo = frase.codigo ? { codigo: frase.codigo } : frase.canalId ? { canalId: frase.canalId } : null;
      if (frase.acao === 'canal_registrar' || frase.acao === 'canal_autorizar') {
        // Registrar vale com YUI_LIVE_ENTRADA_AUTO em observar/ligado (não depende mais de YUI_LIVE_AMIGOS, que é o vínculo pelo Discord). Nada liga sozinho: o registro só vale com a chave.
        if (modoDaEntradaAuto(env) === 'off') return negar('registrar', origem, 'desligado');
        const canalId = frase.canalId ?? (frase.nomeDoCanal ? canalIdResolvido : null);
        if (!canalId) return { texto: 'Não achei esse canal na lista do monitor de YouTube. Use o ID do canal (UC...).' };
        if (!frase.semConfirmacoes && !frase.canalId && frase.nomeDoCanal) {
          // Pelo NOME: nada é gravado agora. Antes de pedir a confirmação, a frase já precisa estar completa e válida (senão a recusa sai agora, como antes).
          if (!provedorAgora()) return negar('registrar', origem, 'sem-provedor');
          if (frase.autorizacao !== true) return negar('registrar', origem, 'sem-confirmacao');
          if (String(frase.politicaVersao ?? '') !== POLITICA_CANAIS_VERSAO) return negar('registrar', origem, 'politica-desatualizada');
          const codigoCurto = novoCodigoCurto();
          pendentes.set(uid, { canalId, dados: { responsavel: frase.responsavel, politicaVersao: frase.politicaVersao, autorizacao: frase.autorizacao, perfil: frase.mudancas }, codigoCurto, expira: agora() + CONFIRMACAO_NOME_VALIDADE_MS });
          registrar('live_amigos.canal_registrar', origem, { resultado: 'pendente', canal: canalAbreviado(canalId) });
          return { texto: `Achei no monitor o canal "${nomeAchado ?? frase.nomeDoCanal}" (${canalAbreviado(canalId)}). NÃO registrei ainda. Se é esse mesmo, responda em até 10 minutos: confirmo o canal ${codigoCurto}` };
        }
        if (frase.semConfirmacoes) {
          return { texto: `Achei o canal ${canalAbreviado(canalId)} no monitor. Para registrar, preciso das confirmações. Repita assim, só dizendo "sim" se o responsável autorizou: registra o canal da live ${frase.nomeDoCanal} responsavel <nome curto> politica ${POLITICA_CANAIS_VERSAO} autorizacao sim` };
        }
        const r = api.registrar({ canalId,responsavel: frase.responsavel, politicaVersao: frase.politicaVersao, autorizacao: frase.autorizacao, perfil: frase.mudancas, origem });
        return { texto: r.texto };
      }
      if (frase.acao === 'canal_conferir') return api.conferir(alvo, { origem }).then((r) => ({ texto: r.texto }));
      if (frase.acao === 'canal_prova_nova') return { texto: api.novoCodigoDeProva(alvo, { origem }).texto };
      if (frase.acao === 'canal_listar') {
        let lista;
        try { lista = api.listar({ origem }); } catch { return negar('listar', origem, 'indisponivel'); }
        if (!lista.length) return { texto: 'Nenhum canal registrado na live.' };
        const linhas = lista.map((c) => `• ${c.codigo}: canal ${c.canal}, ${c.responsavel}, ${c.estado === 'revogado' ? 'REVOGADO' : c.situacao === 'pendente' ? `PENDENTE (${c.provaVenceEm ? (c.provaVencida ? 'código vencido: gere um novo' : `código vale até ${c.provaVenceEm.slice(0, 10)}`) : 'sem código: gere um novo'})` : c.vale ? 'verificado e valendo' : `verificado, mas sem valer (${explicacao(c.motivoNaoVale)})`}, moderação: ${c.moderacao.status}${c.moderacao.em ? ` (${c.moderacao.em.slice(0, 16).replace('T', ' ')} UTC)` : ''}`);
        return { texto: `Canais da live (${lista.length}):\n${linhas.join('\n')}` };
      }
      if (frase.acao === 'canal_mostrar') {
        const r = api.mostrar(alvo, { origem });
        if (!r.ok) return { texto: r.texto };
        const c = r.canal;
        return { texto: `Canal ${c.codigo} (${c.canal})\n• Responsável: ${c.responsavel}\n• Política aceita: ${c.politicaVersao} em ${c.registradoEm.slice(0, 10)}; autorização confirmada: ${c.autorizacaoConfirmada ? 'sim' : 'não'}\n• Estado: ${c.situacao}${c.vale ? '' : c.estado === 'revogado' ? ' (não vale agora)' : ` (não vale agora: ${explicacao(c.motivoNaoVale)})`}${c.venceEm ? `; aceite vale até ${c.venceEm.slice(0, 10)}` : ''}\n• Moderação: ${c.moderacao.status}${c.moderacao.em ? ` (verificada em ${c.moderacao.em.slice(0, 16).replace('T', ' ')} UTC)` : ' (ainda não verificada)'}\n${resumoDoPerfil(c.perfil)}` };
      }
      if (frase.acao === 'canal_revogar') {
        const r = api.revogar(alvo, { origem });
        return { texto: r.texto };
      }
      if (frase.acao === 'canal_apagar') {
        if (!frase.confirmo) return { texto: TEXTOS_CANAIS['apagar-sem-confirmo'] };
        return { texto: api.apagar(alvo, { origem }).texto };
      }
      if (frase.acao === 'canal_perfil') {
        return { texto: api.mudarPerfil(alvo, frase.mudancas, { origem }).texto };
      }
      if (frase.acao === 'canal_sair' || frase.acao === 'canal_sair_todas') {
        if (typeof aoSair !== 'function') return { texto: 'Não estou verificando nenhuma live de canal agora.' };
        const n = aoSair(frase.acao === 'canal_sair' ? alvo : null);
        return { texto: n > 0 ? `Saí de ${n} live(s) de canal. Não volto a elas sozinha.` : 'Não estou verificando nenhuma live desse canal agora.' };
      }
      return negar(frase.acao, origem, 'acao-desconhecida');
    },
  };
  return api;
}

export { alvoDoCanal, reconhecerFraseDeCanal };
