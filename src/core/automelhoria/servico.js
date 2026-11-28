// FASE G: o serviço da automelhoria no CÉREBRO. Com YUI_AUTOMELHORIA=off (padrão) `criarAutomelhoria` devolve null: nada é lido, gravado ou executado.
//  propor: avalia os sinais (na subida e a cada 6 h, ou "avalia melhorias") e LISTA as propostas ("propostas de melhoria"). Aprovar é recusado: nada executa.
//  ativo:  "aprova melhoria N" (só o dono) vira um objetivo da Fase E (origem automelhoria, sem passos de ferramenta) e, no tique, o trabalho roda na área
//          isolada (1 por vez, tempo máximo, cota de IA da Fase E, pausa sem RAM/CPU). O resultado é branch + diff + testes + relatório, que vai à DM.
//          Merge e deploy NUNCA: o dono faz (classe 6/7). Aprender/propor não concede permissão nova.
// Propostas em <DATABASE_DIR>/automelhoria.json (JSON atômico; só textos curtos e mascarados, nada de linha crua de log).
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { modoAutomelhoria, diretorioDeTrabalho, limitesDeAutomelhoria } from './modo.js';
import { gerarPropostas } from './sinais.js';
import { executarMelhoria } from './executor.js';
import { descartarArea } from './areaIsolada.js';

export const ESTADOS_DA_PROPOSTA = Object.freeze(['proposta', 'aprovada', 'executando', 'revisao', 'rejeitada', 'falhou']);
const ABERTAS = ['proposta', 'aprovada', 'executando', 'revisao'];
const MAX_PROPOSTAS = 200;

/** Lê só o FINAL de um arquivo (padrão 256 KB). Arquivo ausente = ''. */
export function lerFinal(arquivo, max = 256 * 1024, fsImpl = fs) {
  try {
    const st = fsImpl.statSync(arquivo);
    const fd = fsImpl.openSync(arquivo, 'r');
    try { const n = Math.min(max, st.size); const b = Buffer.alloc(n); fsImpl.readSync(fd, b, 0, n, st.size - n); return b.toString('utf8'); } finally { fsImpl.closeSync(fd); }
  } catch { return ''; }
}

/** Os sinais padrão de produção (só leitura do final dos arquivos de log). */
export function sinaisPadrao({ env = process.env, raiz = process.cwd() } = {}) {
  const r = (p, padrao) => path.resolve(raiz, String(p || padrao));
  return async () => ({
    interpretacao: lerFinal(r(env.YUI_INTERPRETACAO_ARQUIVO, 'logs/interpretacao.jsonl')),
    fachada: lerFinal(r(env.YUI_FACHADA_LOG, 'logs/fachada.jsonl')),
    auditoria: lerFinal(r(env.YUI_AUDIT_FILE, 'logs/audit.jsonl')),
    log: lerFinal(r(env.YUI_AUTOMELHORIA_LOG, 'logs/yui.log')),
    testes: [],
  });
}

export function reconhecerComando(texto) {
  const t = String(texto ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/[.!?]+$/, '');
  if (/^(?:minhas |as |ver |mostra(?:r)? (?:as )?)?propostas de melhoria$/.test(t) || t === 'melhorias propostas') return { tipo: 'listar' };
  if (/^avali(?:a|e|ar) (?:as )?melhorias$/.test(t)) return { tipo: 'avaliar' };
  let m = /^(aprova|aprovar|rejeita|rejeitar|descarta|relatorio da|detalhes da) melhoria (\d{1,5})$/.exec(t);
  if (m) return { tipo: /^aprova/.test(m[1]) ? 'aprovar' : /^(rejeita|descarta)/.test(m[1]) ? 'rejeitar' : 'detalhes', id: Number(m[2]) };
  return null;
}

/**
 * @returns {null | { avaliar, tique, processar, listar, obter, vistaDoPainel }}
 */
