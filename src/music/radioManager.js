import {
    joinVoiceChannel,
    getVoiceConnection,
    VoiceConnectionStatus,
    entersState,
    EndBehaviorType
} from '@discordjs/voice';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import prism from 'prism-media';
import { transcribeAudio } from '../services/sttService.js';
import {
    createSession,
    getSession,
    destroySession,
    updateSession,
    nextTrack,
    prevTrack,
    skipToTrack,
    addTrackToQueue,
    toggleVoiceListening,
    setLoopMode,
    toggleShuffle,
    removeTrackFromPlaylist,
    stopRadio
} from './radioDatabase.js';
import { playTrack, pausePlayer, resumePlayer, stopPlayer, updateEmbed } from './radioAudioPlayer.js';
import { buildRadioEmbed } from './radioEmbed.js';
import { resolveInput } from './radioProviders.js';
import { prefetchNextTrack, cleanupSessionAudioFiles } from './radioPrefetcher.js';
import { logger } from '../utils/logger.js';
import { neutralizeMassMentions } from '../discord/mentions.js';
import { isOpusAvailable } from '../utils/binaries.js';
import { interruptSpeech } from '../services/tts/index.js';
import {
    VOICE_UNAVAILABLE_MESSAGE,
    attachConnectionSafety,
    attachSpeakingListener,
    createSpeakerGuard,
    errMsg
} from '../utils/voiceSafety.js';

const radioAmbiguousSessions = new Map();
const userLastVoiceCommand = new Map();

// As mensagens que o rádio manda no canal levam eco de dados externos (título e artista da faixa, busca vinda da voz ou do modelo).
// Só quem deu o comando (o autor, marcado no começo do texto) pode ser notificado: @everyone, @here, cargo (<@&id>) e outro usuário
// no título nunca notificam (M3). `users` só aceita um ID de verdade (15 a 25 dígitos); qualquer outra coisa não notifica ninguém.
function radioAllowedMentions(userId) {
    const id = String(userId ?? '');
    return { parse: [], users: /^\d{15,25}$/.test(id) ? [id] : [] };
}

/** Texto do rádio sem marcação em massa (insere um caractere invisível em @everyone e @here). */
function radioSafeText(text) {
    return neutralizeMassMentions(String(text ?? ''));
}

const RADIO_TRIGGER_REGEX = /\b(yui|yuin|yuis|yuih|yuii|yuie|yuia|yuio|yukari|yukare|yukary|yukarii|yukarie|yukaris|yucari|yucare|yucary|yucarii|yucaris|yucario|yucaru|yukar|yukar|ikari|ikare|ikary|ikarii|ikaris|icari|icare|icaro|icary|icarii|icaris|icara|icaras|icaros|ikario|icario|ikaru|icaru|ikar|icar|ricardo|ricard|ricardi|ricari|ricare|rikari|rikare|ricario|ricarto|recari|recaro|ricar|ricardin|ricardinho|ficari|ficare|vicari|vicare|ficardo|vicardo|dicari|dicare|kikari|kicari|ticari|ih\s*cari|e\s*cari|eh\s*cari|i\s*cari|re\s*cari|ri\s*cari|hi\s*cari|he\s*cari|a\s*cari|o\s*cari|ei\s*cari|oh\s*cari|oi\s*cari)\b/i;

function createWavHeader(pcmLength, sampleRate = 48000, numChannels = 2, bitsPerSample = 16) {
    const header = Buffer.alloc(44);
    const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
    const blockAlign = (numChannels * bitsPerSample) / 8;
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcmLength, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(numChannels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcmLength, 40);
    return header;
}

function calculatePcmRms(pcmBuffer) {
    if (!pcmBuffer || pcmBuffer.length < 2) return 0;
    const numSamples = Math.floor(pcmBuffer.length / 2);
    let sumSquares = 0;
    for (let i = 0; i < numSamples; i++) {
        const sample = pcmBuffer.readInt16LE(i * 2);
        sumSquares += sample * sample;
    }
    return Math.sqrt(sumSquares / numSamples);
}

async function startRadioMode(member, textChannel, client) {
    const voiceChannel = member?.voice?.channel;
    if (!voiceChannel) return { success: false, error: '⚠️ Você precisa estar em um canal de voz para ativar o Modo Rádio.' };
    return startRadioIn(voiceChannel, textChannel, client, { requestedBy: member?.id });
}

/**
 * Painel (lacunas do painel, item 10): liga o Modo Rádio num canal de voz e num canal de texto ESCOLHIDOS, sem ninguém precisar estar na call.
 * É o mesmo miolo do /modo-radio (startRadioIn): Opus, sessão (createSession), embed no canal de texto, escuta por voz e saída do canal vazio. A única
 * diferença: o canal pode começar vazio, então a saída automática espera `esperaSemNinguemMs` antes de valer. Quem escolhe e valida os canais (do
 * servidor, com permissão de entrar e falar / escrever) é o painel (src/core/api/radioAdmin.js: canaisDoRadio).
 */
