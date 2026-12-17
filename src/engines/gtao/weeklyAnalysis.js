import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { tarefaDaYui } from '../../discord/tarefaCerebro.js';
import { logger } from '../../utils/logger.js';
import { CONSTANTS } from '../../config/constants.js';
import { groupDiscountsByStore } from '../../data/gtaoVehicleStores.js';
import { translateTitle } from './systems/weekly/translate.js';
import { createWeeklyRedditEmbed, buildWeeklyDetailSections } from '../../discord/embeds/weeklyRedditEmbed.js';
import { makeEmbed, clampText, isHttpUrl } from '../../discord/embedLimits.js';

// O texto do pedido mora no núcleo (o cérebro o monta quando está separado).
import { PARTES_DA_ANALISE } from '../../core/ai/promptSemanal.js';
export { buildWeeklyAnalysisPrompt } from '../../core/ai/promptSemanal.js';

/**
 * Extrai o primeiro bloco JSON válido de uma string, tolerando texto
 * extra que o modelo às vezes adiciona antes/depois mesmo quando
 * instruído a não fazer isso.
 */
export function extractJson(text) {
  if (!text) return null;
  const match = String(text).match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    // O modelo às vezes escreve quebra de linha de verdade dentro dos textos e deixa vírgula sobrando: o JSON estrito recusa os dois.
    try {
      return JSON.parse(repairJson(match[0]));
    } catch {
      return null;
    }
  }
}

