import axios from 'axios';
import FormData from 'form-data';
import dotenv from 'dotenv';
import { splitKeys } from '../gateway/providers.js';
import { currentGeminiModel, GEMINI_FAST } from '../utils/geminiModels.js';
dotenv.config();

const STT_PROVIDERS_CONFIG = {
    GROQ: true,
    WITAI: true,
    GEMINI: true,
    HUGGINGFACE: true,
    OPENAI: true,
    LOCAL: true
};

function isPlaceholderKey(key) {
    if (!key || typeof key !== 'string') return true;
    const k = key.toLowerCase().trim();
    return k.includes('sua_chave') || k.includes('suas_chave') || k.includes('seu_token') || k.includes('your_key') || k.includes('placeholder') || k.length < 10;
}

// Formatos que o Wit.ai aceita (os outros pulam o Wit): wav, mp3 e ogg.
const WIT_CONTENT_TYPES = { 'audio/wav': 'audio/wav', 'audio/wave': 'audio/wav', 'audio/x-wav': 'audio/wav', 'audio/mpeg': 'audio/mpeg3', 'audio/mp3': 'audio/mpeg3', 'audio/ogg': 'audio/ogg' };

// Formatos de cada provedor (só valem quando quem chama diz o mimeType; sem ele tudo segue como WAV, como sempre). Provedor que não aceita o formato é pulado.
const MIMES_WHISPER = new Set(['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/flac']); // Groq, OpenAI e HuggingFace: sem AAC puro
const MIMES_GEMINI = new Set(['audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/flac', 'audio/aac']);

// Prazo da Groq proporcional ao tamanho: mínimo 10 s, máximo 60 s (sem mimeType, ficam os 10 s de sempre).
function groqTimeoutMs(bytes) {
    return Math.min(60000, Math.max(10000, 10000 + Math.floor((Number(bytes) || 0) / (1024 * 1024)) * 5000));
}

async function transcribeWithGroq(audioBuffer, apiKey, filename, mimeType = 'audio/wav', timeoutMs = 10000) {
    const formData = new FormData();
    formData.append('file', audioBuffer, { filename, contentType: mimeType });
    formData.append('model', 'whisper-large-v3-turbo');
    formData.append('language', 'pt');
    formData.append('response_format', 'json');
    formData.append('prompt', 'Yui, assistente virtual Yui, fale com a Yui.');

    const response = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', formData, {
        headers: {
            ...formData.getHeaders(),
            'Authorization': `Bearer ${apiKey}`
        },
        timeout: timeoutMs
    });

    if (response.data && response.data.text) {
        return response.data.text.trim();
    }
    return null;
}

async function transcribeWithGemini(audioBuffer, apiKey, mimeType = 'audio/wav') {
    const base64Audio = audioBuffer.toString('base64');
    // Sem modelo escolhido, ou com um já aposentado pelo Google, vai o rápido atual, que aceita áudio.
    const model = currentGeminiModel(process.env.GEMINI_MODEL_FALLBACK, GEMINI_FAST);
    // A chave vai no cabeçalho x-goog-api-key, nunca na URL (URL aparece em log, mensagem de erro e proxy).
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

    const payload = {
        contents: [
            {
                parts: [
                    { text: 'Transcreva exatamente o áudio em português fornecido. Retorne APENAS o texto falado, sem saudações ou comentários.' },
                    {
                        inlineData: {
                            mimeType,
                            data: base64Audio
                        }
                    }
                ]
            }
        ]
    };

    const response = await axios.post(url, payload, {
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        timeout: 12000
    });

    const text = response.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (text) {
        return text.trim();
    }
    return null;
}

// Uma chave por vez. Só passa para a próxima quando o Google recusa o pedido (chave inválida, limite dela): fora do ar ou lento, outra chave só faria a pessoa esperar.
async function transcribeWithGeminiKeys(audioBuffer, keys, mimeType) {
    let limite = null; // um 429 no caminho é o motivo que interessa a quem chama
    for (const [i, key] of keys.entries()) {
        try {
            return await transcribeWithGemini(audioBuffer, key, mimeType);
        } catch (error) {
            const status = error.response?.status;
            if (status === 429) limite = error;
            if (i === keys.length - 1 || !(status >= 400 && status < 500)) throw limite ?? error;
        }
    }
}

