#!/usr/bin/env node
// Laboratório da Yui, L0: a CÓPIA FILTRADA dos projetos do dono (roda no PC dele; plano: docs/fases/PLANO_LABORATORIO_YUI_2026-11-30.md, decisões do Braga em 30/11/2026).
//
// Para cada projeto de scripts/laboratorio/projetos.json:
//  1. a lista de arquivos vem de `git ls-files -co --exclude-standard` (respeita o .gitignore);
//  2. exclusões fixas por cima (src/core/laboratorio/exclusoes.js): .env*, *.pem, *.key, *.pfx, *.p12, credentials*, *token*, *secret*, *.dpapi, node_modules, dist, build, target,
//     .gradle, vídeo e áudio, imagem acima de 2 MB, qualquer arquivo acima de 5 MB; na Yui também secrets/, database/, logs/, sources/ e .claude/ da raiz;
//  3. a busca de segredos (src/core/laboratorio/detectorCopia.js: formatos conhecidos em qualquer arquivo, a heurística `configuracao` só em arquivo de configuração e a
//     `credencial-generica` em código e documentação) em cada arquivo de texto: com segredo, o arquivo FICA FORA e entra no relatório (nome e tipo, nunca o valor).
//     Depois de montada, a cópia é VARRIDA DE NOVO com a mesma regra (o que foi de fato exportado, parecer da Liz de 30/11/2026): o que ainda tiver segredo sai da cópia, entra no
//     relatório com `achadoNaRevarredura: true` e o script avisa em destaque. Dúvida = fora;
//  4. o .git do projeto NÃO vai (o histórico pode ter segredo antigo e o remoto tem credencial): a cópia ganha um git NOVO com um commit "base do laboratório <data>",
//     para as propostas da Yui serem o diff contra essa base;
//  5. um lab-manifesto.json dentro da cópia (data, projeto, contagens, hash da lista, o commit HEAD do projeto ORIGINAL no momento da cópia; sem segredo e sem caminho do PC).
//
// Uso:
//   node scripts/laboratorio/copiar-para-lab.mjs --destino-local <pasta> [--projeto <nome>]... [--tar] [--config <arquivo>]
//   node scripts/laboratorio/copiar-para-lab.mjs --enviar [--projeto <nome>]... [--host Yui@notebook] [--chave ~/.ssh/notebook_yui] [--mostrar-envio]
// --destino-local só monta a cópia em <pasta>/<nome> (teste e modo sem rede). --enviar monta numa pasta temporária, empacota (.tar), faz scp + ssh para o notebook e
// desempacota em C:\YuiLab\projetos\<nome>, trocando a anterior. --mostrar-envio (com --enviar) só imprime os comandos, sem rodar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decidirSegredoParaCopia } from '../../src/core/laboratorio/detectorCopia.js';
import { gitDoLaboratorioSync } from '../../src/core/laboratorio/gitTravado.js';
import { motivoPorCaminho, motivoDeMidiaOuTamanho, normalizar } from '../../src/core/laboratorio/exclusoes.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const CONFIG_PADRAO = path.join(AQUI, 'projetos.json');
export const NOME_VALIDO = /^[a-z0-9][a-z0-9_-]{0,40}$/;
export const HOST_PADRAO = 'Yui@notebook';
export const RAIZ_REMOTA = 'C:\\YuiLab\\projetos';
export const MANIFESTO = 'lab-manifesto.json';
const LER_PARA_BUSCAR_ATE = 5 * 1024 * 1024;

/** Roda um programa sem shell; devolve { ok, saida }. */
function rodar(programa, args, { cwd, timeoutMs = 10 * 60_000 } = {}) {
  const r = spawnSync(programa, args, { cwd, encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 * 1024, env: process.env });
  return { ok: r.status === 0 && !r.error, saida: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), codigo: r.status, erro: r.error };
}
// todo git passa por gitDoLaboratorioSync (configuração travada: sem hooks, filtros, diff externo, pager nem credenciais); `rodar` fica só para tar, scp e ssh
const git = (cwd, ...args) => gitDoLaboratorioSync(args, { cwd });