async function startRadioInChannel(voiceChannel, textChannel, client, { esperaSemNinguemMs = 0 } = {}) {
    if (!voiceChannel?.guild?.id || !textChannel) return { success: false, error: '❌ Canal de voz ou de texto inválido.' };
    return startRadioIn(voiceChannel, textChannel, client, { requestedBy: 'painel', esperaSemNinguemMs });
}

// Queda de conexão: mudança de canal/região ou soluço de rede reconecta sozinha em segundos (o @discordjs/voice volta para
// Signalling/Connecting). Só encerra o rádio se a reconexão não vier. Uma espera por vez por servidor.
const radioReconnecting = new Set();
const RADIO_RECONNECT_START_MS = 5000;
const RADIO_RECONNECT_READY_MS = 20000;

/**
 * Trata o evento Disconnected da conexão do rádio. As dependências são injetáveis para teste (`enters`, `deps`).
 * @returns {Promise<'reconectou'|'encerrou'|'ignorado'>}
 */
async function handleRadioDisconnected({ connection, guildId, textChannel, enters = entersState, deps = {} }) {
    const d = { getSession, stopPlayer, destroySession, cleanupSessionAudioFiles, log: logger, ...deps };
    try {
        if (radioReconnecting.has(guildId)) return 'ignorado';
        const s0 = d.getSession(guildId);
        if (!s0 || s0._leaving) return 'ignorado';
        radioReconnecting.add(guildId);
        try {
            let voltou = false;
            try {
                // Promise.any (e não race): basta UM dos dois estados chegar; a falha por tempo de um não pode abortar o outro.
                await Promise.any([
                    enters(connection, VoiceConnectionStatus.Signalling, RADIO_RECONNECT_START_MS),
                    enters(connection, VoiceConnectionStatus.Connecting, RADIO_RECONNECT_START_MS)
                ]);
                await enters(connection, VoiceConnectionStatus.Ready, RADIO_RECONNECT_READY_MS);
                voltou = true;
            } catch (_) { /* sem reconexão: segue para o encerramento */ }

            const s = d.getSession(guildId);
            if (!s || s._leaving) return 'ignorado'; // a saída normal (ou outro caminho) já cuida
            if (voltou) {
                d.log.info(`[Radio] Conexão de voz voltou sozinha (servidor ${guildId}); o rádio segue.`);
                return 'reconectou';
            }
            d.log.info(`[Radio] Desconectada do canal de voz (servidor ${guildId}) e sem reconexão; encerrando a sessão do rádio.`);
            d.stopPlayer(guildId);
            if (s.embedMessageId && textChannel) {
                try {
                    const embedMsg = await textChannel.messages.fetch(s.embedMessageId);
                    await embedMsg?.delete?.().catch(() => {});
                } catch (_) {}
            }
            d.cleanupSessionAudioFiles(s);
            d.destroySession(guildId);
            try { connection.destroy(); } catch (_) {}
            return 'encerrou';
        } finally {
            radioReconnecting.delete(guildId);
        }
    } catch (err) {
        try { d.log.warn(`[Radio] Falha ao tratar a desconexão (servidor ${guildId}): ${errMsg(err)}`); } catch (_) {}
        return 'ignorado';
    }
}

