// Laboratório da Yui, YuiLab Worker: a lógica do processo que roda numa conta Windows SEM privilégio (YuiLab) e atende o YuiBot por uma fila de arquivos (fila.js).
//
// O worker NÃO lê o `.env` da Yui, a database nem os segredos: tudo vem de um arquivo de configuração (config.json) e do arquivo do segredo da fila.
// Executa uma LISTA FECHADA de operações, com o mesmo núcleo do servico.js (caminho estrito, realpath, links nunca seguidos, exclusões):
//   projetos, listar, ler, buscar, editar, prepararProposta (add -A, diff, base, reset -q), voltarABase (reset --hard + clean), receberCopia, removerCopia (cópia na hora: copiaNaHora.js) e estado.
// Nenhuma operação executa comando arbitrário; o único programa executado é o git portátil, pela função travada (gitTravado.js), com:
//  - cwd = a pasta `vazio` (conferida VAZIA antes de cada operação) e ambiente montado do zero (SystemRoot, PATH só com System32, TEMP/TMP = tmp, HOME neutro, GIT_* travados);
//  - --git-dir e --work-tree explícitos, da cópia validada (nunca um caminho que veio do pedido);
//  - ANTES de cada operação: a pasta do git tem EXATAMENTE os arquivos do manifesto, cada um com o SHA-256 certo e nenhum link; o `.git` da cópia é PASTA (não "gitdir:", não link) e o realpath
//    dele fica dentro da cópia; `rev-parse --absolute-git-dir` e `--git-common-dir` do PRÓPRIO git batem com o esperado imediatamente antes de CADA comando e, nos que gravam (add, reset, clean...), também depois. Qualquer falha = laboratório indisponível, sem rodar o git.
// Falhas e recuperação: `editar` grava em <arquivo>.yui-tmp-<aleatório> e troca com rename (o original nunca fica pela metade); um diário em estado\diario\<projeto>.json marca editar,
// prepararProposta e voltarABase em andamento: se sobrar, na inicialização vira "interrompida" e o estado anterior é recuperado (reset -q mantendo as edições; limpar temporários; refazer o voltarABase).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { criarVerificadorDeAcl } from './acl.js';
import * as F from './fila.js';
import { criarReceptorDeCopias } from './copiaNaHora.js';
import { gitDoLaboratorio } from './gitTravado.js';
import { lerConfiguracao, normalizarConfiguracao, pastasDaFila, PRAZO_PADRAO_MS } from './workerConfig.js';
import { baseDoProjeto, copiasDoLaboratorio, criarLaboratorio, NOME_DE_PROJETO, projetosDoLaboratorio, SUFIXO_TEMPORARIO } from './servico.js';

export const MENSAGEM_INDISPONIVEL = 'O laboratório está indisponível no momento.';
export const MENSAGEM_PRAZO = 'A operação do laboratório demorou demais e foi interrompida.';
export const MENSAGEM_ERRO_GENERICO = 'Não consegui executar essa operação no laboratório agora.';
const IDADE_DOS_REIVINDICADOS_MS = 60 * 60_000;
const MAX_LOG_BYTES = 1024 * 1024;
const falha = (m) => Object.assign(new Error(m), { expor: true });
const minusculo = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const mesmoCaminho = (a, b) => minusculo(path.resolve(a)) === minusculo(path.resolve(b));
/** Comandos do git que gravam na cópia: conferidos ANTES e DEPOIS (o diretório do git não pode ter mudado no meio). */
export const COMANDOS_DE_ESCRITA = Object.freeze(['add', 'reset', 'clean', 'checkout', 'restore', 'rm', 'commit', 'update-index', 'apply', 'stash']);

/**
 * Põe o processo do worker em prioridade BAIXA no Windows (o git que ele abre herda): uma tarefa pesada do laboratório não pode travar a DM nem a voz da Yui, que rodam no mesmo PC.
 * 'abaixo-do-normal' (padrão) ou 'ociosa' (só usa a CPU que sobra). Nunca lança: se o sistema recusar, devolve { ok: false } e o worker segue (o prazo rígido continua valendo).
 * @param {string} prioridade
 * @param {{ so?: { setPriority: Function, constants: { priority: object } }, pid?: number }} [o]  (testes) o módulo os falso
 * @returns {{ ok: boolean, nivel?: number, motivo?: string }}
 */
