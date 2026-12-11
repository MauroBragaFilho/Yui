// FASE G: o serviço da automelhoria no CÉREBRO. Com YUI_AUTOMELHORIA=off (padrão) `criarAutomelhoria` devolve null: nada é lido, gravado ou executado.
//  propor: avalia os sinais (na subida e a cada 6 h, ou "avalia melhorias") e LISTA as propostas ("propostas de melhoria"). Aprovar é recusado: nada executa.
//  (O modo "ativo", que preparava uma área isolada com branch + testes, foi retirado na poda da Fase 1: nunca houve quem alterasse o código. YUI_AUTOMELHORIA=ativo vale como "propor".)
// Propostas em <DATABASE_DIR>/automelhoria.json (JSON atômico; só textos curtos e mascarados, nada de linha crua de log).
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../channel/idemPersistente.js';
import { modoAutomelhoria, pediuModoAtivoAposentado } from './modo.js';
import { gerarPropostas } from './sinais.js';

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
 * @returns {null | { avaliar, processar, listar, obter, vistaDoPainel }}
 */
export function criarAutomelhoria({
  env = process.env, arquivo = null, lerSinais = null, repo = process.cwd(), agora = () => Date.now(), logger = null, fsImpl = fs,
} = {}) {
  const modo = modoAutomelhoria(env);
  if (modo === 'off') return null;
  if (pediuModoAtivoAposentado(env)) logger?.warn?.('[Automelhoria] YUI_AUTOMELHORIA=ativo não existe mais (o trabalho em área isolada foi retirado): seguindo no modo "propor", que só lista propostas.');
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
    return `Estou no modo "propor": só listo as melhorias, não executo nada, então aprovar a ${id} não faz nada.`;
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
      return { handled: true, text: `Melhoria ${c.id} rejeitada.${p.resultado?.branch ? ` A branch ${p.resultado.branch}, de uma execução antiga, não foi mexida: apague-a você, se quiser.` : ''}` };
    }
    const p = obter(c.id);
    if (!p) return { handled: true, text: `Não achei a melhoria ${c.id}.` };
    return { handled: true, text: [linha(p), `Evidência: ${p.evidencia}`, `Solução: ${p.solucao}`, `Impacto: ${p.impacto}`, `Reversão: ${p.reversao}`, p.resultado?.relatorio ?? null].filter(Boolean).join('\n') };
  }

  const vistaDoPainel = () => ({ ligado: true, modo, propostas: carregar().propostas.map(({ id, estado, origem, problema, risco, impacto, objetivoId, resultado }) => ({ id, estado, origem, problema, risco, impacto, objetivoId, branch: resultado?.branch ?? null })) });

  return { modo, avaliar, processar, listar, obter, vistaDoPainel };
}