async function startRadioIn(voiceChannel, textChannel, client, { requestedBy = null, esperaSemNinguemMs = 0 } = {}) {
    const guildId = voiceChannel.guild.id;

    // Sem o codificador Opus o rádio quebra na primeira música: recusa agora, com aviso claro.
    if (!isOpusAvailable()) {
        logger.error(`[Radio] Modo Rádio recusado: voz sem codificador Opus (usuário ${requestedBy}, servidor ${guildId}).`);
        return { success: false, error: VOICE_UNAVAILABLE_MESSAGE };
    }

    logger.info(`[Radio] Modo Rádio pedido por ${requestedBy} no servidor ${guildId} (canal de voz ${voiceChannel.id}).`);
    const existingSession = getSession(guildId);

    const existingConn = getVoiceConnection(guildId);

    if (existingSession) {
        if (existingSession.voiceChannelId !== voiceChannel.id) {
            return { success: false, error: '⚠️ Já estou em outro canal de voz em modo rádio neste servidor.' };
        }

        // Se a escuta por voz foi desligada por falhas seguidas, pedir o Modo Rádio de novo a religa.
        try {
            const anterior = existingConn && radioReceiverListeners.get(existingConn.receiver);
            if (anterior?.handle.guard.isDisabled()) {
                setupRadioVoiceReceiver(existingConn, guildId, textChannel, client, voiceChannel);
                logger.info(`[Radio] Escuta por voz religada a pedido de ${requestedBy} (servidor ${guildId}).`);
            }
        } catch (err) {
            logger.warn(`[Radio] Não foi possível religar a escuta por voz (servidor ${guildId}): ${errMsg(err)}`);
        }

        const { embeds, components } = buildRadioEmbed(existingSession);
        const msg = await textChannel.send({ embeds, components });

        if (existingSession.embedMessageId) {
            try {
                const oldMsg = await textChannel.messages.fetch(existingSession.embedMessageId);
                await oldMsg.delete().catch(() => {});
            } catch (_) {}
        }

        updateSession(guildId, { embedMessageId: msg.id, textChannelId: textChannel.id });
        return { success: true };
    }

    if (existingConn) {
        try { existingConn.destroy(); } catch (_) {}
    }

    const connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId,
        adapterCreator: voiceChannel.guild.voiceAdapterCreator,
        selfDeaf: false,
        selfMute: false
    });
    // Sem ouvinte de 'error', um erro de rede de voz vira uncaughtException ("Erro grave").
    attachConnectionSafety(connection, { label: 'Radio', guildId, log: logger });

    try {
        await entersState(connection, VoiceConnectionStatus.Ready, 15000);
    } catch (err) {
        logger.warn(`[Radio] Conexão de voz não ficou pronta (servidor ${guildId}): ${errMsg(err)}`);
        try { connection.destroy(); } catch (_) {}
        return { success: false, error: '❌ Não foi possível conectar ao canal de voz (tempo limite esgotado ou desconectado).' };
    }

    // Daqui até o fim, qualquer falha (import, embed no canal, escuta) deixava a conexão de voz aberta sem sessão: agora encerra tudo.
    try {
    const { isToolDisabled } = await import('../handlers/llmHandler.js');
    const session = createSession(guildId, voiceChannel.id, textChannel.id);
    // A Yui nunca fala por cima da música: se havia resposta falada em curso na call de IA, ela para agora (e com a
    // sessão criada o TTS recusa as próximas). Nunca atrapalha o rádio.
    try { interruptSpeech(guildId, 'radio'); } catch (_) {}
    if (isToolDisabled(guildId, 'radio_voice_stt')) {
        updateSession(guildId, { voiceListening: false, voiceMode: 'OFF' });
    }
    const { embeds, components } = buildRadioEmbed(session);
    const msg = await textChannel.send({ embeds, components });
    updateSession(guildId, { embedMessageId: msg.id });

    connection.on(VoiceConnectionStatus.Disconnected, () => {
        // Nunca lança (a função trata tudo): uma exceção aqui viraria Unhandled Rejection.
        handleRadioDisconnected({ connection, guildId, textChannel }).catch(() => {});
    });

    setupRadioVoiceReceiver(connection, guildId, textChannel, client, voiceChannel);

    const emptyGraceUntil = Date.now() + Math.max(0, Number(esperaSemNinguemMs) || 0);
    connection.on(VoiceConnectionStatus.Ready, () => {
        monitorEmptyChannel(guildId, voiceChannel, textChannel, emptyGraceUntil);
    });
    monitorEmptyChannel(guildId, voiceChannel, textChannel, emptyGraceUntil);

    return { success: true };
    } catch (err) {
        logger.warn(`[Radio] Falha ao montar o Modo Rádio (servidor ${guildId}); encerrando a conexão de voz: ${errMsg(err)}`);
        try { stopPlayer(guildId); } catch (_) {}
        try { destroySession(guildId); } catch (_) {}
        try { connection.destroy(); } catch (_) {}
        return { success: false, error: '❌ Não consegui ligar o Modo Rádio agora. Tente de novo em instantes.' };
    }
}

// Ouvinte de fala por receiver: evita empilhar ouvintes 'start' se o receiver for configurado de novo.
const radioReceiverListeners = new WeakMap();

function setupRadioVoiceReceiver(connection, guildId, textChannel, client, voiceChannel) {
    const receiver = connection.receiver;

    // Já configurado e ainda ativo: reaproveita. Se foi desligado por falhas seguidas, cria outro do zero.
    const existing = radioReceiverListeners.get(receiver);
    if (existing && !existing.handle.guard.isDisabled()) return existing.handle;

    const ctx = { textChannel };
    const guard = createSpeakerGuard();

    // O ouvinte nunca propaga exceção (antes, uma falha aqui virava Unhandled Rejection e a chave do
    // usuário ficava presa), trata erro de stream/decoder, aplica backoff por usuário e desliga a
    // escuta desta sessão depois de falhas seguidas (ver utils/voiceSafety.js).
    const handle = attachSpeakingListener(receiver, {
        label: 'RadioVoice',
        guildId,
        guard,
        log: logger,
        createDecoder: () => new prism.opus.Decoder({ frameSize: 960, channels: 2, rate: 48000 }),
        subscribe: (userId) => receiver.subscribe(userId, {
            end: { behavior: EndBehaviorType.AfterSilence, duration: 1200 }
        }),
        precheck: async (userId) => {
            const { isToolDisabled } = await import('../handlers/llmHandler.js');
            if (isToolDisabled(guildId, 'radio_voice_stt')) return false;

            const session = getSession(guildId);
            const currentVoiceMode = session?.voiceMode || (session?.voiceListening ? 'IA' : 'OFF');
            if (!session || currentVoiceMode === 'OFF') return false;

            const member = voiceChannel.members?.get(userId);
            if (member && (member.voice.selfMute || member.voice.serverMute)) return false;
            return true;
        },
        onAudio: (userId, pcmBuffer) => handleRadioCapturedAudio(pcmBuffer, userId, guildId, ctx.textChannel, client),
        onTrip: async () => {
            try {
                if (!ctx.textChannel) return;
                const msg = await ctx.textChannel.send('⚠️ Tive problemas repetidos para captar o áudio e desliguei a escuta por voz do Rádio nesta sessão. Para tentar de novo, reative o Modo Rádio.');
                setTimeout(() => { msg?.delete?.().catch(() => {}); }, 30000);
            } catch (_) {}
        }
    });

    radioReceiverListeners.set(receiver, { handle, ctx });
    return handle;
}

