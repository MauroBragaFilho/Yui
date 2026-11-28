// FASE G: executa UMA melhoria aprovada na área isolada e prepara o PACOTE DE REVISÃO (src/core/dev/tarefas.js): branch + diff + testes + relatório.
// NUNCA faz merge, push nem deploy (o git da área recusa; ver areaIsolada.conferirGit). Publicar é classe 6/7: só com o OK explícito do dono.
// Dependências injetáveis: git(args, { cwd }), trabalhar({ area, fs, proposta, env, gastarIa }) (o trabalhador que altera o código; padrão: nenhum),
// rodarTestes({ cwd, env }) -> { comando, executados, passaram, falharam, duracaoMs, saidaFinal }.
import { spawn } from 'node:child_process';
import { prepararArea, ambienteIsolado, fsDaArea, conferirGit } from './areaIsolada.js';
import { montarPacoteDeRevisao, mascararSegredos } from '../dev/tarefas.js';

/** git de verdade (sem shell), com o ambiente isolado. Usado só em produção; os testes passam um dublê. */
export function gitReal({ env = process.env } = {}) {
  return (args, { cwd }) => new Promise((resolve, reject) => {
    const p = spawn('git', conferirGit(args), { cwd, env: { ...ambienteIsolado(cwd, env), GIT_TERMINAL_PROMPT: '0' }, windowsHide: true, shell: false });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve(out) : reject(Object.assign(new Error(mascararSegredos(err).slice(0, 300)), { code: 'GIT' }))));
  });
}

/** Testes de verdade: `npm run test:ci` na área, com o ambiente isolado e prazo. */
/** Encerra o FILHO que nós mesmos criamos e toda a árvore dele (no Windows o shell:true deixa npm/node órfãos com p.kill()). Nunca um PID achado. */
export function matarArvore(p, { plataforma = process.platform, rodar = spawn } = {}) {
  if (!p || p.exitCode !== null && p.exitCode !== undefined) return;
  if (plataforma === 'win32' && p.pid) {
    try { rodar('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' }); return; } catch { /* cai no kill */ }
  }
  try { p.kill('SIGKILL'); } catch { /* */ }
}

export function testesReais({ prazoMs = 30 * 60_000 } = {}) {
  return ({ cwd, env }) => new Promise((resolve) => {
    const t0 = Date.now();
    const p = spawn(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'test:ci'], { cwd, env, windowsHide: true, shell: process.platform === 'win32' });
    let saida = '';
    const add = (d) => { saida = (saida + d).slice(-8000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const timer = setTimeout(() => matarArvore(p), prazoMs); // o próprio filho e a árvore dele, nunca um PID achado
    p.on('close', (c) => { clearTimeout(timer); resolve({ comando: 'npm run test:ci', executados: 1, passaram: c === 0 ? 1 : 0, falharam: c === 0 ? 0 : 1, duracaoMs: Date.now() - t0, saidaFinal: saida }); });
    p.on('error', () => { clearTimeout(timer); resolve({ comando: 'npm run test:ci', executados: 1, passaram: 0, falharam: 1, duracaoMs: Date.now() - t0, saidaFinal: 'não rodou' }); });
  });
}

const comPrazo = (p, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Object.assign(new Error('tempo esgotado'), { code: 'TEMPO' })), ms);
  t.unref?.();
  Promise.resolve(p).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

function arquivosDoNumstat(numstat, status) {
  const sit = new Map();
  for (const l of String(status).split(/\r?\n/)) { const m = /^([AMDR])\S*\t(?:\S+\t)?(.+)$/.exec(l); if (m) sit.set(m[2].replace(/\\/g, '/'), { A: 'adicionado', M: 'modificado', D: 'removido', R: 'renomeado' }[m[1]]); }
  return String(numstat).split(/\r?\n/).map((l) => /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(l)).filter(Boolean).map((m) => {
    const caminho = m[3].replace(/\\/g, '/');
    return { caminho, situacao: sit.get(caminho) ?? 'modificado', adicoes: m[1] === '-' ? 0 : Number(m[1]), remocoes: m[2] === '-' ? 0 : Number(m[2]) };
  });
}

