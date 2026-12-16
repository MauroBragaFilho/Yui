// FASE E: o preço de um jogo na loja da Steam, para os objetivos ("fica de olho no preço do jogo Hades").
// Só leitura, sem IA, sem chave e sem conta: para fora vai só o nome do jogo (e a região, Brasil).
// O texto é ESTÁVEL de propósito (nome, preço e desconto, nada que mude sozinho): a entrega compara o hash dele, então o dono só recebe DM quando o preço muda.
const LOJA = 'https://store.steampowered.com';
const PRAZO_MS = 10_000;
const ROMANOS = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9' };

/** Nome comparável: sem acento, símbolo e apóstrofo; número romano vira algarismo ("Hades II" = "hades 2"). */
const comparavel = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’™®©]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
  .split(' ').map((p) => ROMANOS[p] ?? p).join(' ');
/** Nome vindo da loja, para mostrar: uma linha, sem menção nem formatação. */
const limpo = (s) => String(s ?? '').replace(/[\p{Cc}\p{Cf}`*_~|<>]/gu, ' ').replace(/@/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);

/** O jogo pedido entre os resultados da busca: nome igual, depois o que começa com o nome, depois o que contém. Nenhum = null (nunca chuta outro jogo). */
export function escolherJogo(itens, nome) {
  const alvo = comparavel(nome);
  const lista = (Array.isArray(itens) ? itens : []).filter((i) => Number.isInteger(i?.id) && (i.type === undefined || i.type === 'app'));
  if (!alvo) return null;
  return lista.find((i) => comparavel(i.name) === alvo)
    ?? lista.find((i) => `${comparavel(i.name)} `.startsWith(`${alvo} `))
    ?? lista.find((i) => ` ${comparavel(i.name)} `.includes(` ${alvo} `))
    ?? null;
}

/** @returns {Promise<string>} o preço de hoje em uma frase e o link da loja. Loja fora do ar lança STEAM_FORA (o orquestrador tenta de novo). */
export async function precoNaSteam(nome, { buscar = globalThis.fetch } = {}) {
  const ler = async (caminho) => {
    try {
      const r = await buscar(`${LOJA}${caminho}`, { signal: AbortSignal.timeout(PRAZO_MS), headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error('resposta');
      return await r.json();
    } catch { throw Object.assign(new Error('a loja da Steam não respondeu'), { code: 'STEAM_FORA' }); }
  };
  const pedido = limpo(nome);
  const itens = (await ler(`/api/storesearch/?term=${encodeURIComponent(pedido)}&l=brazilian&cc=BR`))?.items;
  const jogo = escolherJogo(itens, pedido);
  if (!jogo) return `Não achei um jogo chamado "${pedido}" na Steam. Cancele este objetivo e peça de novo com o nome como está na loja.`;
  const ficha = (await ler(`/api/appdetails?appids=${jogo.id}&filters=basic,price_overview&l=brazilian&cc=BR`))?.[jogo.id];
  if (!ficha?.success) throw Object.assign(new Error('a loja da Steam não devolveu o preço'), { code: 'STEAM_FORA' });
  const p = ficha.data?.price_overview;
  const desconto = Number(p?.discount_percent) || 0;
  const preco = !p ? (ficha.data?.is_free ? 'gratuito' : 'ainda sem preço na loja')
    : desconto > 0 ? `${limpo(p.final_formatted)}, com ${desconto}% de desconto (o preço cheio é ${limpo(p.initial_formatted)})` : `${limpo(p.final_formatted)}, sem desconto`;
  return `${limpo(ficha.data?.name ?? jogo.name)} na Steam: ${preco}.\n${LOJA}/app/${jogo.id}/`;
}