/** Lê e confere o projetos.json: lista de { nome, titulo, caminho, tipo }. */
export function lerProjetos(arquivo = CONFIG_PADRAO) {
  const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  const lista = Array.isArray(bruto) ? bruto : bruto.projetos;
  if (!Array.isArray(lista) || !lista.length) throw new Error('projetos.json sem projetos');
  const nomes = new Set();
  return lista.map((p) => {
    if (!p || !NOME_VALIDO.test(String(p.nome ?? ''))) throw new Error(`nome de projeto inválido: ${String(p?.nome).slice(0, 40)}`);
    if (nomes.has(p.nome)) throw new Error(`projeto repetido: ${p.nome}`);
    nomes.add(p.nome);
    if (typeof p.caminho !== 'string' || !p.caminho.trim()) throw new Error(`projeto ${p.nome} sem caminho`);
    return { nome: p.nome, titulo: String(p.titulo ?? p.nome), caminho: path.resolve(p.caminho), tipo: p.tipo === 'yui' ? 'yui' : 'padrao' };
  });
}

/** A lista de arquivos do projeto: `git ls-files -co --exclude-standard` (rastreados e novos não ignorados), sem repetição. */
export function listarArquivosDoProjeto(origem) {
  const r = git(origem, 'ls-files', '-co', '--exclude-standard', '-z');
  if (!r.ok) throw new Error(`git ls-files falhou em ${path.basename(origem)} (não é um repositório git?)`);
  return [...new Set(r.saida.split('\0').map((s) => s.trim()).filter(Boolean))];
}

const ehTexto = (buf) => !buf.subarray(0, 8000).includes(0);
/** Todos os arquivos (caminho relativo com "/") de uma pasta, sem entrar no .git. */
function arquivosDaCopia(pasta, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(pasta, ...rel.split('/').filter(Boolean)), { withFileTypes: true })) {
    if (e.name === '.git' && !rel) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...arquivosDaCopia(pasta, r));
    else out.push(r);
  }
  return out;
}
/** O commit HEAD do projeto original (hash não é segredo); '' se não houver. */
function commitDeOrigem(origem) {
  const r = git(origem, 'rev-parse', 'HEAD');
  return r.ok && /^[0-9a-f]{40}$/.test(r.saida.trim()) ? r.saida.trim() : '';
}
const dentro = (pai, filho) => { const r = path.relative(pai, filho); return r !== '' && !r.startsWith('..') && !path.isAbsolute(r); };
const igualNoSO = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
/** O caminho real do arquivo (sem links nem junções) fica dentro do real da origem? Compara com separador no fim e sem diferenciar maiúsculas no Windows. */
function realDentroDaOrigem(realOrigem, completo) {
  let real;
  try { real = fs.realpathSync.native(completo); } catch { return false; }
  const base = realOrigem.endsWith(path.sep) ? realOrigem : realOrigem + path.sep;
  const alvo = process.platform === 'win32' ? real.toLowerCase() : real;
  return alvo.startsWith(process.platform === 'win32' ? base.toLowerCase() : base) && !igualNoSO(real, realOrigem);
}
/** Algum segmento de pasta do caminho (dentro da origem) é link simbólico ou junção? */
function pastaDoCaminhoELink(origem, rel) {
  const partes = rel.split('/');
  let atual = origem;
  for (const p of partes.slice(0, -1)) {
    atual = path.join(atual, p);
    try { if (fs.lstatSync(atual).isSymbolicLink()) return true; } catch { return true; }
  }
  return false;
}
/** O caminho da listagem tenta sair da raiz do projeto? ("..", absoluto, unidade "C:", UNC; com "/" ou "\\"). */
export function caminhoEscapaDoProjeto(rel) {
  const t = String(rel ?? '');
  if (!t || t.includes('\0')) return true;
  if (t.split(/[\\/]+/).includes('..')) return true;
  return path.posix.isAbsolute(t) || path.win32.isAbsolute(t) || /^[a-zA-Z]:/.test(t) || t.startsWith('//');
}
/** A entrada do relatório: arquivo, tipos e (credencial genérica) o NOME da variável e o tamanho do valor; nunca o valor. */
function entradaDeSegredo(arquivo, d) {
  const e = { arquivo, tipos: d.tipos };
  if (d.genericos.length) e.credenciaisGenericas = d.genericos.slice(0, 10).map((g) => ({ nome: g.nome, tamanho: g.tamanho, linha: g.linha }));
  return e;
}
const somar = (obj, k) => { obj[k] = (obj[k] ?? 0) + 1; };