// Processa a fala já decodificada (PCM): filtros, transcrição, gatilho e comando.
async function handleRadioCapturedAudio(pcmBuffer, userId, guildId, textChannel, client) {
    if (pcmBuffer.length < 9600) return;

    const rms = calculatePcmRms(pcmBuffer);
    if (rms < 250) return;

    const wavHeader = createWavHeader(pcmBuffer.length);
    const wavBuffer = Buffer.concat([wavHeader, pcmBuffer]);
    const result = await transcribeAudio(wavBuffer);
    if (!result) return;

    if (typeof result === 'object' && result.isRateLimit) {
        logger.warn(`[RadioVoice] Limite de API Whisper/Groq atingido (${result.status}) no servidor ${guildId}. Desativando escuta por 1 minuto.`);
        updateSession(guildId, { voiceListening: false, voiceMode: 'OFF' });
        await updateEmbed(guildId, textChannel, client);

        if (textChannel) {
            try {
                const msg = await textChannel.send('⚠️ **Limite de requisições da API de voz (Whisper) atingido!** A escuta por voz do Rádio foi desativada temporariamente por **1 minuto**.');
                setTimeout(() => { msg?.delete?.().catch(() => {}); }, 15000);
            } catch (_) {}
        }

        setTimeout(async () => {
            try {
                const currentSession = getSession(guildId);
                if (currentSession) {
                    updateSession(guildId, { voiceListening: true, voiceMode: 'DIRECT' });
                    await updateEmbed(guildId, textChannel, client);
                    if (textChannel) {
                        try {
                            const msg = await textChannel.send('✅ **Escuta de voz do Rádio reativada!** Você já pode enviar comandos por voz novamente.');
                            setTimeout(() => { msg?.delete?.().catch(() => {}); }, 10000);
                        } catch (_) {}
                    }
                }
            } catch (err) {
                logger.warn(`[RadioVoice] Falha ao reativar a escuta de voz (servidor ${guildId}): ${errMsg(err)}`);
            }
        }, 60000);

        return;
    }

    const text = typeof result === 'string' ? result : '';
    if (!text) return;

    const lower = text.toLowerCase();

    const STT_HALLUCINATIONS = [
        'assistente virtual',
        'legendas pela comunidade',
        'subtítulos',
        'subtitulos',
        'obrigado por assistir',
        'inscreva-se',
        'curta e compartilhe',
        'transcrição',
        'transcricao',
        'amara.org',
        'fale com a yui',
        'fale com yui',
        'falar com a yui',
        'falar com yui',
        'conversar com a yui',
        'conversar com yui',
        'fale com a',
        'falar com a',
        'fale com o',
        'falar com o'
    ];

    // Os logs de voz não guardam o texto transcrito (privacidade): só tamanhos e metadados.
    if (STT_HALLUCINATIONS.some(h => lower.includes(h))) {
        logger.info(`[RadioVoice] Alucinação de STT/ruído ignorada (${text.length} caracteres, servidor ${guildId}).`);
        return;
    }

    const triggerMatch = lower.match(RADIO_TRIGGER_REGEX);
    if (!triggerMatch) return;

    const matchedWord = triggerMatch[0];
    logger.info(`[RadioVoice] Gatilho acionado por "${matchedWord}" (usuário ${userId}, servidor ${guildId}).`);

    const userKey = `${guildId}_${userId}`;
    const now = Date.now();
    const lastTime = userLastVoiceCommand.get(userKey) || 0;
    if (now - lastTime < 3000) {
        logger.info(`[RadioVoice] Comando de voz de ${userId} ignorado por debounce (menos de 3s).`);
        return;
    }

    const matchIndex = triggerMatch.index;
    let prompt = text.substring(matchIndex + matchedWord.length).replace(/^[,\s.!?-]+/, '').trim();
    prompt = prompt.replace(RADIO_TRIGGER_REGEX, '').replace(/^[,\s.!?-]+/, '').trim();

    if (!prompt || prompt.length < 2) {
        logger.info(`[RadioVoice] Gatilho sem comando depois dele, ignorado (usuário ${userId}, servidor ${guildId}).`);
        return;
    }

    userLastVoiceCommand.set(userKey, now);
    // Relê a sessão: o modo pode ter mudado enquanto a fala era transcrita.
    const session = getSession(guildId);
    if (!session) return;
    const activeMode = session.voiceMode || (session.voiceListening ? 'IA' : 'OFF');
    if (activeMode === 'OFF') return;
    logger.info(`[RadioVoice] Comando de voz (${activeMode}, ${prompt.length} caracteres) de ${userId} no servidor ${guildId}.`);
    if (activeMode === 'DIRECT') {
        await processDirectRadioVoiceCommand(prompt, userId, guildId, textChannel, client);
    } else {
        await processRadioVoiceCommand(prompt, userId, guildId, textChannel, client);
    }
}