async function transcribeWithWitAi(audioBuffer, token, contentType = 'audio/wav') {
    const response = await axios.post('https://api.wit.ai/speech?v=20230215', audioBuffer, {
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': contentType
        },
        timeout: 10000
    });

    const rawData = typeof response.data === 'string' ? response.data : JSON.stringify(response.data);
    const matches = rawData.match(/\{[\s\S]*?\}(?=\s*\{|$)/g);
    if (matches && matches.length > 0) {
        for (let i = matches.length - 1; i >= 0; i--) {
            try {
                const parsed = JSON.parse(matches[i]);
                if (parsed.text && parsed.text.trim()) {
                    return parsed.text.trim();
                }
            } catch (_) {}
        }
    }
    return null;
}

async function transcribeWithHuggingFace(audioBuffer, token, contentType = 'audio/wav') {
    const endpoint = process.env.HF_STT_URL || 'https://router.huggingface.co/hf-inference/models/openai/whisper-large-v3-turbo';

    const response = await axios.post(endpoint, audioBuffer, {
        headers: {
            'Authorization': `Bearer ${token}`,
            'Content-Type': contentType
        },
        timeout: 12000
    });

    if (response.data && response.data.text) {
        return response.data.text.trim();
    }
    return null;
}

async function transcribeWithOpenAI(audioBuffer, apiKey, filename, mimeType = 'audio/wav') {
    const formData = new FormData();
    formData.append('file', audioBuffer, { filename, contentType: mimeType });
    formData.append('model', 'whisper-1');
    formData.append('language', 'pt');
    formData.append('response_format', 'json');
    formData.append('prompt', 'Yui, assistente virtual Yui, fale com a Yui.');

    const endpoint = process.env.OPENAI_STT_URL || 'https://api.openai.com/v1/audio/transcriptions';

    const response = await axios.post(endpoint, formData, {
        headers: {
            ...formData.getHeaders(),
            'Authorization': `Bearer ${apiKey}`
        },
        timeout: 12000
    });

    if (response.data && response.data.text) {
        return response.data.text.trim();
    }
    return null;
}

async function transcribeWithLocal(audioBuffer, localUrl, filename, mimeType = 'audio/wav') {
    const formData = new FormData();
    formData.append('file', audioBuffer, { filename, contentType: mimeType });
    formData.append('language', 'pt');

    const headers = { ...formData.getHeaders() };
    if (process.env.LM_STUDIO_API_KEY) {
        headers['Authorization'] = `Bearer ${process.env.LM_STUDIO_API_KEY}`;
    }

    const response = await axios.post(localUrl, formData, {
        headers,
        timeout: 15000
    });

    if (response.data && response.data.text) {
        return response.data.text.trim();
    }
    return null;
}

/**
 * Núcleo da transcrição: devolve { text, provider } (text = string, null ou { isRateLimit }).
 * `mimeType` ausente = WAV, como sempre (call de voz e rádio).
 */