/**
 * Monta a cópia filtrada de UM projeto em <destinoRaiz>/<nome> (troca a que existir) e devolve o resumo.
 * @param {{ nome: string, titulo?: string, caminho: string, tipo?: string }} projeto
 * @param {string} destinoRaiz
 * @param {{ agora?: Date }} [o]
 */
export function copiarProjeto(projeto, destinoRaiz, { agora = new Date(), listarArquivos = listarArquivosDoProjeto, aposMontarCopia = null } = {}) {
  const { nome, caminho: origem } = projeto;
  if (!NOME_VALIDO.test(nome)) throw new Error('nome de projeto inválido');
  if (!fs.existsSync(origem) || !fs.statSync(origem).isDirectory()) throw new Error(`pasta do projeto não existe: ${nome}`);
  const raiz = path.resolve(destinoRaiz);
  const destino = path.join(raiz, nome);
  if (dentro(origem, destino) || origem === destino) throw new Error('o destino não pode ficar dentro do projeto de origem');
  const daYui = projeto.tipo === 'yui';

  const arquivos = listarArquivos(origem);
  const realOrigem = fs.realpathSync.native(origem); // uma vez só
  fs.rmSync(destino, { recursive: true, force: true });
  fs.mkdirSync(destino, { recursive: true });

  const porRegra = {};
  const foraPorRegra = [];
  const foraPorSegredo = [];
  const copiados = [];
  for (const bruto of arquivos) {
    const rel = normalizar(bruto);
    if (!rel) continue;
    if (caminhoEscapaDoProjeto(String(bruto)) || caminhoEscapaDoProjeto(rel)) { // nunca escapa da raiz do projeto: "..", absoluto ou unidade
      somar(porRegra, 'fora-do-projeto'); foraPorRegra.push({ arquivo: String(bruto).slice(0, 200), motivo: 'fora-do-projeto' }); continue;
    }
    const motivoNome = motivoPorCaminho(rel, { daYui });
    if (motivoNome) { somar(porRegra, motivoNome); foraPorRegra.push({ arquivo: rel, motivo: motivoNome }); continue; }
    const completo = path.join(origem, ...rel.split('/'));
    let st;
    try { st = fs.lstatSync(completo); } catch { continue; } // listado e apagado (git ls-files -c)
    if (pastaDoCaminhoELink(origem, rel) || !realDentroDaOrigem(realOrigem, completo)) { somar(porRegra, 'fora-do-projeto'); foraPorRegra.push({ arquivo: rel, motivo: 'fora-do-projeto' }); continue; } // junção ou link no caminho levando para fora
    if (!st.isFile()) { somar(porRegra, 'nao-e-arquivo'); foraPorRegra.push({ arquivo: rel, motivo: 'nao-e-arquivo' }); continue; } // link, junção, submódulo
    const motivoTam = motivoDeMidiaOuTamanho(rel, st.size);
    if (motivoTam) { somar(porRegra, motivoTam); foraPorRegra.push({ arquivo: rel, motivo: motivoTam }); continue; }
    const buf = fs.readFileSync(completo);
    if (ehTexto(buf) && buf.length <= LER_PARA_BUSCAR_ATE) {
      const d = decidirSegredoParaCopia(buf.toString('utf8'), rel);
      if (d.excluir) { foraPorSegredo.push(entradaDeSegredo(rel, d)); continue; }
    }
    const saida = path.join(destino, ...rel.split('/'));
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, buf);
    copiados.push(rel);
  }

  // `aposMontarCopia` é um ponto de injeção SÓ para teste (simula defeito entre a origem e a cópia); o script de linha de comando nunca o passa
  if (typeof aposMontarCopia === 'function') aposMontarCopia(destino);
  // a varredura final, sobre o que FOI para a cópia: segredo que escapou da primeira passada (ou arquivo que mudou) sai da cópia
  for (const rel of arquivosDaCopia(destino)) {
    const completo = path.join(destino, ...rel.split('/'));
    const buf = fs.readFileSync(completo);
    if (!ehTexto(buf) || buf.length > LER_PARA_BUSCAR_ATE) continue;
    const d = decidirSegredoParaCopia(buf.toString('utf8'), rel);
    if (!d.excluir) continue;
    fs.rmSync(completo, { force: true });
    const i = copiados.indexOf(rel);
    if (i >= 0) copiados.splice(i, 1);
    foraPorSegredo.push({ ...entradaDeSegredo(rel, d), achadoNaRevarredura: true, etapa: 'varredura-final' });
  }
  copiados.sort();
  const manifesto = {
    versao: 1,
    projeto: nome,
    titulo: projeto.titulo ?? nome,
    data: agora.toISOString(),
    arquivosCopiados: copiados.length,
    excluidosPorRegra: { total: foraPorRegra.length, porMotivo: porRegra },
    excluidosPorSegredo: foraPorSegredo.length,
    foraTotal: foraPorRegra.length + foraPorSegredo.length,
    origemCommit: commitDeOrigem(origem),
    hashDaLista: crypto.createHash('sha256').update(copiados.join('\n')).digest('hex'),
  };
  fs.writeFileSync(path.join(destino, MANIFESTO), `${JSON.stringify(manifesto, null, 2)}\n`);

  // git NOVO: o histórico original e o remoto não vão. Sem hooks do modelo, sem conversão de fim de linha (os arquivos em CRLF seguem em CRLF no diff).
  const dia = agora.toISOString().slice(0, 10);
  const passos = [
    ['init', '-q', '--template='],
    ['symbolic-ref', 'HEAD', 'refs/heads/main'],
    ['config', 'core.autocrlf', 'false'],
    ['config', 'core.safecrlf', 'false'],
    ['config', 'core.fileMode', 'false'],
    ['config', 'user.name', 'Yui Laboratorio'],
    ['config', 'user.email', 'laboratorio@yui.local'],
    ['config', 'commit.gpgsign', 'false'],
    ['add', '-A', '-f', '.'],
    ['commit', '-q', '--no-verify', '--allow-empty', '-m', `base do laboratório ${dia}`],
  ];
  for (const p of passos) {
    const r = git(destino, ...p);
    if (!r.ok) throw new Error(`git ${p[0]} falhou na cópia de ${nome}: ${r.saida.slice(0, 200)}`);
  }
  return { nome, pasta: destino, manifesto, foraPorRegra, foraPorSegredo };
}

