// Fala do app (TTS do Yui Desktop): os MESMOS provedores da voz da call do Discord (a Leda do Gemini TTS: direto no Google com a chave paga, se
// YUI_TTS_GEMINI estiver ligada, src/services/tts/providers/gemini.js; senão, ou se ela falhar, pelo OmniRoute, providers/omniroute.js), sem passar pelo motor da call (fila, sessão de voz, prazos de conversa ao vivo).
//
// O que vem do provedor, sem cópia: a limpeza do texto (Markdown, emoji, links, blocos de código), o corte em fim de frase até 500 caracteres,
// a instrução de estilo e o modelo e a voz de YUI_TTS_OMNIROUTE_MODELO / _VOZ / _ESTILO, o filtro de segredos (texto com cara de chave, token ou
// senha nunca vai à nuvem), o teto diário e a leitura do WAV com o corte do manifesto C2PA que o Gemini cola no fim (o "walkie-talkie").
// O provedor, o leitor de WAV e a configuração são módulos PUROS da pasta da voz (sem Discord, sem pacote do bot: ver PURE_EXCEPTIONS em
// tests/test-core-import-graph.js) e são carregados só na hora do uso: a subida da API continua sem nenhum arquivo da voz.
//
// Privacidade: a fala de uma conversa privada pode ir ao TTS em nuvem (decisão do Braga, 25/11/2026: "Aceito nuvem", a mesma da call). A fala vai
// marcada como sensível: nunca entra no cache e conta na linha "fala sensível enviada ao OmniRoute". O texto e o áudio ficam só na memória; o log e a
// auditoria levam só números e códigos.
//
// Só WAV: o pedido sai com response_format wav e o Gemini responde WAV. O caminho do MP3 do provedor (ffmpeg, que carregaria
// src/utils/binaries.js e, com ele, pacotes do bot) fica fechado aqui: o getFfmpeg injetado recusa e a fala vira "falhou".
//
// Devolve { ok: true, wav, segundos, provedor } ou { ok: false, reason }. Nunca lança.
// Motivos: desligada (YUI_TTS_OMNIROUTE desligada e sem a chave paga), vazio (nada a falar), longo (a 1ª frase sozinha passa do limite), segredo, sem-config,
// limite (cota do Google ou teto diário), falhou.

/** O limite do provedor por fala (a mesma constante do providers/omniroute.js, conferida no teste). */
export const FALA_MAX_CHARS = 500;
/** Prazo de uma fala do app: 500 caracteres do Gemini levam bem mais que uma frase da call (o provedor usa 10 s quente e 14 s frio). */
export const PRAZO_DA_FALA_MS = 40_000;
/** O da chave paga, que chega aos poucos e bem mais depressa: passou disso, o OmniRoute assume. */
export const PRAZO_DA_CHAVE_PAGA_MS = 15_000;

/** Pontos de troca para os testes: o carregamento dos módulos da voz e o fetch do provedor. */
export const falaDeps = {
  carregar: async () => {
    const [provedor, direto, audio, config, dsp] = await Promise.all([
      import('../../services/tts/providers/omniroute.js'),
      import('../../services/tts/providers/gemini.js'),
      import('../../services/tts/audio.js'),
      import('../../services/tts/config.js'),
      import('../../services/tts/dsp.js'),
    ]);
    return {
      createOmnirouteProvider: provedor.createOmnirouteProvider, createGeminiProvider: direto.createGeminiProvider, encodeWav: audio.encodeWav, getTtsConfig: config.getTtsConfig,
      perfilDsp: dsp.perfilDsp, aplicarDsp: dsp.aplicarDsp, criarAvisoDoDsp: dsp.criarAvisoDoDsp,
    };
  },
  fetch: null,
  /** O `spawn` do acabamento da voz (só os testes trocam; null = o padrão do Node). */
  spawn: null,
};

const MOTIVO_POR_CODIGO = {
  OMNIROUTE_EMPTY: 'vazio',
  OMNIROUTE_TOO_LONG: 'longo',
  OMNIROUTE_SECRET: 'segredo',
  OMNIROUTE_CONFIG: 'sem-config',
  OMNIROUTE_NOT_CONFIGURED: 'sem-config',
  OMNIROUTE_ENDPOINT: 'sem-config',
  OMNIROUTE_RATE: 'limite',
  OMNIROUTE_TETO: 'limite',
  GEMINI_EMPTY: 'vazio',
  GEMINI_TOO_LONG: 'longo',
  GEMINI_SECRET: 'segredo',
  GEMINI_CONFIG: 'sem-config',
  GEMINI_RATE: 'limite',
  GEMINI_TETO: 'limite',
  GEMINI_SALDO: 'limite',
};

/** O núcleo não roda ffmpeg: resposta que não seja WAV vira OMNIROUTE_FFMPEG ("falhou"), sem carregar src/utils/binaries.js. */
const semFfmpeg = () => { throw new Error('a fala do app só aceita WAV'); };

let instancia = null; // { env, provedor, direto, encodeWav, ligada }
// O contador do teto diário da fala do app: fica de fora do provedor para não zerar quando ele é refeito pela recarga sem reinício.
let usoDaFala = { day: '', used: 0 };