// `preParsed` e `notifyOverride` são usados pela conversa (runRadioChatIntent): mesma execução da voz Direct, intenção já decidida
// pelo código e respostas devolvidas ao chat em vez da notificação de 4 s.
async function processDirectRadioVoiceCommand(prompt, userId, guildId, textChannel, client, preParsed = null, notifyOverride = null) {
    let intent = preParsed;
    if (!intent) {
        const { parseRadioIntent } = await import('./radioIntentEngine.js');
        intent = parseRadioIntent(prompt);
    }
    if (!intent) return;

    const session = getSession(guildId);
    if (!session) return;

    const sendNotify = async (msgText) => {
        if (notifyOverride) { notifyOverride(radioSafeText(msgText)); return; }
        if (!textChannel) return;
        try {
            const msg = await textChannel.send({ content: `<@${userId}> [⚡] ${radioSafeText(msgText)}`, allowedMentions: radioAllowedMentions(userId) });
            setTimeout(() => { msg?.delete?.().catch(() => {}); }, 4000);
        } catch (_) {}
    };

    if (intent.type === 'PAUSE') {
        if (session.status === 'PLAYING') {
            await pausePlayer(guildId);
            await updateEmbed(guildId, textChannel, client);
            await sendNotify('Pausando a música.');
        } else {
            await sendNotify('O rádio já está pausado ou parado.');
        }
        return;
    }

    if (intent.type === 'RESUME') {
        if (session.status === 'PAUSED') {
            await resumePlayer(guildId);
            await updateEmbed(guildId, textChannel, client);
            await sendNotify('Retomando a música.');
        } else if (session.status === 'STOPPED') {
            const first = nextTrack(guildId);
            if (first) await playTrack(guildId, first, textChannel, client);
            await updateEmbed(guildId, textChannel, client);
            await sendNotify('Iniciando reprodução.');
        }
        return;
    }

    if (intent.type === 'STOP') {
        stopPlayer(guildId);
        stopRadio(guildId);
        await updateEmbed(guildId, textChannel, client);
        await sendNotify('Parando o rádio.');
        return;
    }

    if (intent.type === 'LEAVE') {
        await sendNotify('Saindo do canal de voz. Até logo!');
        await leaveRadioCall(guildId, textChannel);
        return;
    }

    if (intent.type === 'NEXT') {
        const next = nextTrack(guildId);
        if (next) {
            await playTrack(guildId, next, textChannel, client);
            await sendNotify(`Pulando para: **${next.title}**`);
        } else {
            await updateEmbed(guildId, textChannel, client);
            await sendNotify('Fim da fila do rádio.');
        }
        return;
    }

    if (intent.type === 'PREVIOUS') {
        const prev = prevTrack(guildId);
        if (prev) {
            await playTrack(guildId, prev, textChannel, client);
            await sendNotify(`Voltando para: **${prev.title}**`);
        } else {
            await updateEmbed(guildId, textChannel, client);
            await sendNotify('Nenhuma faixa anterior.');
        }
        return;
    }

    if (intent.type === 'SHUFFLE') {
        const isShuffle = toggleShuffle(guildId);
        await updateEmbed(guildId, textChannel, client);
        await sendNotify(isShuffle ? 'Modo aleatório ativado!' : 'Modo aleatório desativado.');
        return;
    }

    if (intent.type === 'LOOP') {
        const mode = setLoopMode(guildId);
        await updateEmbed(guildId, textChannel, client);
        await sendNotify(`Modo de repetição: **${mode}**`);
        return;
    }

    if (intent.type === 'REMOVE') {
        const result = removeTrackFromPlaylist(guildId, intent.position);
        if (result) {
            if (result.isCurrent) {
                if (result.newCurrentTrack) {
                    await playTrack(guildId, result.newCurrentTrack, textChannel, client);
                } else {
                    stopPlayer(guildId);
                    await updateEmbed(guildId, textChannel, client);
                }
            } else {
                await updateEmbed(guildId, textChannel, client);
            }
            await sendNotify(`Música #${intent.position} (**${result.removedTrack.title}**) removida!`);
        } else {
            await sendNotify(`Não foi possível remover a música na posição #${intent.position}.`);
        }
        return;
    }

    if (intent.type === 'INFO') {
        if (session.currentTrack) {
            await sendNotify(`Tocando agora: **${session.currentTrack.title}** — *${session.currentTrack.artist}*`);
        } else {
            await sendNotify('Nenhuma música tocando no momento.');
        }
        return;
    }

    if (intent.type === 'QUEUE') {
        const { buildQueueEmbed } = await import('./radioEmbed.js');
        const embed = buildQueueEmbed(session);
        if (textChannel) {
            try {
                const msg = await textChannel.send({ content: `<@${userId}> 📜 **Fila do Rádio:**`, embeds: [embed], allowedMentions: radioAllowedMentions(userId) });
                setTimeout(() => { msg?.delete?.().catch(() => {}); }, 10000);
            } catch (_) {}
        }
        return;
    }

    if (intent.type === 'ADD') {
        await sendNotify(`Buscando **"${intent.query}"**...`);
        const result = await resolveInput(intent.query, guildId);

        if (!result || result.type === 'not_found') {
            await sendNotify(`Música não encontrada para **"${intent.query}"**.`);
            return;
        }

        const added = await enqueueRadioResult(guildId, result, userId, textChannel, client);
        if (added.kind === 'playlist') {
            await sendNotify(`✅ **${added.count}** faixas adicionadas à fila!`);
            return;
        }
        if (!added.track) {
            await sendNotify(`Música não encontrada para **"${intent.query}"**.`);
            return;
        }
        await sendNotify(`Adicionada à fila: **${added.track.title}** — *${added.track.artist}*`);
        return;
    }
}