/**
 * @returns {Promise<{ ok: boolean, branch?: string, area?: string, pacote?: object, relatorio: string, erro?: string }>}
 */
export async function executarMelhoria({ proposta, repo, dir, git, trabalhar = null, rodarTestes, tempoMaxMs, gastarIa = () => true, env = process.env, fsImpl }) {
  const prep = await prepararArea({ repo, dir, id: proposta.id, titulo: proposta.problema, git, env, ...(fsImpl ? { fsImpl } : {}) });
  const { area, branch, base } = prep;
  const g = (args) => git(conferirGit(args), { cwd: area });
  const amb = ambienteIsolado(area, env);
  try {
    await comPrazo((async () => {
      if (typeof trabalhar === 'function') await trabalhar({ area, fs: fsDaArea(area, fsImpl), proposta, env: amb, gastarIa });
    })(), tempoMaxMs);
  } catch (err) {
    return { ok: false, branch, area, erro: String(err?.code ?? 'ERRO').slice(0, 40), relatorio: `Melhoria ${proposta.id}: o trabalho parou (${String(err?.code ?? err?.message ?? 'erro').slice(0, 80)}). Branch ${branch} fica para você olhar ou descartar.` };
  }
  await g(['add', '-A', '--', '.', ':!.yui-area']);
  const pendente = String(await g(['status', '--porcelain'])).split(/\r?\n/).filter((l) => l.trim() && !l.includes('.yui-area'));
  let commit = null;
  if (pendente.length) {
    await g(['commit', '-m', `melhoria ${proposta.id}: ${String(proposta.problema).slice(0, 60)}`]);
    commit = String(await g(['rev-parse', 'HEAD'])).trim();
  }
  const testes = await rodarTestes({ cwd: area, env: amb });
  const arquivos = arquivosDoNumstat(await g(['diff', '--numstat', `${base}..HEAD`]), await g(['diff', '--name-status', `${base}..HEAD`]));
  const diff = String(await g(['diff', `${base}..HEAD`]));
  const resumo = `${proposta.problema} | Solução: ${proposta.solucao}`.slice(0, 480);
  if (!arquivos.length) {
    return { ok: false, branch, area, erro: 'SEM_ALTERACAO', relatorio: `Melhoria ${proposta.id}: área pronta em ${branch}, mas nenhuma alteração foi feita. Testes: ${testes.falharam ? 'falhando' : 'passando'}.` };
  }
  const r = montarPacoteDeRevisao({ tarefa: { id: `mel${proposta.id}`, projeto: 'yui', branch }, resumo, arquivos, diff, testes, commit, base: 'main' });
  if (!r.ok) return { ok: false, branch, area, erro: 'PACOTE', relatorio: `Melhoria ${proposta.id}: pacote inválido (${r.erros.map((e) => e.codigo).join(', ')}).` };
  const p = r.pacote;
  const relatorio = [
    `Melhoria ${proposta.id} pronta para revisão (nada foi publicado).`,
    `Problema: ${proposta.problema}`, `Evidência: ${proposta.evidencia}`, `Solução: ${proposta.solucao}`,
    `Branch: ${branch} (${p.totais.arquivos} arquivo(s), +${p.totais.adicoes}/-${p.totais.remocoes})`,
    `Testes: ${p.testes.semTestes ? 'não rodaram' : `${p.testes.passaram}/${p.testes.executados} ok${p.testes.falharam ? `, ${p.testes.falharam} falhando` : ''}`}`,
    `Risco: ${proposta.risco}. Reversão: ${proposta.reversao}`,
    p.alertas.length ? `Atenção: ${p.alertas.join(', ')}` : null,
    'Merge e deploy são seus (classe 6/7): a Yui não faz.',
  ].filter(Boolean).join('\n');
  return { ok: true, branch, area, pacote: p, relatorio };
}
