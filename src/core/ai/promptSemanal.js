// Os pedidos à IA do SEMANAL do GTA Online (a análise e a tradução). UMA fonte só para os dois modos: no processo único o bot monta o pedido aqui;
// com o cérebro separado o bot manda só os dados e quem monta é o cérebro (promptTarefas.js). Nada aqui lê rede, Discord ou banco.

/** As partes da análise, na ordem do pedido: [chave, o que a IA escreve nela]. */
const PARTES = Object.freeze([
  ['titulo', "Título do artigo traduzido para português (frase curta, ex: 'Recompensas Triplas em Corridas de Transformação')."],
  ['destaques', 'Resumo dos principais eventos, modos e novidades da semana.'],
  ['itensGratuitos', 'Lista de tudo disponível de graça esta semana (roupas, veículos, RP, GTA$, GTA+ etc). Se não houver nada gratuito confirmado, diga isso explicitamente.'],
  ['veiculosDesconto', "Lista de veículos em desconto mencionados no artigo, com o percentual quando disponível (ex: '• Declasse Vigero ZX -40%'). Se o artigo não mencionar descontos de veículos, diga isso explicitamente — NUNCA invente."],
  ['novidades', 'Novidades/conteúdos novos lançados nesta atualização (modos, veículos novos à venda, mapas, etc), separado dos itens gratuitos e descontos.'],
  ['melhorFarm', 'Com base nos bônus ativos (2x, 3x, descontos) recomende as melhores atividades para ganhar GTA$/RP esta semana especificamente.'],
  ['avaliacao', "Nota informal da semana (ex: 'Semana Boa 🟢', 'Semana Razoável 🟡', 'Semana Fraca 🔴') e uma explicação curta do porquê, comparando com uma semana comum do jogo."],
]);
/** As chaves do JSON da análise. */
export const PARTES_DA_ANALISE = Object.freeze(PARTES.map(([chave]) => chave));

/**
 * Monta o prompt de análise semanal para a IA. Diferente da versão
 * anterior (texto livre), agora exigimos JSON estrito para conseguir
 * separar o conteúdo em páginas de embed distintas.
 *
 * Nomes dos sistemas do GTAO Engine já traduzidos para PT-BR:
 *   Gun Van        -> Van de Armas
 *   Street Dealers -> Comerciantes
 *   Time Trials    -> Desafios Contra o Relógio
 *
 * `faltam` (opcional): só estas partes (a resposta anterior veio cortada ou incompleta). Sem ele, a análise inteira.
 */
export function buildWeeklyAnalysisPrompt(weeklyData, dailyData, faltam = null) {
  const parts = [];
  const pedidas = Array.isArray(faltam) ? PARTES.filter(([chave]) => faltam.includes(chave)) : PARTES;

  parts.push(
    `Você é a Yui, especialista em GTA Online. O artigo abaixo está em INGLÊS. ` +
    `Analise-o, extraia as informações E traduza tudo para português (Brasil) no resultado. ` +
    `Responda ESTRITAMENTE em formato JSON válido, sem markdown code fences, sem texto antes ou depois, ` +
    `contendo exatamente estas chaves (todas como string, usando formatação Discord: negrito, listas com "•", emojis):\n\n` +
    `{\n${pedidas.map(([chave, texto]) => `  "${chave}": "${texto}"`).join(',\n')}\n` +
    `}\n\n` +
    `Regras: não invente valores que não estão no texto do artigo. Se não tiver certeza sobre algo, diga isso na própria string em vez de inventar. ` +
    `Escreva os multiplicadores como estão (5x é 5x, nunca "duplo" ou "triplo"). Só ligue uma atividade ao tema do evento se o artigo disser isso. ` +
    `Veículos em exposição, test ride, pódio ou prêmio não são lançamentos: não os chame de novos. ` +
    `Item com datas vale só naqueles dias: destaque o do período atual e diga a data dos próximos. Seja direta e objetiva.`
  );

  parts.push(
    `\n--- ARTIGO OFICIAL DA SEMANA (em inglês, traduza para PT-BR no resultado) ---\nTítulo original: ${weeklyData.title}\n\n${weeklyData.fullText || weeklyData.summary}`
  );

  if (dailyData) {
    const gv = dailyData.gunVan;
    const dealers = dailyData.streetDealers?.dealers;
    const tt = dailyData.timeTrials;

    const contextLines = [];
    if (gv) contextLines.push(`Van de Armas: ${gv.locationName}`);
    if (dealers?.length) {
      contextLines.push(
        `Comerciantes: ${dealers.map((d) => `${d.locationName} (premium: ${d.premiumProduct})`).join('; ')}`
      );
    }
    if (tt) {
      const ttParts = [];
      if (tt.rcBandito) ttParts.push(`RC Bandito em ${tt.rcBandito.locationName}`);
      if (tt.junkEnergyBike) ttParts.push(`Junk Energy Bike em ${tt.junkEnergyBike.locationName}`);
      if (ttParts.length) contextLines.push(`Desafios Contra o Relógio: ${ttParts.join('; ')}`);
    }

    if (contextLines.length) {
      parts.push(`\n--- DADOS DETERMINÍSTICOS DE HOJE ---\n${contextLines.join('\n')}`);
    }
  }

  return parts.join('\n');
}

