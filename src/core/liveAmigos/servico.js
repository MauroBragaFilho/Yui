// O SERVIÇO da live dos amigos, etapa 1: vínculos (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md, versão 3, aprovada pela Liz em 27/11/2026).
//
// Roda no cérebro (ou no processo único). O bot só faz entrada e saída: encaminha a frase e o clique e manda as mensagens.
// Ordem de cada operação: (1) a origem já foi conferida pelo canal (só o papel bot chama); (2) a identidade: o userId do clique tem de ser o
// mesmo a que a confirmação está presa; (3) a CAMADA OBRIGATÓRIA (camada.js); (4) o motor de políticas (gate); (5) vale a mais restritiva.
// Tudo passa por UMA fila (corrente de promessas): ler, alterar e gravar acontecem um de cada vez.
// Auditoria: um escritor só (este serviço); o ctx não leva userId (a audit() grava o userId cru); o alvo do motor é o CÓDIGO do vínculo.
// Encerramento (revogar, apagar meus dados, esquecer) RECUPERÁVEL: cada passo é anotado no diário antes de seguir; a retomada continua do passo.
// Nada de live, chat, perfil, credencial ou cota nesta etapa: nenhuma chamada ao YouTube.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { audit as auditPadrao, auditFilePath } from '../audit.js';
import { getPolicyEngine } from '../security/policyEngine.js';
import { ORIGINS } from '../security/permissionMatrix.js';
import { POLICY_STATES, ROLES } from '../permissions.js';
import { ACOES, conferirLiveAmigos, consentimentoDetalhe, consentimentoVale } from './camada.js';
import { FRASES_DE_AMIGO, RE_CODIGO, reconhecerFrase } from './frases.js';
import { aplicarMudancas, CONSENTIMENTO_VALIDADE_MS, partesDoConsentimento, PERFIL_PADRAO, perfilValido, politicaPublicada, previaDoPerfil, resumoDoPerfil } from './perfil.js';
import { criarStoreLiveAmigos } from './store.js';
import { RE_CANAL_ID } from './canaisInternos.js';
import { criarRegistroDeCanais, TEXTOS_CANAIS } from './canaisAutorizados.js';
import { reconhecerFraseDeCanal } from './canaisFrases.js';
import { liveAmigosAtiva, modoDaEntradaAuto } from './modo.js';
import { canalDoDono, criarEntradaAutoDoDono, entradaDoDonoLigada, entradaDoDonoPronta, liveDoDono } from '../live/entradaAutoDono.js';

export const liveAmigosLigado = (env = process.env) => String(env.YUI_LIVE_AMIGOS ?? 'false').trim().toLowerCase() === 'true';

export const PREFIXO_BOTAO = 'liveamg_';
const RE_BOTAO = /^liveamg_(ok|no)_([a-f0-9]{16})$/;
const ALFABETO = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 símbolos, sem l, o, 0 e 1
const CONFIRMACAO_MS = 5 * 60_000;
const LISTA_MS = 10 * 60_000;
const LIMITE_PEDIDOS = 3;
const JANELA_LIMITE_MS = 15 * 60_000;
const MAX_TENTATIVAS_LIMPEZA = 3;
const NOME = (id) => `@@NOME:${id}@@`; // o bot troca pelo nome atual no Discord (buscado na hora, nunca guardado)

export const TEXTOS = Object.freeze({
  avisoAmigoRevogado: 'Seu acesso à Yui na live foi encerrado pelo Braga, e os seus dados foram apagados.',
  feitoApagar: 'Pronto: seu vínculo e seus dados foram apagados.',
  venceu: 'Esta confirmação venceu. Nada foi feito.',
  cancelado: 'Cancelado. Nada foi feito.',
  falhaGravar: 'Não consegui: falha ao gravar. Nada foi apagado; tente de novo daqui a pouco.',
  limpezaFalhou: 'Não consegui apagar ou editar uma mensagem minha com IDs de amigos da live. Apague você, se quiser.',
  feitoRetirar: 'Pronto: seu consentimento e o seu perfil foram apagados e o tratamento foi interrompido. O vínculo ficou SUSPENSO e não volta a valer sozinho: só se você aceitar os termos de novo ("ver os termos da live"). Para apagar tudo: "apagar meus dados da live".',
  ilegivel: 'O arquivo dos vínculos da live dos amigos está ilegível: nenhum vínculo vale até você confirmar o recomeço ("recomeça os vínculos da live").',
});

const NEGADO = Object.freeze({
  'nao-e-o-dono': 'Só o dono da Yui pode fazer isso.',
  desligado: 'A Yui na live dos amigos está desligada (YUI_LIVE_AMIGOS).',
  'formato-invalido': 'Não entendi. Use: "autoriza amigo da live <ID do Discord ou menção> canal <ID do canal (UC...) ou link youtube.com/channel/...>", "lista os amigos da live" ou "revoga o amigo <código>".',
  'ja-vinculado': 'Essa pessoa ou esse canal já tem um vínculo.',
  'sem-vinculo': 'Não achei esse vínculo.',
  'vinculo-de-outro': 'Esse vínculo não é seu.',
  limite: 'Muitos pedidos seguidos; tente daqui a pouco.',
  indisponivel: 'Os vínculos estão indisponíveis agora; o dono foi avisado.',
  'acao-desconhecida': 'Não entendi o pedido.',
  'sem-consentimento': 'Você ainda não aceitou os termos desta versão. Escreva "ver os termos da live" para ler e decidir.',
  'ja-consentiu': 'Você já aceitou esta versão dos termos.',
  'politica-nao-publicada': 'Os termos ainda não estão disponíveis: falta publicar a política de privacidade da Yui ou informar o provedor de IA. Nada é aceito nem processado enquanto isso.',
  'politica-indisponivel': 'Os termos ainda não estão disponíveis: não consegui confirmar que a política de privacidade está no ar num endereço seguro. Nada foi aceito.',
  'canal-diferente': 'Esse canal não é o do vínculo.',
  'perfil-invalido': 'Não entendi o perfil. Só vale a lista: "mudar meu perfil da live: puxar assunto (desligado, pouco ou padrao); so responder quando me chamam (sim ou nao); evitar (politica, religiao, spoilers, outros jogos ou nada)". Separe os itens com ponto e vírgula.',
});

/**
 * A MINIMIZAÇÃO do que vai ao provedor de IA: só o texto da mensagem, sem menções, e-mails, IDs do Discord, IDs de canal, links de canal, @nomes nem códigos de vínculo.
 * (O nome de quem escreveu, o canal, o código do vínculo e o perfil nem chegam aqui: quem chama não os passa.)
 */
export function minimizarParaProvedor(texto) {
  return String(texto ?? '')
    .normalize('NFC')
    .replace(/<@[!&]?\d+>|<#\d+>/g, ' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ')
    .replace(/https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:channel|c|user)\/[^\s]*/gi, ' ')
    .replace(/\bUC[A-Za-z0-9_-]{22}\b/g, ' ')
    .replace(/\bamigo-[a-z2-9]{16}\b/g, ' ')
    .replace(/\b\d{15,20}\b/g, ' ')
    .replace(/(^|\s)@[^\s@]{1,40}/g, '$1')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

const aleatorio = (n) => crypto.randomBytes(n).toString('hex');

/** `amigo-` + 16 caracteres aleatórios (80 bits). */
export function novoCodigo() {
  const bytes = crypto.randomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) s += ALFABETO[bytes[i] & 31];
  return `amigo-${s}`;
}

/** A correlação já está no fim da auditoria? (a retomada não grava a mesma conclusão duas vezes) */
export function correlacaoNaAuditoria(correlacao, file = auditFilePath()) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const tam = fs.fstatSync(fd).size;
      const ler = Math.min(tam, 512 * 1024);
      const buf = Buffer.alloc(ler);
      fs.readSync(fd, buf, 0, ler, tam - ler);
      // A MESMA linha tem de ter a correlação e o evento de encerramento (os outros eventos do mesmo pedido também levam a correlação).
      return buf.toString('utf8').split('\n').some((l) => l.includes(`"correlacao":"${correlacao}"`) && l.includes('"live_amigos.encerramento"'));
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

/**
 * @param {{
 *   env?: object, store?: object, auditFn?: Function, engine?: object, ehDono: (id: string) => boolean,
 *   avisar?: (p: { userId: string|null, dono: boolean, texto: string, chave: string }) => Promise<boolean>,
 *   limparDm?: (p: { messageId: string, channelId: string, acao: 'editar'|'apagar', texto?: string }) => Promise<{ feito: boolean, motivo?: string }>,
 *   jaAuditado?: (correlacao: string) => boolean, agora?: () => number, logger?: object, falhar?: (passo: string) => void,
 *   verificarPolitica?: (url: string) => Promise<{ ok: boolean, motivo?: string|null }>,   (a política está no ar num destino seguro? sem ela, só a conferência do endereço)
 *   orcamento?: ReturnType<import('./orcamento.js').criarOrcamento> | null,   (E3.1: o orçamento de cota; a exclusão do vínculo apaga a linha do código dele)
 *   publicarCanais?: ((canais: string[]) => Promise<boolean|void>) | null,   (E3.2: entrega ao avisador a lista dos canais internos; só IDs de canal. Sem ela, nada é entregue)
 *   verificarCanal?: ((p: { canalId: string }) => Promise<{ ok: boolean, aoVivo?: boolean, videoId?: string, chatId?: string, unidades?: number }>) | null,   (E3.2: a conferência na hora de um canal só)
 *   conferirCanalDoDono?: ((p: { canalId: string }) => Promise<{ ok: boolean, existe?: boolean, canalId?: string, titulo?: string }>) | null,   (o ID do canal do dono existe no YouTube? channels.list, 1 unidade)
 * }} o
 */
