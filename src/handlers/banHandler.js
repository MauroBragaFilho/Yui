import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
import config from '../config.js';
// YUI_BANS_FILE existe só para os testes não tocarem o bans.json real.
const BANS_FILE = process.env.YUI_BANS_FILE ? path.resolve(process.env.YUI_BANS_FILE) : path.join(__dirname, '../data/bans.json');
if (!fs.existsSync(path.dirname(BANS_FILE))) {
    fs.mkdirSync(path.dirname(BANS_FILE), { recursive: true });
}
let bans = { users: {}, guilds: {}, channels: {}, autoblock: {} };
function loadBans() {
    if (fs.existsSync(BANS_FILE)) {
        try {
            bans = JSON.parse(fs.readFileSync(BANS_FILE, 'utf8'));
            if (!bans.autoblock) bans.autoblock = {};
        } catch (e) {
            console.error('Erro ao ler bans.json:', e);
            // Não perde a lista: guarda a cópia corrompida para recuperação antes de qualquer nova gravação sobrescrevê-la.
            try { fs.copyFileSync(BANS_FILE, `${BANS_FILE}.corrompido-${Date.now()}`); } catch { /* sem permissão: segue */ }
            bans = { users: {}, guilds: {}, channels: {}, autoblock: {} };
        }
    }
}
loadBans();
function getAutoBlockMode(guildId) {
    if (!guildId) return 'off';
    const val = bans.autoblock[guildId];
    if (val === undefined) {
        return config.defaultAutoMod !== false ? (config.automodMode || 'both') : 'off';
    }
    if (val === true) return 'both';
    if (val === false) return 'off';
    if (['off', 'both', 'mcp', 'trigger'].includes(val)) return val;
    return 'off';
}
function getAutoBlock(guildId) {
    return getAutoBlockMode(guildId) !== 'off';
}
function setAutoBlock(guildId, val) {
    if (!guildId) return false;
    bans.autoblock[guildId] = val;
    saveBans();
    return true;
}
import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } from 'discord.js';
import { clampText } from '../discord/embedLimits.js';
// Teto do motivo de banimento (TG-19). Vale ao gravar (addBan) e ao exibir (checkBan), porque o motivo
// pode vir da IA (ia_automod) ou do modal do dono e acaba em campos de embed e em avisos.
const BAN_REASON_MAX = 300;
function clampBanReason(reason) {
    return clampText(String(reason ?? ''), BAN_REASON_MAX);
}
function saveBans() {
    // Gravação atômica (arquivo temporário + rename): queda no meio da escrita não deixa o bans.json pela metade.
    const tmp = `${BANS_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(bans, null, 2));
    fs.renameSync(tmp, BANS_FILE);
}
function checkBan(userId, guildId, channelId) {
    const sanitize = (r) => {
        if (!r) return null;
        r = String(r);
        if (r.includes('Identificado termo proibido no') && r.includes(':')) {
            return r.split(':')[0] + '.';
        }
        // Registros antigos podem ter motivo enorme: quem exibe (embeds de "banido") recebe o texto já cortado.
        return clampBanReason(r);
    };
    if (isProtectedOwner(userId)) return null; // registro antigo no bans.json também não derruba o dono
    if (bans.users[userId]) return { type: 'user', typeName: 'Usuário', reason: sanitize(bans.users[userId].reason) };
    if (guildId && bans.guilds[guildId]) return { type: 'guild', typeName: 'Servidor', reason: sanitize(bans.guilds[guildId].reason) };
    if (channelId && bans.channels[channelId]) return { type: 'channel', typeName: 'Canal', reason: sanitize(bans.channels[channelId].reason) };
    return null;
}
/** O dono nunca é banido nem bloqueado (nem por engano, nem por registro antigo no arquivo). Vale OWNER_ID, OWNER_IDS e YUI_OWNER_ID. */
function isProtectedOwner(id) {
    const v = String(id ?? '').trim();
    if (!v) return false;
    return Boolean(config.isOwner?.(v)) || v === String(process.env.YUI_OWNER_ID || '').trim();
}
function addBan(type, id, reason = "Violação dos Termos de Uso.") {
    if (type === 'user' && isProtectedOwner(id)) return false;
    const banInfo = { reason: clampBanReason(reason), timestamp: new Date().toISOString() };
    if (type === 'user') bans.users[id] = banInfo;
    else if (type === 'guild') bans.guilds[id] = banInfo;
    else if (type === 'channel') bans.channels[id] = banInfo;
    saveBans();
    return true;
}
function removeBan(type, id) {
    if (type === 'user') delete bans.users[id];
    else if (type === 'guild') delete bans.guilds[id];
    else if (type === 'channel') delete bans.channels[id];
    saveBans();
    return true;
}
// A lista mora no Core (dado puro, sem Discord): o agente de pesquisa do cérebro usa a MESMA lista sem importar este arquivo.
import { forbiddenKeywords } from '../core/forbiddenKeywords.js';
function checkAutoBan(prompt, guildName, guildId, channelName, channelId, userId) {
    const lowerPrompt = (prompt || "").toLowerCase();
    const lowerGuild = (guildName || "").toLowerCase();
    const lowerChannel = (channelName || "").toLowerCase();
    const isForbidden = (text, checkType = 'prompt') => {
        if (!text) return null;
        return forbiddenKeywords.find(k => {
            if (checkType !== 'prompt') {
                // Nome de servidor/canal: palavra inteira (com acentos). "pintor" não casa com "pinto"; "r34-chat" casa com "r34".
                const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'iu').test(text);
            }
            if (k.length <= 3 || k.includes('+') || k.includes('-')) {
                return text.includes(k);
            }
            const regex = new RegExp(`\\b${k}\\b`, 'i');
            return regex.test(text);
        });
    };
    const guildK = isForbidden(lowerGuild, 'guild');
    if (guildK && guildId) return { type: 'guild', id: guildId, keyword: guildK, reason: 'Identificado termo proibido no servidor.' };
    const channelK = isForbidden(lowerChannel, 'channel');
    if (channelK && channelId) return { type: 'channel', id: channelId, keyword: channelK, reason: 'Identificado termo proibido no canal.' };
    const promptK = isForbidden(lowerPrompt, 'prompt');
    if (promptK && userId) return { type: 'user', id: userId, keyword: promptK, reason: 'Identificado termo proibido no prompt.' };
    return null;
}
async function handleBanInteraction(interaction, client) {
    if (!interaction.isButton()) return;
    const cid = interaction.customId;
    if (cid.startsWith('appeal_ban_')) {
        const parts = cid.split('_');
        const type = parts[2];
        const targetId = parts[3];
        if (type === 'user') {
            if (interaction.user.id !== targetId) {
                return interaction.reply({ content: '❌ Apenas o usuário bloqueado pode enviar esta apelação.', ephemeral: true });
            }
        } else {
            const hasPerm = interaction.member?.permissions.has(PermissionFlagsBits.Administrator) ||
                            interaction.member?.permissions.has(PermissionFlagsBits.ManageGuild) ||
                            interaction.member?.permissions.has(PermissionFlagsBits.ManageChannels);
            if (!hasPerm) {
                return interaction.reply({ content: '❌ Apenas Administradores ou Moderadores podem solicitar apelação por bloqueios de servidor/canal.', ephemeral: true });
            }
        }
        // Só confirma depois que o canal foi achado (cache e, na falta, busca) e a mensagem saiu. Se não deu, diz com clareza e NÃO apaga a
        // mensagem do botão (a pessoa pode tentar de novo).
        const responder = async (content) => {
            if (interaction.deferred || interaction.replied) return interaction.editReply({ content });
            return interaction.reply({ content, ephemeral: true });
        };
        if (typeof interaction.deferReply === 'function') await interaction.deferReply({ ephemeral: true }).catch(() => {});
        let appealChannel = null;
        const appealChannelId = config.appealChannelId;
        if (appealChannelId) {
            appealChannel = client.channels.cache.get(appealChannelId) || null;
            if (!appealChannel && typeof client.channels.fetch === 'function') appealChannel = await client.channels.fetch(appealChannelId).catch(() => null);
        }
        let enviada = false;
        if (appealChannel) {
            const embed = new EmbedBuilder()
                .setColor(0xF59E0B)
                .setTitle('⚖️ Novo Pedido de Appeal (Desbanimento)')
                .addFields(
                    { name: 'Tipo do Bloqueio', value: type.toUpperCase(), inline: true },
                    { name: 'ID Bloqueado', value: targetId, inline: true },
                    { name: 'Solicitante', value: `${interaction.user.tag} (${interaction.user.id})`, inline: false }
                )
                .setTimestamp();
            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`unban_${type}_${targetId}_${interaction.user.id}`)
                    .setLabel('✅ Desbanir')
                    .setStyle(ButtonStyle.Success),
                new ButtonBuilder()
                    .setCustomId(`keepban_${type}_${targetId}_${interaction.user.id}`)
                    .setLabel('❌ Manter Bloqueio')
                    .setStyle(ButtonStyle.Danger)
            );
            try {
                await appealChannel.send({
                    content: `🔔 Um novo appeal requer atenção dos Administradores (<@${config.ownerId}> [\[Abrir Perfil\](https://discord.com/users/${config.ownerId})]).`,
                    embeds: [embed],
                    components: [row]
                });
                enviada = true;
            } catch (err) {
                console.error('[Ban] Falha ao enviar a apelação ao canal de apelações:', err?.message ?? err);
            }
        }
        if (!enviada) {
            await responder('❌ Não consegui enviar a apelação agora (o canal de apelações não está configurado ou não está acessível). Tente de novo mais tarde; o botão continua aqui.').catch(() => {});
            return;
        }
        await interaction.message.delete().catch(() => {});
        await responder('✅ Apelação enviada com sucesso para o canal de desenvolvedor. Aguarde a revisão.').catch(() => {});
    } else if (cid.startsWith('unban_')) {
        if (!config.isOwner(interaction.user.id)) return interaction.reply({ content: '❌ Somente dono!', ephemeral: true });
        const parts = cid.split('_');
        const type = parts[1];
        const targetId = parts[2];
        const requestorId = parts[3];
        removeBan(type, targetId);
        const embed = EmbedBuilder.from(interaction.message.embeds[0])
            .setColor(0x10B981)
            .setTitle('✅ Apelação Aceita')
            .addFields({ name: 'Veredito', value: 'Bloqueio removido pelo Administrador.' });
        await interaction.update({ embeds: [embed], components: [] });
        try {
            const user = await client.users.fetch(requestorId);
            await user.send(`🎉 Sua apelação foi aceita! O bloqueio de \`${targetId}\` (${type}) foi removido da IA Yui.`);
        } catch(e) {}
    } else if (cid.startsWith('keepban_')) {
        if (!config.isOwner(interaction.user.id)) return interaction.reply({ content: '❌ Somente dono!', ephemeral: true });
        const embed = EmbedBuilder.from(interaction.message.embeds[0])
            .setColor(0xE11D48)
            .setTitle('❌ Apelação Negada')
            .addFields({ name: 'Veredito', value: 'Bloqueio MANTIDO pelo Administrador.' });
        await interaction.update({ embeds: [embed], components: [] });
    }
}
export const getBans = () => bans;
export { checkBan, addBan, removeBan, setAutoBlock, checkAutoBan, handleBanInteraction, getAutoBlock, getAutoBlockMode, forbiddenKeywords, clampBanReason, BAN_REASON_MAX };

export default {
    checkBan,
    addBan,
    removeBan,
    getBans: () => bans,
    checkAutoBan,
    handleBanInteraction,
    getAutoBlock,
    getAutoBlockMode,
    setAutoBlock,
    forbiddenKeywords
};
