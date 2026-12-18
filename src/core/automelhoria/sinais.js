// FASE G: autoavaliação. Lê os PRÓPRIOS sinais da Yui (registro do interpretador, registro da fachada, auditoria, erros recorrentes do log, testes que
// falham) e gera PROPOSTAS de melhoria: problema, evidência, solução proposta, risco, impacto e plano de reversão. Função pura sobre textos: quem lê os
// arquivos é o serviço (só o final de cada um), e nenhuma linha crua sai daqui sem passar pela máscara de segredos.
import crypto from 'node:crypto';
import { mascararSegredos } from '../dev/tarefas.js';

export const LIMIAR_PADRAO = 3;
const curto = (t, n) => mascararSegredos(String(t ?? '')).replace(/\s+/g, ' ').trim().slice(0, n);
const chaveDe = (...p) => crypto.createHash('sha256').update(p.join('|')).digest('hex').slice(0, 12);

function linhasJson(texto) {
  const out = [];
  for (const l of String(texto ?? '').split(/\r?\n/)) {
    if (!l.trim()) continue;
    try { const o = JSON.parse(l); if (o && typeof o === 'object') out.push(o); } catch { /* linha cortada ou não-JSON: ignora */ }
  }
  return out;
}

function agrupar(itens, chave) {
  const m = new Map();
  for (const i of itens) { const k = chave(i); if (!k) continue; const g = m.get(k) ?? []; g.push(i); m.set(k, g); }
  return m;
}

const falhouInterpretacao = (r) => r.erro || r.error || r.ok === false || r.fallback === true || (typeof r.confianca === 'number' && r.confianca < 0.5);
const falhouFachada = (r) => r.ok === false || ['erro', 'falhou', 'error', 'bloqueado', 'deny', 'negado'].includes(String(r.resultado ?? r.decisao ?? r.status ?? '').toLowerCase());
// O log da Yui (src/utils/logger.js) escreve `[2026-12-18 18:15:00] [error] mensagem`; as palavras em maiúsculas cobrem outros formatos e a primeira linha de uma exceção.
const LINHA_DE_ERRO = /^\[[^\]]*\]\s*\[(?:error|fatal)\]|\b(?:ERROR|ERRO|FATAL|Unhandled|TypeError|ReferenceError)\b/;
const HORA_E_NIVEL = /^\[?\d{4}-\d\d-\d\d[^\s\]]*(?:\s[\d:.,]+)?\]?\s*(?:\[(?:error|fatal)\]\s*)?/;
const normalizarErro = (l) => curto(l.replace(HORA_E_NIVEL, '').replace(/\b[0-9a-f]{8,}\b/gi, '#').replace(/\d+/g, 'N'), 160);

/**
 * @param {{ interpretacao?: string, fachada?: string, auditoria?: string, log?: string, testes?: { suite: string, ok: boolean, saida?: string }[] }} sinais
 * @returns {{ chave, origem, problema, evidencia, solucao, risco, impacto, reversao }[]}
 */
export function gerarPropostas(sinais = {}, { limiar = LIMIAR_PADRAO } = {}) {
  const propostas = [];
  const reversao = 'Nada entra em produção sem o seu OK: a mudança fica numa branch própria; descartar = apagar a branch e o worktree. Se já tiver sido publicada, git revert do commit e YuiAtualizar.';

  for (const [intencao, g] of agrupar(linhasJson(sinais.interpretacao).filter(falhouInterpretacao), (r) => String(r.intencao ?? r.tipo ?? 'desconhecida').slice(0, 60))) {
    if (g.length < limiar) continue;
    propostas.push({
      chave: chaveDe('interpretacao', intencao), origem: 'interpretacao',
      problema: `O interpretador falhou ou ficou inseguro ${g.length} vezes na intenção "${intencao}".`,
      evidencia: `${g.length} registro(s) em logs/interpretacao.jsonl (confiança baixa, erro ou reserva por palavras).`,
      solucao: `Revisar os exemplos e o esquema da intenção "${intencao}" no perfil interpretar e acrescentar casos à bateria de avaliação.`,
      risco: 'baixo (classe 6: só código e testes, numa branch)', impacto: 'menos perguntas repetidas e menos respostas pela reserva', reversao,
    });
  }

  for (const [ferramenta, g] of agrupar(linhasJson(sinais.fachada).filter(falhouFachada), (r) => String(r.toolId ?? r.ferramenta ?? r.tool ?? '').slice(0, 60))) {
    if (g.length < limiar) continue;
    const codigos = [...new Set(g.map((r) => String(r.code ?? r.codigo ?? r.motivo ?? '').slice(0, 30)).filter(Boolean))].slice(0, 3);
    propostas.push({
      chave: chaveDe('fachada', ferramenta), origem: 'fachada',
      problema: `A ferramenta "${ferramenta}" falhou ou foi barrada ${g.length} vezes pela fachada.`,
      evidencia: `${g.length} registro(s) em logs/fachada.jsonl${codigos.length ? `; códigos: ${codigos.join(', ')}` : ''}.`,
      solucao: `Investigar a causa e corrigir o executor de "${ferramenta}" (ou a mensagem ao usuário); um bloqueio de permissão NUNCA é afrouxado por aqui.`,
      risco: 'médio (mexe numa ferramenta usada pela conversa)', impacto: 'menos falhas visíveis para você', reversao,
    });
  }

  const negadas = linhasJson(sinais.auditoria).filter((r) => /negad|bloque|deny|denied/i.test(String(r.resultado ?? r.decision ?? r.decisao ?? r.event ?? '')));
  for (const [acao, g] of agrupar(negadas, (r) => String(r.acao ?? r.action ?? r.event ?? '').slice(0, 60))) {
    if (g.length < limiar) continue;
    propostas.push({
      chave: chaveDe('auditoria', acao), origem: 'auditoria',
      problema: `A ação "${acao}" foi negada ${g.length} vezes pela política.`,
      evidencia: `${g.length} registro(s) negados na auditoria.`,
      solucao: 'Melhorar a explicação ao usuário ou o caminho que leva até essa ação. A permissão em si só muda por decisão sua (aprender não concede permissão).',
      risco: 'baixo', impacto: 'menos tentativas barradas', reversao,
    });
  }

  const erros = String(sinais.log ?? '').split(/\r?\n/).filter((l) => LINHA_DE_ERRO.test(l));
  for (const [assinatura, g] of agrupar(erros, normalizarErro)) {
    if (g.length < limiar) continue;
    propostas.push({
      chave: chaveDe('log', assinatura), origem: 'log',
      problema: `Erro recorrente no log (${g.length} vezes): ${assinatura}`,
      evidencia: `${g.length} linha(s) iguais no log recente.`,
      solucao: 'Achar a origem do erro, corrigir e cobrir com um teste.',
      risco: 'médio', impacto: 'estabilidade', reversao,
    });
  }

  for (const t of (sinais.testes ?? []).filter((x) => x && x.ok === false)) {
    const suite = String(t.suite ?? '').slice(0, 60);
    if (!suite) continue;
    propostas.push({
      chave: chaveDe('teste', suite), origem: 'testes',
      problema: `A suíte "${suite}" está falhando.`,
      evidencia: curto(t.saida ?? 'falhou na última rodada', 300),
      solucao: `Corrigir o código ou o teste de "${suite}" até a suíte voltar a passar.`,
      risco: 'baixo', impacto: 'CI verde', reversao,
    });
  }
  return propostas.map((p) => Object.freeze({ ...p, problema: curto(p.problema, 240), evidencia: curto(p.evidencia, 400) }));
}