async function transcribeCore(audioBuffer, filename, mimeType) {
    const providers = [];
    const mime = String(mimeType || 'audio/wav').split(';')[0].trim().toLowerCase() || 'audio/wav';
    const witType = WIT_CONTENT_TYPES[mime] || null;
    const explicito = Boolean(mimeType);
    const aceita = (conjunto) => !explicito || conjunto.has(mime);

    const groqKeysRaw = process.env.GROQ_API_KEY || '';
    if (STT_PROVIDERS_CONFIG.GROQ && groqKeysRaw && aceita(MIMES_WHISPER)) {
        const keys = groqKeysRaw.split(',').map(k => k.trim()).filter(k => !isPlaceholderKey(k));
        keys.forEach((k, idx) => {
            providers.push({
                name: `Groq (Chave ${idx + 1})`,
                fn: () => transcribeWithGroq(audioBuffer, k, filename, mime, mimeType ? groqTimeoutMs(audioBuffer.length) : 10000)
            });
        });
    }

    const witToken = process.env.WITAI_TOKEN || process.env.WIT_AI_KEY;
    if (STT_PROVIDERS_CONFIG.WITAI && !isPlaceholderKey(witToken) && witType) {
        providers.push({
            name: 'Discord Speech / Wit.ai',
            fn: () => transcribeWithWitAi(audioBuffer, witToken, witType)
        });
    }

    // As mesmas chaves gratuitas do Gateway: as do .env e as cadastradas pelo app (que entram em GEMINI_API_KEYS). A chave paga fica de fora.
    const geminiKeys = splitKeys(process.env.GEMINI_API_KEYS, process.env.GEMINI_API_KEY).filter(k => !isPlaceholderKey(k));
    if (STT_PROVIDERS_CONFIG.GEMINI && geminiKeys.length && aceita(MIMES_GEMINI)) {
        providers.push({
            name: 'Gemini Flash Audio (Google API)',
            fn: () => transcribeWithGeminiKeys(audioBuffer, geminiKeys, mime)
        });
    }

    const hfToken = process.env.HF_TOKEN;
    if (STT_PROVIDERS_CONFIG.HUGGINGFACE && !isPlaceholderKey(hfToken) && aceita(MIMES_WHISPER)) {
        providers.push({
            name: 'HuggingFace STT',
            fn: () => transcribeWithHuggingFace(audioBuffer, hfToken, mime)
        });
    }

    const openAiKey = process.env.OPENAI_API_KEY || process.env.OPENAI_STT_KEY;
    if (STT_PROVIDERS_CONFIG.OPENAI && !isPlaceholderKey(openAiKey) && aceita(MIMES_WHISPER)) {
        providers.push({
            name: 'OpenAI Whisper',
            fn: () => transcribeWithOpenAI(audioBuffer, openAiKey, filename, mime)
        });
    }

    const localSttUrl = process.env.LOCAL_STT_URL || process.env.WHISPER_LOCAL_URL;
    if (STT_PROVIDERS_CONFIG.LOCAL && localSttUrl) {
        providers.push({
            name: 'Local Whisper STT',
            fn: () => transcribeWithLocal(audioBuffer, localSttUrl, filename, mime)
        });
    }

    if (providers.length === 0) {
        console.error('[STT] ❌ Nenhuma chave/provedor de STT válido configurado no .env');
        return { text: null, provider: null };
    }

    let lastRateLimit = null;
    let respondeuVazio = false; // algum provedor respondeu sem erro, mas sem texto (áudio sem fala)

    for (let i = 0; i < providers.length; i++) {
        const provider = providers[i];
        try {
            const text = await provider.fn();
            if (text) {
                if (i > 0) {
                    console.log(`[STT] ✅ Transcrito com sucesso via Fallback: ${provider.name}`);
                }
                return { text, provider: provider.name };
            }
            respondeuVazio = true;
        } catch (error) {
            const status = error.response?.status;
            const isRate = status === 429 || status === 492 || error.response?.data?.error?.code === 'rate_limit_exceeded';

            if (isRate) {
                lastRateLimit = { isRateLimit: true, status, message: error.response?.data?.error?.message || 'Rate limit' };
            }

            console.warn(`[STT] ⚠️ Falha no provedor ${provider.name} (Status: ${status || 'Erro de Conexão'}). Tentando próximo fallback...`);
        }
    }

    if (lastRateLimit) {
        console.error('[STT] ❌ Todos os provedores de STT ativos atingiram limite de requisições.');
        return { text: lastRateLimit, provider: null };
    }

    return { text: null, provider: null, vazio: respondeuVazio };
}

async function transcribeAudio(audioBuffer, filename = 'speech.wav', { mimeType } = {}) {
    return (await transcribeCore(audioBuffer, filename, mimeType)).text;
}

/** Igual a transcribeAudio, mas devolve { text, provider, vazio }: o provedor que respondeu e se algum respondeu sem texto (áudio sem fala). */
async function transcribeAudioDetalhado(audioBuffer, filename = 'speech.wav', { mimeType } = {}) {
    return transcribeCore(audioBuffer, filename, mimeType);
}

export { transcribeAudio, transcribeAudioDetalhado, STT_PROVIDERS_CONFIG };

export default {
    transcribeAudio,
    transcribeAudioDetalhado,
    STT_PROVIDERS_CONFIG
};