/** As linhas de aviso EM DESTAQUE dos arquivos que só a revarredura da cópia achou (vazio se nenhum). Nunca o valor de um segredo. */
export function avisoDaRevarredura(foraPorSegredo) {
  const lista = (foraPorSegredo ?? []).filter((s) => s.achadoNaRevarredura);
  if (!lista.length) return [];
  return [
    `  !!! ATENÇÃO !!! ${lista.length} arquivo(s) tinham segredo só na REVARREDURA da cópia (defeito entre a origem e a cópia; saíram da cópia, confira):`,
    ...lista.slice(0, 20).map((s) => `    !!! ${s.arquivo} [${[...new Set(s.tipos)].join(', ')}]`),
  ];
}

/** Texto do resumo de um projeto (sem valor de segredo). */
export function resumoDoProjeto(r) {
  const m = r.manifesto;
  const motivos = Object.entries(m.excluidosPorRegra.porMotivo).map(([k, v]) => `${k}=${v}`).join(', ');
  return `${r.nome}: ${m.arquivosCopiados} copiados, ${m.excluidosPorRegra.total} excluídos por regra${motivos ? ` (${motivos})` : ''}, ${m.excluidosPorSegredo} excluídos por segredo`;
}

/** A frase do fim do envio (a mesma que o servidor manda na DM do dono quando vê a cópia nova). */
export function textoDoResumoFinal(r) {
  const m = r.manifesto;
  return `Laboratório atualizado: ${m.arquivosCopiados} arquivos de ${r.nome}; ${m.foraTotal ?? (m.excluidosPorRegra.total + m.excluidosPorSegredo)} ficaram de fora por segurança (veja o relatório).`;
}

/** O relatório que fica NO PC, ao lado da cópia (nunca vai para o notebook): quais arquivos saíram e por quê. Nunca o valor de um segredo. */
export function gravarRelatorio(r, destinoRaiz) {
  const arquivo = path.join(destinoRaiz, `${r.nome}.relatorio.json`);
  const dados = { projeto: r.nome, data: r.manifesto.data, excluidosPorSegredo: r.foraPorSegredo, excluidosPorRegra: r.foraPorRegra.slice(0, 2000) };
  fs.writeFileSync(arquivo, `${JSON.stringify(dados, null, 2)}\n`);
  return arquivo;
}