export function aplicarPrioridade(prioridade, { so = os, pid = 0 } = {}) {
  const niveis = so.constants.priority;
  const nivel = prioridade === 'ociosa' ? niveis.PRIORITY_LOW : niveis.PRIORITY_BELOW_NORMAL;
  try { so.setPriority(pid, nivel); return { ok: true, nivel }; } catch (err) { return { ok: false, motivo: String(err?.code ?? err?.message ?? 'erro').slice(0, 80) }; }
}

/**
 * A saída de `rev-parse --path-format=absolute --absolute-git-dir --git-common-dir` bate com o `.git` esperado da cópia? Os DOIS caminhos têm de ser ABSOLUTOS e iguais ao esperado
 * (um relativo nunca vale: seria resolvido contra a pasta de quem chama). @returns {string|null} o motivo da divergência, ou null
 */
export function diretorioDoGitConfere(saida, esperado) {
  const linhas = String(saida ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (linhas.length !== 2) return 'o git devolveu uma resposta inesperada sobre o diretório do .git';
  for (const l of linhas) {
    if (!path.isAbsolute(l)) return 'o git devolveu um caminho relativo para o diretório do .git';
    if (!mesmoCaminho(l, esperado)) return 'o git está usando um diretório do .git que não é o da cópia';
  }
  return null;
}

// ───────────────────────── configuração ─────────────────────────

// A configuração (lerConfiguracao, normalizarConfiguracao, pastasDaFila) mora em workerConfig.js; reexportada aqui.
export { lerConfiguracao, normalizarConfiguracao, pastasDaFila };

// ───────────────────────── o git do worker (confere tudo antes de CADA operação) ─────────────────────────

/** Confere a instalação do git: só os arquivos do manifesto, cada um com o hash certo, nenhum link. @returns {string|null} o motivo, ou null */
export function conferirInstalacaoDoGit(git) {
  const porPasta = new Map();
  for (const [rel, sha] of Object.entries(git.manifesto)) {
    const p = path.resolve(git.raiz, rel);
    const dir = path.dirname(p);
    if (!porPasta.has(dir)) porPasta.set(dir, new Map());
    porPasta.get(dir).set(path.basename(p).toLowerCase(), { p, sha });
  }
  if (![...porPasta.values()].some((m) => [...m.values()].some((x) => mesmoCaminho(x.p, git.exe)))) return 'o git.exe da configuração não está no manifesto';
  for (const [dir, arquivos] of porPasta) {
    const relDir = path.relative(git.raiz, dir);
    if (relDir.startsWith('..') || path.isAbsolute(relDir)) return 'pasta do manifesto fora da raiz do git';
    let atual = git.raiz;
    for (const parte of ['', ...relDir.split(path.sep).filter(Boolean)]) {
      atual = parte ? path.join(atual, parte) : atual;
      let st;
      try { st = fs.lstatSync(atual); } catch { return `pasta do git ausente: ${atual}`; }
      if (st.isSymbolicLink() || !st.isDirectory()) return `pasta do git é link ou não é pasta: ${atual}`;
    }
    let nomes;
    try { nomes = fs.readdirSync(dir).map((n) => n.toLowerCase()).sort(); } catch { return `não consegui listar a pasta do git: ${dir}`; }
    const esperados = [...arquivos.keys()].sort();
    if (nomes.length !== esperados.length || nomes.some((n, i) => n !== esperados[i])) return `a pasta do git não tem exatamente os arquivos do manifesto (${dir})`;
    for (const { p, sha } of arquivos.values()) {
      try {
        const st = fs.lstatSync(p);
        if (st.isSymbolicLink() || !st.isFile()) return `arquivo do git é link ou não é arquivo: ${path.basename(p)}`;
        if (crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== sha) return `hash do ${path.basename(p)} não confere com o manifesto`;
      } catch { return `não consegui conferir o ${path.basename(p)}`; }
    }
  }
  return null;
}

/** A pasta `vazio` existe, não é link e está VAZIA. @returns {string|null} */
export function conferirPastaVazia(vazio) {
  let st;
  try { st = fs.lstatSync(vazio); } catch { return 'a pasta vazio não existe'; }
  if (st.isSymbolicLink() || !st.isDirectory()) return 'a pasta vazio é link ou não é pasta';
  try { if (fs.readdirSync(vazio).length) return 'a pasta vazio não está vazia'; } catch { return 'não consegui ler a pasta vazio'; }
  return null;
}

/** O `.git` da cópia: PASTA (nem arquivo "gitdir:", nem link) com o realpath dentro da cópia. @returns {string|null} */
export function conferirGitDaCopia(base) {
  const g = path.join(base, '.git');
  let st;
  try { st = fs.lstatSync(g); } catch { return 'a cópia não tem .git'; }
  if (st.isSymbolicLink()) return 'o .git da cópia é um link';
  if (!st.isDirectory()) return 'o .git da cópia não é uma pasta (arquivo "gitdir:"?)';
  try {
    const real = fs.realpathSync.native(g);
    if (!F.dentroDe(fs.realpathSync.native(base), real) || minusculo(real) === minusculo(fs.realpathSync.native(base))) return 'o .git da cópia sai da cópia';
  } catch { return 'não consegui resolver o .git da cópia'; }
  return null;
}

// ───────────────────────── o worker ─────────────────────────

/**
 * @param {object} o
 * @param {object} o.config  já normalizado (lerConfiguracao)
 * @param {(pasta: string) => Promise<string>} [o.lerSddl]  (testes) a leitura da ACL
 * @param {() => Date} [o.agora]
 * @param {(nivel: string, evento: string, dados?: object) => void} [o.log]
 * @param {(info: { id: string, op: string }) => void} [o.aoEstourarPrazo]  chamado depois que um pedido estourou o prazo rígido (a resposta de erro já saiu e o worker parou de atender): o processo do worker usa para sair e a tarefa agendada o reinicia
 * @param {{ aposConferencia?: Function, aposVerificacao?: Function }} [o.ganchos]  SÓ PARA TESTE (injetado por opção, nunca por variável de ambiente): rodam entre a conferência do .git e o comando
 */
export function criarWorker({ config, lerSddl = null, agora = () => new Date(), log = null, ganchos = null, aoEstourarPrazo = null }) {
  const { pedidos, respostas, fila } = pastasDaFila(config);
  const reivindicados = path.join(config.estado, 'reivindicados');
  const diarioDir = path.join(config.estado, 'diario');
  const gitHome = path.join(config.estado, 'git-home');
  const arquivoInterrompidas = path.join(config.estado, 'interrompidas.json');
  const arquivoLog = path.join(config.estado, 'worker.log');
  const iniciadoEm = agora().toISOString();
  const segredo = F.lerSegredo(config.segredo);
  const registro = F.criarRegistroDeIds(path.join(config.estado, 'ids-usados.json'), { agora: () => agora().getTime() });
  const verificadorDeAcl = criarVerificadorDeAcl({ pastas: { pedidos, respostas }, sids: config.sids, lerSddl, agora: () => agora().getTime(), tmp: config.tmp });
  const envDoLab = { YUI_LAB: 'ativo', YUI_LAB_RAIZ: config.raiz, DATABASE_DIR: config.estado };
  let indisponivelAtual = null;
  const prazoMs = Number.isInteger(config.prazoDaOperacaoMs) ? config.prazoDaOperacaoMs : PRAZO_PADRAO_MS;
  let prazoAte = null; // o fim do prazo do pedido em andamento (Date.now); o git não começa um comando depois dele
  let interrompido = false; // um pedido estourou o prazo: o worker não atende mais nada (o que ficou rodando pode ainda estar escrevendo) até o processo ser reiniciado
  let parado = false;
  let timer = null;
  let emVarredura = false;
  let vistos = new Set();
  const nomesEstranhosLogados = new Set();
  let ultimaLimpeza = 0;

  // ── log (arquivo no estado; nunca o conteúdo dos pedidos) ──
  function registrar(nivel, evento, dados = {}) {
    try {
      if (typeof log === 'function') { log(nivel, evento, dados); return; }
      try { if (fs.statSync(arquivoLog).size > MAX_LOG_BYTES) fs.renameSync(arquivoLog, `${arquivoLog}.1`); } catch { /* ainda não existe */ }
      fs.appendFileSync(arquivoLog, `${JSON.stringify({ ts: agora().toISOString(), nivel, evento, ...dados })}\n`);
    } catch { /* o log nunca derruba o worker */ }
  }

  // ── o git ──
  function indisponivel(motivo) {
    registrar('erro', 'indisponivel', { motivo });
    return Object.assign(new Error(MENSAGEM_INDISPONIVEL), { expor: true, indisponivel: true });
  }
  async function git(base, args, o = {}) {
    const m = conferirInstalacaoDoGit(config.git) ?? conferirPastaVazia(config.vazio);
    if (m) throw indisponivel(m);
    let raizReal;
    try { raizReal = fs.realpathSync.native(config.raiz); } catch { throw indisponivel('a raiz do laboratório não existe'); }
    if (!mesmoCaminho(path.dirname(base), raizReal)) throw indisponivel('a cópia não está diretamente na raiz do laboratório');
    const g = conferirGitDaCopia(base);
    if (g) throw indisponivel(g);
    const gitDir = path.join(base, '.git');
    // (só testes) o gancho roda ENTRE a conferência do .git e a do git: é onde um teste troca o .git por uma junção
    if (ganchos?.aposConferencia) await ganchos.aposConferencia({ base, args: [...args] });
    // o prazo rígido do pedido vale também para o git: nenhum comando começa depois dele e nenhum passa do que sobrou
    let timeoutMs = o.timeoutMs ?? 60_000;
    if (prazoAte !== null) {
      const resta = prazoAte - Date.now();
      if (resta <= 200) throw falha(MENSAGEM_PRAZO);
      timeoutMs = Math.min(timeoutMs, resta);
    }
    const comum = { cwd: config.vazio, gitDir, workTree: base, programa: config.git.exe, isolado: { tmp: config.tmp, home: gitHome }, timeoutMs };
    // o diretório do .git que o PRÓPRIO git vai usar é conferido imediatamente antes de CADA comando (inclui reset --hard e clean) e, nos que gravam, também DEPOIS
    await conferirDiretorioDoGit(base, comum, 'antes');
    if (ganchos?.aposVerificacao) await ganchos.aposVerificacao({ base, args: [...args] });
    const r = await gitDoLaboratorio(args, comum);
    if (r.naoEncontrado) throw indisponivel('git não encontrado');
    if (COMANDOS_DE_ESCRITA.includes(String(args[0]))) await conferirDiretorioDoGit(base, comum, 'depois');
    return r;
  }
  /** `rev-parse --absolute-git-dir` e `--git-common-dir` (o commondir também poderia levar para fora) têm de bater com o .git da cópia; qualquer divergência = indisponível. */
  async function conferirDiretorioDoGit(base, comum, quando) {
    const gitDir = path.join(base, '.git');
    const g = conferirGitDaCopia(base);
    if (g) throw indisponivel(`${g} (${quando} do comando)`);
    const d = await gitDoLaboratorio(['rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir'], comum);
    if (d.naoEncontrado) throw indisponivel('git não encontrado');
    const m = d.ok ? diretorioDoGitConfere(d.saida, gitDir) : 'o git não conseguiu resolver o diretório do .git';
    if (m) throw indisponivel(`${m} (${quando} do comando)`);
  }
  /** `git init` na pasta de estágio de uma cópia recebida (ainda sem .git): mesma conferência do git do worker, com o prazo do pedido. */
  async function iniciarGitDoEstagio(dir) {
    const m = conferirInstalacaoDoGit(config.git) ?? conferirPastaVazia(config.vazio);
    if (m) throw indisponivel(m);
    let raizReal;
    try { raizReal = fs.realpathSync.native(config.raiz); } catch { throw indisponivel('a raiz do laboratório não existe'); }
    if (!mesmoCaminho(path.dirname(dir), raizReal)) throw indisponivel('a pasta do envio não está diretamente na raiz do laboratório');
    if (fs.existsSync(path.join(dir, '.git'))) throw falha('A pasta do envio já tinha um .git.');
    let timeoutMs = 60_000;
    if (prazoAte !== null) {
      const resta = prazoAte - Date.now();
      if (resta <= 200) throw falha(MENSAGEM_PRAZO);
      timeoutMs = Math.min(timeoutMs, resta);
    }
    const r = await gitDoLaboratorio(['init', '-q', '--template='], { cwd: config.vazio, gitDir: path.join(dir, '.git'), workTree: dir, programa: config.git.exe, isolado: { tmp: config.tmp, home: gitHome }, timeoutMs });
    if (r.naoEncontrado) throw indisponivel('git não encontrado');
    return r;
  }
  let idDoPedido = null;
  const receptor = criarReceptorDeCopias({
    env: envDoLab, estadoDir: config.estado, git, iniciarGit: iniciarGitDoEstagio, agora, registrar,
    diario: { abrir: (projeto, dados) => { fs.writeFileSync(arquivoDoDiario(projeto), JSON.stringify({ ...dados, id: idDoPedido, inicio: agora().toISOString() })); }, fechar: (projeto) => fecharDiario(projeto) },
  });
  const lab = criarLaboratorio({
    env: envDoLab, git,
    propostas: { abertas: () => [], criar() { throw new Error('o worker não registra propostas'); } },
  });

  function verificarGit() { return conferirInstalacaoDoGit(config.git) ?? conferirPastaVazia(config.vazio); }

  // ── interrompidas ──
  function lerInterrompidas() { try { const l = JSON.parse(fs.readFileSync(arquivoInterrompidas, 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }
  function anotarInterrompida(item) {
    const l = lerInterrompidas();
    l.push(item);
    while (l.length > 100) l.shift();
    const tmp = `${arquivoInterrompidas}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(l));
    fs.renameSync(tmp, arquivoInterrompidas);
  }

  // ── diário ──
  const arquivoDoDiario = (projeto) => path.join(diarioDir, `${projeto}.json`);
  function abrirDiario(projeto, op, id) {
    if (typeof projeto !== 'string' || !NOME_DE_PROJETO.test(projeto)) throw falha('Projeto inválido. Chame a listagem sem argumentos para ver os projetos do laboratório.');
    fs.writeFileSync(arquivoDoDiario(projeto), JSON.stringify({ op, id, inicio: agora().toISOString() }));
  }
  function fecharDiario(projeto) { try { fs.rmSync(arquivoDoDiario(projeto), { force: true }); } catch { /* inofensivo */ } }
  async function comDiario(projeto, op, id, fn) {
    abrirDiario(projeto, op, id);
    try { return await fn(); } finally { fecharDiario(projeto); }
  }

  // ── a política da fila (ACL e links), no começo e antes de cada pedido ──
  async function ambienteDaFila({ forcar = false } = {}) {
    for (const p of [fila, pedidos, respostas]) {
      const m = F.conferirPastaDaFila(p);
      if (m) return { ok: false, motivos: [m] };
    }
    return verificadorDeAcl.verificar({ forcar });
  }
  function marcarDisponibilidade(r) {
    if (!r.ok) {
      const chave = r.motivos.join('|');
      if (indisponivelAtual !== chave) registrar('erro', 'laboratorio-indisponivel', { motivos: r.motivos });
      indisponivelAtual = chave;
    } else if (indisponivelAtual) { registrar('info', 'laboratorio-disponivel'); indisponivelAtual = null; }
    return r.ok;
  }

  // ── as operações ──
  async function executar(op, args, id) {
    idDoPedido = id;
    switch (op) {
      case 'projetos': return { nomes: projetosDoLaboratorio(envDoLab), copias: copiasDoLaboratorio(envDoLab) };
      case 'listar': return { texto: await lab.listar(args.projeto, args.caminho ?? '') };
      case 'ler': return { texto: await lab.ler(args.projeto, args.caminho, { offset: args.offset, limite: args.limite }) };
      case 'buscar': return { texto: await lab.buscar(args.projeto, args.padrao, { incluir: args.incluir }) };
      case 'editar': return comDiario(args.projeto, 'editar', id, async () => {
        const r = await lab.editar(args.projeto, args.caminho, { old_string: args.old_string, new_string: args.new_string, conteudo: args.conteudo });
        return { texto: r.texto, rel: r.rel, criou: r.criou };
      });
      case 'prepararProposta': return comDiario(args.projeto, 'prepararProposta', id, () => lab.prepararProposta(args.projeto, { maxDiffBytes: args.maxDiffBytes }));
      case 'voltarABase': return comDiario(args.projeto, 'voltarABase', id, async () => {
        const r = await lab.voltarABase(args.projeto, { sempre: true });
        return { suja: r.suja, restaurada: r.restaurada };
      });
      case 'receberCopia': return receptor.receber(args);
      case 'removerCopia': return receptor.remover(args.projeto);
      case 'estado': return estado();
      default: throw new Error('operação desconhecida');
    }
  }

  /** Roda a operação com o prazo RÍGIDO (workerConfig.prazoDaOperacaoMs). Estourou: rejeita com { prazo: true } e a operação que sobrou rodando não tem mais a quem responder. */
  async function comPrazo(promessa) {
    prazoAte = Date.now() + prazoMs;
    let temporizador;
    const estouro = new Promise((_, rejeitar) => { temporizador = setTimeout(() => rejeitar(Object.assign(falha(MENSAGEM_PRAZO), { prazo: true })), prazoMs); });
    try { return await Promise.race([promessa, estouro]); } finally { clearTimeout(temporizador); prazoAte = null; }
  }

  /** O estado: operações interrompidas e a saúde do git e da ACL. */
  async function estado() {
    const acl = await ambienteDaFila();
    const motivoGit = verificarGit();
    const mem = process.memoryUsage();
    return {
      disponivel: acl.ok && !motivoGit,
      interrompidas: lerInterrompidas().map((i) => Object.fromEntries(Object.entries(i).map(([k, v]) => [k, String(v).slice(0, 300)]))),
      git: motivoGit ? { ok: false, motivo: motivoGit.slice(0, 300) } : { ok: true },
      acl: { ok: acl.ok, motivos: acl.motivos.map((m) => String(m).slice(0, 300)).slice(0, 20) },
      memoria: { rss: mem.rss, heapUsed: mem.heapUsed, rssPico: Math.round((process.resourceUsage().maxRSS || 0) * 1024) },
      iniciadoEm,
    };
  }

  function responder({ id, nonce, ok, resultado, erro }) {
    let corpo = JSON.stringify(F.montarResposta({ id, nonce, ok, resultado, erro, segredo, agora }));
    if (Buffer.byteLength(corpo) > F.MAX_RESPOSTA_BYTES) {
      corpo = JSON.stringify(F.montarResposta({ id, nonce, ok: false, erro: { mensagem: 'A resposta ficou grande demais.', expor: true }, segredo, agora }));
    }
    try { F.publicarArquivo(respostas, `${id}.json`, corpo); } catch (err) {
      registrar('erro', 'resposta-nao-gravada', { id, codigo: String(err?.code ?? '').slice(0, 20) });
    }
  }

  /**
   * Processa UM arquivo de `pedidos`. Devolve o que aconteceu: 'ok' | 'erro-da-operacao' | 'recusado' | 'repetido' | 'ignorado' | 'indisponivel'.
   * Nunca lança.
   */
  async function processarArquivo(nome) {
    try {
      if (!F.RE_ID.test(nome.slice(0, -5)) || !nome.endsWith('.json')) return 'ignorado';
      const id = nome.slice(0, -5);
      const ambiente = await ambienteDaFila();
      if (!marcarDisponibilidade(ambiente)) return 'indisponivel';
      // 1) links: nunca lidos
      let st;
      try { st = fs.lstatSync(path.join(pedidos, nome)); } catch { return 'ignorado'; }
      if (st.isSymbolicLink() || !st.isFile()) { registrar('aviso', 'pedido-recusado', { id, motivo: st.isSymbolicLink() ? 'link' : 'nao-arquivo' }); return 'recusado'; }
      // 2) reivindicação atômica (cobre pedidos simultâneos e duplicados)
      if (!F.reivindicar(reivindicados, id)) return 'repetido';
      // 3) o conteúdo é lido UMA vez, para a memória; trocar o arquivo depois não muda nada
      const lido = F.lerArquivoDaFila(pedidos, nome, F.MAX_PEDIDO_BYTES);
      if (!lido.ok) { registrar('aviso', 'pedido-recusado', { id, motivo: lido.motivo }); return 'recusado'; }
      // 4) validação estrita
      const v = F.validarPedido(lido.buf, { segredo, agora });
      if (!v.ok) {
        registrar('aviso', 'pedido-recusado', { id, motivo: v.motivo });
        if (v.macValido && v.id === id) responder({ id, nonce: nonceDe(lido.buf), ok: false, erro: { mensagem: `Pedido recusado (${v.motivo.split(' ')[0]}).`, expor: true } });
        return 'recusado';
      }
      const p = v.pedido;
      if (p.id !== id) { registrar('aviso', 'pedido-recusado', { id, motivo: 'id-diferente-do-nome' }); return 'recusado'; }
      if (!registro.usar(id)) { registrar('aviso', 'pedido-recusado', { id, motivo: 'id-repetido' }); return 'recusado'; }
      // 5) a operação
      try {
        const resultado = await comPrazo(executar(p.op, p.args, id));
        responder({ id, nonce: p.nonce, ok: true, resultado });
        return 'ok';
      } catch (err) {
        if (err?.prazo === true) {
          // estourou: responde o erro agora e PARA de atender; o diário da operação (se havia escrita) é refeito quando o processo reiniciar (iniciar -> recuperarDiarios)
          registrar('erro', 'prazo-estourado', { id, op: p.op, prazoMs });
          responder({ id, nonce: p.nonce, ok: false, erro: { mensagem: MENSAGEM_PRAZO, expor: true } });
          interrompido = true;
          try { aoEstourarPrazo?.({ id, op: p.op }); } catch { /* inofensivo */ }
          return 'prazo';
        }
        registrar('aviso', 'operacao-falhou', { id, op: p.op, erro: String(err?.message ?? err).slice(0, 200) });
        responder({ id, nonce: p.nonce, ok: false, erro: { mensagem: err?.expor ? String(err.message).slice(0, 600) : MENSAGEM_ERRO_GENERICO, expor: err?.expor === true } });
        return 'erro-da-operacao';
      }
    } catch (err) {
      registrar('erro', 'falha-ao-processar', { nome: String(nome).slice(0, 60), erro: String(err?.message ?? err).slice(0, 200) });
      return 'recusado';
    }
  }
  const nonceDe = (buf) => { try { const n = JSON.parse(buf.toString('utf8')).nonce; return typeof n === 'string' && F.RE_NONCE.test(n) ? n : '0'.repeat(32); } catch { return '0'.repeat(32); } };

  /** Uma varredura de `pedidos`: processa, em ordem, os que ainda não foram vistos. */
  async function varrer() {
    if (emVarredura) return [];
    emVarredura = true;
    const feitos = [];
    try {
      const nomes = F.nomesDeMensagens(pedidos);
      const novosVistos = new Set();
      for (const nome of nomes) {
        if (interrompido) break;
        novosVistos.add(nome);
        if (vistos.has(nome)) continue;
        vistos.add(nome);
        const r = await processarArquivo(nome);
        // indisponível (ACL, link ou git): o pedido NÃO conta como visto, para ser tentado de novo quando o ambiente voltar
        if (r === 'indisponivel') { vistos.delete(nome); novosVistos.delete(nome); break; }
        feitos.push({ nome, resultado: r });
      }
      vistos = novosVistos;
      for (const n of F.outrosJson(pedidos)) {
        if (nomesEstranhosLogados.has(n)) continue;
        if (nomesEstranhosLogados.size > 1000) nomesEstranhosLogados.clear();
        nomesEstranhosLogados.add(n);
        registrar('aviso', 'pedido-recusado', { nome: n.slice(0, 60), motivo: 'nome-fora-do-padrao' });
      }
      if (agora().getTime() - ultimaLimpeza > 60_000) { ultimaLimpeza = agora().getTime(); limpezaPeriodica(); }
    } finally { emVarredura = false; }
    return feitos;
  }

  function limpezaPeriodica() {
    F.apagarAntigos(respostas, { idadeMs: F.VALIDADE_DAS_RESPOSTAS_MS, casa: (n) => n.endsWith('.json') || n.endsWith('.tmp'), agora: () => agora().getTime() });
    F.apagarAntigos(reivindicados, { idadeMs: IDADE_DOS_REIVINDICADOS_MS, agora: () => agora().getTime() });
    // os envios de cópia incompletos (2 horas sem parte nova) saem; a cópia antiga continua valendo
    try { const n = receptor.limparEstagios(); if (n) registrar('info', 'estagios-apagados', { quantos: n }); } catch { /* tenta na próxima */ }
  }

  /** Apaga os `.yui-tmp-*` que sobraram (uma edição interrompida), sem seguir link. Devolve quantos. */
  function limparTemporarios() {
    let n = 0;
    let projetos = [];
    try { projetos = fs.readdirSync(config.raiz, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.isSymbolicLink() && NOME_DE_PROJETO.test(e.name)).map((e) => path.join(config.raiz, e.name)); } catch { return 0; }
    const pilha = [...projetos];
    while (pilha.length) {
      const dir = pilha.pop();
      let entradas;
      try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const e of entradas) {
        if (e.isSymbolicLink()) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { if (e.name.toLowerCase() !== '.git' && e.name.toLowerCase() !== 'node_modules') pilha.push(p); continue; }
        if (e.isFile() && e.name.includes(SUFIXO_TEMPORARIO)) { try { fs.unlinkSync(p); n += 1; } catch { /* inofensivo */ } }
      }
    }
    return n;
  }

  /** A inicialização: pastas próprias, ACL, temporários, diários que sobraram (viram "interrompidas" e o estado anterior é recuperado) e limpeza. */
  async function iniciar() {
    for (const p of [config.estado, reivindicados, diarioDir, gitHome, config.tmp]) { try { fs.mkdirSync(p, { recursive: true }); } catch (err) { registrar('erro', 'pasta-propria', { pasta: p, codigo: String(err?.code ?? '') }); } }
    try { fs.writeFileSync(path.join(gitHome, 'gitconfig-vazio'), ''); } catch { /* o git reclama sozinho */ }
    const ambiente = await ambienteDaFila({ forcar: true });
    marcarDisponibilidade(ambiente);
    registrar('info', 'iniciado', { acl: ambiente.ok });
    const temporarios = limparTemporarios();
    if (temporarios) registrar('info', 'temporarios-apagados', { quantos: temporarios });
    const recuperadas = await recuperarDiarios();
    try { for (const f of await receptor.varrerLixo()) registrar('aviso', 'lixo-de-copia-recuperado', { detalhe: f.slice(0, 200) }); } catch { /* inofensivo */ }
    limpezaPeriodica();
    return { ambiente, temporarios, recuperadas };
  }

  async function recuperarDiarios() {
    const feitas = [];
    let nomes = [];
    try { nomes = fs.readdirSync(diarioDir).filter((n) => n.endsWith('.json')); } catch { return feitas; }
    for (const arq of nomes) {
      const projeto = arq.slice(0, -5);
      if (!NOME_DE_PROJETO.test(projeto)) continue;
      let d = null;
      try { d = JSON.parse(fs.readFileSync(path.join(diarioDir, arq), 'utf8')); } catch { d = null; }
      const item = { projeto, op: String(d?.op ?? '?').slice(0, 40), id: String(d?.id ?? '?').slice(0, 60), inicio: String(d?.inicio ?? '?').slice(0, 40), acao: '' };
      try {
        // a cópia na hora tem a própria recuperação (a pasta do projeto pode nem existir mais): copiaNaHora.js
        if (d?.op === 'receberCopia' || d?.op === 'removerCopia') {
          item.acao = await receptor.recuperarProjeto(projeto, d.op);
          fs.rmSync(path.join(diarioDir, arq), { force: true });
          registrar('aviso', 'operacao-interrompida', item);
          anotarInterrompida({ ...item, recuperadaEm: agora().toISOString() });
          feitas.push(item);
          continue;
        }
        const base = baseDoProjeto(envDoLab, projeto);
        if (d?.op === 'prepararProposta') { const r = await git(base, ['reset', '-q']); item.acao = r.ok ? 'reset -q (as edições foram mantidas)' : 'reset -q falhou'; if (!r.ok) throw new Error('reset -q falhou'); } else if (d?.op === 'voltarABase') {
          const r = await lab.voltarABase(projeto, { sempre: true });
          item.acao = r.restaurada ? 'voltarABase refeito' : 'voltarABase falhou';
          if (!r.restaurada) throw new Error('voltarABase falhou');
        } else item.acao = 'temporários limpos';
        fs.rmSync(path.join(diarioDir, arq), { force: true });
      } catch (err) {
        item.acao = `${item.acao || 'recuperação'} não concluída: ${String(err?.message ?? err).slice(0, 120)}`;
      }
      registrar('aviso', 'operacao-interrompida', item);
      anotarInterrompida({ ...item, recuperadaEm: agora().toISOString() });
      feitas.push(item);
    }
    return feitas;
  }

  /** Liga a varredura periódica. */
  function comecar() {
    parado = false;
    const laco = async () => {
      if (parado || interrompido) return;
      try { await varrer(); } catch (err) { registrar('erro', 'varredura', { erro: String(err?.message ?? err).slice(0, 200) }); }
      if (!parado && !interrompido) { timer = setTimeout(laco, config.intervaloMs); timer.unref?.(); }
    };
    timer = setTimeout(laco, 0);
    timer.unref?.();
  }
  function parar() { parado = true; if (timer) clearTimeout(timer); timer = null; }

  return { iniciar, comecar, parar, varrer, estaInterrompido: () => interrompido, processarArquivo, estado, limparTemporarios, lab, executarGit: git, config, registrar, pastas: { pedidos, respostas, reivindicados, diario: diarioDir } };
}
