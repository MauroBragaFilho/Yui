// O ORÇAMENTO DE COTA da live dos amigos (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §4.2, passo E3.1). Um projeto do Google só, 10.000 unidades por dia: a Yui usa 9.000 e guarda 1.000.
//
// Quatro consumidores do mesmo dia: a live do DONO, as lives dos AMIGOS, o AVISADOR de YouTube (custo fixo) e a reserva de 1.000, que nunca entra na divisão.
// Regras (4.2):
//  - teto dos amigos juntos = 6.000 - gasto do avisador - gasto do dono (nunca abaixo de zero);
//  - teto de cada amigo = 3.000;
//  - teto rígido global: dono + amigos + avisador <= 9.000;
//  - o dono NUNCA é freado por este orçamento: gastar para o dono só soma (a cota do dono continua sendo a dele, no adaptador);
//  - reserva de saída: o amigo que chega a menos de 40 unidades de saldo já está saindo (20 da despedida, 20 de folga).
// A cota do amigo (`cotaDoAmigo`) tem a MESMA interface de `criarCota` (adaptadores/youtube/cota.js): o adaptador não precisa saber que o limite é outro.
//
// PERSISTENTE, mas só NÚMEROS: <DATABASE_DIR>/orcamento-live.json = { versao, dia (fuso do Pacífico), dono, avisador, margem, limpo, amigos: { <código do vínculo>: gasto } }. Fora de TODO backup,
// só o cérebro abre (YUI_DB_OWNER_ROLE=bot recusa). Gravado com espera de 5 s depois de cada gasto e ao fechar. Se o processo caiu sem fechar (`limpo: false`), a subida soma uma margem de
// segurança (5 minutos do pior caso: 150 unidades) ao lado do dono, porque o que ficou sem gravar é desconhecido. Arquivo ilegível: os amigos ficam SEM saldo até a meia-noite do Pacífico
// (falha fechada); o dono nunca é afetado. A exclusão do vínculo apaga a linha do código (`apagarCodigo`).
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { CUSTOS_PADRAO, diaDaCota } from '../../adaptadores/youtube/cota.js';
import { RE_CODIGO } from './frases.js';

export const LIMITES_DO_ORCAMENTO = Object.freeze({
  usavel: 9000, // 10.000 do projeto menos a reserva de 1.000
  amigosJuntosBase: 6000,
  porAmigo: 3000,
  saldoParaSair: 40, // abaixo disto o amigo já está saindo
  reservaDaDespedida: 20, // o que sobra para a despedida (uma mensagem)
  margemDeReinicio: 150, // 5 minutos do pior caso (leitura sem pausa: 1.800 por hora)
  esperaDaGravacaoMs: 5000,
});
const LIMIAR_ATENCAO = 0.7;
const LIMIAR_CRITICO = 0.9;
const GASTO_MAX = 100_000; // um relato maior que isto é erro de quem chamou
export const NOME_ORCAMENTO = 'orcamento-live.json';
const VERSAO = 1;
const MAX_BYTES = 256 * 1024;

export const arquivoDoOrcamento = (env = process.env) => path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), NOME_ORCAMENTO);

const inteiro = (n) => (Number.isInteger(n) && n >= 0 && n <= GASTO_MAX ? n : null);
const naoNegativo = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);

/**
 * @param {{
 *   env?: object, agora?: () => number, arquivo?: string, gravar?: (file: string, data: object) => void,
 *   agendar?: (fn: Function, ms: number) => any, cancelar?: (t: any) => void,
 *   ativo?: () => boolean, custos?: Record<string, number>, logger?: object,
 * }} [o]
 * `ativo`: gasto do DONO e do AVISADOR só é anotado com ele verdadeiro (a Yui sem YUI_LIVE_AMIGOS nunca cria o arquivo). Gasto dos amigos e reservas valem sempre.
 */
