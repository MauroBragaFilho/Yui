// Termos de uso reenviados a cada menção: enquanto o servidor não aceita, no máximo UMA vez por hora por servidor (memória do processo).
// Dentro da hora a menção é ignorada em silêncio. O horário só é guardado depois que o envio deu certo (`enviar` devolve true).
export const INTERVALO_TERMOS_MS = 60 * 60 * 1000;
const enviadosEm = new Map();
const emEnvio = new Set();

/** @returns {Promise<boolean>} true se os termos foram enviados agora. */
export async function enviarTermosLimitado(target, enviar, { agora = Date.now } = {}) {
    const guildId = target?.guildId || target?.guild?.id || null;
    if (!guildId || typeof enviar !== 'function') return false;
    const ultimo = enviadosEm.get(guildId);
    if (ultimo !== undefined && agora() - ultimo < INTERVALO_TERMOS_MS) return false;
    if (emEnvio.has(guildId)) return false; // outra menção já está enviando
    emEnvio.add(guildId);
    try {
        const ok = (await enviar(target)) === true;
        if (ok) enviadosEm.set(guildId, agora());
        return ok;
    } finally {
        emEnvio.delete(guildId);
    }
}

export function limparLimiteDosTermos() { enviadosEm.clear(); emEnvio.clear(); }