// ───────────────────────── empacotar e enviar ─────────────────────────

function programaDoTar() {
  if (process.platform === 'win32') {
    const t = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (fs.existsSync(t)) return t;
  }
  return 'tar';
}

/** Empacota <pai>/<nome> em <pai>/<nome>.tar (caminhos relativos: o tar nunca vê "C:" e confunde com máquina remota). */
export function empacotar(pai, nome) {
  if (!NOME_VALIDO.test(nome)) throw new Error('nome inválido');
  const tar = `${nome}.tar`;
  fs.rmSync(path.join(pai, tar), { force: true });
  const r = rodar(programaDoTar(), ['-cf', tar, '-C', nome, '.'], { cwd: pai });
  if (!r.ok) throw new Error(`tar falhou: ${r.saida.slice(0, 200)}`);
  return path.join(pai, tar);
}

/** O script do PowerShell que roda no notebook: desempacota ao lado e troca a cópia anterior. Sem entrada do usuário no texto (o nome já foi validado). */
export function scriptRemoto(nome, raizRemota = RAIZ_REMOTA) {
  if (!NOME_VALIDO.test(nome)) throw new Error('nome inválido');
  return [
    "$ErrorActionPreference = 'Stop'",
    `$raiz = '${raizRemota}'`,
    `$nome = '${nome}'`,
    '$tar = Join-Path $HOME ("lab-" + $nome + ".tar")',
    '$novo = Join-Path $raiz ($nome + ".novo")',
    '$dest = Join-Path $raiz $nome',
    '$velho = Join-Path $raiz ($nome + ".velho")',
    'New-Item -ItemType Directory -Force -Path $raiz | Out-Null',
    'if (Test-Path $novo) { Remove-Item -Recurse -Force $novo }',
    'New-Item -ItemType Directory -Path $novo | Out-Null',
    'tar -xf $tar -C $novo',
    "if ($LASTEXITCODE -ne 0) { throw 'tar falhou' }",
    'if (Test-Path $velho) { Remove-Item -Recurse -Force $velho }',
    'if (Test-Path $dest) { Rename-Item -Path $dest -NewName ($nome + ".velho") }',
    'Rename-Item -Path $novo -NewName $nome',
    'if (Test-Path $velho) { Remove-Item -Recurse -Force $velho }',
    'Remove-Item -Force $tar',
  ].join('\n');
}

