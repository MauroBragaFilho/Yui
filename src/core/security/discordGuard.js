import { audit } from '../audit.js';
import { buildContext, POLICY_STATES } from '../permissions.js';
import { getPolicyEngine } from './policyEngine.js';
import { canonicalAction, ORIGINS } from './permissionMatrix.js';
import { classesImpostas, ferramentaDoRegistro } from './classes.js';

/**
 * Guarda das INTERAÇÕES do Discord (Fase 1): comandos, botões, menus e modais que gravam, banem, configuram ou
 * baixam. Um único ponto (o início de `events/interactionCreate.js`) liga cada interação a uma ação da matriz.
 *  - YUI_POLICY_MODE=observe (padrão): só registra `policy.evaluate`; nada muda para o usuário.
 *  - YUI_POLICY_MODE=enforce: DENY (somente leitura, papel ou origem) e CRITICAL (só no computador da Yui)
 *    respondem com mensagem privada e a interação não executa. ASK segue (o próprio fluxo já confirma).
 * Interação que não está na tabela não é avaliada.
 * FALHA FECHADA (Fase 1 da Asuna, 10/12/2026): erro ao avaliar a política de uma interação da tabela BLOQUEIA a interação, em qualquer modo, e fica na auditoria.
 */

const TEXTO_ERRO_NA_POLITICA = '🛑 Não consegui conferir a política de segurança agora, então não executei. Tente de novo daqui a pouco.';

/** Erro ao avaliar a política: na auditoria só o código do erro (nunca a mensagem). Nunca lança. */
function auditarErroNaPolitica(auditFn, err, extra) {
  try { auditFn('policy.interaction_blocked', null, { action: null, decision: POLICY_STATES.DENY, reason: 'erro ao avaliar a política (bloqueada)', erro: String(err?.code ?? err?.name ?? 'erro').slice(0, 40), ...extra }); } catch { /* a auditoria quebrada não reabre a porta */ }
}

// Comandos de barra -> ação. Para /yui-criador a ação depende do subcomando.
const SLASH = {
  'yui-servidor': 'admin.guild_configure',
  'yui-ferramentas': 'admin.guild_configure',
  'yui-configurar': 'admin.guild_configure',
  'yui-seguir-youtube': 'admin.follow_social',
  'yui-seguir-twitch': 'admin.follow_social',
  'yui-parar-seguir': 'admin.follow_social',
  'yui-config_ia': 'admin.ai_configure',
  'yui-imagem': 'chat.generate_image',
  'baixar_musica': 'media.download',
  'baixar_video': 'media.download',
  'baixar_musica_atual': 'media.download',
};
const CRIADOR_SUB = { banir: 'admin.ban_user', desbanir: 'admin.ban_user', memorias: 'memory.admin_inspect', bot_config: 'admin.bot_config' };
// /yui-criador memorias: listar e ver são inspeção; apagar (uma lembrança ou tudo de alguém) é memory.admin_wipe_user, igual
// ao cérebro separado (etapa 4). Sem saber a ação, vale a mais restritiva.
const MEMORIAS_INSPECT = new Set(['listar', 'ver']);

// Subcomandos do prefixo ("+yui configurar ...") -> ação. Os de consulta (diario, semanal, noticias, status, perguntar) não são avaliados.
const PREFIX = {
  configurar: 'admin.guild_configure',
  config: 'admin.guild_configure',
  musica: 'media.download',
  'baixar-musica': 'media.download',
  baixar_musica: 'media.download',
};

// customId (prefixo) -> ação, só para o que muda algo (a navegação de painéis não é avaliada).
const CUSTOM_ID = [
  ['adm_remoteban_', 'admin.ban_user'],
  ['adm_manageguild_leave_', 'admin.guild_configure'],
  ['banlist_unban_', 'admin.ban_user'],
  ['unban_', 'admin.ban_user'],
  ['keepban_', 'admin.ban_user'],
  ['crtcfg_modal_ban', 'admin.ban_user'],
  ['crtcfg_', 'admin.guild_configure'],
  ['cfgpanel_toggle_', 'admin.bot_config'],
  ['cfgmodal_', 'admin.bot_config'],
  // Lacunas do painel, item 6: os outros botões do painel de configuração que GRAVAM no cofre (passo, opção, voltar ao padrão e a confirmação).
  ['cfgpanel_inc_', 'admin.bot_config'],
  ['cfgpanel_dec_', 'admin.bot_config'],
  ['cfgpanel_sel_', 'admin.bot_config'],
  ['cfgpanel_reset_', 'admin.bot_config'],
  ['cfgpanel_confirm', 'admin.bot_config'],
  ['srvcfg_', 'admin.guild_configure'],
  ['srvmcp_', 'admin.guild_configure'],
  ['tos_decline', 'admin.guild_configure'],
  ['compress_video_', 'media.download'],
  // Botão "Confirmar" do /yui-criador memorias (apagar a memória de outra pessoa). O "Cancelar" não muda nada.
  ['memadm_ok_', 'memory.admin_wipe_user'],
];

