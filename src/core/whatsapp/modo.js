/**
 * A chave do WhatsApp (YUI_WHATSAPP, só no .env) e a conta de QUEM pode. Falha fechada: qualquer dado faltando é "não".
 */
import { ROLES, MEMORY_SCOPES, CHANNEL_KINDS } from '../permissions.js';

export const NIVEIS = ['off', 'leitura', 'ativo'];

export function nivelDoWhatsApp(env = process.env) {
  const v = String(env?.YUI_WHATSAPP ?? '').trim().toLowerCase();
  return NIVEIS.includes(v) ? v : 'off';
}

export const whatsappLigado = (env) => nivelDoWhatsApp(env) !== 'off';

/** Os áudios viram texto neste PC? (YUI_WHATSAPP_AUDIO=local; qualquer outro valor é não.) */
export const ouveAudio = (env = process.env) => whatsappLigado(env) && String(env?.YUI_WHATSAPP_AUDIO ?? '').trim().toLowerCase() === 'local';

/** Quem pode: só o dono, em conversa só dele. superficie: 'dm' | 'desktop' | 'celular'. */
export function podeWhatsApp({ ctx, superficie } = {}, env = process.env) {
  if (!whatsappLigado(env)) return false;
  if (String(env?.YUI_EDICAO ?? '').trim().toLowerCase() === 'pessoal') return false;
  if (!ctx?.userId || ctx.guildId) return false;
  if (ctx.role !== ROLES.OWNER || ctx.memoryScope !== MEMORY_SCOPES.PERSONAL || ctx.channelKind !== CHANNEL_KINDS.DM) return false;
  if (superficie === 'dm') return ctx.platform === 'discord';
  // a mesma conta de chatDoDesktopDoDono (desktop/ferramentasServidor.js), que não é importado aqui por trazer o servidor inteiro junto
  if (superficie === 'desktop' || superficie === 'celular') {
    return ctx.canal === 'desktop:owner' && ctx.principal?.tipo === 'aparelho' && String(ctx.principal.userId ?? '') === String(ctx.userId);
  }
  return false;
}
