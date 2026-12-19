// O cálculo da compressão do vídeo e, abaixo, o dono e o prazo do botão "Tentar Compressão" (compress_video_<id>), só em memória (sem banco), junto do registro do arquivo guardado
// (youtubeAudioHandler.storeVideoForCompression): só quem pediu o vídeo usa o botão, e ele vale por 15 minutos.
export const PRAZO_COMPRESSAO_MS = 15 * 60 * 1000;

// Do melhor para o pior: a primeira faixa em que a imagem recebe pelo menos `minimo` kbps é a usada (19/12/2026: antes o tamanho era calculado e
// não ia para o ffmpeg, então o resultado dependia da sorte).
const FAIXAS = Object.freeze([
    { altura: 480, audioKbps: 64, minimo: 300 },
    { altura: 360, audioKbps: 48, minimo: 150 },
    { altura: 240, audioKbps: 32, minimo: 70 },
]);
const FOLGA = 0.92; // o contêiner e a oscilação da taxa
const MAX_VIDEO_KBPS = 2500;

/**
 * Como comprimir para caber em `limiteBytes`. { cabe: true, altura, audioKbps, videoKbps } | { cabe: false } (longo demais: nem a menor faixa cabe,
 * não adianta gastar minutos de processador) | { cabe: null, ... } sem a duração (só a qualidade fixa, e quem chama confere o tamanho no fim).
 */
export function planoDeCompressao({ duracaoS, limiteBytes }) {
    if (!(Number(duracaoS) > 0)) return { cabe: null, altura: FAIXAS[0].altura, audioKbps: FAIXAS[0].audioKbps, videoKbps: null };
    const totalKbps = Math.floor((Number(limiteBytes) * FOLGA * 8) / Number(duracaoS) / 1000);
    const faixa = FAIXAS.find((f) => totalKbps - f.audioKbps >= f.minimo);
    if (!faixa) return { cabe: false };
    return { cabe: true, altura: faixa.altura, audioKbps: faixa.audioKbps, videoKbps: Math.min(totalKbps - faixa.audioKbps, MAX_VIDEO_KBPS) };
}

/** Argumentos do ffmpeg para o plano. A qualidade (crf) continua mandando nos vídeos fáceis; o teto da taxa garante o tamanho nos difíceis. */
export function argumentosDaCompressao(entrada, saida, plano) {
    return [
        '-i', entrada,
        '-vf', `scale=-2:trunc(min(${plano.altura}\\,ih)/2)*2`, // nunca aumenta um vídeo menor que a faixa
        '-vcodec', 'libx264',
        '-crf', '28',
        ...(plano.videoKbps ? ['-maxrate', `${plano.videoKbps}k`, '-bufsize', `${plano.videoKbps}k`] : []),
        '-preset', 'faster',
        '-acodec', 'aac',
        '-b:a', `${plano.audioKbps}k`,
        '-threads', '1',
        '-y',
        saida,
    ];
}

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