/**
 * Põe na fila o que o resolveInput achou e, com o rádio parado, já toca: a faixa, a 1ª opção de uma busca ambígua ou a playlist inteira (a partir da 1ª
 * faixa nova). É a MESMA regra do pedido por voz Direct e pela conversa (o ADD acima) e a do painel (lacunas do painel, item 10). Não manda mensagem.
 * @returns {Promise<{ kind: 'track'|'playlist'|null, track: object|null, count: number, playing: boolean }>} `playing`: começou a tocar agora.
 */
async function enqueueRadioResult(guildId, result, userId, textChannel, client) {
    const session = getSession(guildId);
    if (!session || !result) return { kind: null, track: null, count: 0, playing: false };
    const isPlayingOrActive = session.status === 'PLAYING' || session.status === 'BUFFERING' || session.status === 'PAUSED';

    if (result.type === 'playlist' && Array.isArray(result.tracks) && result.tracks.length > 0) {
        const firstNewPos = (session.playlist?.length || 0) + 1;
        result.tracks.forEach(t => {
            t.addedBy = userId;
            addTrackToQueue(guildId, t);
        });
        if (!isPlayingOrActive) {
            skipToTrack(guildId, firstNewPos);
            const current = getSession(guildId)?.currentTrack;
            if (current) await playTrack(guildId, current, textChannel, client);
        } else {
            await updateEmbed(guildId, textChannel, client);
            prefetchNextTrack(guildId).catch(() => {});
        }
        return { kind: 'playlist', track: null, count: result.tracks.length, playing: !isPlayingOrActive };
    }

    let trackToAdd = null;
    if (result.type === 'track' && result.track) {
        trackToAdd = { ...result.track, addedBy: userId };
    } else if (result.type === 'ambiguous' && Array.isArray(result.results) && result.results.length > 0) {
        trackToAdd = { ...result.results[0], addedBy: userId };
    }
    if (!trackToAdd) return { kind: null, track: null, count: 0, playing: false };

    const queuePos = addTrackToQueue(guildId, trackToAdd);
    if (!isPlayingOrActive) {
        skipToTrack(guildId, queuePos);
        const current = getSession(guildId)?.currentTrack;
        if (current) await playTrack(guildId, current, textChannel, client);
    } else {
        await updateEmbed(guildId, textChannel, client);
        prefetchNextTrack(guildId).catch(() => {});
    }
    return { kind: 'track', track: trackToAdd, count: 1, playing: !isPlayingOrActive };
}

/** O canal de texto do rádio (o da sessão), pelo cliente do Discord do bot; sem ele, null (o player acha o canal sozinho ao atualizar o embed). */
function radioTextChannelOf(guildId, client) {
    const id = getSession(guildId)?.textChannelId;
    if (!id) return null;
    try { return client?.channels?.cache?.get?.(id) ?? null; } catch (_) { return null; }
}

/**
 * Painel (item 10): pula para a próxima faixa, como o botão e o radio_next_track (nextTrack + playTrack). Fim da fila: só atualiza o embed.
 * @returns {Promise<object|null>} a faixa que começou, ou null.
 */
async function skipRadioTrack(guildId, client) {
    if (!getSession(guildId)) return null;
    const textChannel = radioTextChannelOf(guildId, client);
    const next = nextTrack(guildId);
    if (next) {
        await playTrack(guildId, next, textChannel, client);
        return next;
    }
    await updateEmbed(guildId, textChannel, client);
    return null;
}