async function provedorDaFala(env, logger) {
  if (instancia && instancia.env === env) return instancia;
  const { createOmnirouteProvider, createGeminiProvider, encodeWav, getTtsConfig, perfilDsp, aplicarDsp, criarAvisoDoDsp } = await falaDeps.carregar();
  // A recarga sem reinício se registra aqui, ao montar o provedor, e não no topo: este arquivo fica sem import estático (a subida da API não
  // carrega nada a mais). Registrar de novo com o mesmo nome só troca o registro.
  const { registrarRecarga } = await import('../recargaAoVivo.js');
  registrarRecarga('fala-do-app', CHAVES_DA_FALA_DO_APP, () => { instancia = null; });
  const config = getTtsConfig(env);
  instancia = {
    env,
    encodeWav,
    perfilDsp,
    aplicarDsp,
    avisarDsp: criarAvisoDoDsp?.({ logger }),
    ligada: config.omniroute === true,
    // (a lista de YUI_TTS_PROVIDERS escrita à mão manda também aqui: sem "gemini" na frente, a chave paga não é gasta)
    direto: config.gemini === true && config.providers[0] === 'gemini' ? createGeminiProvider({ config, env, logger, fetchImpl: falaDeps.fetch }) : null,
    provedor: createOmnirouteProvider({ config, env, logger, fetchImpl: falaDeps.fetch, getFfmpeg: semFfmpeg, usage: usoDaFala }),
  };
  return instancia;
}

/** Só para os testes: esquece o provedor criado (o teto diário e o estado "quente" recomeçam). */
export function esquecerProvedorDaFala() { instancia = null; usoDaFala = { day: '', used: 0 }; }

/** As chaves da voz que a fala do app usa. Ao mudar pelo painel (recarga sem reinício), o provedor é refeito no próximo pedido, com o mesmo teto diário. */
export const CHAVES_DA_FALA_DO_APP = Object.freeze(['YUI_TTS_GEMINI', 'YUI_TTS_GEMINI_MODELO', 'YUI_TTS_OMNIROUTE', 'YUI_TTS_OMNIROUTE_MODELO', 'YUI_TTS_OMNIROUTE_VOZ', 'YUI_TTS_OMNIROUTE_ESTILO',
  'YUI_TTS_OMNIROUTE_TETO_DIA', 'YUI_TTS_OMNIROUTE_TIMEOUT_MS']);

/**
 * Acabamento da voz (YUI_VOZ_DSP, desligado por padrão): lido do ambiente a cada fala. O núcleo não carrega src/utils/binaries.js, então o FFmpeg vem só de
 * FFMPEG_PATH; sem ele, ou com qualquer falha, vale o áudio cru (com um aviso limitado). Nunca lança.
 */
async function acabamento(f, audio, env) {
  let perfil = 'desligado';
  try {
    perfil = f.perfilDsp?.(env) ?? 'desligado';
    if (perfil === 'desligado') return audio;
    const ffmpegPath = typeof env?.FFMPEG_PATH === 'string' ? env.FFMPEG_PATH.trim() : '';
    const r = await f.aplicarDsp(audio, { perfil, ffmpegPath: ffmpegPath || null, spawn: falaDeps.spawn ?? undefined });
    if (r?.aplicado === true && r.audio && Buffer.isBuffer(r.audio.pcm)) return r.audio;
    if (r?.motivo) f.avisarDsp?.(perfil, r.motivo);
  } catch {
    if (perfil !== 'desligado') f.avisarDsp?.(perfil, 'falhou');
  }
  return audio;
}

/**
 * @param {string} texto  a resposta da Yui como apareceu no chat (Markdown incluído: o provedor limpa)
 * @param {{ env?: object, logger?: object|null }} [opcoes]
 */
export async function falarTexto(texto, { env = process.env, logger = null } = {}) {
  try {
    if (typeof texto !== 'string' || !texto.trim()) return { ok: false, reason: 'vazio' };
    const f = await provedorDaFala(env, logger);
    const direto = f.direto?.gate.enabled() ? f.direto : null; // ligada, com chave e dentro do teto
    if (!direto && !f.ligada) return { ok: false, reason: 'desligada' };
    let audio = null;
    let provedor = 'Gemini (Leda)';
    try { audio = await direto?.synth(texto, { sensitive: true, timeoutMs: PRAZO_DA_CHAVE_PAGA_MS }); } catch (err) { if (!f.ligada) throw err; }
    if (!audio) {
      provedor = 'OmniRoute (Leda)';
      audio = await f.provedor.synth(texto, { sensitive: true, timeoutMs: PRAZO_DA_FALA_MS });
    }
    audio = await acabamento(f, audio, env);
    const wav = f.encodeWav(audio);
    const segundos = audio.pcm.length / (audio.sampleRate * audio.channels * 2);
    return { ok: true, wav, segundos: Math.round(segundos * 10) / 10, provedor };
  } catch (err) {
    const codigo = typeof err?.code === 'string' ? err.code : '';
    return { ok: false, reason: MOTIVO_POR_CODIGO[codigo] ?? 'falhou' };
  }
}
