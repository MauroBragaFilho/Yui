import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import config from '../config.js';
import dotenv from 'dotenv';
import { logger } from '../utils/logger.js';
dotenv.config();
// O prompt de imagem é texto do usuário: NUNCA vai para o log (só o tamanho). Os erros dos provedores trazem o corpo da resposta depois de
// "HTTP nnn:" ou de "content-type inesperado", e esse corpo pode repetir o prompt. No log fica só o motivo, curto: a mensagem só entra se
// for uma das NOSSAS (começa com o nome do provedor ou da chave) ou um erro de rede conhecido, e sempre cortada antes do corpo; qualquer
// outra (erro de biblioteca, do Gradio, de JSON) entra só com o nome e o código do erro.
const OWN_ERROR_RE = /^(?:Prazo esgotado|HF_TOKEN|TOGETHER_API_KEY|STABILITY_API_KEY|URL da imagem|Stable Horde|Together AI|HuggingFace|Pollinations|Stability AI|Gradio download|fetch failed$|The operation was aborted due to timeout$|This operation was aborted$)/;
function briefError(err) {
    const name = String(err?.name || 'Error').slice(0, 40);
    const msg = String(err?.message ?? err ?? '').slice(0, 2000);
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
            if (!/^image_.*\.(png|webp)$/i.test(nome)) continue;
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
async function tryStabilityAI(prompt, negativePrompt, width, height) {
    const apiKey = config.getStabilityKey();
    if (!apiKey) throw new Error('STABILITY_API_KEY não configurado');
    logger.info('[Image 0/6] Tentando Stability AI (Ultra)...');
    
    const formData = new FormData();
    formData.append('prompt', prompt);
    formData.append('negative_prompt', negativePrompt);
    formData.append('output_format', 'webp');
    formData.append('aspect_ratio', width > height ? '16:9' : (height > width ? '9:16' : '1:1'));

    const response = await fetch('https://api.stability.ai/v2beta/stable-image/generate/ultra', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${apiKey}`,
            'Accept': 'image/*'
        },
        body: formData,
        signal: AbortSignal.timeout(60_000),
    });

    if (!response.ok) {
        const errText = await response.text();
        throw new Error(`Stability AI HTTP ${response.status}: ${errText.substring(0, 200)}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const seed = Math.floor(Math.random() * 1e9);
    const filePath = tempImagePath(seed, 'webp');
    fs.writeFileSync(filePath, buffer);
    return { imageUrl: null, localFilePath: filePath, actualSeed: seed, modelName: 'Stable Image Ultra (Stability AI)' };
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
    const allProviders = [
        { id: 'stability',    name: 'Stability AI',      fn: tryStabilityAI },
        { id: 'gradio',       name: 'Gradio/SDXL-Flash', fn: tryGradioSDXL },
        { id: 'huggingface',  name: 'HuggingFace/FLUX',  fn: tryHuggingFace },
        { id: 'stablehorde',  name: 'StableHorde',       fn: tryStableHorde },
        { id: 'together',     name: 'Together AI',       fn: tryTogetherAI },
        { id: 'pollinations', name: 'Pollinations AI',   fn: tryPollinations },
    ];
    let providersToTry = allProviders;
    if (provider && provider !== 'auto') {
        const selected = allProviders.find(p => p.id === provider);
        if (selected) providersToTry = [selected];
    }
    for (const p of providersToTry) {
        try {
            const result = await p.fn(prompt, finalNegative, width, height);
            if (result) {
                logger.info(`[ImageHandler] ✅ Sucesso via ${p.name}`);
                return result;
            }
        } catch (err) {
            logger.warn(`[ImageHandler] ❌ ${p.name} falhou (${briefError(err)})`);
        }
    }
    logger.error(`[ImageHandler] CRITICAL: Fallback failed para a lista de provedores tentados (${providersToTry.map(p => p.id).join(', ')}).`);
    return null;
}
export { generateImage, limparImagensTemporarias, tempImagePath, comPrazo };
export default { generateImage };