/**
 * Monta o prompt de tradução EN → PT-BR. Envia os campos traduzíveis em
 * JSON (título, bônus, descontos, Van de Armas, GTA+, desafios) e a lista
 * de nomes protegidos. Veículos (podium/prizeRide) não são enviados para
 * tradução — ficam sempre intactos.
 */
export function buildTranslatePrompt(weekly, protectedNames = []) {
  const payload = {
    title: weekly?.title || '',
    bonus: weekly?.bonus || [],
    descontos: weekly?.descontos || [],
    gunVan: weekly?.gunVan || [],
    gtaPlus: weekly?.gtaPlus?.items || [],
    desafios: weekly?.desafios || [],
  };

  return [
    'Você é a tradutora oficial (EN → pt-BR) do resumo semanal de GTA Online do r/gtaonline.',
    'Traduza o conteúdo abaixo para PORTUGUÊS DO BRASIL (pt-BR), de forma natural e direta.',
    '',
    'REGRAS OBRIGATÓRIAS:',
    '1) NUNCA traduza, altere ou adapte NOMES PRÓPRIOS: nomes de veículos (ex: "Karin Woodlander", "Coil Cyclone II"), nomes de prédios/propriedades (ex: "Arcadius Business Center Executive Office"), nomes de lojas/catálogos (ex: "Benny\'s Original Motor Works", "Legendary Motorsport"), marcas e personagens (ex: "Madrazo"). Eles devem sair EXATAMENTE como estão no original, letra por letra.',
    '2) A lista "protected_names" abaixo é obrigatória: todo nome listado que aparecer no texto-fonte TEM que continuar idêntico na tradução.',
    '3) Traduza todo o restante naturalmente: modos de jogo, atividades, frases de contexto, descrições, "2x GTA$ & RP", "until September 10th", etc.',
    '4) Mantenha números, percentuais, multiplicadores, valores em GTA$ e datas inalterados.',
    '5) Nomes de armas genéricas (ex: "Precision Rifle", "Stun Gun") PODEM ser traduzidos para o nome oficial usado no Brasil quando fizer sentido.',
    '6) Responda APENAS com um JSON válido — sem markdown/code fences (```), sem texto antes ou depois.',
    '',
    `protected_names: ${JSON.stringify(protectedNames)}`,
    '',
    'DADOS PARA TRADUZIR (JSON):',
    JSON.stringify(payload, null, 2),
    '',
    'FORMATO DE RESPOSTA (JSON, exatamente estas chaves):',
    '{ "titulo": string, "bonus": [{ "multiplicador": number, "atividades": string[] }], "descontos": string[], "gunVan": string[], "gtaPlus": string[], "desafios": string[] }',
  ].join('\n');
}