export function criarAutomelhoria({
  env = process.env, arquivo = null, lerSinais = null, tarefasStore = null, git = null, trabalhar = null, rodarTestes = null,
  repo = process.cwd(), medir = null, agora = () => Date.now(), avisar = async () => {}, dono = null, logger = null, fsImpl = fs,
} = {}) {
  const modo = modoAutomelhoria(env);
  if (modo === 'off') return null;
  const caminho = arquivo ?? path.join(path.resolve(env.DATABASE_DIR || 'data'), 'automelhoria.json');
  const sinais = lerSinais ?? sinaisPadrao({ env, raiz: repo });
  let emAndamento = null;

  const carregar = () => {
    try { const d = JSON.parse(fsImpl.readFileSync(caminho, 'utf8')); if (d && Array.isArray(d.propostas)) return { versao: 1, seq: d.seq | 0, propostas: d.propostas }; } catch { /* novo */ }
    return { versao: 1, seq: 0, propostas: [] };
  };
  const salvar = (d) => {
    const abertas = d.propostas.filter((p) => ABERTAS.includes(p.estado));
    const fechadas = d.propostas.filter((p) => !ABERTAS.includes(p.estado)).slice(-Math.max(0, MAX_PROPOSTAS - abertas.length));
    d.propostas = [...abertas, ...fechadas].sort((a, b) => a.id - b.id);
    writeJsonAtomic(caminho, d);
  };
  const obter = (id) => carregar().propostas.find((p) => p.id === Number(id)) ?? null;
  const mudar = (id, f) => { const d = carregar(); const p = d.propostas.find((x) => x.id === Number(id)); if (!p) return null; f(p); p.atualizadaEm = agora(); salvar(d); return p; };
  const dia = () => new Date(agora()).toISOString().slice(0, 10);

  async function avaliar() {
    const s = await sinais();
    const geradas = gerarPropostas(s);
    const d = carregar();
    const novas = [];
    for (const g of geradas) {
      if (d.propostas.some((p) => p.chave === g.chave && ABERTAS.includes(p.estado))) continue;
      d.seq += 1;
      const p = { id: d.seq, ...g, estado: 'proposta', criadaEm: agora(), atualizadaEm: agora(), objetivoId: null, resultado: null };
      d.propostas.push(p); novas.push(p);
    }
    if (novas.length) salvar(d);
    logger?.info?.(`[Automelhoria] avaliação: ${novas.length} proposta(s) nova(s).`);
    return novas;
  }

  const linha = (p) => `#${p.id} [${p.estado}] ${p.problema} (risco: ${p.risco})`;
  const listar = () => carregar().propostas.filter((p) => ABERTAS.includes(p.estado));

  function aprovar(id, quem) {
    const p = obter(id);
    if (!p) return `Não achei a melhoria ${id}.`;
    if (p.estado !== 'proposta') return `A melhoria ${id} está "${p.estado}"; só uma proposta nova pode ser aprovada.`;
    if (modo !== 'ativo') return `Estou no modo "propor": só listo as melhorias, não executo nada. Para eu preparar a ${id} numa área isolada, ligue YUI_AUTOMELHORIA=ativo no painel.`;
    if (!tarefasStore) return 'As tarefas persistentes (Fase E) estão desligadas: sem elas a melhoria não vira objetivo. Ligue YUI_TAREFAS.';
    const { objetivoId } = tarefasStore.criarObjetivo({ titulo: `Melhoria ${p.id}: ${p.problema}`.slice(0, 120), dono: String(quem), escopo: ['automelhoria'], origem: 'automelhoria', ref: `melhoria:${p.id}`, tarefas: [] });
    tarefasStore.mudarObjetivo(objetivoId, 'ativo', `melhoria ${p.id} aprovada pelo dono`);
    mudar(id, (x) => { x.estado = 'aprovada'; x.objetivoId = objetivoId; x.aprovadaPor = String(quem); });
    const semDir = diretorioDeTrabalho(env) ? '' : ' Falta configurar YUI_AUTOMELHORIA_DIR (a pasta das áreas isoladas): até lá ela fica na fila.';
    return `Melhoria ${id} aprovada: virou o objetivo ${objetivoId}. Vou preparar numa área isolada (branch própria, sem segredos nem bancos) e te mando o diff, os testes e o relatório. Merge e deploy continuam seus.${semDir}`;
  }

  async function tique() {
    if (modo !== 'ativo' || emAndamento) return null; // no máximo 1 melhoria por vez
    const dir = diretorioDeTrabalho(env);
    if (!dir || !git || !rodarTestes) return null;
    const p = carregar().propostas.find((x) => x.estado === 'aprovada');
    if (!p) return null;
    const lim = limitesDeAutomelhoria(env);
    const m = medir ? medir() : null;
    if (m && (m.ramLivreMB < lim.ramLivreMinMB || m.cpuPct > lim.cpuMaxPct)) { logger?.info?.('[Automelhoria] recurso em falta: adiada.'); return { adiada: 'recurso' }; }
    if (tarefasStore && lim.cotaIaDia > 0 && tarefasStore.usoDaCota(dia()) >= lim.cotaIaDia) return { adiada: 'cota' };
    const gastarIa = (n = 1) => {
      if (!tarefasStore) return true;
      if (lim.cotaIaDia === 0 || tarefasStore.usoDaCota(dia()) + n > lim.cotaIaDia) throw Object.assign(new Error('cota de IA'), { code: 'COTA' });
      tarefasStore.gastarCota(dia(), n); return true;
    };
    mudar(p.id, (x) => { x.estado = 'executando'; });
    tarefasStore?.registrar?.({ objetivoId: p.objetivoId, tipo: 'automelhoria.inicio', resumo: `melhoria ${p.id}` });
    emAndamento = (async () => {
      let r;
      try { r = await executarMelhoria({ proposta: p, repo, dir, git, trabalhar, rodarTestes, tempoMaxMs: lim.tempoMaxMs, gastarIa, env, fsImpl }); } catch (err) { r = { ok: false, erro: String(err?.code ?? 'ERRO').slice(0, 40), relatorio: `Melhoria ${p.id}: não consegui preparar a área (${String(err?.code ?? 'erro').slice(0, 40)}).` }; }
      const resultado = { ok: r.ok, branch: r.branch ?? null, erro: r.erro ?? null, relatorio: r.relatorio, testes: r.pacote?.testes ?? null, totais: r.pacote?.totais ?? null, alertas: r.pacote?.alertas ?? [] };
      mudar(p.id, (x) => { x.estado = r.ok ? 'revisao' : 'falhou'; x.resultado = resultado; });
      try { tarefasStore?.mudarObjetivo?.(p.objetivoId, r.ok ? 'concluida' : 'falhou', r.ok ? 'pacote de revisão pronto' : resultado.erro); } catch { /* */ }
      try { await avisar(dono ?? p.aprovadaPor, r.relatorio); } catch { /* o aviso nunca derruba o tique */ }
      return resultado;
    })();
    try { return await emAndamento; } finally { emAndamento = null; }
  }

  async function processar({ userId, texto, ehDono = false } = {}) {
    const c = reconhecerComando(texto);
    if (!c) return { handled: false };
    if (!ehDono) return { handled: false };
    if (c.tipo === 'listar') {
      const l = listar();
      return { handled: true, text: l.length ? `Propostas de melhoria (modo ${modo}):\n${l.map(linha).join('\n')}\n"detalhes da melhoria N", "aprova melhoria N" ou "rejeita melhoria N".` : `Nenhuma proposta de melhoria aberta (modo ${modo}).` };
    }
    if (c.tipo === 'avaliar') { const n = await avaliar(); return { handled: true, text: n.length ? `${n.length} proposta(s) nova(s):\n${n.map(linha).join('\n')}` : 'Avaliei os sinais: nada novo para propor.' }; }
    if (c.tipo === 'aprovar') return { handled: true, text: aprovar(c.id, userId) };
    if (c.tipo === 'rejeitar') {
      const p = obter(c.id);
      if (!p || !['proposta', 'aprovada', 'revisao', 'falhou'].includes(p.estado)) return { handled: true, text: `Não há melhoria ${c.id} para rejeitar.` };
      mudar(c.id, (x) => { x.estado = 'rejeitada'; });
      const dirAreas = (() => { try { return diretorioDeTrabalho(env); } catch { return null; } })();
      if (p.resultado?.branch && dirAreas && git) descartarArea({ repo, dir: dirAreas, id: p.id, branch: p.resultado.branch, git, env, ...(fsImpl ? { fsImpl } : {}) }).catch(() => {});
      try { if (p.objetivoId) tarefasStore?.mudarObjetivo?.(p.objetivoId, 'cancelada', 'rejeitada pelo dono'); } catch { /* */ }
      return { handled: true, text: `Melhoria ${c.id} rejeitada.${p.resultado?.branch ? ` A área e a branch ${p.resultado.branch} foram descartadas.` : ''}` };
    }
    const p = obter(c.id);
    if (!p) return { handled: true, text: `Não achei a melhoria ${c.id}.` };
    return { handled: true, text: [linha(p), `Evidência: ${p.evidencia}`, `Solução: ${p.solucao}`, `Impacto: ${p.impacto}`, `Reversão: ${p.reversao}`, p.resultado?.relatorio ?? null].filter(Boolean).join('\n') };
  }

  const vistaDoPainel = () => ({ ligado: true, modo, diretorioConfigurado: Boolean(diretorioDeTrabalho(env)), propostas: carregar().propostas.map(({ id, estado, origem, problema, risco, impacto, objetivoId, resultado }) => ({ id, estado, origem, problema, risco, impacto, objetivoId, branch: resultado?.branch ?? null })) });

  return { modo, avaliar, tique, processar, listar, obter, vistaDoPainel };
}