/** Painel (item 10): o resolveInput do rádio (Deezer, YouTube, Spotify), o mesmo do pedido por voz/conversa e do radio_play_music. */
function resolveRadioInput(query, guildId) {
    return resolveInput(query, guildId);
}

async function processRadioVoiceCommand(prompt, userId, guildId, textChannel, client) {
    const fs = await import('node:fs');
    const path = await import('node:path');

    const radioMCPToolsPath = path.join(__dirname, 'radioMCPTools.json');
    const radioMCPTools = JSON.parse(fs.readFileSync(radioMCPToolsPath, 'utf-8'));

    const { addToQueue } = await import('../handlers/llmHandler.js');

    const contextMessage = {
        id: `radio_voice_${Date.now()}`,
        isVoice: true,
        isRadioMode: true,
        radioGuildId: guildId,
        radioTextChannel: textChannel,
        radioClient: client,
        radioUserId: userId,
        content: prompt,
        author: {
            id: userId,
            username: textChannel.guild?.members?.cache?.get(userId)?.user?.username || `user_${userId}`,
            bot: false
        },
        guild: textChannel.guild,
        guildId,
        channel: textChannel,
        channelId: textChannel.id,
        mentions: { has: () => false, everyone: false },
        reply: async (payload) => {
            const content = typeof payload === 'string' ? payload : payload?.content || '';
            if (content) {
                try {
                    // O texto vem da IA / do resultado da ferramenta (com título de faixa): só o autor do comando pode ser notificado.
                    const msg = await textChannel.send({ content: radioSafeText(content), allowedMentions: radioAllowedMentions(userId) });
                    setTimeout(() => { msg.delete().catch(() => {}); }, 5000);
                    return msg;
                } catch (_) {}
            }
            return null;
        }
    };

    await addToQueue(prompt, contextMessage, 'mention', {
        radioMode: true,
        radioMCPTools,
        guildId
    });
}

async function leaveRadioCall(guildId, textChannel) {
    const session = getSession(guildId);
    if (session) {
        updateSession(guildId, { _leaving: true });
        if (session.embedMessageId && textChannel) {
            try {
                const embedMsg = await textChannel.messages.fetch(session.embedMessageId);
                await embedMsg?.delete?.().catch(() => {});
            } catch (_) {}
        }
    }

    stopPlayer(guildId);

    const conn = getVoiceConnection(guildId);
    if (conn) {
        try { conn.destroy(); } catch (_) {}
    }

    if (session) {
        cleanupSessionAudioFiles(session);
    }
    destroySession(guildId);

    if (textChannel) {
        try {
            const msg = await textChannel.send('👋 Modo Rádio encerrado. Até logo!');
            setTimeout(() => { msg?.delete?.().catch(() => {}); }, 5000);
        } catch (_) {}
    }
}

// `graceUntil` (painel, item 10): o rádio iniciado sem ninguém na call não sai do canal vazio antes dessa hora (ms). Sem ela, como sempre.
function monitorEmptyChannel(guildId, voiceChannel, textChannel, graceUntil = 0) {
    const CHECK_INTERVAL = 10000;
    const interval = setInterval(() => {
        const session = getSession(guildId);
        if (!session) {
            clearInterval(interval);
            return;
        }
        const humanMembers = voiceChannel.members?.filter(m => !m.user.bot) || new Map();
        if (humanMembers.size === 0 && Date.now() >= graceUntil) {
            clearInterval(interval);
            leaveRadioCall(guildId, textChannel).catch((err) => {
                logger.warn(`[Radio] Falha ao sair do canal vazio (servidor ${guildId}): ${errMsg(err)}`);
            });
        }
    }, CHECK_INTERVAL);
}

function scheduleAmbiguousAutoSelect(pendingKey, messageTarget) {
    const timer = setTimeout(async () => {
        const pending = radioAmbiguousSessions.get(pendingKey);
        if (!pending) return;

        radioAmbiguousSessions.delete(pendingKey);

        const firstTrack = { ...pending.results[0], addedBy: pending.userId };

        try {
            if (messageTarget && typeof messageTarget.edit === 'function') {
                await messageTarget.edit({
                    content: `⏱️ **Tempo esgotado (10s).** Selecionada automaticamente a 1ª opção: **${radioSafeText(firstTrack.title)}**`,
                    allowedMentions: { parse: [] }, // o título vem de um site externo
                    embeds: [],
                    components: []
                });
                setTimeout(() => { messageTarget.delete().catch(() => {}); }, 5000);
            } else if (messageTarget && typeof messageTarget.editReply === 'function') {
                await messageTarget.editReply({
                    content: `⏱️ **Tempo esgotado (10s).** Selecionada automaticamente a 1ª opção: **${radioSafeText(firstTrack.title)}**`,
                    allowedMentions: { parse: [] }, // o título vem de um site externo
                    embeds: [],
                    components: []
                });
                setTimeout(() => { messageTarget.deleteReply().catch(() => {}); }, 5000);
            }
        } catch (_) {}

        const session = getSession(pending.guildId);
        addTrackToQueue(pending.guildId, firstTrack);

        if (!session || session.status === 'STOPPED') {
            const first = nextTrack(pending.guildId);
            if (first) await playTrack(pending.guildId, first, pending.textChannel, pending.client);
        } else {
            await updateEmbed(pending.guildId, pending.textChannel, pending.client);
        }
    }, 10000);

    const pendingObj = radioAmbiguousSessions.get(pendingKey);
    if (pendingObj) {
        pendingObj.timer = timer;
    }
}

