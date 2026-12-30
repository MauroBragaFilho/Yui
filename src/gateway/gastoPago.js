/**
 * O GASTO DA CHAVE PAGA DO GEMINI (30/12/2026): quanto os pedidos feitos com ela custaram neste mês, e se ainda cabe no teto do dono.
 *
 * É uma ESTIMATIVA, pelos tokens que o Google devolve em cada resposta e pela tabela abaixo: o saldo e os créditos de verdade ficam no AI Studio, e o teto
 * de lá continua sendo a proteção de fora. Na dúvida a conta erra para cima (modelo desconhecido vale o mais caro; o raciocínio do modelo conta como saída).
 * Um pedido cortado pelo prazo não devolve tokens, mas pode ter sido cobrado: entra como uma resposta cheia.
 *
 *   YUI_GEMINI_PAGO_TETO   teto por mês, em dólares inteiros (1 a 100; padrão 10; 0 não gasta nada). Alcançado, a chave paga descansa até o mês virar,
 *                          no fuso do dono.
 *
 * Guarda só números (secrets/gasto-gemini.json; troque com YUI_GEMINI_GASTO_FILE): nunca a chave, o pedido nem a resposta. O cérebro e o bot podem gravar no
 * mesmo arquivo: cada registro relê o que está no disco antes de somar. Falha de disco nunca derruba a resposta (a conta segue na memória do processo);
 * um arquivo que existe e não dá para ler, sem nada na memória, PARA a chave paga: sem a conta não há teto.
 */
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../core/channel/idemPersistente.js';
import { fusoDoDono, partesNoFuso } from '../core/fuso.js';
import { logger } from '../utils/logger.js';

export const TETO_PADRAO_USD = 10;
const TETO_MAX_USD = 100;

/** Dólares por 1 milhão de tokens [entrada, saída], pela tabela do Google que vale a partir de 01/01/2027. */
const PRECOS = [
  [/flash-lite/, 0.30, 2.50],
  [/flash/, 1.50, 7.50],
];
const O_MAIS_CARO = [4, 20];

const numero = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

/** O teto em dólares. Vazio: o padrão. Escrito à mão com vírgula, arredonda para baixo; o que não é número vale 1: na dúvida, nunca acima do que o dono escreveu. */
export function tetoDoMes(env = process.env) {
  const cru = String(env?.YUI_GEMINI_PAGO_TETO ?? '').trim();
  if (!cru) return TETO_PADRAO_USD;
  const n = Math.floor(Number(cru.replace(',', '.')));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), TETO_MAX_USD) : 1;
}

/** O custo de um pedido, em dólares. `uso`: o `usage` do formato OpenAI; sem ele, `caracteres` ({ entrada, saida }) dá uma conta aproximada. */
export function custoDoPedido({ modelo, uso = null, caracteres = null } = {}) {
  const [, ...preco] = PRECOS.find(([re]) => re.test(String(modelo ?? '').toLowerCase())) ?? [null, ...O_MAIS_CARO];
  let entrada = numero(uso?.prompt_tokens);
  // o Gemini pode deixar o raciocínio fora de completion_tokens, mas ele aparece no total (e é cobrado como saída)
  let saida = Math.max(numero(uso?.completion_tokens), numero(uso?.total_tokens) - entrada);
  if (!entrada && !saida) { entrada = numero(caracteres?.entrada) / 3; saida = numero(caracteres?.saida) / 3; }
  return (entrada * preco[0] + saida * preco[1]) / 1e6;
}

const arquivoDoGasto = (env) => env?.YUI_GEMINI_GASTO_FILE || path.join(process.cwd(), 'secrets', 'gasto-gemini.json');
const vazio = (mes) => ({ version: 1, mes, usd: 0, pedidos: 0, conversas: 0, imagens: 0 });
const SEM_ARQUIVO = new Set(['ENOENT', 'ENOTDIR']);
const memoria = new Map(); // arquivo -> o último estado deste processo (vale quando o disco falha)
const avisados = new Set(); // arquivos ilegíveis já avisados no log

/** Esquece o que está na memória (só para teste). */
export function esquecerGastoParaTeste() { memoria.clear(); avisados.clear(); }

export function criarGastoPago({ env = process.env, agora = Date.now } = {}) {
  const mesAtual = () => { const p = partesNoFuso(agora(), fusoDoDono(env)); return `${p.ano}-${String(p.mes).padStart(2, '0')}`; };

  function ler() {
    const mes = mesAtual();
    const arquivo = arquivoDoGasto(env);
    const daqui = memoria.get(arquivo)?.mes === mes ? memoria.get(arquivo) : null;
    const estado = vazio(mes);
    try {
      const j = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
      if (j?.mes === mes) for (const k of ['usd', 'pedidos', 'conversas', 'imagens']) estado[k] = numero(j[k]);
    } catch (err) {
      if (!SEM_ARQUIVO.has(err?.code) && !daqui) {
        if (!avisados.has(arquivo)) { avisados.add(arquivo); logger.warn(`[Gateway] Não consegui ler a conta da chave paga (${arquivo}): ela fica parada. Apague o arquivo para recomeçar a conta do mês.`); }
        return { ...estado, ilegivel: true };
      }
    }
    return daqui && daqui.usd > estado.usd ? { ...daqui } : estado;
  }

  /** Ainda cabe no teto do mês? */
  const pode = () => { const e = ler(); return !e.ilegivel && e.usd < tetoDoMes(env); };

  /** Soma um pedido atendido pela chave paga. `origem`: 'conversa' ou 'imagem'. Nunca lança. */
  function registrar({ modelo, uso = null, caracteres = null, origem = 'conversa' } = {}) {
    try {
      const estado = ler();
      if (estado.ilegivel) return; // continua parada: não recomeça a conta do zero por cima do arquivo
      const antes = estado.usd;
      estado.usd = Math.round((antes + custoDoPedido({ modelo, uso, caracteres })) * 1e6) / 1e6;
      estado.pedidos += 1;
      if (origem === 'imagem') estado.imagens += 1; else estado.conversas += 1;
      const arquivo = arquivoDoGasto(env);
      memoria.set(arquivo, estado);
      const teto = tetoDoMes(env);
      if (antes < teto && estado.usd >= teto) logger.warn(`[Gateway] A chave paga do Gemini chegou ao teto do mês (US$ ${teto}): ela descansa até o mês virar e as outras IAs seguem.`);
      writeJsonAtomic(arquivo, estado);
    } catch (err) {
      logger.warn(`[Gateway] O gasto da chave paga não foi gravado: ${String(err?.code ?? err?.message ?? err).slice(0, 60)}`);
    }
  }

  return { pode, registrar, resumo: () => ({ ...ler(), teto: tetoDoMes(env) }) };
}

/** 0.4231 -> "US$ 0,42". */
export const emDolar = (usd) => `US$ ${numero(usd).toFixed(2).replace('.', ',')}`;
