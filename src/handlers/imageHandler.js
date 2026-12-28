import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import config from '../config.js';
import dotenv from 'dotenv';
import { logger } from '../utils/logger.js';
import { artesLigadas } from './artes.js';
dotenv.config();
// O prompt de imagem é texto do usuário: NUNCA vai para o log (só o tamanho). Os erros dos provedores trazem o corpo da resposta depois de
// "HTTP nnn:" ou de "content-type inesperado", e esse corpo pode repetir o prompt. No log fica só o motivo, curto: a mensagem só entra se
// for uma das NOSSAS (começa com o nome do provedor ou da chave) ou um erro de rede conhecido, e sempre cortada antes do corpo; qualquer
// outra (erro de biblioteca, do Gradio, de JSON) entra só com o nome e o código do erro.
const OWN_ERROR_RE = /^(?:Prazo esgotado|HF_TOKEN|TOGETHER_API_KEY|URL da imagem|Stable Horde|Together AI|HuggingFace|Pollinations|Gradio download|Space |fetch failed$|The operation was aborted due to timeout$|This operation was aborted$)/;
function briefError(err) {
    const name = String(err?.name || 'Error').slice(0, 40);
    const msg = String(err?.message ?? err ?? '').slice(0, 2000);
    if (/ZeroGPU/i.test(msg)) return `${name}: cota do ZeroGPU esgotada`; // a mensagem do Hugging Face fica de fora; só o motivo
    if (!OWN_ERROR_RE.test(msg)) return `${name}${err?.code ? ` ${String(err.code).slice(0, 30)}` : ''}`;
    const cut = /^[\s\S]*?(?:\bHTTP \d{3}\b|content-type inesperado)/.exec(msg);
    return `${name}: ${(cut ? cut[0] : msg).slice(0, 100)}`;
}
// Pasta ÚNICA das imagens geradas (antes três provedores gravavam em src/handlers/temp_images, fora do .gitignore). Quem entrega a imagem apaga
// o arquivo logo depois; se a entrega falhar, a varredura abaixo recolhe o que sobrou (mais de 1 hora) para a pasta não crescer sem fim.
const TEMP_IMAGES_DIR = path.join(__dirname, '../data/temp_images');
const LEGACY_TEMP_IMAGES_DIR = path.join(__dirname, 'temp_images');
const IMAGEM_TEMPORARIA_MAX_IDADE_MS = 60 * 60 * 1000;
const VARREDURA_INTERVALO_MS = 10 * 60 * 1000;
let ultimaVarredura = 0;
function tempImagePath(seed, ext = 'png') {
    fs.mkdirSync(TEMP_IMAGES_DIR, { recursive: true });
    const seguro = String(seed ?? 'na').replace(/[^\w-]/g, '_').slice(0, 40) || 'na';
    return path.join(TEMP_IMAGES_DIR, `image_${Date.now()}_${seguro}.${ext}`);
}
/** Apaga as imagens temporárias com mais de `maxIdadeMs` (só arquivos image_*). Devolve quantas apagou. Nunca lança. */
function limparImagensTemporarias({ dirs = [TEMP_IMAGES_DIR, LEGACY_TEMP_IMAGES_DIR], maxIdadeMs = IMAGEM_TEMPORARIA_MAX_IDADE_MS, agora = Date.now() } = {}) {
    let apagadas = 0;
    for (const dir of dirs) {
        let nomes;
        try { nomes = fs.readdirSync(dir); } catch { continue; }
        for (const nome of nomes) {
            if (!/^image_.*\.(png|webp|jpg)$/i.test(nome)) continue;
            const arquivo = path.join(dir, nome);
            try {
                if (agora - fs.statSync(arquivo).mtimeMs > maxIdadeMs) { fs.unlinkSync(arquivo); apagadas++; }
            } catch { /* arquivo em uso ou já apagado */ }
        }
    }
    return apagadas;
}
// Prazo por chamada (60 s) para o que não tinha: o cliente do Gradio não aceita cancelamento, então a corrida abandona a tentativa e o provedor seguinte entra.
const PRAZO_PROVEDOR_MS = 60_000;
async function comPrazo(rotulo, fn, ms = PRAZO_PROVEDOR_MS) {
    const ac = new AbortController();
    let timer;
    const prazo = new Promise((_, rej) => {
        timer = setTimeout(() => { ac.abort(); rej(new Error(`Prazo esgotado: ${rotulo} passou de ${Math.round(ms / 1000)}s`)); }, ms);
    });
    try {
        return await Promise.race([fn(ac.signal), prazo]);
    } finally {
        clearTimeout(timer);
    }
}
const SAFETY_NEGATIVE_BASE = 'nsfw, nude, explicit, gore, violence, blood, adult content, 18+, pornographic, sexual, disturbing, hentai, r18, genitals, suggestive, semi-nude';
function enforceSafetyNegative(negativePrompt = '') {
    if (!negativePrompt.trim()) return SAFETY_NEGATIVE_BASE;
    const safetyTokens = SAFETY_NEGATIVE_BASE.split(',').map(t => t.trim());
    const existing = negativePrompt.toLowerCase();
    const missing = safetyTokens.filter(t => !existing.includes(t));
    return missing.length > 0 ? negativePrompt + ', ' + missing.join(', ') : negativePrompt;
}
async function saveImageLocally(imageUrl, seed) {
    try {
        const imageResponse = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) });
        if (!imageResponse.ok) throw new Error(`HTTP ${imageResponse.status}`);
        const imageBuffer = Buffer.from(await imageResponse.arrayBuffer());
        const localFilePath = tempImagePath(seed || 'na', 'png');
        fs.writeFileSync(localFilePath, imageBuffer);
        logger.info(`[ImageHandler] Imagem salva em: ${localFilePath}`);
    } catch (e) {
        logger.warn(`[ImageHandler] Falha ao salvar imagem localmente (${briefError(e)}).`);
    }
}
async function tryGradioSDXL(prompt, negativePrompt, width, height) {
    return comPrazo('Gradio', (signal) => tryGradioSDXLInterno(prompt, negativePrompt, width, height, signal));
}
async function tryGradioSDXLInterno(prompt, negativePrompt, width, height, signal) {
    const { Client } = await import('@gradio/client');
    logger.info('[Image 1/5] Tentando Gradio (SDXL-Flash)...');
    const client = await Client.connect('KingNish/SDXL-Flash');
    const result = await client.predict('/run', {
        prompt,
        negative_prompt: negativePrompt,
        use_negative_prompt: true,
        seed: Math.floor(Math.random() * 1_000_000_000),
        width,
        height,
        guidance_scale: 3,
        num_inference_steps: 8,
        randomize_seed: true,
    });
    if (signal?.aborted) throw new Error('Prazo esgotado: Gradio');
    const imageUrl = result?.data?.[0]?.[0]?.image?.url;
    const actualSeed = result?.data?.[1] ?? Math.floor(Math.random() * 1e9);
    if (!imageUrl) throw new Error('URL da imagem não encontrada na resposta Gradio');
    const imageResponse = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) });
    if (!imageResponse.ok) throw new Error(`Gradio download HTTP ${imageResponse.status}`);
    const buffer = Buffer.from(await imageResponse.arrayBuffer());
    const filePath = tempImagePath(actualSeed, 'png');
    fs.writeFileSync(filePath, buffer);
    logger.info(`[Image 1/5] Gradio imagem salva localmente: ${filePath}`);
    return { imageUrl: null, localFilePath: filePath, actualSeed, modelName: 'SDXL-Flash (Gradio)' };
}
async function tryHuggingFace(prompt, negativePrompt, width, height) {
    const hfToken = config.hfToken;
    if (!hfToken) throw new Error('HF_TOKEN não configurado');
    logger.info('[Image 2/5] Tentando HuggingFace (FLUX.1-schnell)...');
    const model  = 'black-forest-labs/FLUX.1-schnell';
    const apiUrl = `https://router.huggingface.co/hf-inference/models/${model}`;
    const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${hfToken}`,
            'Content-Type': 'application/json',
            'x-wait-for-model': 'true',
        },
        body: JSON.stringify({
            inputs: prompt,
            parameters: {
                negative_prompt: negativePrompt,
                width:  Math.min(width,  1024),
                height: Math.min(height, 1024),
                num_inference_steps: 4,
                guidance_scale: 3.5,
            }
        }),
        signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`HuggingFace HTTP ${response.status}: ${errText.substring(0, 200)}`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('image')) {
        const body = await response.text();
        throw new Error(`HuggingFace retornou content-type inesperado (${contentType}): ${body.substring(0, 150)}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const seed = Math.floor(Math.random() * 1e9);
    const filePath = tempImagePath(seed, 'png');
    fs.writeFileSync(filePath, buffer);
    return { imageUrl: null, localFilePath: filePath, actualSeed: seed, modelName: 'FLUX.1-schnell (HuggingFace)' };
}
async function tryStableHorde(prompt, negativePrompt, width, height) {
    const apiKey = config.hordeImageApiKey;
    logger.info('[Image 3/5] Tentando Stable Horde...');
    const submitRes = await fetch('https://stablehorde.net/api/v2/generate/async', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'apikey': apiKey,
            'Client-Agent': 'YuiBot:3.0:github.com/MauroBragaFilho/Yui',
        },
        body: JSON.stringify({
            prompt: `${prompt} ### ${negativePrompt}`,
            params: {
                sampler_name: 'k_euler',
                cfg_scale: 7,
                steps: 20,
                width:  Math.round(Math.min(width,  1024) / 64) * 64,
                height: Math.round(Math.min(height, 1024) / 64) * 64,
                karras: true,
                n: 1,
            },
            models: ['AlbedoBase XL (SDXL)'],
            nsfw: false,
            censor_nsfw: true,
            shared: true,
            r2: true,
        }),
        signal: AbortSignal.timeout(15_000),
    });
    if (!submitRes.ok) {
        const errBody = await submitRes.text().catch(() => '');
        throw new Error(`Stable Horde submit HTTP ${submitRes.status}: ${errBody.substring(0, 100)}`);
    }
    const { id } = await submitRes.json();
    if (!id) throw new Error('Stable Horde não retornou ID de job');
    logger.info(`[Image 3/5] Stable Horde job ID: ${id} — aguardando geração...`);
    for (let attempt = 0; attempt < 24; attempt++) { // 24 x 5 s = os 120 s da mensagem de erro (antes eram 60 rodadas, 5 minutos)
        await new Promise(r => setTimeout(r, 5000));
        const checkRes = await fetch(`https://stablehorde.net/api/v2/generate/check/${id}`, { signal: AbortSignal.timeout(PRAZO_PROVEDOR_MS) });
        if (!checkRes.ok) continue;
        const checkData = await checkRes.json();
        if (checkData.done) {
            const resultRes = await fetch(`https://stablehorde.net/api/v2/generate/status/${id}`, { signal: AbortSignal.timeout(PRAZO_PROVEDOR_MS) });
            if (!resultRes.ok) throw new Error(`Stable Horde result HTTP ${resultRes.status}`);
            const resultData = await resultRes.json();
            const generation = resultData?.generations?.[0];
            const hordeModel = generation?.model || 'AlbedoBase XL';
            if (generation?.img) {
                let buffer;
                if (generation.img.startsWith('http')) {
                    const imgRes = await fetch(generation.img, { signal: AbortSignal.timeout(30_000) });
                    if (!imgRes.ok) throw new Error(`Stable Horde R2 download HTTP ${imgRes.status}`);
                    buffer = Buffer.from(await imgRes.arrayBuffer());
                } else {
                    buffer = Buffer.from(generation.img, 'base64');
                }
                const seed    = generation?.seed || Math.floor(Math.random() * 1e9);
                const filePath = tempImagePath(seed, 'png');
                fs.writeFileSync(filePath, buffer);
                return { imageUrl: null, localFilePath: filePath, actualSeed: seed, modelName: `${hordeModel} (Stable Horde)` };
            }
            throw new Error('Stable Horde não retornou imagem');
        }
        if (checkData.faulted) throw new Error('Stable Horde: job falhou (faulted)');
        logger.debug(`[Image 3/5] Stable Horde: aguardando... (fila: ${checkData.queue_position || '?'})`);
    }
    throw new Error('Stable Horde Timeout (120s)');
}
async function tryTogetherAI(prompt, negativePrompt, width, height) {
    const apiKey = config.togetherApiKey;
    if (!apiKey) throw new Error('TOGETHER_API_KEY não configurado');
    logger.info('[Image 4/5] Tentando Together AI (FLUX.1-schnell)...');
    const response = await fetch('https://api.together.ai/v1/images/generations', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            model:  'black-forest-labs/FLUX.1-schnell',
            prompt: `${prompt}, safe for work, family friendly`,
            negative_prompt: negativePrompt,
            width:  Math.min(width,  1440),
            height: Math.min(height, 1440),
            steps: 4,
            n: 1,
            response_format: 'b64_json',
        }),
        signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Together AI HTTP ${response.status}: ${errText.substring(0, 200)}`);
    }
    const data = await response.json();
    const b64  = data?.data?.[0]?.b64_json;
    if (!b64) throw new Error('Together AI não retornou imagem base64');
    const buffer  = Buffer.from(b64, 'base64');
    const seed    = data?.data?.[0]?.seed || Math.floor(Math.random() * 1e9);
    const filePath = tempImagePath(seed, 'png');
    fs.writeFileSync(filePath, buffer);
    return { imageUrl: null, localFilePath: filePath, actualSeed: seed, modelName: 'FLUX.1-schnell (Together AI)' };
}
async function tryPollinations(prompt, negativePrompt, width, height) {
    logger.info('[Image 5/5] Tentando Pollinations AI (último fallback)...');
    const encodedPrompt   = encodeURIComponent(prompt);
    const encodedNegative = encodeURIComponent(negativePrompt);
    const seed = Math.floor(Math.random() * 1e9);
    const model = 'flux';
    const imageUrl = `https://image.pollinations.ai/prompt/${encodedPrompt}?negative=${encodedNegative}&width=${Math.min(width, 1280)}&height=${Math.min(height, 1280)}&seed=${seed}&model=${model}&nologo=true&safe=true`;
    const getRes = await fetch(imageUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(45_000),
    });
    if (!getRes.ok) throw new Error(`Pollinations GET HTTP ${getRes.status}`);
    const contentType = getRes.headers.get('content-type') || '';
    if (!contentType.includes('image')) throw new Error(`Pollinations retornou content-type inesperado: ${contentType}`);
    const buffer = Buffer.from(await getRes.arrayBuffer());
    const filePath = tempImagePath(seed, 'png');
    fs.writeFileSync(filePath, buffer);
    return { imageUrl: null, localFilePath: filePath, actualSeed: seed, modelName: 'Flux (Pollinations AI)' };
}
// ── Geradores identificados (YUI_ARTES=true, src/handlers/artes.js): Spaces oficiais do Hugging Face, usados com o HF_TOKEN ──
// Sem se identificar, o Hugging Face libera 2 minutos de GPU por dia por endereço (umas 3 imagens, somando todo mundo); com o token de uma
// conta gratuita, 5 minutos. O cliente do Gradio manda o token no cabeçalho para o PRÓPRIO Space; por isso ele só vai para os Spaces desta
// lista (as organizações oficiais dos modelos). O SDXL-Flash, que é o Space de uma pessoa, continua anônimo. Sem token, estes são pulados.
const SPACES_COM_TOKEN = Object.freeze(['Tongyi-MAI/Z-Image-Turbo', 'black-forest-labs/FLUX.2-klein-4B']);
const MAX_BYTES_DO_SPACE = 12 * 1024 * 1024;
// As resoluções que o Space do Z-Image aceita (o texto é o valor do campo dele): vale a de proporção mais parecida com a pedida.
const RESOLUCOES_Z_IMAGE = Object.freeze([
    [1024, 1024, '1024x1024 ( 1:1 )'], [1280, 720, '1280x720 ( 16:9 )'], [720, 1280, '720x1280 ( 9:16 )'],
    [1248, 832, '1248x832 ( 3:2 )'], [832, 1248, '832x1248 ( 2:3 )'], [1152, 864, '1152x864 ( 4:3 )'], [864, 1152, '864x1152 ( 3:4 )'],
    [1344, 576, '1344x576 ( 21:9 )'], [576, 1344, '576x1344 ( 9:21 )'],
]);
function resolucaoZImage(width, height) {
    const alvo = Math.log((Number(width) > 0 ? Number(width) : 1024) / (Number(height) > 0 ? Number(height) : 1024));
    let melhor = RESOLUCOES_Z_IMAGE[0];
    let dist = Infinity;
    for (const r of RESOLUCOES_Z_IMAGE) {
        const d = Math.abs(Math.log(r[0] / r[1]) - alvo);
        if (d < dist - 1e-9) { dist = d; melhor = r; }
    }
    return { width: melhor[0], height: melhor[1], valor: melhor[2] };
}
/** O FLUX.2 klein aceita lados de até 1024: encolhe mantendo a proporção, em múltiplos de 32. */
function tamanhoKlein(width, height) {
    const w = Number(width) > 0 ? Number(width) : 1024;
    const h = Number(height) > 0 ? Number(height) : 1024;
    const escala = Math.min(1, 1024 / Math.max(w, h));
    const lado = (v) => Math.max(256, Math.min(1024, Math.round((v * escala) / 32) * 32));
    return { width: lado(w), height: lado(h) };
}
/** A primeira URL de arquivo no resultado do Gradio (imagem solta, galeria ou lista). */
function urlDoResultado(o, fundo = 0) {
    if (!o || typeof o !== 'object' || fundo > 5) return null;
    if (!Array.isArray(o) && typeof o.url === 'string') return o.url;
    for (const v of Array.isArray(o) ? o : Object.values(o)) {
        const u = urlDoResultado(v, fundo + 1);
        if (u) return u;
    }
    return null;
}
/** Só baixa arquivo de um endereço do próprio Hugging Face, por HTTPS (o endereço vem na resposta do Space). */
function enderecoDoHuggingFace(u) {
    try {
        const url = new URL(u);
        return url.protocol === 'https:' && (url.hostname.endsWith('.hf.space') || url.hostname === 'huggingface.co' || url.hostname.endsWith('.huggingface.co'));
    } catch { return false; }
}
/** O tipo pelo CONTEÚDO (os primeiros bytes): PNG, JPEG ou WEBP; o resto é recusado. */
function extensaoDaImagem(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
    if (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
    return null;
}
// Estes modelos não têm prompt negativo: o reforço vai no fim do pedido (como já se faz no Together AI). O filtro de verdade é o do despachante.
const REFORCO_SEGURO = ' Safe for work, family friendly.';
const SPACES_IDENTIFICADOS = Object.freeze({
    zimage: Object.freeze({
        space: 'Tongyi-MAI/Z-Image-Turbo', rota: '/generate', rotulo: 'Z-Image-Turbo', modelo: 'Z-Image-Turbo (Hugging Face)',
        montar(prompt, width, height, seed) {
            const r = resolucaoZImage(width, height);
            return { width: r.width, height: r.height, args: { prompt, resolution: r.valor, seed, steps: 8, shift: 3, random_seed: false, gallery_images: [] } };
        },
    }),
    flux2klein: Object.freeze({
        space: 'black-forest-labs/FLUX.2-klein-4B', rota: '/infer', rotulo: 'FLUX.2 klein', modelo: 'FLUX.2 klein (Hugging Face)',
        montar(prompt, width, height, seed) {
            const t = tamanhoKlein(width, height);
            return { width: t.width, height: t.height, args: { prompt, input_images: [], mode_choice: 'Distilled (4 steps)', seed, randomize_seed: false, width: t.width, height: t.height, num_inference_steps: 4, guidance_scale: 1, prompt_upsampling: false } };
        },
    }),
});
/**
 * Gera num Space identificado. `deps` existe para os testes (sem rede): `conectar(space, opcoes)` devolve o cliente, `baixar` é o fetch do arquivo.
 * O token só é entregue ao cliente do Gradio, e só para um Space da lista; nunca vai para o log.
 */
async function gerarNoSpace(id, prompt, width, height, { seguro = true, signal = null, deps = {} } = {}) {
    const def = SPACES_IDENTIFICADOS[id];
    if (!def || !SPACES_COM_TOKEN.includes(def.space)) throw new Error('Space fora da lista dos identificados');
    const token = deps.token ?? config.hfToken;
    if (!token) throw new Error('HF_TOKEN não configurado');
    logger.info(`[Image] Tentando ${def.rotulo} (Hugging Face, identificado)...`);
    const conectar = deps.conectar ?? (async (space, opcoes) => { const { Client } = await import('@gradio/client'); return Client.connect(space, opcoes); });
    const seed = Math.floor(Math.random() * 1_000_000_000);
    const pedido = def.montar(seguro ? `${prompt}${REFORCO_SEGURO}` : prompt, width, height, seed);
    const client = await conectar(def.space, { token });
    const result = await client.predict(def.rota, pedido.args);
    if (signal?.aborted) throw new Error(`Prazo esgotado: ${def.rotulo}`);
    const url = urlDoResultado(result?.data);
    if (!url || !enderecoDoHuggingFace(url)) throw new Error(`Space ${def.rotulo}: resposta sem imagem`);
    const resposta = await (deps.baixar ?? fetch)(url, { signal: AbortSignal.timeout(30_000) });
    if (!resposta.ok) throw new Error(`Space ${def.rotulo}: download HTTP ${resposta.status}`);
    const buffer = Buffer.from(await resposta.arrayBuffer());
    if (signal?.aborted) throw new Error(`Prazo esgotado: ${def.rotulo}`); // o prazo estourou durante o download: não grava arquivo que ninguém vai entregar
    const ext = extensaoDaImagem(buffer);
    if (!ext || buffer.length > MAX_BYTES_DO_SPACE) throw new Error(`Space ${def.rotulo}: arquivo que não é imagem ou grande demais`);
    const filePath = tempImagePath(seed, ext);
    fs.writeFileSync(filePath, buffer);
    logger.info(`[Image] ${def.rotulo}: imagem salva localmente (${pedido.width}x${pedido.height}, ${buffer.length} bytes)`);
    return { imageUrl: null, localFilePath: filePath, actualSeed: seed, modelName: def.modelo, width: pedido.width, height: pedido.height };
}
const tryZImage = (prompt, _negativo, width, height, extra = {}) => comPrazo('Z-Image-Turbo', (signal) => gerarNoSpace('zimage', prompt, width, height, { ...extra, signal }));
const tryFlux2Klein = (prompt, _negativo, width, height, extra = {}) => comPrazo('FLUX.2 klein', (signal) => gerarNoSpace('flux2klein', prompt, width, height, { ...extra, signal }));
/** Faltou cota do ZeroGPU (a da conta ou a anônima)? A mensagem é do Hugging Face e não repete o pedido. */
function faltouCota(err) {
    return /ZeroGPU/i.test(String(err?.message ?? err ?? '').slice(0, 400));
}
// A fila dos provedores. Os identificados entram na frente só com YUI_ARTES=true; o resto é a fila de sempre.
// (A Stability AI saiu em 27/12/2026: a empresa aposentou a API, que passou a responder HTTP 410 "endpoint_sunset" a todo pedido.)
const PROVEDORES_IDENTIFICADOS = Object.freeze([
    { id: 'zimage', name: 'Z-Image-Turbo', fn: tryZImage, conta: true },
    { id: 'flux2klein', name: 'FLUX.2 klein', fn: tryFlux2Klein, conta: true },
]);
const PROVEDORES_DE_SEMPRE = Object.freeze([
    { id: 'gradio', name: 'Gradio/SDXL-Flash', fn: tryGradioSDXL },
    { id: 'huggingface', name: 'HuggingFace/FLUX', fn: tryHuggingFace },
    { id: 'stablehorde', name: 'StableHorde', fn: tryStableHorde },
    { id: 'together', name: 'Together AI', fn: tryTogetherAI },
    { id: 'pollinations', name: 'Pollinations AI', fn: tryPollinations },
]);
/** Os provedores na ordem em que são tentados. `provider` escolhe um só (o /yui-imagem); nome desconhecido = a fila inteira, como sempre. */
function filaDosProvedores({ artes = false, provider = 'auto' } = {}) {
    const fila = artes ? [...PROVEDORES_IDENTIFICADOS, ...PROVEDORES_DE_SEMPRE] : [...PROVEDORES_DE_SEMPRE];
    if (provider && provider !== 'auto') {
        const escolhido = [...PROVEDORES_IDENTIFICADOS, ...PROVEDORES_DE_SEMPRE].find((p) => p.id === provider);
        if (escolhido) return [escolhido];
    }
    return fila;
}
async function generateImage(prompt, negativePrompt = '', width = 1024, height = 1024, options = {}) {
    const { provider = 'auto', bypassSafety = false } = options;
    // B9: só o tamanho do prompt (o texto é do usuário e não vai para o log).
    logger.info(`[ImageHandler] Geração de imagem | Provedor: ${String(provider).slice(0, 30)} | Prompt: ${String(prompt ?? '').length} caracteres`);
    const finalNegative = bypassSafety ? negativePrompt : enforceSafetyNegative(negativePrompt);
    // Recolhe imagens temporárias que ficaram para trás (entrega que falhou, reinício no meio): no máximo uma varredura a cada 10 minutos.
    if (Date.now() - ultimaVarredura > VARREDURA_INTERVALO_MS) {
        ultimaVarredura = Date.now();
        try {
            const n = limparImagensTemporarias();
            if (n > 0) logger.info(`[ImageHandler] ${n} imagem(ns) temporária(s) antiga(s) apagada(s).`);
        } catch { /* melhor esforço */ }
    }
    // O /yui-imagem deixa a pessoa dizer o que NÃO quer na imagem (negative_prompt). Os geradores identificados não têm prompt negativo:
    // com um negativo digitado pela pessoa eles ficam de fora, para o pedido dela continuar valendo. (Na conversa o negativo é só o reforço de
    // segurança do despachante, que nesses geradores vai no fim do pedido.)
    const negativoDaPessoa = bypassSafety && String(negativePrompt ?? '').trim() !== '';
    const providersToTry = options.fila ?? filaDosProvedores({ artes: artesLigadas() && !negativoDaPessoa, provider });
    let semCotaNaConta = false; // os identificados dividem a cota da mesma conta: faltou em um, falta no outro
    for (const p of providersToTry) {
        if (p.conta && semCotaNaConta) {
            logger.info(`[ImageHandler] ${p.name} pulado: a cota da conta acabou por hoje.`);
            continue;
        }
        try {
            const result = await p.fn(prompt, finalNegative, width, height, { seguro: !bypassSafety });
            if (result) {
                logger.info(`[ImageHandler] ✅ Sucesso via ${p.name}`);
                return result;
            }
        } catch (err) {
            if (p.conta && faltouCota(err)) semCotaNaConta = true;
            logger.warn(`[ImageHandler] ❌ ${p.name} falhou (${briefError(err)})`);
        }
    }
    logger.error(`[ImageHandler] CRITICAL: Fallback failed para a lista de provedores tentados (${providersToTry.map(p => p.id).join(', ')}).`);
    return null;
}
export { generateImage, limparImagensTemporarias, tempImagePath, comPrazo, filaDosProvedores, gerarNoSpace, resolucaoZImage, tamanhoKlein, urlDoResultado, enderecoDoHuggingFace, extensaoDaImagem, faltouCota, SPACES_COM_TOKEN };
export default { generateImage };