const CHAT_KIND_TO_INTENT = { pause: 'PAUSE', resume: 'RESUME', stop: 'STOP', next: 'NEXT', info: 'INFO' };

/**
 * Rádio por conversa (Porta M do chat): a intenção já foi decidida por detectRadioIntent (só pedido direto, em texto, sem anexo/terceiros).
 * Mesmas regras do /modo-radio e dos botões: só em servidor e só quem está no canal de voz (do rádio). Sem rádio ligada, só "tocar" liga
 * (via startRadioMode, o mesmo caminho do comando); os outros pedidos seguem para a conversa normal (handled:false).
 * Nunca lança. Devolve { handled, text }.
 */
async function runRadioChatIntent({ kind, query, member, textChannel, client, fraco = false, musica = false }) {
    try {
        const guildId = member?.guild?.id || null;
        const userId = member?.id || null;
        if (!guildId || !userId || !textChannel) return { handled: false, text: '' };
        const voiceId = member.voice?.channelId || null;
        let session = getSession(guildId);
        if (!session && kind !== 'play') return { handled: false, text: '' };
        // Pedido fraco ("bota X" sem palavra de música): só vale com o rádio já ligada e a pessoa na call dela; senão é conversa.
        if (fraco && kind === 'play' && (!session || !voiceId || session.voiceChannelId !== voiceId)) return { handled: false, text: '' };
        // Controle de quem está fora da call do rádio: só responde "precisa estar no canal" se a frase fala de música/rádio/call.
        if (kind !== 'play' && !musica && (!voiceId || (session && session.voiceChannelId !== voiceId))) return { handled: false, text: '' };
        if (!voiceId) {
            return { handled: true, text: kind === 'play' ? 'Entra num canal de voz primeiro que eu ligo o rádio e toco pra você.' : 'Você precisa estar no canal de voz do rádio para controlar a música.' };
        }
        if (session && session.voiceChannelId !== voiceId) {
            return { handled: true, text: 'Você precisa estar no mesmo canal de voz do rádio para controlar a música.' };
        }
        if (kind === 'play') {
            const q = String(query || '').replace(/[.,!?:;\s]+$/, '').trim();
            if (q.length < 2) return { handled: false, text: '' };
            if (!session) {
                const started = await startRadioMode(member, textChannel, client);
                if (!started.success) return { handled: true, text: started.error || '❌ Não foi possível ativar o Modo Rádio.' };
                session = getSession(guildId);
                if (!session) return { handled: true, text: '❌ Não foi possível ativar o Modo Rádio.' };
            }
            const lines = [];
            await processDirectRadioVoiceCommand('', userId, guildId, textChannel, client, { type: 'ADD', query: q }, (t) => lines.push(t));
            return { handled: true, text: lines.length ? lines[lines.length - 1] : '📻 Rádio ligada.' };
        }
        const type = CHAT_KIND_TO_INTENT[kind];
        if (!type) return { handled: false, text: '' };
        const lines = [];
        await processDirectRadioVoiceCommand('', userId, guildId, textChannel, client, { type }, (t) => lines.push(t));
        return { handled: true, text: lines.length ? lines[lines.length - 1] : '' };
    } catch (err) {
        logger.warn(`[Radio] Pedido por conversa falhou: ${errMsg(err)}`);
        return { handled: true, text: '❌ Não consegui fazer isso no rádio agora.' };
    }
}

export { runRadioChatIntent };
export { startRadioMode, leaveRadioCall, setupRadioVoiceReceiver, radioAmbiguousSessions, scheduleAmbiguousAutoSelect };
// Painel (lacunas do painel, item 10; src/core/api/radioAdmin.js): iniciar num canal escolhido, pôr na fila, pular e buscar, com as mesmas regras acima.
export { startRadioInChannel, enqueueRadioResult, skipRadioTrack, resolveRadioInput };
// Só para os testes (M3): os caminhos que enviam texto com eco de título/busca ao canal e a regra de menção deles.
export { processDirectRadioVoiceCommand, processRadioVoiceCommand, radioAllowedMentions, handleRadioDisconnected };

export default {
    startRadioMode,
    leaveRadioCall,
    setupRadioVoiceReceiver,
    radioAmbiguousSessions,
    scheduleAmbiguousAutoSelect
};