/** Conserta os defeitos comuns: quebras de linha/tabs soltos dentro de strings e vírgula antes de } ou ]. */
export function repairJson(raw) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of String(raw)) {
    if (inString) {
      if (escaped) { out += ch; escaped = false; continue; }
      if (ch === '\\') { out += ch; escaped = true; continue; }
      if (ch === '"') { inString = false; out += ch; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') continue;
      if (ch === '\t') { out += '\\t'; continue; }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/**
 * As partes que vieram INTEIRAS num JSON que parou no meio (a IA bateu no limite de tokens): { chave: texto }. A parte interrompida fica de fora: o texto
 * só vale com as aspas fechadas e uma vírgula ou } depois.
 */
export function partesInteiras(text) {
  const partes = {};
  for (const chave of PARTES_DA_ANALISE) {
    const achado = String(text ?? '').match(new RegExp(`"${chave}"\\s*:\\s*("(?:[^"\\\\]|\\\\[\\s\\S])*")\\s*[,}]`));
    if (!achado) continue;
    try { partes[chave] = JSON.parse(repairJson(achado[1])); } catch { /* parte malformada: conta como ausente */ }
  }
  return partes;
}

function normalizeAnalysis(parsed) {
  if (!parsed) return null;
  const result = {};
  for (const key of PARTES_DA_ANALISE) {
    result[key] = typeof parsed[key] === 'string' && parsed[key].trim() ? parsed[key].trim() : null;
  }
  // Se nenhuma chave veio preenchida, tratamos como falha total.
  if (Object.values(result).every((v) => v === null)) return null;
  return result;
}

/**
 * Gera a análise estruturada da IA sobre a semana atual do GTA Online.
 * Retorna um objeto { destaques, itensGratuitos, veiculosDesconto,
 * novidades, melhorFarm, avaliacao } ou null em caso de falha total
 * (nunca lança erro, para não travar publicação/coleta automática).
 *
 * No máximo duas chamadas: se a primeira vier cortada ou incompleta, as
 * partes inteiras ficam e a segunda pede só as que faltam (nunca emenda
 * um JSON cortado). Parte que não vier em nenhuma das duas fica null.
 */
export async function generateWeeklyAnalysis(weeklyData, dailyData, channelId = null, guildId = null) {
  try {
    const ask = (faltam = []) => tarefaDaYui('semanal-analise', { weekly: weeklyData, daily: dailyData, ...(faltam.length ? { faltam } : {}) }, { channelId, guildId });
    const ler = (texto) => normalizeAnalysis(extractJson(texto) ?? partesInteiras(texto));
    const ausentes = (analise) => PARTES_DA_ANALISE.filter((chave) => !analise[chave]);
    let resposta = await ask();
    let normalized = ler(resposta);
    if (!normalized) {
      logger.warn('[WeeklyAnalysis] Primeira resposta sem JSON utilizável; tentando mais uma vez.');
      resposta = await ask();
      normalized = ler(resposta);
    } else if (ausentes(normalized).length) {
      const faltam = ausentes(normalized);
      logger.warn(`[WeeklyAnalysis] Resposta incompleta; pedindo só o que faltou: ${faltam.join(', ')}.`);
      const resto = ler(await ask(faltam).catch(() => '')); // a segunda que falha não leva junto o que já veio
      for (const chave of faltam) normalized[chave] = resto?.[chave] ?? null;
    }

    if (!normalized) {
      logger.warn(`[WeeklyAnalysis] A Yui não retornou um JSON estruturado válido. Resposta bruta descartada. Início da resposta: "${clampText(String(resposta ?? '').replace(/\s+/g, ' ').trim(), 160)}" (${String(resposta ?? '').length} caracteres)`);
      return null;
    }

    const semTexto = ausentes(normalized);
    if (semTexto.length) logger.warn(`[WeeklyAnalysis] A análise vai sem: ${semTexto.join(', ')}.`);
    return normalized;
  } catch (error) {
    logger.warn(`[WeeklyAnalysis] Falha ao gerar análise da Yui: ${error.message}`);
    return null;
  }
}

/**
 * A mesma publicação coletada de novo (o /gta-semanal refaz a análise): a parte que a IA não escreveu desta vez vem da análise já guardada,
 * para uma falha da IA nunca apagar uma análise boa. Outra publicação (fonte, id ou link diferente): vale só a nova.
 */
export function manterAnaliseGuardada(analise, atual, guardado) {
  const id = (w) => w?.id ?? w?.url ?? null;
  if (!guardado?.analysis || !id(atual) || guardado.source !== atual.source || id(guardado) !== id(atual)) return analise;
  return normalizeAnalysis(Object.fromEntries(PARTES_DA_ANALISE.map((chave) => [chave, analise?.[chave] ?? guardado.analysis[chave]])));
}

/**
 * Extrai as armas com desconto ativo na Van de Armas do dia (dados
 * determinísticos do GTAO Engine, não vêm da Yui).
 */
function getGunVanDiscountedWeapons(dailyData) {
  const weapons = dailyData?.gunVan?.weapons || [];
  return weapons.filter((w) => w.discountPercent && w.discountPercent > 0);
}

/** Divide o texto do artigo em até 4 campos de até 1000 caracteres, cortando em espaço. */
export function articleFields(text, { maxFields = 4, size = 1000 } = {}) {
  let rest = String(text ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const fields = [];
  while (rest && fields.length < maxFields) {
    let part = rest;
    if (rest.length > size) {
      let cut = rest.lastIndexOf('\n', size);
      if (cut < size * 0.5) cut = rest.lastIndexOf(' ', size);
      if (cut < size * 0.5) cut = size;
      part = rest.slice(0, cut);
    }
    rest = rest.slice(part.length).trim();
    fields.push({ name: fields.length === 0 ? '📰 O que a Rockstar publicou' : '⠀', value: clampText(part.trim(), size), inline: false });
  }
  if (rest && fields.length) fields[fields.length - 1].value = clampText(`${fields[fields.length - 1].value.replace(/…$/, '')}…`, size);
  return fields;
}

function truncateField(text, maxLen = 1000) {
  if (!text) return '*Nenhuma informação confirmada pela Yui para esta seção.*';
  // clampText corta sem partir emoji nem par substituto (o slice antigo podia deixar meio emoji).
  return clampText(text, maxLen);
}

/**
 * Composição ÚNICA do embed semanal, usada tanto no /gta-semanal quanto nas
 * publicações automáticas (Reddit e Newswire):
 *
 *   Página 1 (quando há dados estruturados — Reddit) — resumo enxuto no
 *     formato do r/gtaonline: título com datas, bônus, veículos, descontos
 *     agrupados por loja e Van de Armas.
 *   Páginas seguintes — análise da IA (destaques/gratuitos, descontos da IA
 *     somente quando a página 1 não os cobriu, farm/novidades, avaliação).
 *
 * Retorna um array de EmbedBuilder prontos para navegação por botão.
 */
export function buildWeeklyCombinedEmbeds(weeklyData, dailyData = null) {
  try {
    return buildWeeklyPages(weeklyData ?? {}, dailyData);
  } catch (err) {
    // Rede de segurança (TG-18): erro de montagem nenhum pode impedir a publicação do semanal.
    logger.warn(`[WeeklyAnalysis] Falha ao montar as páginas do semanal (${err?.name || 'Error'}): ${clampText(err?.message, 160)}. Publicando a versão mínima.`);
    return [buildMinimalWeeklyEmbed(weeklyData)];
  }
}

function buildWeeklyPages(weeklyData, dailyData) {
  const analysis = weeklyData.analysis || {};
  let partsFailed = 0;
  const discountedWeapons = getGunVanDiscountedWeapons(dailyData);

  // A página 1 (resumo enxuto) só existe quando a fonte trouxe dados
  // estruturados (Reddit). Para a Newswire — que chega como texto traduzido —
  // a análise da IA lidera a paginação.
  const hasStructuredData = Boolean(
    (weeklyData.bonus && weeklyData.bonus.length) ||
      (weeklyData.descontos && weeklyData.descontos.length) ||
      (weeklyData.gunVan && weeklyData.gunVan.length) ||
      (weeklyData.veiculos && (weeklyData.veiculos.podium || weeklyData.veiculos.prizeRide))
  );
  const hasStructuredDiscounts = Boolean(weeklyData.descontos && weeklyData.descontos.length);

  // A página 1 usa setTitle/setURL por dentro (lançam com título acima de 256 ou link inválido): recebe
  // uma cópia com o título limitado e o link validado, e uma falha tira só essa página (as demais seguem).
  const pages = [];
  if (hasStructuredData) {
    try {
      const forFirstPage = {
        ...weeklyData,
        title: typeof weeklyData.title === 'string' ? clampText(weeklyData.title, 200) : weeklyData.title,
        url: isHttpUrl(weeklyData.url) ? weeklyData.url : null,
      };
      pages.push(createWeeklyRedditEmbed(forFirstPage, { dailyData }));
    } catch (err) {
      partsFailed++;
      logger.warn(`[WeeklyAnalysis] Página de resumo ignorada (${err?.name || 'Error'}): ${clampText(err?.message, 160)}`);
    }
  }

  let headerTitle = 'Atualização Semanal';
  try {
    headerTitle = analysis.titulo || translateTitle(weeklyData.title) || 'Atualização Semanal';
  } catch {
    /* mantém o título padrão */
  }

  // Moldura comum das páginas de detalhe e da análise da IA. O makeEmbed corta o autor em 256 e
  // valida os links (antes setAuthor lançava com título longo e derrubava a publicação inteira).
  const pageFrame = {
    color: CONSTANTS.COLORS.WEEKLY_EVENT,
    author: { name: `🚨 GTA Online — ${headerTitle}`, url: weeklyData.url },
    thumbnail: isHttpUrl(weeklyData.thumbnailUrl) ? weeklyData.thumbnailUrl : CONSTANTS.THUMBNAILS.GTA_LOGO,
    timestamp: true,
  };

  const storeEmoji = {
    'Legendary Motorsport': '🏎️',
    'Dock Tease': '🛥️',
    'Warstock Cache & Carry': '🛡️',
    'Southern San Andreas Super Autos': '🚗',
    'Premium Deluxe Motorsport': '🏁',
    "Benny's Original Motor Works": '🔧',
    'Elitás Travel': '✈️',
    'Pedal & Metal': '🚲',
    'Maze Bank Foreclosures': '🏢',
  };

  // ── Páginas da análise da IA ─────────────────────────────────────────────
  const aiSections = [];

  if (analysis.destaques || analysis.itensGratuitos) {
    aiSections.push({
      emoji: '📰',
      title: 'Destaques & Itens Gratuitos',
      fields: [
        { name: '🎉 Destaques da Semana', value: truncateField(analysis.destaques), inline: false },
        { name: '🎁 Itens Gratuitos / Recompensas', value: truncateField(analysis.itensGratuitos), inline: false },
      ],
    });
  }

  // Página de descontos/armas da IA só entra quando a página 1 (resumo
  // enxuto) não cobriu os descontos estruturados (ex.: fonte Newswire).
  if (!hasStructuredDiscounts) {
    const weaponsActive = discountedWeapons.length > 0;
    const hasStoreDiscounts = Boolean(weeklyData.discounts && weeklyData.discounts.length);
    const hasAiDiscounts = Boolean(analysis.veiculosDesconto);
    if (weaponsActive || hasStoreDiscounts || hasAiDiscounts) {
      let vehiclesText;
      if (hasStoreDiscounts) {
        const groups = groupDiscountsByStore(weeklyData.discounts);
        if (groups.length > 0) {
          vehiclesText = groups
            .filter((g) => g.store !== 'Outros')
            .map((g) => {
              const emoji = storeEmoji[g.store] || '🏪';
              return `**${emoji} ${g.store}**\n${g.vehicles.map((v) => `• ${v}`).join('\n')}`;
            })
            .join('\n\n');
        }
      }
      if (!vehiclesText) vehiclesText = analysis.veiculosDesconto || '*Nenhuma informação disponível.*';

      const weaponsText =
        discountedWeapons.length > 0
          ? discountedWeapons.map((w) => `• ${w.name} (-${w.discountPercent}%)`).join('\n')
          : '*Nenhuma arma com desconto ativo na Van de Armas hoje.*';

      aiSections.push({
        emoji: '🏷️',
        title: 'Descontos da Semana',
        fields: [
          { name: '🏷️ Itens com Desconto (por loja)', value: truncateField(vehiclesText), inline: false },
          { name: '🔫 Armas com Desconto (Van de Armas)', value: truncateField(weaponsText), inline: false },
        ],
      });
    }
  }

  if (analysis.melhorFarm || analysis.novidades) {
    aiSections.push({
      emoji: '💰',
      title: 'Farm & Novidades',
      fields: [
        { name: '💰 Melhores Pontos de Farm', value: truncateField(analysis.melhorFarm), inline: false },
        { name: '✨ Novidades da Semana', value: truncateField(analysis.novidades), inline: false },
      ],
    });
  }

  if (analysis.avaliacao) {
    aiSections.push({
      emoji: '📊',
      title: 'Avaliação da Semana',
      fields: [{ name: '📊 Nota da Yui', value: truncateField(analysis.avaliacao), inline: false }],
      footerText: 'Análise feita pela Yui com base no artigo oficial da Rockstar',
    });
  }

  // Páginas de detalhe do resumo (descontos completos por loja, Van de Armas,
  // GTA+ e desafios) vêm logo depois da página 1 e antes da análise da IA.
  let detailSections = [];
  if (hasStructuredData) {
    try {
      detailSections = buildWeeklyDetailSections(weeklyData, { dailyData });
    } catch (err) {
      partsFailed++;
      logger.warn(`[WeeklyAnalysis] Páginas de detalhe ignoradas (${err?.name || 'Error'}): ${clampText(err?.message, 160)}`);
    }
  }
  // Newswire sem a análise da IA: o texto oficial do artigo vira página, para nunca sobrar só uma página vazia de descontos.
  const articleSections = [];
  if (weeklyData.source === 'newswire' && !analysis.destaques && !analysis.itensGratuitos) {
    const fields = articleFields(weeklyData.fullText);
    if (fields.length) articleSections.push({ emoji: '📰', title: 'Artigo oficial da Rockstar', fields, footerText: 'Texto do artigo oficial (a análise da Yui não ficou pronta). Clique no título para ler o original.' });
  }
  const sections = [...articleSections, ...detailSections, ...aiSections];

  const total = pages.length + sections.length;
  const startPage = pages.length; // congela a base antes do loop (pages cresce ao push)
  sections.forEach((s, i) => {
    const num = startPage + i + 1;
    pages.push(
      makeEmbed({
        ...pageFrame,
        title: `${s.emoji} Página ${num}/${total} — ${s.title}`,
        fields: s.fields,
        footer: s.footerText ? { text: s.footerText } : undefined,
      })
    );
  });

  // Algo falhou e nada sobrou: publica a versão mínima (título e link) em vez do aviso de "sem dados".
  if (pages.length === 0 && partsFailed > 0) {
    pages.push(buildMinimalWeeklyEmbed(weeklyData));
  }

  // Garante que sempre haja ao menos uma página navegável.
  if (pages.length === 0) {
    pages.push(
      new EmbedBuilder()
        .setColor(CONSTANTS.COLORS.WEEKLY_EVENT)
        .setTitle('🔎 GTA Online — Sem dados disponíveis')
        .setDescription('Nenhuma informação semanal disponível no momento.')
        .setTimestamp()
    );
  }

  return pages;
}

/**
 * Versão mínima do semanal (título e link do post). É o último recurso quando a montagem das páginas
 * completas falha, para o Weekly ainda ser publicado em vez de repetir o erro a cada ciclo (TG-18).
 * Nunca lança.
 */
export function buildMinimalWeeklyEmbed(weeklyData) {
  const w = weeklyData && typeof weeklyData === 'object' ? weeklyData : {};
  let titulo = '';
  try {
    titulo = String(w.analysis?.titulo || translateTitle(w.title) || w.title || '');
  } catch {
    titulo = String(w.title ?? '');
  }
  return makeEmbed({
    color: CONSTANTS.COLORS.WEEKLY_EVENT,
    title: `🚨 GTA Online — ${clampText(titulo.trim() || 'Atualização Semanal', 200)}`,
    url: w.url,
    description: 'Não consegui montar o resumo completo desta semana. Abra o título para ver o post original.',
    thumbnail: CONSTANTS.THUMBNAILS.GTA_LOGO,
    timestamp: true,
  });
}

/**
 * Monta a linha de botões de navegação (◀️ Anterior / Página X de Y / Próxima ▶️).
 * pageIndex é 0-based.
 */
export function buildWeeklyPaginationRow(pageIndex, totalPages, idPrefix = 'weekly_page') {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`${idPrefix}_prev_${pageIndex}`)
      .setLabel('⬅️ Anterior')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(pageIndex <= 0),
    new ButtonBuilder()
      .setCustomId(`${idPrefix}_indicator`)
      .setLabel(`Página ${pageIndex + 1}/${totalPages}`)
      .setStyle(ButtonStyle.Primary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`${idPrefix}_next_${pageIndex}`)
      .setLabel('Próxima ➡️')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(pageIndex >= totalPages - 1)
  );
}