/** Os comandos do envio (scp e ssh), sem rodar nada. */
export function montarComandosDeEnvio({ nome, host = HOST_PADRAO, chave = path.join(os.homedir(), '.ssh', 'notebook_yui'), raizRemota = RAIZ_REMOTA } = {}) {
  if (!NOME_VALIDO.test(nome)) throw new Error('nome inválido');
  if (!/^[A-Za-z0-9_.-]+@[A-Za-z0-9_.-]+$/.test(host)) throw new Error('host inválido');
  const opcoes = ['-i', chave, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes'];
  const codificado = Buffer.from(scriptRemoto(nome, raizRemota), 'utf16le').toString('base64');
  return {
    scp: { programa: 'scp', args: [...opcoes, `${nome}.tar`, `${host}:lab-${nome}.tar`] }, // roda com cwd na pasta do .tar (nada de "D:" no argumento)
    ssh: { programa: 'ssh', args: [...opcoes, host, `powershell -NoProfile -NonInteractive -EncodedCommand ${codificado}`] },
  };
}

/** scp + ssh. NÃO é chamada pelos testes. */
export function enviarParaOLab(pastaDoTar, nome, opcoes = {}) {
  const c = montarComandosDeEnvio({ nome, ...opcoes });
  const a = rodar(c.scp.programa, c.scp.args, { cwd: pastaDoTar, timeoutMs: 30 * 60_000 });
  if (!a.ok) throw new Error(`scp falhou: ${a.saida.slice(0, 300)}`);
  const b = rodar(c.ssh.programa, c.ssh.args, { cwd: pastaDoTar, timeoutMs: 10 * 60_000 });
  if (!b.ok) throw new Error(`ssh falhou: ${b.saida.slice(0, 300)}`);
}

// ───────────────────────── linha de comando ─────────────────────────

export function lerArgumentos(argv) {
  const o = { projetos: [], enviar: false, tar: false, mostrarEnvio: false, destinoLocal: null, config: CONFIG_PADRAO, host: HOST_PADRAO, chave: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const valor = () => { i += 1; if (i >= argv.length) throw new Error(`falta o valor de ${a}`); return argv[i]; };
    if (a === '--destino-local') o.destinoLocal = valor();
    else if (a === '--enviar') o.enviar = true;
    else if (a === '--tar') o.tar = true;
    else if (a === '--mostrar-envio') o.mostrarEnvio = true;
    else if (a === '--projeto') o.projetos.push(valor());
    else if (a === '--config') o.config = valor();
    else if (a === '--host') o.host = valor();
    else if (a === '--chave') o.chave = valor();
    else throw new Error(`argumento desconhecido: ${a}`);
  }
  if (Boolean(o.destinoLocal) === o.enviar) throw new Error('use --destino-local <pasta> OU --enviar (um dos dois)');
  return o;
}

export async function principal(argv, { escrever = (t) => console.log(t) } = {}) {
  const o = lerArgumentos(argv);
  let projetos = lerProjetos(o.config);
  if (o.projetos.length) {
    const desconhecidos = o.projetos.filter((n) => !projetos.some((p) => p.nome === n));
    if (desconhecidos.length) throw new Error(`projeto desconhecido: ${desconhecidos.join(', ')}`);
    projetos = projetos.filter((p) => o.projetos.includes(p.nome));
  }
  const raiz = o.enviar ? fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lab-envio-')) : path.resolve(o.destinoLocal);
  fs.mkdirSync(raiz, { recursive: true });
  const resultados = [];
  try {
    for (const p of projetos) {
      const r = copiarProjeto(p, raiz);
      resultados.push(r);
      escrever(resumoDoProjeto(r));
      for (const linha of avisoDaRevarredura(r.foraPorSegredo)) escrever(linha);
      if (r.foraPorSegredo.length) {
        escrever(`  ATENÇÃO: ${r.foraPorSegredo.length} arquivo(s) ficaram fora por segredo${o.enviar ? '' : ` (veja ${p.nome}.relatorio.json na pasta de destino)`}:`);
        for (const s of r.foraPorSegredo.slice(0, 20)) escrever(`    ${s.arquivo} [${[...new Set(s.tipos)].join(', ')}]`);
      }
      // o relatório fica NO PC (nunca vai ao notebook): ao lado da cópia (--destino-local) ou em logs/lab-relatorios (--enviar; a pasta logs/ não vai ao git)
      const pastaDoRelatorio = o.enviar ? path.join(AQUI, '..', '..', 'logs', 'lab-relatorios') : raiz;
      fs.mkdirSync(pastaDoRelatorio, { recursive: true });
      const relatorio = gravarRelatorio(r, pastaDoRelatorio);
      if (o.enviar) escrever(`  relatório das exclusões: ${relatorio}`);
      if (o.tar || o.enviar) {
        const tar = empacotar(raiz, p.nome);
        escrever(`  empacotado: ${path.basename(tar)} (${Math.round(fs.statSync(tar).size / 1024)} KB)`);
        if (o.enviar) {
          if (o.mostrarEnvio) {
            const c = montarComandosDeEnvio({ nome: p.nome, host: o.host, ...(o.chave ? { chave: o.chave } : {}) });
            escrever(`  scp ${c.scp.args.join(' ')}`);
            escrever(`  ssh ${c.ssh.args.slice(0, -1).join(' ')} <powershell codificado>`);
          } else {
            enviarParaOLab(raiz, p.nome, { host: o.host, ...(o.chave ? { chave: o.chave } : {}) });
            escrever(`  enviado e desempacotado em ${RAIZ_REMOTA}\\${p.nome}`);
            // o resumo das exclusões segue DENTRO do lab-manifesto.json da cópia: o servidor o lê e avisa o dono na DM (src/core/laboratorio/ciclo.js)
            escrever(textoDoResumoFinal(r));
          }
        }
      }
    }
  } finally {
    if (o.enviar) fs.rmSync(raiz, { recursive: true, force: true });
  }
  return resultados;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  principal(process.argv.slice(2)).catch((err) => { console.error(`Erro: ${err.message}`); process.exit(1); });
}