export function criarServicoLiveAmigos({
  env = process.env, store = null, auditFn = auditPadrao, engine = getPolicyEngine(), ehDono,
  avisar = async () => false, limparDm = async () => ({ feito: false, motivo: 'sem-bot' }),
  jaAuditado = (c) => correlacaoNaAuditoria(c), agora = Date.now, logger = console, falhar = () => {}, verificarPolitica = null, orcamento = null,
  publicarCanais = null, verificarCanal = null, conferirCanalDoDono = null, canais = null, entradaAuto = null, entradaDono = null, listarCanaisDoMonitor = null, lerDescricaoDoCanal = null,
} = {}) {
  if (typeof ehDono !== 'function') throw new TypeError('criarServicoLiveAmigos: informe ehDono');
  const dados = store ?? criarStoreLiveAmigos({ env });
  const audit = auditFn; // chamadas literais audit('live_amigos.…'): o teste do dicionário do painel enxerga cada nome
  const bloqueados = new Set();
  const tokens = new Map(); // token -> { acao, userId, dados, expiraEm, ref }
  const pedidos = new Map(); // userId -> [instantes]
  let fila = Promise.resolve();
  let avisouIlegivel = false;
  const epocas = new Map(); // codigo -> contador: sobe a cada retirada/encerramento; um processamento em andamento que viu outro número é descartado
  const retiradasPendentes = new Set(); // retirada pedida cuja gravação falhou: o processamento fica barrado até gravar
  const bloqueioRecente = new Map(); // 'codigo:motivo' -> instante (a auditoria de bloqueio não vira uma linha por mensagem do chat)
  let cachePolitica = { url: null, ok: false, motivo: null, ate: 0 };

  const naFila = (fn) => {
    const r = fila.then(fn, fn);
    fila = r.catch(() => {});
    return r;
  };
  const ctxDe = (dono) => ({ role: dono ? ROLES.OWNER : ROLES.MEMBER, platform: 'discord', channelKind: 'dm' });
  const registrar = (evento, dono, campos) => {
    try {
      switch (evento) { // literais: o dicionário do painel (auditoriaLogic.ts) e o teste painel-fase1 enxergam cada nome
        case 'live_amigos.autorizar': audit('live_amigos.autorizar', ctxDe(dono), campos); break;
        case 'live_amigos.listar': audit('live_amigos.listar', ctxDe(dono), campos); break;
        case 'live_amigos.revogar': audit('live_amigos.revogar', ctxDe(dono), campos); break;
        case 'live_amigos.apagar_meus_dados': audit('live_amigos.apagar_meus_dados', ctxDe(dono), campos); break;
        case 'live_amigos.consentir': audit('live_amigos.consentir', ctxDe(dono), campos); break;
        case 'live_amigos.retirar_consentimento': audit('live_amigos.retirar_consentimento', ctxDe(dono), campos); break;
        case 'live_amigos.ver_perfil': audit('live_amigos.ver_perfil', ctxDe(dono), campos); break;
        case 'live_amigos.mudar_perfil': audit('live_amigos.mudar_perfil', ctxDe(dono), campos); break;
        case 'live_amigos.encerramento': audit('live_amigos.encerramento', ctxDe(dono), campos); break;
        case 'live_amigos.limpeza_dm': audit('live_amigos.limpeza_dm', ctxDe(dono), campos); break;
        case 'live_amigos.acessar_dados': audit('live_amigos.acessar_dados', ctxDe(dono), campos); break;
        // Os oito eventos da revisão da Liz (nomes fixos, só códigos: nada de termos, mensagens ou preferências).
        case 'LIVE_TERMS_VIEWED': audit('LIVE_TERMS_VIEWED', ctxDe(dono), campos); break;
        case 'LIVE_CONSENT_GRANTED': audit('LIVE_CONSENT_GRANTED', ctxDe(dono), campos); break;
        case 'LIVE_CONSENT_WITHDRAWN': audit('LIVE_CONSENT_WITHDRAWN', ctxDe(dono), campos); break;
        case 'LIVE_PROFILE_UPDATED': audit('LIVE_PROFILE_UPDATED', ctxDe(dono), campos); break;
        case 'LIVE_PROFILE_INVALIDATED': audit('LIVE_PROFILE_INVALIDATED', ctxDe(dono), campos); break;
        case 'LIVE_DATA_DELETION_REQUESTED': audit('LIVE_DATA_DELETION_REQUESTED', ctxDe(dono), campos); break;
        case 'LIVE_DATA_DELETION_COMPLETED': audit('LIVE_DATA_DELETION_COMPLETED', ctxDe(dono), campos); break;
        case 'LIVE_PROCESSING_BLOCKED': audit('LIVE_PROCESSING_BLOCKED', ctxDe(dono), campos); break;
        case 'LIVE_EVENT_DISCARDED': audit('LIVE_EVENT_DISCARDED', ctxDe(dono), campos); break;
        default: audit('live_amigos.negado', ctxDe(dono), campos);
      }
    } catch { /* a auditoria nunca derruba a operação */ }
  };
  const ator = (userId) => (ehDono(userId) ? 'dono' : 'outro');

  // ── Leitura dos vínculos (falha fechada) ──
  async function lerVinculosOuAvisar() {
    try { return { vinculos: dados.lerVinculos() }; } catch (err) {
      if (err?.code === 'ILEGIVEL') {
        if (!avisouIlegivel) {
          avisouIlegivel = true;
          await avisar({ userId: null, dono: true, texto: TEXTOS.ilegivel, chave: `liveamigos:ilegivel:${Math.floor(agora() / 3_600_000)}` }).catch(() => false);
        }
        return { ilegivel: true, vinculos: [] };
      }
      throw err;
    }
  }

  // ── Camada obrigatória + motor ──
  function decidir(acao, userId, { alvo = {}, vinculos = [], codigo = null } = {}) {
    const dono = ehDono(userId);
    const camada = conferirLiveAmigos(acao, { ehDono: dono, userId, alvo, vinculos, interruptor: liveAmigosLigado(env), bloqueados, politica: politicaPublicada(env), agora: agora() });
    let decision = POLICY_STATES.DENY;
    try {
      // A decisão da camada vai como "legacy": negação = deny; as ações confirmadas por botão (autorizar, revogar, apagar) = ask, que é o que acontece de fato.
      const legacy = !camada.ok ? 'deny' : (acao === 'listar' || acao === 'ver_perfil' || acao === 'acessar_dados' || acao === 'informar') ? 'allow' : 'ask';
      decision = engine.gate({ action: ACOES[acao], ctx: ctxDe(dono), origin: ORIGINS.DISCORD_DM, legacy, target: codigo }).decision;
    } catch { decision = POLICY_STATES.DENY; }
    const motor = decision === POLICY_STATES.AUTO || decision === POLICY_STATES.ASK;
    if (camada.ok && motor) return { ok: true, motivo: null };
    return { ok: false, motivo: camada.ok ? 'politica' : camada.motivo, detalhe: camada.detalhe };
  }

  function excedeuLimite(userId) {
    if (ehDono(userId)) return false;
    const t = agora();
    const lista = (pedidos.get(userId) ?? []).filter((x) => t - x < JANELA_LIMITE_MS);
    if (lista.length >= LIMITE_PEDIDOS) { pedidos.set(userId, lista); return true; }
    lista.push(t);
    pedidos.set(userId, lista);
    return false;
  }

  function novaConfirmacao(acao, userId, extra, rotulo = 'Confirmar') {
    const token = aleatorio(8);
    tokens.set(token, { acao, userId: String(userId), dados: extra, expiraEm: agora() + CONFIRMACAO_MS });
    return {
      token,
      botoes: [
        { customId: `${PREFIXO_BOTAO}ok_${token}`, label: rotulo, estilo: 'perigo' },
        { customId: `${PREFIXO_BOTAO}no_${token}`, label: 'Cancelar', estilo: 'secundario' },
      ],
    };
  }

  const negar = (acao, userId, motivo, extra = {}) => {
    registrar('live_amigos.negado', ehDono(userId), { acao: ACOES[acao] ?? acao, ator: ator(userId), resultado: 'negado', motivo, ...extra });
    return { texto: NEGADO[motivo] ?? NEGADO['acao-desconhecida'] };
  };

  // ── Diário ──
  const lerDiario = () => dados.lerDiario();
  const gravarDiario = (d) => dados.gravarDiario({ encerramentos: d.encerramentos, limpezas: d.limpezas });

  function agendarLimpeza(ref, messageId, channelId, acao, quando, texto, codigo = null) {
    const d = lerDiario();
    d.limpezas = d.limpezas.filter((l) => l.ref !== ref);
    d.limpezas.push({ ref, messageId: String(messageId), channelId: String(channelId), acao, quando, texto: texto ?? null, tentativas: 0, ...(codigo ? { codigo } : {}) });
    gravarDiario(d);
  }
  function tirarLimpeza(ref) {
    const d = lerDiario();
    const antes = d.limpezas.length;
    d.limpezas = d.limpezas.filter((l) => l.ref !== ref);
    if (d.limpezas.length !== antes) gravarDiario(d);
  }

  // ── Exclusão VERIFICÁVEL (revisão da Liz): depois de apagar, confere TODAS as estruturas que a Yui controla e só então diz "concluída" ──
  /** As mensagens de DM agendadas para limpeza que citam este vínculo saem do diário (a edição da mensagem é tentada, sem esperar o Discord). */
  function purgarLimpezas(d, codigo) {
    const dele = d.limpezas.filter((l) => l.codigo === codigo);
    if (!dele.length) return;
    d.limpezas = d.limpezas.filter((l) => l.codigo !== codigo);
    gravarDiario(d);
    for (const l of dele) Promise.resolve().then(() => limparDm({ messageId: l.messageId, channelId: l.channelId, acao: l.acao, texto: l.texto ?? undefined })).catch(() => {});
  }
  /** Tira da MEMÓRIA tudo o que ainda aponta para a pessoa (confirmações abertas, contagem de pedidos, época, bloqueios de auditoria). */
  function esquecerNaMemoria({ codigo, discordId }) {
    for (const [t, c] of tokens) if (c.userId === discordId || c.dados?.codigo === codigo || c.dados?.discordId === discordId) tokens.delete(t);
    if (discordId) pedidos.delete(discordId);
    epocas.delete(codigo);
    retiradasPendentes.delete(codigo);
    for (const k of [...bloqueioRecente.keys()]) if (k.startsWith(`${codigo}:`)) bloqueioRecente.delete(k);
  }
  /** @returns {string[]} os NOMES das estruturas onde ainda resta algo da pessoa (vazio = exclusão completa) */
  function verificarExclusao({ codigo, discordId, canalId }) {
    const resto = dados.varrer({ codigo, discordId, canalId });
    for (const c of tokens.values()) if (c.userId === discordId || c.dados?.codigo === codigo) { resto.push('memoria-confirmacoes'); break; }
    if (discordId && pedidos.has(discordId)) resto.push('memoria-pedidos');
    return resto;
  }
  const ESTRUTURAS_VERIFICADAS = ['vinculos', 'perfis', 'orcamento', 'diario-limpezas', 'diario-encerramentos', 'temporarios', 'memoria-confirmacoes', 'memoria-pedidos'];

  // ── Encerramento recuperável (plano §7) ──
  async function continuarEncerramento(entrada, d, { retomada = false } = {}) {
    // Passo 5: apagar o vínculo (se ainda existir).
    if (entrada.passo === 'iniciado') {
      const vinculos = dados.lerVinculos();
      const resto = vinculos.filter((v) => v.codigo !== entrada.codigo);
      if (resto.length !== vinculos.length) dados.gravarVinculos(resto);
      falhar('apagou');
      // Etapa 2: o perfil vai junto (o consentimento já estava dentro do vínculo). Se não der, o passo não avança: a retomada repete e a auditoria só diz "concluída" depois.
      try { dados.apagarPerfil(entrada.codigo); } catch {
        entrada.tentativas = (entrada.tentativas ?? 0) + 1;
        try { gravarDiario(d); } catch { /* a retomada repete */ }
        return { completo: false };
      }
      falhar('perfil-apagado');
      // E3.1: a linha do código no orçamento de cota também sai. Se não der, o passo não avança (a retomada repete).
      if (orcamento) {
        let apagou = false;
        try { apagou = orcamento.apagarCodigo(entrada.codigo) === true; } catch { apagou = false; }
        if (!apagou) {
          entrada.tentativas = (entrada.tentativas ?? 0) + 1;
          try { gravarDiario(d); } catch { /* a retomada repete */ }
          return { completo: false };
        }
      }
      // Revisão da Liz: limpezas de DM, memória e uma VARREDURA em todas as estruturas. Sobrou algo: o passo não avança e a retomada repete.
      let sobras;
      try {
        purgarLimpezas(d, entrada.codigo);
        esquecerNaMemoria({ codigo: entrada.codigo, discordId: entrada.alvo?.discordId ?? null });
        sobras = verificarExclusao({ codigo: entrada.codigo, discordId: entrada.alvo?.discordId ?? null, canalId: entrada.alvo?.canalId ?? null });
      } catch { sobras = ['varredura']; }
      if (sobras.length) {
        entrada.tentativas = (entrada.tentativas ?? 0) + 1;
        try { gravarDiario(d); } catch { /* a retomada repete */ }
        registrar('LIVE_PROCESSING_BLOCKED', false, { vinculo: entrada.codigo, motivo: 'exclusao-com-sobras', estruturas: sobras.slice(0, 8), etapa: 'verificacao' });
        return { completo: false };
      }
      entrada.passo = 'apagado';
      gravarDiario(d);
      falhar('apagado-anotado');
    }
    // Passo 6: auditoria (sem duplicar na retomada).
    if (entrada.passo === 'apagado') {
      if (!(retomada && jaAuditado(entrada.correlacao))) {
        registrar('live_amigos.encerramento', entrada.tipo === 'revogacao', {
          op: entrada.op, vinculo: entrada.codigo, ator: entrada.tipo === 'revogacao' ? 'dono' : 'amigo', tipo: entrada.tipo, resultado: 'concluido',
          interrupcao: 'sem-live', pendencias: 'canceladas', exclusao: 'concluida', correlacao: entrada.correlacao, ...(retomada ? { retomada: true } : {}),
        });
        registrar('LIVE_DATA_DELETION_COMPLETED', entrada.tipo === 'revogacao', {
          op: entrada.op, vinculo: entrada.codigo, ator: entrada.tipo === 'revogacao' ? 'dono' : 'amigo', tipo: entrada.tipo, resultado: 'concluido',
          verificacao: 'ok', estruturas: ESTRUTURAS_VERIFICADAS, correlacao: entrada.correlacao,
        });
      }
      falhar('auditou');
      entrada.passo = 'auditado';
      gravarDiario(d);
      falhar('auditado-anotado');
    }
    // Passo 7: avisos (pelo menos uma vez; cada um sai do diário quando sai a DM, e o discordId some com ele).
    if (entrada.passo === 'auditado') {
      while (entrada.avisos.length) {
        const a = entrada.avisos[0];
        let ok = false;
        try { ok = await avisar({ userId: a.discordId ?? null, dono: a.destino === 'dono', texto: a.texto, chave: `liveamigos:${entrada.correlacao}:${a.destino}` }); } catch { ok = false; }
        if (!ok) {
          entrada.tentativas = (entrada.tentativas ?? 0) + 1;
          gravarDiario(d);
          return { completo: false };
        }
        falhar('avisou');
        entrada.avisos.shift();
        gravarDiario(d);
        falhar('aviso-anotado');
      }
      // Passo 8: fechar.
      d.encerramentos = d.encerramentos.filter((e) => e !== entrada);
      gravarDiario(d);
    }
    return { completo: true };
  }

  /** Abre e roda um encerramento. Devolve { ok, motivo? } (ok = os dados foram apagados; os avisos podem ficar para a retomada). */
  async function encerrar({ vinculo, tipo, avisos }) {
    const correlacao = aleatorio(8);
    const op = aleatorio(6);
    bloqueados.add(vinculo.codigo); // passo 1
    epocas.set(vinculo.codigo, (epocas.get(vinculo.codigo) ?? 0) + 1); // o processamento em andamento deste vínculo é descartado
    registrar('LIVE_DATA_DELETION_REQUESTED', tipo === 'revogacao', { vinculo: vinculo.codigo, tipo, ator: tipo === 'revogacao' ? 'dono' : 'amigo', op, correlacao });
    // passo 2: abrir no diário
    const d = lerDiario();
    const entrada = { op, codigo: vinculo.codigo, tipo, correlacao, passo: 'iniciado', avisos, tentativas: 0, abertoEm: new Date(agora()).toISOString(), alvo: { discordId: vinculo.discordId, canalId: vinculo.canalId } };
    try {
      d.encerramentos.push(entrada);
      gravarDiario(d);
    } catch {
      registrar('live_amigos.encerramento', tipo === 'revogacao', { op, vinculo: vinculo.codigo, tipo, resultado: 'falhou', motivo: 'gravar-diario', correlacao });
      return { ok: false, motivo: 'gravar' };
    }
    falhar('diario-aberto');
    // passo 3: marcar "encerrando"
    try {
      const vinculos = dados.lerVinculos();
      const v = vinculos.find((x) => x.codigo === vinculo.codigo);
      if (v) { v.estado = 'encerrando'; dados.gravarVinculos(vinculos); }
    } catch {
      // Desfaz a abertura (nada foi apagado); se nem isso der, a retomada termina o pedido depois.
      try { d.encerramentos = d.encerramentos.filter((e) => e !== entrada); gravarDiario(d); } catch { /* fica para a retomada */ }
      registrar('live_amigos.encerramento', tipo === 'revogacao', { op, vinculo: vinculo.codigo, tipo, resultado: 'falhou', motivo: 'gravar-vinculos', correlacao });
      return { ok: false, motivo: 'gravar' };
    }
    falhar('encerrando');
    // passo 4: cancelar as confirmações abertas daquele vínculo ou daquela pessoa
    for (const [t, c] of tokens) {
      if (c.userId === vinculo.discordId || c.dados?.codigo === vinculo.codigo || c.dados?.discordId === vinculo.discordId) tokens.delete(t);
    }
    await continuarEncerramento(entrada, d);
    return { ok: true };
  }

  // ── Fluxos ──
  // ── Entrada automática por moderação (plano §13): o registro de canais autorizados. Só nasce quando alguém o usa (sem uso, nenhum arquivo e nenhuma leitura). ──
  let registroDeCanaisAtual = canais;
  let entradaAutoAtual = entradaAuto; // a verificação de moderação (verificacaoModeracao.js); quem monta o serviço a entrega com definirEntradaAuto
  const registroDeCanais = () => {
    if (!registroDeCanaisAtual) {
      registroDeCanaisAtual = criarRegistroDeCanais({ env, ehDono, orcamento, auditFn, agora, logger, lerDescricaoDoCanal, avisarDono: (texto, chave) => avisar({ userId: null, dono: true, texto, chave }), aoMudar: () => { try { entradaAutoAtual?.revalidar?.(); } catch { /* */ } void sincronizarCanais({ forcar: true }).catch(() => {}); } });
    }
    return registroDeCanaisAtual;
  };
  /** As frases do dono para o registro de canais (DM e app). Erro de arquivo ou de papel nunca cai na IA: devolve a frase fixa. */
  async function comandoDeCanais({ userId, texto, canal = 'dm' }) {
    try {
      let canalIdResolvido = null;
      let nomeAchado = null;
      const frase = reconhecerFraseDeCanal(texto);
      // "autoriza o canal <nome do monitor> na live" / "registra o canal da live <nome>": o nome é procurado na lista do monitor de YouTube (só o dono chega até aqui; o registro confere de novo).
      if (frase?.nomeDoCanal && ehDono(String(userId ?? ''))) {
        const r = await acharCanalDoMonitor(frase.nomeDoCanal);
        if (!r.ok) return { texto: r.texto };
        canalIdResolvido = r.canalId;
        nomeAchado = r.nome ?? null;
      }
      return await registroDeCanais().comando({ userId: String(userId ?? ''), texto, origem: canal === 'app' ? 'app' : 'dm', canalIdResolvido, nomeAchado, aoSair: (alvo) => entradaAutoAtual?.sair?.(alvo) ?? 0 });
    } catch { return { texto: TEXTOS_CANAIS.indisponivel }; }
  }

  const semAcentoNome = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  /** Acha UM canal do monitor de YouTube pelo nome (igual, sem maiúsculas nem acentos). Nenhum ou mais de um: não registra, e a resposta diz o que fazer. */
  async function acharCanalDoMonitor(nome) {
    if (typeof listarCanaisDoMonitor !== 'function') return { ok: false, texto: 'Não consigo consultar a lista do monitor de YouTube agora. Use o ID do canal (UC...).' };
    let lista;
    try { lista = await listarCanaisDoMonitor(); } catch { lista = null; }
    if (!Array.isArray(lista)) return { ok: false, texto: 'Não consegui ler a lista do monitor de YouTube agora. Tente de novo ou use o ID do canal (UC...).' };
    const alvo = semAcentoNome(nome);
    const unicos = new Map();
    for (const c of lista) if (c && RE_CANAL_ID.test(String(c.canalId)) && typeof c.nome === 'string' && c.nome.trim()) unicos.set(c.canalId, c.nome.trim());
    const iguais = [...unicos.entries()].filter(([, n]) => semAcentoNome(n) === alvo);
    if (iguais.length === 1) return { ok: true, canalId: iguais[0][0], nome: iguais[0][1] };
    if (iguais.length > 1) return { ok: false, texto: `Mais de um canal do monitor tem esse nome (${iguais.length}). Não registrei nada; use o ID do canal (UC...).` };
    const parecidos = [...unicos.values()].filter((n) => alvo.length >= 3 && semAcentoNome(n).includes(alvo)).slice(0, 5);
    return { ok: false, texto: parecidos.length ? `Não achei um canal do monitor com exatamente esse nome. Parecidos: ${parecidos.join(', ')}. Repita com o nome completo.` : 'Não achei esse canal na lista do monitor de YouTube. Use o ID do canal (UC...).' };
  }

  // A entrada automática na live do PRÓPRIO dono (src/core/live/entradaAutoDono.js): usa a entrada da live do dono (a porta da live) e o mesmo aviso por DM.
  const entradaDonoAtual = entradaDono ?? criarEntradaAutoDoDono({
    env, logger, agora, auditFn, verificarCanal,
    conferirCanal: conferirCanalDoDono,
    aoConferir: () => sincronizarCanais({ forcar: true }), // o canal acabou de ser conferido: o avisador recebe a lista com ele
    live: liveDoDono,
    avisar: (texto, chave) => avisar({ userId: null, dono: true, texto, chave }),
  });

  async function comando({ userId, texto, canal = 'dm' }) {
    if (reconhecerFraseDeCanal(texto)) return comandoDeCanais({ userId, texto, canal });
    const uid = String(userId ?? '');
    const frase = reconhecerFrase(texto);
    if (!frase) return null;
    return naFila(async () => {
      if (excedeuLimite(uid)) return negar(frase.acao === 'recomecar' ? 'revogar' : frase.acao, uid, 'limite');
      if (frase.acao === 'recomecar') return pedirRecomeco(uid);
      const lidos = await lerVinculosOuAvisar();
      if (lidos.ilegivel && frase.acao !== 'apagar_meus_dados') return negar(frase.acao, uid, ehDono(uid) || FRASES_DE_AMIGO.has(frase.acao) ? 'indisponivel' : 'nao-e-o-dono');
      const { vinculos } = lidos;
      if (frase.acao === 'listar') {
        const r = decidir('listar', uid, { vinculos });
        if (!r.ok) return negar('listar', uid, r.motivo);
        registrar('live_amigos.listar', true, { ator: 'dono', resultado: 'permitido', quantidade: vinculos.length });
        if (!vinculos.length) return { texto: 'Nenhum amigo autorizado na live.' };
        const linhas = vinculos.map((v) => `• ${v.codigo}: ${NOME(v.discordId)} (ID ${v.discordId}), canal ${v.canalId} https://www.youtube.com/channel/${v.canalId}, desde ${String(v.criadoEm).slice(0, 10)}${v.estado === 'encerrando' ? ' (encerrando)' : v.estado === 'suspenso' ? ' (suspenso: consentimento retirado)' : ''}, ${v.consentimento ? `termos aceitos (versão ${Number(v.consentimento.versao) || '?'})` : 'termos pendentes'}`);
        const ref = `lista_${aleatorio(8)}`;
        return { texto: `Amigos da live (${vinculos.length}):\n${linhas.join('\n')}\n\nEsta lista some em 10 minutos.`, ref, limpeza: { acao: 'apagar', emMs: LISTA_MS } };
      }
      if (frase.acao === 'autorizar') {
        const alvo = { discordId: frase.discordId, canalId: frase.canalId };
        const r = decidir('autorizar', uid, { alvo, vinculos });
        if (!r.ok) return negar('autorizar', uid, r.motivo);
        const conf = novaConfirmacao('autorizar', uid, alvo);
        return {
          texto: `Autorizar este amigo na Yui da live?\n• Pessoa: ${NOME(alvo.discordId)} (ID ${alvo.discordId})\n• Canal do YouTube: ${alvo.canalId}\n  https://www.youtube.com/channel/${alvo.canalId}\nIsto é uma autorização sua. Não prova que o canal é dessa pessoa.\nA confirmação vale por 5 minutos.`,
          botoes: conf.botoes, ref: conf.token, limpeza: { acao: 'editar', emMs: CONFIRMACAO_MS, texto: TEXTOS.venceu },
        };
      }
      if (frase.acao === 'revogar') {
        let codigo = frase.codigo;
        if (!codigo && frase.discordId) codigo = vinculos.find((v) => v.discordId === frase.discordId)?.codigo ?? null;
        const r = decidir('revogar', uid, { alvo: { codigo }, vinculos, codigo });
        if (!r.ok) return negar('revogar', uid, frase.formatoInvalido ? 'formato-invalido' : r.motivo, codigo ? { vinculo: codigo } : {});
        const v = vinculos.find((x) => x.codigo === codigo);
        const conf = novaConfirmacao('revogar', uid, { codigo, discordId: v.discordId });
        return {
          texto: `Revogar o amigo ${codigo}?\n• Pessoa: ${NOME(v.discordId)} (ID ${v.discordId})\n• Canal: ${v.canalId}\nO vínculo e os dados dele serão apagados. A confirmação vale por 5 minutos.`,
          botoes: conf.botoes, ref: conf.token, limpeza: { acao: 'editar', emMs: CONFIRMACAO_MS, texto: TEXTOS.venceu },
        };
      }
      if (frase.acao === 'apagar_meus_dados') {
        // Mesma confirmação com ou sem vínculo: a resposta nunca diz se a pessoa tinha um.
        const conf = novaConfirmacao('apagar_meus_dados', uid, {});
        return { texto: 'Apagar seu vínculo com a Yui da live e os seus dados? A confirmação vale por 5 minutos.', botoes: conf.botoes, ref: conf.token };
      }
      if (FRASES_DE_AMIGO.has(frase.acao)) return comandoDoAmigo(frase, uid, vinculos);
      return negar(frase.acao, uid, 'acao-desconhecida');
    });
  }

  // ── Etapa 2: consentimento e perfil. Sempre do PRÓPRIO amigo e sobre o PRÓPRIO vínculo (o alvo é quem pede, nunca um ID do texto). ──
  /**
   * Os perfis guardados (um arquivo por perfil). Perfil ILEGÍVEL: o conteúdo NUNCA é lido, copiado nem registrado: SÓ o arquivo daquele perfil é apagado (decisão 4
   * da revisão da Liz: exclusão individual) e a auditoria leva só o código do vínculo e o da falha de leitura (LEITURA_PERFIL, escopo 'perfil'); as preferências
   * daquele amigo ficam desativadas (valem as regras padrão) até ele escolher de novo, e os outros perfis seguem valendo. O arquivo único antigo, se ilegível,
   * é apagado uma vez na migração (escopo 'arquivo-antigo'). Erro de pasta ou de disco: lança (falha fechada).
   * @returns {{ lista: object[], invalidado: boolean }}
   */
  function perfisOuInvalidar(codigo = null) {
    const { lista, ilegiveis, antigo } = dados.lerPerfisDetalhado();
    for (const c of ilegiveis) {
      dados.apagarPerfilIlegivel(c);
      registrar('LIVE_PROFILE_INVALIDATED', false, { vinculo: c, motivo: 'leitura', falha: 'LEITURA_PERFIL', escopo: 'perfil', resultado: 'apagado' });
    }
    if (antigo === 'ilegivel') registrar('LIVE_PROFILE_INVALIDATED', false, { motivo: 'leitura', falha: 'LEITURA_PERFIL', escopo: 'arquivo-antigo', resultado: 'apagado' });
    return { lista, invalidado: antigo === 'ilegivel' || (codigo !== null && ilegiveis.includes(codigo)) };
  }
  function perfilGuardado(codigo) {
    const { lista, invalidado } = perfisOuInvalidar(codigo);
    const p = lista.find((x) => x.codigo === codigo);
    return { perfil: p && perfilValido(p) ? p : null, invalidado };
  }
  const AVISO_PERFIL_ILEGIVEL = 'Seu perfil estava ilegível e foi apagado (nada foi copiado). Suas preferências ficaram desativadas e valem as regras padrão até você escolher de novo.\n\n';

  /** A política está no ar, num destino seguro? (sem o verificador injetado, vale só a conferência do endereço que já foi feita) */
  async function politicaNoAr(politica, { forcar = false } = {}) {
    if (!politica) return { ok: false, motivo: 'politica-nao-publicada' };
    if (!verificarPolitica) return { ok: true, motivo: null };
    const t = agora();
    if (!forcar && cachePolitica.url === politica.url && cachePolitica.ate > t) return cachePolitica;
    let r;
    try { r = await verificarPolitica(politica.url); } catch { r = { ok: false, motivo: 'indisponivel' }; }
    cachePolitica = { url: politica.url, ok: r?.ok === true, motivo: r?.motivo ?? null, ate: t + (r?.ok === true ? 10 * 60_000 : 30_000) };
    return cachePolitica;
  }

  const SITUACAO = Object.freeze({
    ok: 'vigente', 'sem-aceite': 'inexistente (nada é processado)', 'versao-antiga': 'de uma versão antiga dos termos (inativo: nada é processado até você concordar de novo)',
    'provedor-mudou': 'de antes de o provedor de IA mudar (inativo: nada é processado até você concordar de novo)', vencido: 'vencido (inativo: nada é processado até você concordar de novo)',
    suspenso: 'retirado (vínculo suspenso: nada é processado)', 'sem-politica': 'indisponível agora, porque os termos estão fora do ar (inativo: nada é processado)', 'data-invalida': 'com data inválida (inativo: nada é processado)',
  });

  async function comandoDoAmigo(frase, uid, vinculos) {
    const meu = vinculos.find((x) => x.discordId === uid);
    const codigo = meu?.codigo ?? null;
    if (frase.acao === 'consentir') {
      const r = decidir('consentir', uid, { vinculos, codigo });
      if (!r.ok) return negar('consentir', uid, r.motivo, codigo ? { vinculo: codigo } : {});
      const politica = politicaPublicada(env);
      const no = await politicaNoAr(politica);
      if (!no.ok) return negar('consentir', uid, 'politica-indisponivel', { vinculo: codigo, detalhe: no.motivo });
      const partes = partesDoConsentimento(politica);
      registrar('LIVE_TERMS_VIEWED', false, { vinculo: codigo, ator: 'amigo', via: 'aceite', politica: politica.versao });
      const conf = novaConfirmacao('consentir', uid, { codigo }, 'Concordo');
      return { antes: partes.slice(0, -1), texto: partes.at(-1), botoes: conf.botoes, ref: conf.token, limpeza: { acao: 'editar', emMs: CONFIRMACAO_MS, texto: TEXTOS.venceu } };
    }
    if (frase.acao === 'informar') {
      const r = decidir('informar', uid, { vinculos, codigo });
      if (!r.ok) return negar('informar', uid, r.motivo, codigo ? { vinculo: codigo } : {});
      const politica = politicaPublicada(env);
      const no = await politicaNoAr(politica);
      if (!no.ok) return negar('informar', uid, 'politica-indisponivel', { vinculo: codigo, detalhe: no.motivo });
      registrar('LIVE_TERMS_VIEWED', false, { vinculo: codigo, ator: 'amigo', via: 'informacao', politica: politica.versao });
      const dc = consentimentoDetalhe(meu, politica, agora());
      return { antes: partesDoConsentimento(politica, { aceite: false }), texto: `Sua situação: o seu aceite está ${SITUACAO[dc.motivo ?? 'ok'] ?? SITUACAO['sem-aceite']}.\nVer o que está guardado: "meus dados da live". Corrigir o perfil: "mudar meu perfil da live". Concordar: "ver os termos da live".` };
    }
    if (frase.acao === 'retirar_consentimento') {
      const r = decidir('retirar_consentimento', uid, { vinculos, codigo });
      if (!r.ok) return negar('retirar_consentimento', uid, r.motivo, codigo ? { vinculo: codigo } : {});
      const conf = novaConfirmacao('retirar_consentimento', uid, { codigo });
      return { texto: 'Retirar o seu consentimento? O tratamento é interrompido, o aceite e o seu perfil são apagados e o vínculo fica SUSPENSO, sem uso, e não volta sozinho. A confirmação vale por 5 minutos.', botoes: conf.botoes, ref: conf.token };
    }
    if (frase.acao === 'acessar_dados') {
      const r = decidir('acessar_dados', uid, { vinculos, codigo });
      if (!r.ok) return negar('acessar_dados', uid, r.motivo, codigo ? { vinculo: codigo } : {});
      let g;
      try { g = perfilGuardado(codigo); } catch { return negar('acessar_dados', uid, 'indisponivel', { vinculo: codigo }); }
      const politica = politicaPublicada(env);
      const dc = consentimentoDetalhe(meu, politica, agora());
      const c = meu.consentimento;
      const linhas = [
        'O que a Yui guarda sobre você na live (só o seu; nada de outra pessoa):',
        `• Vínculo: ${codigo}, ${meu.estado === 'suspenso' ? 'SUSPENSO' : 'ativo'}, criado em ${String(meu.criadoEm).slice(0, 10)}.`,
        `• Canal do YouTube autorizado: termina em ${String(meu.canalId).slice(-4)} (o nome do canal não é guardado). O seu ID do Discord está guardado só para reconhecer você.`,
        c
          ? `• Consentimento: versão ${Number(c.versao) || '?'}, aceito em ${String(c.aceitoEm).slice(0, 10)}${c.provedor ? `, provedor de IA informado: ${String(c.provedor).slice(0, 60)}` : ''}; hoje ele está ${SITUACAO[dc.motivo ?? 'ok'] ?? 'inativo'}.`
          : `• Consentimento: nenhum (${meu.estado === 'suspenso' ? 'foi retirado' : 'você ainda não concordou'}); nada é processado.`,
        g.perfil
          ? `• Perfil${dc.ok ? '' : ' (inativo)'}, versão ${Number(g.perfil.versao) || 0}:\n${resumoDoPerfil(g.perfil)}`
          : `• Perfil: ${g.invalidado ? 'estava ilegível e foi apagado' : 'nenhum guardado (valem as regras padrão)'}.`,
        '• Auditoria: registros técnicos só com códigos (sem o seu ID e sem o conteúdo de mensagens ou do perfil).',
        '• O chat da live não fica guardado pela Yui.',
        'Corrigir: "mudar meu perfil da live". Retirar o consentimento: "retirar meu consentimento da live". Apagar tudo: "apagar meus dados da live".',
      ];
      registrar('live_amigos.acessar_dados', false, { vinculo: codigo, ator: 'amigo', resultado: 'permitido' });
      return { texto: linhas.join('\n') };
    }
    if (frase.acao === 'ver_perfil') {
      const r = decidir('ver_perfil', uid, { vinculos, codigo });
      if (!r.ok) return negar('ver_perfil', uid, r.motivo, { ...(codigo ? { vinculo: codigo } : {}), ...(r.detalhe ? { detalhe: r.detalhe } : {}) });
      let g;
      try { g = perfilGuardado(codigo); } catch { return negar('ver_perfil', uid, 'indisponivel', { vinculo: codigo }); }
      const guardado = g.perfil;
      const perfil = guardado ?? PERFIL_PADRAO;
      registrar('live_amigos.ver_perfil', false, { vinculo: codigo, ator: 'amigo', resultado: 'permitido' });
      return { texto: `${g.invalidado ? AVISO_PERFIL_ILEGIVEL : ''}Seu perfil na live${guardado ? '' : ' (você ainda não escolheu nada: este é o padrão)'}:\n${resumoDoPerfil(perfil)}\n\nComo a Yui vai se comportar:\n${previaDoPerfil(perfil)}\n\nPara mudar: "mudar meu perfil da live: puxar assunto pouco; so responder quando me chamam sim; evitar politica, spoilers".` };
    }
    if (frase.acao === 'mudar_perfil') {
      let atual = null;
      let leitura = true;
      try { atual = codigo ? perfilGuardado(codigo).perfil : null; } catch { leitura = false; }
      if (!leitura) return negar('mudar_perfil', uid, 'indisponivel', codigo ? { vinculo: codigo } : {});
      const novo = frase.formatoInvalido ? null : aplicarMudancas(atual, frase.mudancas);
      const r = decidir('mudar_perfil', uid, { vinculos, codigo, alvo: { perfil: novo } });
      if (!r.ok) return negar('mudar_perfil', uid, r.motivo, { ...(codigo ? { vinculo: codigo } : {}), ...(r.detalhe ? { detalhe: r.detalhe } : {}) });
      const conf = novaConfirmacao('mudar_perfil', uid, { codigo, perfil: novo });
      return { texto: `Mudar o seu perfil na live para:\n${resumoDoPerfil(novo)}\nVale a partir da próxima live, nunca numa live em andamento. A confirmação vale por 5 minutos.`, botoes: conf.botoes, ref: conf.token };
    }
    return negar(frase.acao, uid, 'acao-desconhecida');
  }

  function pedirRecomeco(uid) {
    if (!ehDono(uid)) return negar('revogar', uid, 'nao-e-o-dono');
    const conf = novaConfirmacao('recomecar', uid, {});
    return { texto: 'Recomeçar os vínculos da live? O arquivo ilegível será apagado, sem cópia, e todos os amigos terão de ser autorizados de novo.', botoes: conf.botoes, ref: conf.token };
  }

  async function botao({ userId, customId }) {
    const uid = String(userId ?? '');
    const m = RE_BOTAO.exec(String(customId ?? ''));
    if (!m) return { texto: 'Esses botões não valem mais.' };
    return naFila(async () => {
      const [, escolha, token] = m;
      const c = tokens.get(token);
      if (!c) { tirarLimpezaSegura(token); return { texto: TEXTOS.venceu }; }
      if (c.userId !== uid) {
        registrar('live_amigos.negado', ehDono(uid), { acao: ACOES[c.acao] ?? c.acao, ator: ator(uid), resultado: 'negado', motivo: 'vinculo-de-outro' });
        return { texto: 'Esta confirmação não é sua.', naoEditar: true };
      }
      tokens.delete(token);
      tirarLimpezaSegura(token);
      if (c.expiraEm <= agora()) return { texto: TEXTOS.venceu };
      if (escolha === 'no') return { texto: TEXTOS.cancelado };
      if (c.acao === 'recomecar') return executarRecomeco(uid);
      const lidos = await lerVinculosOuAvisar();
      if (lidos.ilegivel && c.acao !== 'apagar_meus_dados') return negar(c.acao, uid, 'indisponivel');
      const { vinculos } = lidos;
      if (c.acao === 'autorizar') return executarAutorizar(uid, c.dados, vinculos);
      if (c.acao === 'revogar') return executarRevogar(uid, c.dados.codigo, vinculos);
      if (c.acao === 'apagar_meus_dados') return executarApagar(uid, vinculos);
      if (c.acao === 'consentir') return executarConsentir(uid, c.dados, vinculos);
      if (c.acao === 'retirar_consentimento') return executarRetirar(uid, c.dados, vinculos);
      if (c.acao === 'mudar_perfil') return executarMudarPerfil(uid, c.dados, vinculos);
      return { texto: 'Não entendi o pedido.' };
    });
  }

  function tirarLimpezaSegura(ref) { try { tirarLimpeza(ref); } catch { /* a limpeza fica e é tentada depois */ } }

  function executarRecomeco(uid) {
    if (!ehDono(uid)) return negar('revogar', uid, 'nao-e-o-dono');
    try { dados.apagarVinculosIlegiveis(); } catch { return { texto: TEXTOS.falhaGravar }; }
    avisouIlegivel = false;
    registrar('live_amigos.revogar', true, { ator: 'dono', resultado: 'concluido', motivo: 'recomeco', op: aleatorio(6) });
    return { texto: 'Pronto: os vínculos recomeçaram do zero.' };
  }

  function executarAutorizar(uid, alvo, vinculos) {
    const r = decidir('autorizar', uid, { alvo, vinculos });
    if (!r.ok) return negar('autorizar', uid, r.motivo);
    let codigo = novoCodigo();
    while (vinculos.some((v) => v.codigo === codigo)) codigo = novoCodigo();
    const novo = { codigo, discordId: alvo.discordId, canalId: alvo.canalId, estado: 'ativo', criadoEm: new Date(agora()).toISOString() };
    try { dados.gravarVinculos([...vinculos, novo]); } catch {
      registrar('live_amigos.autorizar', true, { ator: 'dono', resultado: 'falhou', motivo: 'gravar', op: aleatorio(6) });
      return { texto: TEXTOS.falhaGravar };
    }
    registrar('live_amigos.autorizar', true, { vinculo: codigo, ator: 'dono', resultado: 'concluido', op: aleatorio(6) });
    return { texto: `Pronto: amigo autorizado. Código do vínculo: ${codigo}.`, codigo };
  }

  async function executarConsentir(uid, extra, vinculos) {
    // Confere TUDO de novo no clique (vínculo, política no ar, interruptor): o aceite vale para o vínculo, a versão e o provedor de agora.
    const politica = politicaPublicada(env);
    const no = await politicaNoAr(politica, { forcar: true });
    if (!no.ok) return negar('consentir', uid, politica ? 'politica-indisponivel' : 'politica-nao-publicada', { vinculo: extra.codigo, detalhe: no.motivo });
    const r = decidir('consentir', uid, { vinculos, codigo: extra.codigo, alvo: { codigo: extra.codigo } });
    if (!r.ok) return negar('consentir', uid, r.motivo, { vinculo: extra.codigo });
    const aceito = { versao: politica.versao, aceitoEm: new Date(agora()).toISOString(), provedor: politica.provedor };
    const novos = vinculos.map((v) => {
      if (v.codigo !== extra.codigo) return v;
      const { suspensoEm, ...resto } = v;
      return { ...resto, estado: 'ativo', consentimento: aceito }; // aceitar de novo é o único jeito de sair da suspensão
    });
    // O aceite é PERSISTIDO e RELIDO antes de qualquer coisa que dependa dele; se não ficou gravado, a pessoa NÃO é considerada consentida.
    try {
      dados.gravarVinculos(novos);
      const relido = dados.lerVinculos().find((v) => v.codigo === extra.codigo);
      if (!consentimentoVale(relido, politica, agora())) throw new Error('aceite não persistiu');
    } catch {
      try { dados.gravarVinculos(vinculos); } catch { /* o que existe no disco continua valendo; nada foi presumido */ }
      registrar('live_amigos.consentir', false, { vinculo: extra.codigo, ator: 'amigo', resultado: 'falhou', motivo: 'gravar', politica: politica.versao });
      return { texto: TEXTOS.falhaGravar };
    }
    registrar('LIVE_CONSENT_GRANTED', false, { vinculo: extra.codigo, ator: 'amigo', resultado: 'concluido', politica: politica.versao });
    return { texto: `Anotado: você concordou com os termos (versão ${politica.versao}). Ver ou mudar o perfil: "ver meu perfil da live". Retirar: "retirar meu consentimento da live".` };
  }

  /** Grava a retirada: sem aceite, vínculo SUSPENSO (nunca volta sozinho). Lança se não gravar. */
  function aplicarRetirada(codigo, vinculos) {
    const iso = new Date(agora()).toISOString();
    const novos = vinculos.map((v) => { if (v.codigo !== codigo) return v; const { consentimento, ...resto } = v; return { ...resto, estado: 'suspenso', suspensoEm: iso }; });
    dados.gravarVinculos(novos);
  }

  function executarRetirar(uid, extra, vinculos) {
    const r = decidir('retirar_consentimento', uid, { vinculos, codigo: extra.codigo, alvo: { codigo: extra.codigo } });
    if (!r.ok) return negar('retirar_consentimento', uid, r.motivo, { vinculo: extra.codigo });
    // Barra o processamento NA HORA (antes mesmo da gravação): quem estiver processando este vínculo é descartado.
    epocas.set(extra.codigo, (epocas.get(extra.codigo) ?? 0) + 1);
    retiradasPendentes.add(extra.codigo);
    // Primeiro o aceite (para tudo); depois o perfil. Se o perfil falhar, a retomada apaga o que sobrou (perfil sem aceite nunca vale).
    try { aplicarRetirada(extra.codigo, vinculos); } catch {
      registrar('live_amigos.retirar_consentimento', false, { vinculo: extra.codigo, ator: 'amigo', resultado: 'falhou', motivo: 'gravar' });
      return { texto: TEXTOS.falhaGravar }; // a retirada continua PENDENTE: o processamento segue barrado e a retomada tenta de novo
    }
    retiradasPendentes.delete(extra.codigo);
    let perfil = 'apagado';
    try { dados.apagarPerfil(extra.codigo); } catch { perfil = 'pendente'; }
    registrar('LIVE_CONSENT_WITHDRAWN', false, { vinculo: extra.codigo, ator: 'amigo', resultado: 'concluido', vinculoEstado: 'suspenso', perfil });
    registrar('LIVE_PROFILE_INVALIDATED', false, { vinculo: extra.codigo, motivo: 'retirada', resultado: perfil });
    return { texto: TEXTOS.feitoRetirar };
  }

  function executarMudarPerfil(uid, extra, vinculos) {
    const r = decidir('mudar_perfil', uid, { vinculos, codigo: extra.codigo, alvo: { codigo: extra.codigo, perfil: extra.perfil } });
    if (!r.ok) return negar('mudar_perfil', uid, r.motivo, { vinculo: extra.codigo });
    let versao;
    try {
      const { lista } = perfisOuInvalidar(extra.codigo);
      const antigo = lista.find((p) => p.codigo === extra.codigo);
      versao = (Number(antigo?.versao) || 0) + 1;
      const novo = { codigo: extra.codigo, versao, puxarAssunto: extra.perfil.puxarAssunto, soChamado: extra.perfil.soChamado, evitar: [...extra.perfil.evitar], atualizadoEm: new Date(agora()).toISOString() };
      dados.gravarPerfil(novo);
    } catch {
      registrar('live_amigos.mudar_perfil', false, { vinculo: extra.codigo, ator: 'amigo', resultado: 'falhou', motivo: 'gravar' });
      return { texto: TEXTOS.falhaGravar };
    }
    registrar('LIVE_PROFILE_UPDATED', false, { vinculo: extra.codigo, ator: 'amigo', resultado: 'concluido', versaoPerfil: versao });
    return { texto: `Pronto: perfil atualizado (versão ${versao}). Vale a partir da próxima live.` };
  }

  async function executarRevogar(uid, codigo, vinculos) {
    const r = decidir('revogar', uid, { alvo: { codigo }, vinculos, codigo });
    if (!r.ok) return negar('revogar', uid, r.motivo, { vinculo: codigo });
    const v = vinculos.find((x) => x.codigo === codigo);
    registrar('live_amigos.revogar', true, { vinculo: codigo, ator: 'dono', resultado: 'permitido' });
    const res = await encerrar({ vinculo: v, tipo: 'revogacao', avisos: [{ destino: 'amigo', discordId: v.discordId, texto: TEXTOS.avisoAmigoRevogado }] });
    return res.ok ? { texto: `Pronto: ${codigo} revogado, e os dados dele foram apagados.` } : { texto: TEXTOS.falhaGravar };
  }

  async function executarApagar(uid, vinculos) {
    const v = vinculos.find((x) => x.discordId === uid);
    const r = decidir('apagar_meus_dados', uid, { vinculos, codigo: v?.codigo ?? null });
    if (!r.ok) {
      // Sem vínculo: a MESMA frase neutra, nada apagado, auditoria "sem-vinculo".
      registrar('live_amigos.apagar_meus_dados', false, { ator: 'outro', resultado: 'negado', motivo: r.motivo });
      return { texto: TEXTOS.feitoApagar };
    }
    registrar('live_amigos.apagar_meus_dados', false, { vinculo: v.codigo, ator: 'amigo', resultado: 'permitido' });
    const res = await encerrar({ vinculo: v, tipo: 'exclusao_pelo_amigo', avisos: [{ destino: 'dono', texto: `Um amigo da live apagou o próprio vínculo (${v.codigo}).` }] });
    return res.ok ? { texto: TEXTOS.feitoApagar } : { texto: TEXTOS.falhaGravar };
  }

  /** Os "esquecer" da Yui (forgetAll, forgetUserContext): quem pede para esquecer tudo sobre si também perde o vínculo. */
  function apagarVinculoDe(userId) {
    const uid = String(userId ?? '');
    return naFila(async () => {
      let vinculos;
      try { vinculos = dados.lerVinculos(); } catch { return { ok: false, motivo: 'indisponivel' }; }
      const v = vinculos.find((x) => x.discordId === uid && ['ativo', 'suspenso'].includes(x.estado) && !bloqueados.has(x.codigo));
      if (!v) return { ok: true, nada: true };
      return encerrar({ vinculo: v, tipo: 'esquecer', avisos: [{ destino: 'dono', texto: `Um amigo da live pediu para a Yui esquecer tudo; o vínculo ${v.codigo} foi apagado.` }] });
    });
  }

  /** O bot mandou a mensagem: as que têm IDs entram no diário para serem editadas (confirmação vencida) ou apagadas (listagem). */
  function mensagemEnviada({ ref, messageId, channelId, limpeza }) {
    if (!ref || !limpeza || !messageId || !channelId) return Promise.resolve(false);
    return naFila(async () => {
      try {
        agendarLimpeza(String(ref), messageId, channelId, limpeza.acao === 'apagar' ? 'apagar' : 'editar', agora() + Math.max(0, Number(limpeza.emMs) || 0), limpeza.texto ?? null, tokens.get(String(ref))?.dados?.codigo ?? null);
        return true;
      } catch { return false; }
    });
  }

  /** As limpezas vencidas: editar ou apagar a mensagem; três falhas = sai do diário, auditoria "falhou" e o dono avisado. */
  function rodarLimpezas() {
    return naFila(async () => {
      const d = lerDiario();
      const t = agora();
      let mudou = false;
      for (const l of [...d.limpezas]) {
        if (l.quando > t) continue;
        let r;
        try { r = await limparDm({ messageId: l.messageId, channelId: l.channelId, acao: l.acao, texto: l.texto ?? undefined }); } catch (err) { r = { feito: false, motivo: String(err?.code ?? 'erro').slice(0, 40) }; }
        if (r?.feito) {
          d.limpezas = d.limpezas.filter((x) => x !== l);
          registrar('live_amigos.limpeza_dm', true, { acao: l.acao, resultado: 'concluido' });
        } else {
          l.tentativas = (l.tentativas ?? 0) + 1;
          if (l.tentativas >= MAX_TENTATIVAS_LIMPEZA) {
            d.limpezas = d.limpezas.filter((x) => x !== l);
            registrar('live_amigos.limpeza_dm', true, { acao: l.acao, resultado: 'falhou', motivo: String(r?.motivo ?? 'erro').replace(/\d{6,}/g, '#').slice(0, 40) });
            await avisar({ userId: null, dono: true, texto: TEXTOS.limpezaFalhou, chave: `liveamigos:limpeza:${l.ref}` }).catch(() => false);
          } else {
            l.quando = t + 60_000;
          }
        }
        mudou = true;
      }
      if (mudou) gravarDiario(d);
      return d.limpezas.length;
    });
  }

  /** Retomada: continua cada encerramento do passo em que parou; vínculos "encerrando" sem entrada no diário também terminam. */
  function retomar() {
    return naFila(async () => {
      const d = lerDiario();
      let feitos = 0;
      let pendentes = 0;
      for (const entrada of [...d.encerramentos]) {
        bloqueados.add(entrada.codigo);
        try {
          const r = await continuarEncerramento(entrada, d, { retomada: true });
          if (r.completo) feitos++; else pendentes++;
        } catch { pendentes++; }
        if ((entrada.tentativas ?? 0) >= 3 && !entrada.donoAvisado) {
          entrada.donoAvisado = true;
          try { gravarDiario(d); } catch { /* */ }
          await avisar({ userId: null, dono: true, texto: `Um encerramento da live dos amigos (${entrada.codigo}) ainda não terminou; continuo tentando.`, chave: `liveamigos:pendente:${entrada.correlacao}` }).catch(() => false);
        }
      }
      // Vínculos presos em "encerrando" sem diário (o diário se perdeu): termina a exclusão.
      try {
        const vinculos = dados.lerVinculos();
        const presos = vinculos.filter((v) => v.estado === 'encerrando' && !d.encerramentos.some((e) => e.codigo === v.codigo));
        for (const v of presos) {
          const entrada = { op: aleatorio(6), codigo: v.codigo, tipo: 'retomada', correlacao: aleatorio(8), passo: 'iniciado', avisos: [], tentativas: 0, alvo: { discordId: v.discordId, canalId: v.canalId } };
          d.encerramentos.push(entrada);
          gravarDiario(d);
          const r = await continuarEncerramento(entrada, d, { retomada: true });
          if (r.completo) feitos++;
        }
      } catch { /* ilegível: fica para o recomeço */ }
      // Revisão da Liz: retirada cuja gravação falhou: tenta de novo (o processamento já estava barrado).
      for (const codigo of [...retiradasPendentes]) {
        try {
          aplicarRetirada(codigo, dados.lerVinculos());
          retiradasPendentes.delete(codigo);
          try { dados.apagarPerfil(codigo); } catch { /* o passo abaixo apaga o que sobrou */ }
          registrar('LIVE_CONSENT_WITHDRAWN', false, { vinculo: codigo, ator: 'amigo', resultado: 'concluido', vinculoEstado: 'suspenso', retomada: true });
        } catch { pendentes++; }
      }
      // Etapa 2: um perfil sem vínculo ativo COM aceite não vale (sobrou de uma queda no meio da retirada ou do encerramento): é apagado.
      // Perfil ilegível: só aquele arquivo é apagado, sem ler nem copiar (perfisOuInvalidar), com a auditoria só do código da falha.
      try {
        const vinculos = dados.lerVinculos();
        const validos = new Set(vinculos.filter((v) => v.estado === 'ativo' && v.consentimento).map((v) => v.codigo));
        const { lista } = perfisOuInvalidar();
        const manter = lista.filter((p) => validos.has(p.codigo));
        if (manter.length !== lista.length) {
          for (const p of lista) if (!validos.has(p.codigo)) dados.apagarPerfil(p.codigo);
          registrar('LIVE_PROFILE_INVALIDATED', false, { motivo: 'sem-vinculo-com-aceite', quantidade: lista.length - manter.length });
        }
      } catch { /* tenta na próxima rodada */ }
      return { feitos, pendentes };
    });
  }

  // ── O PORTÃO DO PROCESSAMENTO (revisão da Liz) ──
  // O consentimento é uma CONDIÇÃO DINÂMICA de autorização: nada é guardado como "já consentiu". A cada processamento (e de novo logo antes do envio e logo depois
  // da resposta) confere, SÍNCRONO e com o relógio de agora: interruptor, política publicada com provedor, vínculo ativo (nem suspenso nem encerrando), canal do vínculo,
  // e aceite da versão e do provedor atuais, com data válida e dentro da validade. Qualquer falha de leitura = barrado (nunca se presume consentimento).
  function validarAgora(codigo, canalId = null) {
    if (retiradasPendentes.has(codigo)) return { ok: false, motivo: 'sem-consentimento', detalhe: 'retirada-pendente' };
    let vinculos;
    try { vinculos = dados.lerVinculos(); } catch { return { ok: false, motivo: 'indisponivel', detalhe: 'leitura' }; }
    const v = vinculos.find((x) => x.codigo === codigo);
    return conferirLiveAmigos('processar', { interruptor: liveAmigosLigado(env), politica: politicaPublicada(env), vinculos, bloqueados, agora: agora(), alvo: { codigo, canalId: canalId ?? v?.canalId ?? null } });
  }

  /** Registra o bloqueio (só códigos; no máximo uma linha por minuto para o mesmo motivo, para o chat não virar uma linha por mensagem). */
  function bloquear(res, codigo, etapa) {
    const cod = RE_CODIGO.test(String(codigo ?? '')) ? codigo : null;
    const k = `${cod ?? '-'}:${res.motivo}:${res.detalhe ?? ''}:${etapa}`;
    const t = agora();
    if ((bloqueioRecente.get(k) ?? -Infinity) + 60_000 <= t) {
      if (bloqueioRecente.size > 500) bloqueioRecente.clear();
      bloqueioRecente.set(k, t);
      registrar('LIVE_PROCESSING_BLOCKED', false, { ...(cod ? { vinculo: cod } : {}), motivo: res.motivo, ...(res.detalhe ? { detalhe: res.detalhe } : {}), etapa });
    }
    return { ok: false, motivo: res.motivo, ...(res.detalhe ? { detalhe: res.detalhe } : {}) };
  }

  /** Pode processar AGORA o chat deste vínculo, neste canal? (síncrono: nada entra no meio entre a conferência e quem chama) */
  function autorizarProcessamento({ codigo, canalId = null } = {}) {
    const r = validarAgora(String(codigo ?? ''), String(canalId ?? ''));
    return r.ok ? { ok: true, motivo: null } : bloquear(r, codigo, 'portao');
  }

  /**
   * Manda UMA mensagem do chat ao provedor de IA, só se o consentimento valer no instante do envio. O provedor recebe SÓ o texto (minimizado: sem menções, e-mails,
   * IDs, código do vínculo, perfil ou canal). Se a retirada, o encerramento ou o vencimento chegar enquanto o provedor responde, a resposta é DESCARTADA.
   * @param {{ codigo: string, canalId: string, texto: string, enviarAoProvedor: (p: { texto: string }) => Promise<any> }} p
   */
  async function processarMensagem({ codigo, canalId = null, texto, enviarAoProvedor } = {}) {
    if (typeof enviarAoProvedor !== 'function') throw new TypeError('processarMensagem: informe enviarAoProvedor');
    const cod = String(codigo ?? '');
    const antes = validarAgora(cod, String(canalId ?? ''));
    if (!antes.ok) return bloquear(antes, cod, 'antes-do-envio');
    const epoca = epocas.get(cod) ?? 0;
    const limpo = minimizarParaProvedor(texto);
    if (!limpo) return { ok: false, motivo: 'vazio' };
    let resposta;
    try { resposta = await enviarAoProvedor({ texto: limpo }); } catch { return { ok: false, motivo: 'provedor-falhou' }; }
    const depois = validarAgora(cod, String(canalId ?? ''));
    if (!depois.ok || (epocas.get(cod) ?? 0) !== epoca) return { ...bloquear(depois.ok ? { motivo: 'sem-consentimento', detalhe: 'retirada-durante' } : depois, cod, 'depois-da-resposta'), descartada: true };
    return { ok: true, resposta };
  }

  /**
   * Para a etapa 3 (live): o perfil que vale para um vínculo, ou null. SÓ devolve com o portão aberto (interruptor ligado, política e provedor, vínculo ativo, canal
   * certo, aceite vigente): sem aceite vigente não há perfil nem uso (nenhuma permissão implícita). Perfil ilegível: apagado e valem as regras padrão. Sem ID do Discord.
   */
  async function perfilParaLive(codigo, { canalId = null } = {}) {
    const g = validarAgora(String(codigo ?? ''), canalId === null ? null : String(canalId));
    if (!g.ok) { bloquear(g, codigo, 'perfil'); return null; }
    let guardado;
    try { guardado = perfilGuardado(codigo).perfil; } catch { return null; }
    const perfil = guardado ?? { ...PERFIL_PADRAO, versao: 0 };
    return { codigo, versao: Number(perfil.versao) || 0, puxarAssunto: perfil.puxarAssunto, soChamado: perfil.soChamado, evitar: [...perfil.evitar] };
  }

  // ── DESCOBERTA DA LIVE DO AMIGO (E3.2; plano §2.1) ──
  // O avisador de YouTube (no bot, ou no processo único) checa também os canais dos amigos, SÓ EM MEMÓRIA dele, e avisa por aqui quando uma live começa ou acaba. Entre bot e cérebro
  // só circulam IDs de canal e de vídeo e o ID do chat: nunca o ID do Discord, o código do vínculo, o título ou o nome. Nenhuma chamada nova ao YouTube é feita por este código.
  const LIVE_NO_AR_VALE_MS = 12 * 3_600_000; // uma live "no ar" que ninguém encerrou vale 12 horas
  const CONFERENCIA_ESPERA_MS = 120_000; // a conferência na hora (D7): no máximo uma vez a cada 2 minutos por vínculo
  const RE_VIDEO = /^[\w-]{11}$/;
  const RE_CHAT = /^[\w=.-]{5,200}$/;
  const livesNoAr = new Map(); // codigo -> { videoId, chatId, desdeMs }: SÓ em memória, nada em disco
  const descartesRecentes = new Map(); // 'codigo:motivo' -> instante (no máximo uma linha de auditoria por minuto)
  const conferencias = new Map(); // codigo -> instante da última conferência na hora
  let ultimaListaDeCanais = null; // a lista (como texto) que o avisador recebeu pela última vez; null = nunca entregue ou a entrega falhou

  /** Os canais que o avisador deve checar por conta da live dos amigos: vínculo ativo, aceite vigente, interruptor ligado. Qualquer dúvida de leitura = lista vazia (falha fechada). */
  function canaisParaOAvisador() {
    // O canal do DONO entra na lista com YUI_LIVE_DONO_AUTO ligada (o avisador gera o evento da live dele; sem aviso em servidor, a menos que um servidor já o acompanhe).
    // ...e só depois de CONFERIDO no YouTube (o ID existe e é exatamente esse; src/core/live/entradaAutoDono.js): ID errado não gasta cota do avisador nem gera evento.
    const doDono = entradaDoDonoPronta(env) ? [canalDoDono(env)] : [];
    if (modoDaEntradaAuto(env) !== 'off') {
      // Entrada automática por moderação (plano §13): os canais vêm do REGISTRO (só ativos, com a confirmação e a política vigente), em vez dos vínculos do Discord. Ilegível = só o do dono.
      let doRegistro = [];
      try { doRegistro = registroDeCanais().canaisParaOAvisador(); } catch { doRegistro = []; }
      return [...new Set([...doDono, ...doRegistro])];
    }
    if (!liveAmigosLigado(env)) return doDono;
    let vinculos;
    try { vinculos = dados.lerVinculos(); } catch { return doDono; }
    const politica = politicaPublicada(env);
    const t = agora();
    const lista = [];
    for (const v of vinculos) {
      if (v.estado !== 'ativo' || bloqueados.has(v.codigo) || retiradasPendentes.has(v.codigo) || !RE_CANAL_ID.test(String(v.canalId)) || !consentimentoVale(v, politica, t)) continue;
      if (!lista.includes(v.canalId)) lista.push(v.canalId);
    }
    return [...new Set([...doDono, ...lista])];
  }

  /** Entrega a lista ao avisador (só se mudou, ou com `forcar`). Falhou: guarda para tentar de novo. Nunca lança. */
  async function sincronizarCanais({ forcar = false } = {}) {
    if (typeof publicarCanais !== 'function') return { ok: false, motivo: 'sem-ponte' };
    const lista = canaisParaOAvisador();
    const chave = lista.join(',');
    if (!forcar && chave === ultimaListaDeCanais) return { ok: true, igual: true };
    try {
      if ((await publicarCanais(lista)) === false) { ultimaListaDeCanais = null; return { ok: false, motivo: 'sem-avisador' }; }
      ultimaListaDeCanais = chave;
      return { ok: true, quantidade: lista.length };
    } catch { ultimaListaDeCanais = null; return { ok: false, motivo: 'falhou' }; }
  }

  function descartarEvento(codigo, motivo, detalhe) {
    const k = `${codigo}:${motivo}:${detalhe ?? ''}`;
    const t = agora();
    if ((descartesRecentes.get(k) ?? -Infinity) + 60_000 > t) return;
    if (descartesRecentes.size > 500) descartesRecentes.clear();
    descartesRecentes.set(k, t);
    registrar('LIVE_EVENT_DISCARDED', false, { vinculo: codigo, motivo, ...(detalhe ? { detalhe } : {}) });
  }

  /**
   * Um evento do avisador (`live_started` ou `live_ended`) de um canal interno. Só números e IDs públicos: `{ tipo, canalId, videoId, chatId, emMs }`.
   * Sem vínculo ativo para o canal: ignorado em silêncio (não há de quem falar). Com vínculo mas sem o portão aberto (aceite, política, provedor): descartado, com UMA linha de auditoria
   * por minuto. Com tudo certo: guarda SÓ EM MEMÓRIA que a live está no ar. `live_ended` tira.
   */
  function liveEvento(p = {}) {
    const tipo = p?.tipo;
    const canalId = String(p?.canalId ?? '');
    const videoId = String(p?.videoId ?? '');
    const chatId = p?.chatId == null ? null : String(p.chatId);
    // A live do canal do DONO (YUI_LIVE_DONO_AUTO): quem decide é a entrada automática do dono; nada disto toca no vínculo nem no registro dos amigos.
    if (entradaDoDonoLigada(env) && canalId === canalDoDono(env)) {
      if (!['live_started', 'live_ended'].includes(tipo) || !RE_VIDEO.test(videoId)) return { ok: false, motivo: 'formato' };
      void entradaDonoAtual.liveEvento({ tipo, canalId, videoId }).catch(() => {});
      return { ok: true };
    }
    if (!liveAmigosAtiva(env)) return { ok: false, motivo: 'desligado' };
    if (!['live_started', 'live_ended'].includes(tipo) || !RE_CANAL_ID.test(canalId) || !RE_VIDEO.test(videoId) || (tipo === 'live_started' && !RE_CHAT.test(chatId ?? ''))) return { ok: false, motivo: 'formato' };
    if (modoDaEntradaAuto(env) !== 'off') return liveEventoDoRegistro({ tipo, canalId, videoId, chatId });
    if (!liveAmigosLigado(env)) return { ok: false, motivo: 'desligado' };
    let vinculos;
    try { vinculos = dados.lerVinculos(); } catch { return { ok: false, motivo: 'indisponivel' }; }
    const v = vinculos.find((x) => x.canalId === canalId && x.estado === 'ativo');
    if (!v) return { ok: false, motivo: 'sem-vinculo' };
    if (tipo === 'live_ended') {
      if (livesNoAr.get(v.codigo)?.videoId === videoId) livesNoAr.delete(v.codigo);
      return { ok: true };
    }
    const g = validarAgora(v.codigo, v.canalId);
    if (!g.ok) { livesNoAr.delete(v.codigo); descartarEvento(v.codigo, g.motivo, g.detalhe); return { ok: false, motivo: g.motivo }; }
    livesNoAr.set(v.codigo, { videoId, chatId, desdeMs: agora() });
    return { ok: true };
  }

  /**
   * Um evento do avisador para um canal do REGISTRO (entrada automática por moderação, plano §13). Só canal ativo, com a confirmação e a política vigente; qualquer outro é ignorado em silêncio (não há de quem falar).
   * Guarda SÓ EM MEMÓRIA que a live está no ar e entrega o aviso à verificação de moderação (entradaAuto), que NÃO processa nada: só confere a marca e registra.
   */
  function liveEventoDoRegistro({ tipo, canalId, videoId, chatId }) {
    let c;
    try { c = registroDeCanais().valido(canalId); } catch { return { ok: false, motivo: 'indisponivel' }; }
    if (!c) return { ok: false, motivo: 'sem-canal' };
    if (tipo === 'live_ended') {
      if (livesNoAr.get(c.codigo)?.videoId === videoId) livesNoAr.delete(c.codigo);
    } else {
      livesNoAr.set(c.codigo, { videoId, chatId, desdeMs: agora() });
    }
    try { entradaAutoAtual?.liveEvento?.({ tipo, canal: { codigo: c.codigo, canalId: c.canalId }, videoId, chatId: tipo === 'live_started' ? chatId : null }); } catch { /* a verificação nunca derruba o aviso do avisador */ }
    return { ok: true };
  }

  /** A live que está no ar para este vínculo (só se o portão ainda estiver aberto e a marca for recente), ou null. Não chama o YouTube. */
  function liveNoAr(codigo) {
    const cod = String(codigo ?? '');
    const l = livesNoAr.get(cod);
    if (!l) return null;
    let vale;
    if (modoDaEntradaAuto(env) !== 'off') { try { vale = Boolean(registroDeCanais().valido(cod)); } catch { vale = false; } } else vale = validarAgora(cod).ok;
    if (agora() - l.desdeMs > LIVE_NO_AR_VALE_MS || !vale) { livesNoAr.delete(cod); return null; }
    return { ...l };
  }

  /**
   * A CONFERÊNCIA NA HORA (D7): confere agora, só para esse canal (2 unidades), se a live já está no ar, sem esperar o próximo ciclo do avisador. No máximo uma vez a cada 2 minutos
   * por vínculo; passa pelo portão e gasta do saldo do próprio amigo. Para quem pede (o amigo ou o dono) a partir do E3.5; aqui só o método.
   * @returns {Promise<{ ok: boolean, aoVivo?: boolean, motivo?: string, esperarMs?: number }>}
   */
  async function conferirNaHora({ codigo } = {}) {
    const cod = String(codigo ?? '');
    if (typeof verificarCanal !== 'function') return { ok: false, motivo: 'indisponivel' };
    const g = validarAgora(cod);
    if (!g.ok) { bloquear(g, cod, 'conferencia'); return { ok: false, motivo: g.motivo }; }
    const v = dados.lerVinculos().find((x) => x.codigo === cod);
    if (!v) return { ok: false, motivo: 'sem-vinculo' };
    const t = agora();
    const ultima = conferencias.get(cod);
    if (ultima !== undefined && t - ultima < CONFERENCIA_ESPERA_MS) return { ok: false, motivo: 'muito-cedo', esperarMs: CONFERENCIA_ESPERA_MS - (t - ultima) };
    const reserva = orcamento ? orcamento.reservar(cod, 2) : null;
    if (reserva && !reserva.ok) return { ok: false, motivo: 'orcamento' };
    conferencias.set(cod, t); // conta mesmo se falhar: a regra é "no máximo uma vez a cada 2 minutos"
    let r;
    try { r = await verificarCanal({ canalId: v.canalId }); } catch { r = null; }
    if (reserva) orcamento.confirmar(reserva.id, Number.isInteger(r?.unidades) ? Math.min(2, Math.max(0, r.unidades)) : 2);
    if (!r || r.ok !== true) return { ok: false, motivo: 'falhou' };
    if (r.aoVivo !== true) { livesNoAr.delete(cod); return { ok: true, aoVivo: false }; }
    const ev = liveEvento({ tipo: 'live_started', canalId: v.canalId, videoId: r.videoId, chatId: r.chatId, emMs: agora() });
    return ev.ok ? { ok: true, aoVivo: true } : { ok: false, motivo: ev.motivo };
  }

  /**
   * O avisador de YouTube relata o gasto do ciclo (E3.1; só um número, vindo do bot pela ponte `liveamigos.gastoAvisador` ou direto no processo único).
   * @param {{ unidades: number }} p
   */
  async function gastoAvisador({ unidades } = {}) {
    if (!liveAmigosAtiva(env) || !orcamento) return { ok: false };
    return { ok: orcamento.gastarAvisador(Number(unidades)) === true };
  }

  // Depois de qualquer mudança nos vínculos o avisador recebe a lista nova (só se ela mudou); a retomada de 10 em 10 minutos entrega de novo mesmo sem mudança (o bot pode ter reiniciado).
  const sincronizando = (fn, { forcar = false } = {}) => async (...a) => {
    try { return await fn(...a); } finally { void sincronizarCanais({ forcar }).catch(() => {}); }
  };

  return {
    comando: sincronizando(comando), botao: sincronizando(botao), mensagemEnviada, apagarVinculoDe: sincronizando(apagarVinculoDe), rodarLimpezas, retomar: async () => {
      const r = await sincronizando(retomar, { forcar: true })();
      // a prova de propriedade dos canais pendentes: tenta sozinha (no máximo 1 vez a cada 30 min por canal); nunca lança
      try { if (registroDeCanaisAtual || modoDaEntradaAuto(env) !== 'off') await registroDeCanais().conferirPendentes?.(); } catch { /* */ }
      // a conferência da live do dono (uma por processo) precisa da lista já entregue ao avisador: entrega de novo e só então confere
      if (entradaDoDonoLigada(env)) { await sincronizarCanais({ forcar: true }).catch(() => {}); await entradaDonoAtual.aoRetomar(); }
      return r;
    },
    perfilParaLive, autorizarProcessamento, processarMensagem, gastoAvisador,
    liveEvento, liveNoAr, conferirNaHora, sincronizarCanais, canaisParaOAvisador,
    /** O registro de canais autorizados (plano §13): criado na primeira vez que é usado. */
    registroDeCanais,
    /** A entrada automática na live do dono (YUI_LIVE_DONO_AUTO). */
    entradaDono: entradaDonoAtual,
    /** A verificação de moderação (plano §13, passo 4): quem monta o serviço a entrega aqui (a montagem de produção está em entradaAuto.js). */
    definirEntradaAuto: (v) => { entradaAutoAtual = v ?? null; },
    /** As verificações de moderação em andamento (só números e o código do canal). */
    verificacoes: () => { try { return entradaAutoAtual?.sessoes?.() ?? []; } catch { return []; } },
    /** Quantas lives de amigos estão marcadas no ar e há quanto tempo (só números e códigos; nada de IDs do YouTube). */
    livesNoAr: () => [...livesNoAr.entries()].filter(([c]) => liveNoAr(c)).map(([codigo, l]) => ({ codigo, desdeMs: l.desdeMs })),
    /** O orçamento de cota (E3.1): para a live dos amigos (E3.4 em diante) pedir a cota de cada amigo. Null sem orçamento. */
    orcamento,
    /** Para testes e diagnóstico: só números. */
    estado: () => ({ confirmacoes: tokens.size, bloqueados: bloqueados.size }),
  };
}
