// Dono e prazo do botão "Tentar Compressão" (compress_video_<id>), só em memória (sem banco), junto do registro do arquivo guardado
// (youtubeAudioHandler.storeVideoForCompression): só quem pediu o vídeo usa o botão, e ele vale por 15 minutos.
export const PRAZO_COMPRESSAO_MS = 15 * 60 * 1000;

/** @type {Map<string, { userId: string, criadoEm: number, timer: any }>} */
const donos = new Map();

/**
 * Registra quem pediu o vídeo. `aoExpirar` (ex.: removePendingVideo) roda quando o prazo acaba, para o arquivo não ficar parado em disco.
 */
export function registrarDonoDoVideo(fileId, userId, { aoExpirar = null, agora = Date.now(), prazoMs = PRAZO_COMPRESSAO_MS } = {}) {
    const id = String(fileId ?? '');
    if (!id) return;
    const antigo = donos.get(id);
    if (antigo?.timer) clearTimeout(antigo.timer);
    const timer = setTimeout(() => {
        donos.delete(id);
        try { aoExpirar?.(id); } catch { /* limpeza é melhor esforço */ }
    }, prazoMs);
    if (typeof timer.unref === 'function') timer.unref();
    donos.set(id, { userId: String(userId ?? ''), criadoEm: agora, prazoMs, timer });
}

/**
 * Quem clicou pode usar o botão? 'ok' | 'outro' (não foi quem pediu) | 'expirado' (passou de 15 min) | 'desconhecido' (sem registro de dono:
 * botão antigo, de antes do reinício; quem chama decide, hoje o arquivo também já não existe).
 */
export function checarDonoDoVideo(fileId, userId, { agora = Date.now(), prazoMs = null } = {}) {
    const e = donos.get(String(fileId ?? ''));
    if (!e) return 'desconhecido';
    if (agora - e.criadoEm > (prazoMs ?? e.prazoMs)) return 'expirado';
    return e.userId === String(userId ?? '') ? 'ok' : 'outro';
}

export function esquecerDonoDoVideo(fileId) {
    const id = String(fileId ?? '');
    const e = donos.get(id);
    if (e?.timer) clearTimeout(e.timer);
    donos.delete(id);
}
