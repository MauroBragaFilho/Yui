// Interação vencida em QUALQUER comando (10062 "Unknown interaction" / 40060 "já respondida"): o Discord cancelou porque o comando
// chegou depois dos 3 s (travamento do computador, da rede). Não é defeito do código, então:
//  - nunca vira DM de "Erro grave" ao dono (isExpiredInteractionError; os handlers globais do index.js já seguram o que escapar);
//  - vira aviso no log com CONTAGEM (nesta hora, hoje), para vermos quantas vencem por noite;
//  - quem pediu recebe UM recado curto no canal/DM pedindo para repetir, no máximo um por canal a cada 5 minutos (sem repetir para cada uma).
// Nada aqui lança.
import { logger } from '../utils/logger.js';
import { isExpiredInteractionError } from '../core/alerts.js';

export const TEXTO_VENCIDA_GERAL = 'Meu computador travou um instante e o Discord cancelou o seu comando. Pode mandar de novo?';
export const INTERVALO_RECADO_MS = 5 * 60 * 1000;

const porHora = new Map(); // 'AAAA-MM-DDTHH' -> n
const porDia = new Map(); // 'AAAA-MM-DD' -> n
const ultimoRecado = new Map(); // canal -> quando

function chaves(agora) {
  const iso = new Date(agora).toISOString();
  return { hora: iso.slice(0, 13), dia: iso.slice(0, 10) };
}

/** Conta uma interação vencida; devolve { hora, dia } (contagens UTC já incluindo esta). */
export function contarInteracaoVencida(agora = Date.now()) {
  const { hora, dia } = chaves(agora);
  porHora.set(hora, (porHora.get(hora) ?? 0) + 1);
  porDia.set(dia, (porDia.get(dia) ?? 0) + 1);
  if (porHora.size > 48) porHora.delete(porHora.keys().next().value);
  if (porDia.size > 14) porDia.delete(porDia.keys().next().value);
  return { hora: porHora.get(hora), dia: porDia.get(dia) };
}

export function resumoInteracoesVencidas() {
  return { porHora: Object.fromEntries(porHora), porDia: Object.fromEntries(porDia) };
}

export function zerarInteracoesVencidas() { porHora.clear(); porDia.clear(); ultimoRecado.clear(); }

/** Registra o aviso com contagem (sem texto do usuário). `origem` é um rótulo curto (comando/botão). */
export function registrarInteracaoVencida(origem, code, { agora = Date.now(), atrasoMs = null } = {}) {
  const n = contarInteracaoVencida(agora);
  const atraso = Number.isFinite(atrasoMs) ? ` Chegou ${atrasoMs} ms depois de enviado (o prazo é 3000 ms).` : '';
  logger.warn(`[Discord] Interação vencida (${code ?? '?'}) em ${origem ?? 'comando'}.${atraso} Contagem: ${n.hora} nesta hora, ${n.dia} hoje (UTC).`);
  return n;
}

/** Um recado por canal a cada INTERVALO_RECADO_MS. Só com canal/DM; resposta privada num servidor não ganha recado público. */
export async function recadoDeVencida(interaction, { agora = Date.now(), texto = TEXTO_VENCIDA_GERAL } = {}) {
  try {
    const userId = interaction?.user?.id;
    const canalId = interaction?.channelId ?? interaction?.channel?.id ?? (userId ? `dm:${userId}` : null);
    if (!canalId) return null;
    if (agora - (ultimoRecado.get(canalId) ?? -Infinity) < INTERVALO_RECADO_MS) return null;
    ultimoRecado.set(canalId, agora);
    if (interaction?.guildId && interaction.channel?.send) {
      return await interaction.channel.send({ content: userId ? `<@${userId}> ${texto}` : texto, allowedMentions: { users: userId ? [userId] : [] } });
    }
    const dm = interaction?.channel?.send ? interaction.channel : interaction?.user;
    return dm?.send ? await dm.send({ content: texto, allowedMentions: { parse: [] } }) : null;
  } catch (err) {
    logger.warn(`[Discord] Não consegui mandar o recado da interação vencida: ${String(err?.message ?? err).slice(0, 120)}`);
    return null;
  }
}

/**
 * Executa o tratamento de uma interação; se ela vencer (10062/40060), registra com contagem, manda um recado e NÃO relança.
 * Qualquer outro erro continua subindo como antes.
 */
export async function protegerInteracao(interaction, fn, { origem = null, agora = () => Date.now() } = {}) {
  try {
    return await fn();
  } catch (error) {
    if (!isExpiredInteractionError(error)) throw error;
    const nome = origem ?? interaction?.commandName ?? interaction?.customId?.split?.('_')?.[0] ?? 'interação';
    const criado = Number(interaction?.createdTimestamp);
    const t = agora();
    registrarInteracaoVencida(nome, error.code, { agora: t, atrasoMs: Number.isFinite(criado) && criado > 0 ? Math.max(0, t - criado) : null });
    await recadoDeVencida(interaction, { agora: t });
    return null;
  }
}