/** @param {{ kind: 'slash'|'component'|'prefix', name?: string, sub?: string|null, customId?: string, acao?: string|null }} data */
export function actionForInteraction({ kind, name = '', sub = null, customId = '', acao = null } = {}) {
  if (kind === 'prefix') return Object.hasOwn(PREFIX, name) ? PREFIX[name] : null;
  if (kind === 'slash') {
    if (name === 'yui-criador' && sub === 'memorias') return MEMORIAS_INSPECT.has(String(acao ?? '')) ? 'memory.admin_inspect' : 'memory.admin_wipe_user';
    if (name === 'yui-criador') return (sub && CRIADOR_SUB[sub]) || 'admin.guild_configure';
    return Object.hasOwn(SLASH, name) ? SLASH[name] : null;
  }
  for (const [prefix, action] of CUSTOM_ID) if (String(customId).startsWith(prefix)) return action;
  return null;
}

/**
 * @returns {null | { message: string }} null = segue; senão a mensagem privada a mostrar (a interação NÃO executa).
 */
export function guardInteraction({ data, userId, channelId = null, guildId = null, isDM = false, guildAdmin = false, engine: motorDado = null, auditFn = audit } = {}) {
  let action = null;
  try {
    action = actionForInteraction(data);
    if (!action) return null;
    const engine = motorDado ?? getPolicyEngine();
    const ctx = buildContext({ platform: 'discord', userId, channelId, guildId, isDM });
    const origin = isDM ? ORIGINS.DISCORD_DM : ORIGINS.DISCORD_GUILD;
    // O código antigo decide dentro de cada handler (dono, ManageGuild...): para o motor, legacy = allow.
    const { decision, enforced, verdict } = engine.gate({ action, ctx, origin, guildAdmin, legacy: 'allow', target: data.customId || data.name });
    if (!enforced) return null;
    if (decision === POLICY_STATES.DENY) {
      try { auditFn('policy.interaction_blocked', ctx, { action, origin, decision, reason: verdict?.reason ?? null }); } catch { /* */ }
      return { message: '🛑 Isso não é permitido pela política de segurança da Yui neste momento.' };
    }
    if (decision === POLICY_STATES.CRITICAL) {
      try { auditFn('policy.interaction_blocked', ctx, { action, origin, decision, reason: 'ação crítica exige aprovação local' }); } catch { /* */ }
      return { message: '🔐 Ação crítica: só pode ser feita no computador da Yui, não pelo Discord.' };
    }
    return null;
  } catch (err) {
    auditarErroNaPolitica(auditFn, err, { acao: action });
    return { message: TEXTO_ERRO_NA_POLITICA };
  }
}

// Ferramentas que a IA pode chamar por conversa -> ação da matriz (ia_automod tem o próprio modo review: propõe, o dono decide).
const LLM_TOOLS = {
  download_audio: 'media.download',
  download_video: 'media.download',
  search_and_download_music: 'media.download',
  generate_image: 'chat.generate_image',
};

/**
 * Guarda das ferramentas chamadas pela IA na conversa. Mesmo contrato de guardInteraction (null = segue), com uma diferença: FALHA FECHADA.
 * Qualquer erro ao avaliar a política (montar o motor incluído) bloqueia a ferramenta, em qualquer modo, e fica na auditoria.
 */
export function guardToolCall({ tool, userId, channelId = null, guildId = null, isDM = false, guildAdmin = false, engine: motorDado = null, auditFn = audit } = {}) {
  try {
    const engine = motorDado ?? getPolicyEngine();
    let action = Object.hasOwn(LLM_TOOLS, tool) ? LLM_TOOLS[tool] : null;
    // B2.5: com enforce (ou alguma classe imposta) o guarda usa o REGISTRO: a ação vem do acaoMatriz/apelido da ferramenta, e em enforce
    // ferramenta fora do registro é recusada. Em observe sem classes impostas (padrão) a tabela acima é a única, como antes.
    const modo = typeof engine.mode === 'function' ? engine.mode() : 'observe';
    if (modo === 'enforce' || classesImpostas(engine.env ?? process.env).size > 0) {
      const def = ferramentaDoRegistro(tool);
      if (!def && modo === 'enforce') {
        const ctx0 = buildContext({ platform: 'discord', userId, channelId, guildId, isDM });
        try { auditFn('policy.interaction_blocked', ctx0, { action: null, decision: POLICY_STATES.DENY, reason: 'ferramenta fora do registro (negada por padrão)', tool: String(tool ?? '').slice(0, 64) }); } catch { /* */ }
        return { message: '🛑 Isso não é permitido pela política de segurança da Yui neste momento.' };
      }
      action ??= canonicalAction(def?.acaoMatriz ?? tool);
    }
    if (!action) return null;
    const ctx = buildContext({ platform: 'discord', userId, channelId, guildId, isDM });
    const origin = isDM ? ORIGINS.DISCORD_DM : ORIGINS.DISCORD_GUILD;
    const { decision, enforced, verdict } = engine.gate({ action, ctx, origin, guildAdmin, legacy: 'allow', target: tool });
    if (!enforced || decision === POLICY_STATES.AUTO || decision === POLICY_STATES.ASK) return null;
    try { auditFn('policy.interaction_blocked', ctx, { action, origin, decision, reason: verdict?.reason ?? null, tool }); } catch { /* */ }
    return { message: decision === POLICY_STATES.CRITICAL ? '🔐 Ação crítica: só pode ser feita no computador da Yui.' : '🛑 Isso não é permitido pela política de segurança da Yui neste momento.' };
  } catch (err) {
    auditarErroNaPolitica(auditFn, err, { tool: String(tool ?? '').slice(0, 64) });
    return { message: TEXTO_ERRO_NA_POLITICA };
  }
}
