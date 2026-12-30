/**
 * O GASTO DA CHAVE PAGA DO GEMINI (30/12/2026): quanto os pedidos feitos com ela custaram neste mês, e se ainda cabe no teto do dono.
 *
 * É uma ESTIMATIVA, pelos tokens que o Google devolve em cada resposta e pela tabela abaixo: o saldo e os créditos de verdade ficam no AI Studio, e o teto
 * de lá continua sendo a proteção de fora. Na dúvida a conta erra para cima (modelo desconhecido vale o mais caro; o raciocínio do modelo conta como saída).
 * Um pedido cortado pelo prazo não devolve tokens, mas pode ter sido cobrado: entra como uma resposta cheia.
 *
 *   YUI_GEMINI_PAGO_TETO   teto por mês, em dólares inteiros (1 a 100; padrão 10; 0 não gasta nada). Alcançado, a chave paga descansa até o mês virar,
 *                          no fuso do dono.
 *   YUI_TTS_GEMINI_TETO    quanto desse teto a VOZ pode usar (0 a 100; padrão 5): alcançado, só a voz volta para o caminho gratuito.
 *
 * Guarda só números (secrets/gasto-gemini.json; troque com YUI_GEMINI_GASTO_FILE): nunca a chave, o pedido nem a resposta. O cérebro e o bot podem gravar no
 * mesmo arquivo: cada registro relê o que está no disco antes de somar. Falha de disco nunca derruba a resposta (a conta segue na memória do processo);
 * um arquivo que existe e não dá para ler, sem nada na memória, PARA a chave paga: sem a conta não há teto.
 */
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../core/channel/idemPersistente.js';
import { fusoDoDono, partesNoFuso } from '../core/fuso.js';

export const TETO_PADRAO_USD = 10;
export const TETO_DA_VOZ_USD = 5;
const TETO_MAX_USD = 100;

/** Dólares por 1 milhão de tokens [entrada, saída], pela tabela do Google que vale a partir de 01/01/2027. */
const PRECOS = [
  [/flash-lite-tts/, 1, 12], // a voz: a saída é áudio, 25 tokens por segundo
  [/tts/, 1, 18],
  [/flash-lite/, 0.30, 2.50],
  [/flash/, 1.50, 7.50],
];
const O_MAIS_CARO = [4, 20];

/** Só para avisar: o registrador cria a pasta de logs ao ser carregado, e a voz (que importa este arquivo) não pode deixar rastro só por ser importada. */
const avisar = (texto) => { import('../utils/logger.js').then(({ logger }) => logger.warn(texto)).catch(() => { /* o aviso nunca derruba a conta */ }); };

const numero = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

/** O teto em dólares. Vazio: o padrão. Escrito à mão com vírgula, arredonda para baixo; o que não é número vale 1: na dúvida, nunca acima do que o dono escreveu. */
function lerTeto(valor, padrao) {
  const cru = String(valor ?? '').trim();
  if (!cru) return padrao;
  const n = Math.floor(Number(cru.replace(',', '.')));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), TETO_MAX_USD) : 1;
}
export const tetoDoMes = (env = process.env) => lerTeto(env?.YUI_GEMINI_PAGO_TETO, TETO_PADRAO_USD);
export const tetoDaVoz = (env = process.env) => lerTeto(env?.YUI_TTS_GEMINI_TETO, TETO_DA_VOZ_USD);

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
const vazio = (mes) => ({ version: 1, mes, usd: 0, pedidos: 0, conversas: 0, imagens: 0, falas: 0, usdVoz: 0 });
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
      if (j?.mes === mes) for (const k of ['usd', 'pedidos', 'conversas', 'imagens', 'falas', 'usdVoz']) estado[k] = numero(j[k]);
    } catch (err) {
      if (!SEM_ARQUIVO.has(err?.code) && !daqui) {
        if (!avisados.has(arquivo)) { avisados.add(arquivo); avisar(`[Gateway] Não consegui ler a conta da chave paga (${arquivo}): ela fica parada. Apague o arquivo para recomeçar a conta do mês.`); }
        return { ...estado, ilegivel: true };
      }
    }
    return daqui && daqui.usd > estado.usd ? { ...daqui } : estado;
  }

  /** Ainda cabe no teto do mês? Para a 'voz', também no teto dela. */
  const pode = (origem) => { const e = ler(); return !e.ilegivel && e.usd < tetoDoMes(env) && (origem !== 'voz' || e.usdVoz < tetoDaVoz(env)); };

  /** Soma um pedido atendido pela chave paga. `origem`: 'conversa', 'imagem' ou 'voz'. Nunca lança. */
  function registrar({ modelo, uso = null, caracteres = null, origem = 'conversa' } = {}) {
    try {
      const estado = ler();
      if (estado.ilegivel) return; // continua parada: não recomeça a conta do zero por cima do arquivo
      const antes = estado.usd;
      const custo = custoDoPedido({ modelo, uso, caracteres });
      estado.usd = Math.round((antes + custo) * 1e6) / 1e6;
      estado.pedidos += 1;
      if (origem === 'voz') {
        const tetoVoz = tetoDaVoz(env);
        const antesVoz = estado.usdVoz;
        estado.usdVoz = Math.round((antesVoz + custo) * 1e6) / 1e6;
        estado.falas += 1;
        if (antesVoz < tetoVoz && estado.usdVoz >= tetoVoz) avisar(`[TTS] A voz com a chave paga chegou ao teto do mês (US$ ${tetoVoz}): ela volta para o caminho gratuito até o mês virar.`);
      } else if (origem === 'imagem') estado.imagens += 1; else estado.conversas += 1;
      const arquivo = arquivoDoGasto(env);
      memoria.set(arquivo, estado);
      const teto = tetoDoMes(env);
      if (antes < teto && estado.usd >= teto) avisar(`[Gateway] A chave paga do Gemini chegou ao teto do mês (US$ ${teto}): ela descansa até o mês virar e as outras IAs seguem.`);
      writeJsonAtomic(arquivo, estado);
    } catch (err) {
      avisar(`[Gateway] O gasto da chave paga não foi gravado: ${String(err?.code ?? err?.message ?? err).slice(0, 60)}`);
    }
  }

  return { pode, registrar, resumo: () => ({ ...ler(), teto: tetoDoMes(env), tetoVoz: tetoDaVoz(env) }) };
}

/** 0.4231 -> "US$ 0,42". */
export const emDolar = (usd) => `US$ ${numero(usd).toFixed(2).replace('.', ',')}`;