export function criarOrcamento({
  env = process.env, agora = Date.now, arquivo = arquivoDoOrcamento(env), gravar = writeJsonAtomic,
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, cancelar = clearTimeout,
  ativo = () => true, custos = CUSTOS_PADRAO, logger = console,
} = {}) {
  if (String(env?.YUI_DB_OWNER_ROLE ?? '').trim().toLowerCase() === 'bot') {
    const err = new Error('O orçamento da live dos amigos é do cérebro: o bot não abre este arquivo.');
    err.code = 'PAPEL_ERRADO';
    throw err;
  }
  const L = LIMITES_DO_ORCAMENTO;
  let dia = diaDaCota(agora());
  let dono = 0;
  let avisador = 0;
  let margem = 0;
  let amigos = {};
  let ilegivel = false; // o arquivo existe e não deu para ler: os amigos ficam sem saldo até virar o dia
  let sujo = false;
  let timer = null;
  let fechado = false;
  const reservas = new Map(); // id -> { codigo, n } (só em memória: some com o processo)
  const apagados = new Set(); // códigos já excluídos: nada volta a ser anotado para eles (uma live em andamento não recria a linha)
  let proximoId = 1;

  // ── disco ──
  function carregar() {
    try { // temporários órfãos (queda no meio da gravação) levariam códigos de vínculo: saem na abertura
      const base = path.basename(arquivo);
      for (const nome of fs.readdirSync(path.dirname(arquivo))) if (nome.startsWith(`${base}.`) && nome.endsWith('.tmp')) fs.rmSync(path.join(path.dirname(arquivo), nome), { force: true });
    } catch { /* sem pasta, sem órfão */ }
    let texto;
    try {
      const st = fs.statSync(arquivo);
      if (st.size > MAX_BYTES) { ilegivel = true; return; }
      texto = fs.readFileSync(arquivo, 'utf8');
    } catch (err) {
      if (err?.code !== 'ENOENT') ilegivel = true;
      return;
    }
    let d;
    try { d = JSON.parse(texto); } catch { ilegivel = true; return; }
    if (!d || typeof d !== 'object' || d.versao !== VERSAO || typeof d.dia !== 'string' || typeof d.amigos !== 'object' || d.amigos === null || Array.isArray(d.amigos)) { ilegivel = true; return; }
    if (d.dia !== dia) return; // outro dia: recomeça do zero (o arquivo velho é regravado no primeiro gasto)
    dono = naoNegativo(d.dono);
    avisador = naoNegativo(d.avisador);
    margem = naoNegativo(d.margem);
    for (const [c, v] of Object.entries(d.amigos)) if (RE_CODIGO.test(c)) amigos[c] = naoNegativo(v);
    if (d.limpo === false) { margem += L.margemDeReinicio; sujo = true; salvarSemEspera(); } // caiu sem fechar: soma a margem e já grava
  }

  const conteudo = () => ({ versao: VERSAO, dia, dono, avisador, margem, limpo: fechado, amigos: { ...amigos } });
  function salvarSemEspera() {
    if (timer) { cancelar(timer); timer = null; }
    try { gravar(arquivo, conteudo()); sujo = false; return true; } catch { logger.warn?.('[Orçamento] não consegui gravar o orçamento da live.'); return false; }
  }
  function marcar() {
    sujo = true;
    if (!timer && !fechado) timer = agendar(() => { timer = null; salvarSemEspera(); }, L.esperaDaGravacaoMs);
  }

  /** O dia da cota virou (meia-noite do Pacífico): tudo recomeça, inclusive o arquivo ilegível. */
  function virouODia() {
    const hoje = diaDaCota(agora());
    if (hoje === dia) return;
    dia = hoje; dono = 0; avisador = 0; margem = 0; amigos = {}; ilegivel = false; reservas.clear();
    marcar();
  }

  // ── contas ──
  const somaAmigos = () => Object.values(amigos).reduce((a, b) => a + b, 0);
  const somaReservas = (menos = null) => { let s = 0; for (const r of reservas.values()) if (r.codigo !== menos) s += r.n; return s; };
  const gastoDoDono = () => dono + margem;

  /** Quanto os amigos juntos podem gastar no dia (6.000 menos o avisador e o dono), nunca abaixo de zero. */
  function tetoDosAmigos() { virouODia(); return Math.max(0, L.amigosJuntosBase - avisador - gastoDoDono()); }

  /** O saldo de UM amigo agora: o menor entre o que falta do teto dele, do teto dos amigos juntos e do teto global. */
  function saldoDoAmigo(codigo) {
    virouODia();
    if (ilegivel || apagados.has(codigo) || !RE_CODIGO.test(String(codigo ?? ''))) return 0;
    const reservadoDele = somaReservas(null) - somaReservas(codigo); // somaReservas(x) soma as de TODOS menos as de x
    const porAmigo = L.porAmigo - (amigos[codigo] ?? 0) - reservadoDele;
    const juntos = tetoDosAmigos() - somaAmigos() - somaReservas(null);
    const global = L.usavel - (gastoDoDono() + avisador + somaAmigos() + somaReservas(null));
    return Math.max(0, Math.min(porAmigo, juntos, global));
  }

  function anotar(onde, n) {
    const v = inteiro(n);
    if (v === null) return false;
    virouODia();
    onde(v);
    marcar();
    return true;
  }
  const custoDe = (op) => {
    const c = custos[op];
    if (!Number.isInteger(c) || c < 0) throw new RangeError(`operação sem custo conhecido: ${String(op).slice(0, 40)}`);
    return c;
  };

  carregar();

  const api = {
    /** O dono gastou `n` unidades. Só soma (o dono nunca é freado por aqui). Sem o interruptor ligado, não anota nada. */
    gastarDono(n) { return ativo() ? anotar((v) => { dono += v; }, n) : false; },
    /** O avisador gastou `n` unidades neste ciclo. */
    gastarAvisador(n) { return ativo() ? anotar((v) => { avisador += v; }, n) : false; },
    /** Um amigo gastou `n` unidades (leitura, escrita ou checagem). */
    gastarAmigo(codigo, n) {
      if (!RE_CODIGO.test(String(codigo ?? '')) || apagados.has(codigo)) return false;
      return anotar((v) => { amigos[codigo] = (amigos[codigo] ?? 0) + v; }, n);
    },
    tetoDosAmigos,
    saldoDoAmigo,
    /**
     * RESERVA atômica: confere o saldo e separa as unidades no mesmo passo (síncrono, nada entra no meio), ANTES de a chamada sair.
     * Depois, `confirmar(id)` troca a reserva pelo gasto e `liberar(id)` devolve o que não foi gasto.
     * @returns {{ ok: true, id: number, saldo: number } | { ok: false, motivo: 'sem-saldo' | 'codigo-invalido' | 'ilegivel' }}
     */
    reservar(codigo, n) {
      const v = inteiro(n);
      if (v === null || v === 0 || !RE_CODIGO.test(String(codigo ?? ''))) return { ok: false, motivo: 'codigo-invalido' };
      virouODia();
      if (ilegivel) return { ok: false, motivo: 'ilegivel' };
      const saldo = saldoDoAmigo(codigo);
      if (saldo < v) return { ok: false, motivo: 'sem-saldo' };
      const id = proximoId++;
      reservas.set(id, { codigo, n: v });
      return { ok: true, id, saldo: saldo - v };
    },
    /** A chamada saiu: a reserva vira gasto (`gastoReal`, padrão o valor reservado). */
    confirmar(id, gastoReal = null) {
      const r = reservas.get(id);
      if (!r) return false;
      reservas.delete(id);
      return api.gastarAmigo(r.codigo, gastoReal === null ? r.n : gastoReal);
    },
    /** A chamada não saiu: devolve a reserva sem gastar. */
    liberar(id) { return reservas.delete(id); },
    /** Libera todas as reservas de um vínculo (a live acabou). */
    liberarDoCodigo(codigo) { let n = 0; for (const [id, r] of reservas) if (r.codigo === codigo) { reservas.delete(id); n += 1; } return n; },
    /**
     * A cota de UM amigo, com a interface de `criarCota`: o adaptador pergunta e gasta sem saber que o limite é este orçamento.
     * `podeGastar(op, { despedida })`: a despedida pode usar a reserva dos 20; qualquer outra operação deixa os 20 intocados.
     */
    cotaDoAmigo(codigo) {
      const usado = () => { virouODia(); return amigos[codigo] ?? 0; };
      const restante = () => saldoDoAmigo(codigo);
      const fracao = () => { const total = usado() + restante(); return total > 0 ? usado() / total : 1; };
      const nivel = () => {
        if (restante() < L.saldoParaSair) return 'esgotada';
        const f = fracao();
        return f >= LIMIAR_CRITICO ? 'critico' : f >= LIMIAR_ATENCAO ? 'atencao' : 'ok';
      };
      return {
        podeGastar(op, { despedida = false } = {}) { return restante() - custoDe(op) >= (despedida === true ? 0 : L.reservaDaDespedida); },
        gastar(op) { api.gastarAmigo(codigo, custoDe(op)); return usado(); },
        usado,
        restante,
        fracao,
        nivel,
        fatorDeLeitura() { const n = nivel(); return n === 'critico' ? 2 : n === 'esgotada' ? 4 : 1; },
        retrato() { return { dia, limiteDiario: usado() + restante(), reserva: 0, usado: usado(), restante: restante(), nivel: nivel(), porOperacao: {} }; },
      };
    },
    /** Apaga a linha do código (exclusão do vínculo) e grava na hora. @returns {boolean} true se o arquivo ficou sem o código */
    apagarCodigo(codigo) {
      reservas.forEach((r, id) => { if (r.codigo === codigo) reservas.delete(id); });
      delete amigos[codigo];
      if (RE_CODIGO.test(String(codigo ?? ''))) apagados.add(codigo);
      if (!existeArquivo()) return true;
      return salvarSemEspera();
    },
    /** Só números, para o diagnóstico e os testes. */
    retrato() {
      virouODia();
      const total = gastoDoDono() + avisador + somaAmigos();
      return { dia, dono, avisador, margem, amigos: { ...amigos }, amigosJuntos: somaAmigos(), total, tetoDosAmigos: tetoDosAmigos(), reservado: somaReservas(null), ilegivel, gravacaoPendente: sujo };
    },
    /** Grava o que estiver pendente agora. */
    salvar() { return salvarSemEspera(); },
    /** Saída limpa: grava com `limpo: true` e não agenda mais nada. */
    fechar() { fechado = true; const ok = (sujo || existeArquivo()) ? salvarSemEspera() : true; return ok; },
  };
  function existeArquivo() { try { return fs.existsSync(arquivo); } catch { return false; } }
  return api;
}
