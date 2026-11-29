/**
 * Painel v2, etapa 6: a busca do seletor de canal e cargo (SearchablePicker). Sem React, testável em Node.
 * Antes, canal e cargo eram uma lista de chips dentro de uma rolagem de 150 px (rolagem dentro de rolagem) e os cargos eram cortados em 80 sem aviso.
 * Agora: um campo que abre uma lista filtrada pela busca, sem rolagem aninhada e sem corte escondido (o que não cabe vira "Mostrar mais").
 */
export type OpcaoDoSeletor = { id: string; label: string };

/** Quantas opções aparecem de uma vez; o resto vem por "Mostrar mais" (ou pela busca). */
export const OPCOES_POR_VEZ = 8;

/** A partir de quantas opções a busca aparece (com poucas, o filtro só atrapalha). */
export const OPCOES_PARA_BUSCAR = 6;

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Filtra pelo texto (sem acento, ignorando maiúsculas e o # ou @ do começo) e devolve só as primeiras `limite`, dizendo quantas ficaram de fora. */
export function filtrarOpcoes(opcoes: readonly OpcaoDoSeletor[], termo: string, limite = OPCOES_POR_VEZ): { itens: OpcaoDoSeletor[]; total: number; restantes: number } {
  const t = normal(termo.trim().replace(/^[#@]/, ''));
  const todas = t ? opcoes.filter((o) => normal(o.label).includes(t)) : [...opcoes];
  const itens = todas.slice(0, Math.max(0, limite));
  return { itens, total: todas.length, restantes: todas.length - itens.length };
}

/** O texto do campo fechado: a opção escolhida, ou o "nenhum", ou um aviso se o valor guardado não está mais na lista (canal apagado). */
export function resumoDaEscolha(opcoes: readonly OpcaoDoSeletor[], valor: string | null, nenhum = 'Nenhum'): string {
  if (valor === null || valor === undefined || valor === '') return nenhum;
  return opcoes.find((o) => o.id === valor)?.label ?? 'Escolhido (não está mais na lista)';
}
