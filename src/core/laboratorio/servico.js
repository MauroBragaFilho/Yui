// Laboratório da Yui, L1 (plano: docs/fases/PLANO_LABORATORIO_YUI_2026-11-30.md; decisões do Braga em 30/11/2026): as ferramentas do servidor sobre a CÓPIA dos projetos.
//
// O laboratório é uma pasta de CÓPIAS (YUI_LAB_RAIZ, padrão C:\YuiLab\projetos, uma subpasta por projeto, cada uma com um git NOVO e uma base, feita por
// scripts/laboratorio/copiar-para-lab.mjs no PC do dono). A Yui lê, procura, edita SÓ a cópia e junta o que mudou numa PROPOSTA (diff contra a base) para o dono decidir.
// Editar aqui NUNCA muda o projeto real; aplicar é no PC, pelo Yui Desktop, com a aprovação do dono.
//
// Regras (os testes de tests/test-laboratorio.js seguram cada uma):
//  - desligado por padrão (YUI_LAB=ativo liga) e só existe com a pasta da raiz presente;
//  - caminho ESTRITO: relativo, sem "..", sem absoluto, sem ":" (unidade e fluxos do NTFS), sem nome reservado do Windows, sem ".git"; o realpath (nativo) do alvo, ou do maior
//    pedaço que já existe, tem de ficar DENTRO da cópia (pega link simbólico e junção) e o caminho real é conferido de novo (pega nome curto 8.3);
//  - nome sensível (.env*, *.pem, *.key, *token*, *secret*...: as mesmas regras da cópia) é negado em leitura e em escrita;
//  - tudo o que volta passa por ocultarSegredos; a saída tem teto de tamanho; nada aqui apaga arquivo nem roda comando do projeto (a única coisa executada é o git, na cópia).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gitDoLaboratorio, configDaCopiaSegura } from './gitTravado.js';
import { ocultarSegredos } from '../desktop/segredos.js';
import { ehNomeSensivel } from './exclusoes.js';
import { modoDoLab, motivoDoWorkerIndisponivel } from './modo.js';

export const RAIZ_PADRAO = 'C:\\YuiLab\\projetos';
export const NOME_DE_PROJETO = /^[a-z0-9][a-z0-9_-]{0,40}$/;
export const ID_DE_PROPOSTA = /^[0-9a-f]{12}$/;
export const RAMO_VALIDO = /^[A-Za-z0-9._/-]{1,120}$/; // o ramo em que o dono aplicou a proposta (no PC)
export const MAX_LEITURA_BYTES = 2 * 1024 * 1024; // arquivo maior que isto não é lido (use buscar)
export const MAX_SAIDA_BYTES = 40 * 1024; // o que uma leitura, busca ou listagem devolve
export const LINHAS_PADRAO = 400;
export const LINHAS_MAX = 2000;
export const MAX_ENTRADAS_LISTA = 300;
export const MAX_ESCRITA_BYTES = 512 * 1024; // conteúdo inteiro de um arquivo escrito
export const MAX_ARQUIVO_EDITAVEL_BYTES = 2 * 1024 * 1024;
export const MAX_ACHADOS = 100;
export const MAX_ARQUIVOS_NA_BUSCA = 20_000;
export const PRAZO_DA_BUSCA_MS = 8000;
export const MAX_ARQUIVO_NA_BUSCA_BYTES = 1024 * 1024;
export const MAX_DIFF_BYTES = 300 * 1024;
export const MAX_PROPOSTAS_ABERTAS = 50;
export const MAX_TITULO = 120;
export const MAX_TEXTO_DA_PROPOSTA = 2000;
export const MANIFESTO = 'lab-manifesto.json';
export const MAX_DIFF_DO_CICLO_BYTES = 100 * 1024; // padrão do ciclo (YUI_LAB_CICLO_MAX_DIFF_KB)
const PASTAS_DA_BUSCA_FORA = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.gradle']);
export const SUFIXO_TEMPORARIO = '.yui-tmp-';
const NOME_RESERVADO = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

const falha = (m) => Object.assign(new Error(m), { expor: true });

// ───────────────────────── configuração ─────────────────────────

/** YUI_LAB=ativo liga (padrão: off). */
export const labLigado = (env = process.env) => String(env?.YUI_LAB ?? 'off').trim().toLowerCase() === 'ativo';
/** A raiz do laboratório: YUI_LAB_RAIZ ou C:\YuiLab\projetos. */
export const raizDoLab = (env = process.env) => String(env?.YUI_LAB_RAIZ ?? '').trim() || RAIZ_PADRAO;
const ehPasta = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
/**
 * Ligado E utilizável; senão as ferramentas nem aparecem. Modo `local`: com a pasta da raiz presente e segura (fora da pasta da Yui viva). Modo `worker`: SÓ a configuração, o segredo e a
 * fila válidos (a raiz do laboratório NÃO é lida pelo YuiBot). Modo desconhecido = indisponível.
 */
export function labDisponivel(env = process.env) {
  if (!labLigado(env)) return false;
  const modo = modoDoLab(env);
  if (modo === 'worker') return motivoDoWorkerIndisponivel(env) === null;
  if (modo === 'local') return ehPasta(raizDoLab(env)) && motivoDaRaizInsegura(env) === null;
  return false;
}
/** Uma identidade em TEXTO do laboratório do processo (a chave dos serviços e do ciclo). Nunca lê a raiz: no modo worker nem a menciona. */
export const chaveDoLab = (env = process.env) => (modoDoLab(env) === 'worker' ? `worker|${String(env?.YUI_LAB_WORKER_CONFIG ?? '').trim()}` : `${modoDoLab(env)}|${raizDoLab(env)}`);
/** A pasta das propostas: <DATABASE_DIR>/lab-propostas. */
export const pastaDasPropostas = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'lab-propostas');

/** A pasta das pendências (achados que não couberam na noite): <DATABASE_DIR>/lab-pendencias.json. */
export const arquivoDasPendencias = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'lab-pendencias.json');

// ───────────────────────── projetos cadastrados e raiz segura (parecer da Liz, 30/11/2026) ─────────────────────────

/** A pasta da Yui viva (o código que está rodando). */
export const RAIZ_DA_YUI_VIVA = path.resolve(import.meta.dirname, '..', '..', '..');
/** Padrão da lista de projetos cadastrados no env: nomes separados por vírgula. Sem a chave, vale o lab-manifesto.json de uma cópia válida (feita pelo script). */
export function projetosDoEnv(env = process.env) {
  const bruto = String(env?.YUI_LAB_PROJETOS ?? '').trim();
  if (!bruto) return null;
  return new Set(bruto.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter((s) => NOME_DE_PROJETO.test(s)));
}
/** O lab-manifesto.json da cópia, SÓ se for de uma cópia válida (versão 1, o nome do projeto é o da pasta, hash da lista de 64 hex). Senão null. */
export function lerManifestoValido(pasta, nome) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(pasta, MANIFESTO), 'utf8'));
    if (m && typeof m === 'object' && m.versao === 1 && m.projeto === nome && /^[0-9a-f]{64}$/.test(String(m.hashDaLista ?? ''))) return m;
  } catch { /* sem manifesto */ }
  return null;
}
/** As pastas que o laboratório NUNCA pode conter nem ficar dentro: a da Yui viva (onde o código roda), o diretório de trabalho do processo, C:\Yui e as de YUI_LAB_PASTA_VIVA (vírgula). */
export function pastasDaYuiViva(env = process.env) {
  const extra = String(env?.YUI_LAB_PASTA_VIVA ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return [RAIZ_DA_YUI_VIVA, process.cwd(), 'C:\\Yui', ...extra];
}
const realOuResolvido = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
/** O motivo de a raiz do laboratório ser insegura (dentro da pasta da Yui viva, ou contendo-a; conferido com realpath), ou null. */
export function motivoDaRaizInsegura(env = process.env) {
  const raiz = realOuResolvido(raizDoLab(env));
  for (const viva of pastasDaYuiViva(env)) {
    const v = realOuResolvido(viva);
    if (dentro(v, raiz, { igual: true }) || dentro(raiz, v, { igual: true })) return 'A raiz do laboratório não pode ficar dentro da pasta da Yui viva nem conter essa pasta.';
  }
  return null;
}

// ───────────────────────── caminho estrito ─────────────────────────

const minusculo = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
/** `filho` está dentro de `pai` (ou é o próprio `pai`, com `igual`)? Compara o caminho já resolvido; no Windows sem diferenciar maiúsculas. */
function dentro(pai, filho, { igual = false } = {}) {
  const r = path.relative(minusculo(pai), minusculo(filho));
  if (r === '') return igual;
  return !r.startsWith('..') && !path.isAbsolute(r);
}
const existe = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

/** A raiz real do laboratório e a pasta REAL do projeto (nunca um link para fora). */
export function baseDoProjeto(env, projeto) {
  if (typeof projeto !== 'string' || !NOME_DE_PROJETO.test(projeto)) throw falha('Projeto inválido. Chame a listagem sem argumentos para ver os projetos do laboratório.');
  let raizReal;
  try { raizReal = fs.realpathSync.native(raizDoLab(env)); } catch { throw falha('O laboratório não está disponível.'); }
  if (motivoDaRaizInsegura(env)) throw falha('O laboratório não está disponível.');
  const candidato = path.join(raizReal, projeto);
  let st;
  try { st = fs.lstatSync(candidato); } catch { throw falha('Projeto não encontrado no laboratório.'); }
  if (st.isSymbolicLink() || !st.isDirectory()) throw falha('Projeto não encontrado no laboratório.');
  let base;
  try { base = fs.realpathSync.native(candidato); } catch { throw falha('Projeto não encontrado no laboratório.'); }
  if (!dentro(raizReal, base)) throw falha('Projeto não encontrado no laboratório.');
  if (!projetoCadastrado(env, projeto, base)) throw falha('Projeto não encontrado no laboratório.');
  return base;
}

/** Só os projetos CADASTRADOS entram (YUI_LAB_PROJETOS, ou o lab-manifesto.json de uma cópia válida feita pelo script): qualquer outra pasta na raiz é ignorada. */
function projetoCadastrado(env, nome, pasta) {
  const lista = projetosDoEnv(env);
  if (lista) return lista.has(nome);
  return lerManifestoValido(pasta, nome) !== null;
}
/** Os nomes dos projetos cadastrados que existem na raiz (pastas reais, sem link). */
export function projetosDoLaboratorio(env = process.env) {
  let raizReal;
  try { raizReal = fs.realpathSync.native(raizDoLab(env)); } catch { return []; }
  if (motivoDaRaizInsegura(env)) return [];
  const out = [];
  let nomes = [];
  try { nomes = fs.readdirSync(raizReal, { withFileTypes: true }); } catch { return []; }
  for (const e of nomes) {
    if (!e.isDirectory() || e.isSymbolicLink() || !NOME_DE_PROJETO.test(e.name)) continue;
    if (projetoCadastrado(env, e.name, path.join(raizReal, e.name))) out.push(e.name);
  }
  return out.sort();
}

/**
 * As cópias cadastradas com o que o ciclo precisa do lab-manifesto.json: [{ nome, hashDaLista, data, arquivosCopiados, foraTotal }]. SÓ quem tem acesso à raiz chama
 * (o serviço local e o worker); o YuiBot em modo worker recebe isto pela fila.
 */
export function copiasDoLaboratorio(env = process.env) {
  const out = [];
  for (const nome of projetosDoLaboratorio(env)) {
    let base;
    try { base = baseDoProjeto(env, nome); } catch { continue; }
    const m = lerManifestoValido(base, nome);
    if (!m) continue;
    const inteiro = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.min(Math.floor(n), 1_000_000_000) : 0; };
    const fora = Number.isFinite(Number(m.foraTotal)) ? inteiro(m.foraTotal) : inteiro((Number(m.excluidosPorRegra?.total) || 0) + (Number(m.excluidosPorSegredo) || 0));
    out.push({ nome, hashDaLista: m.hashDaLista, data: typeof m.data === 'string' ? m.data.slice(0, 40) : '', arquivosCopiados: inteiro(m.arquivosCopiados), foraTotal: fora });
  }
  return out;
}

/** lab-manifesto.json e qualquer lab-*.json (configuração do próprio laboratório): nunca escritos pelas ferramentas. */
export const ehConfigDoLab = (nome) => /^lab-[\w.-]*\.json$/i.test(String(nome)) || String(nome).toLowerCase() === '.labignore';

/** Os segmentos do caminho relativo, já conferidos. Qualquer coisa fora do estrito é erro (nunca "arrumada"). */
export function segmentosDoCaminho(caminho) {
  const c = String(caminho ?? '');
  if (c.length > 300) throw falha('Caminho longo demais.');
  if (/[\0-\x1f]/.test(c)) throw falha('Caminho inválido.');
  if (/^[\\/]/.test(c) || /^[A-Za-z]:/.test(c)) throw falha('Caminho absoluto não vale: use um caminho relativo à pasta do projeto.');
  if (c.includes(':')) throw falha('Caminho inválido (o caractere ":" não é permitido).');
  const segs = c.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  for (const s of segs) {
    if (s === '..') throw falha('Caminho com ".." não vale: fique dentro da pasta do projeto.');
    if (/[<>"|?*]/.test(s)) throw falha('Caminho inválido.');
    if (/[. ]$/.test(s)) throw falha('Caminho inválido (nome terminado em ponto ou espaço).');
    if (/~[0-9]/.test(s)) throw falha('Caminho inválido (nome curto do Windows).');
    if (NOME_RESERVADO.test(s)) throw falha('Nome reservado do sistema: acesso negado.');
    if (s.toLowerCase() === '.git') throw falha('A pasta .git do laboratório é interna: acesso negado.');
  }
  return segs;
}

/**
 * Resolve um caminho do projeto. `criar`: o alvo pode ainda não existir (o maior pedaço que existe é o que vale para o realpath).
 * @returns {{ base: string, completo: string, rel: string, existe: boolean }}
 */
export function resolverCaminho(env, projeto, caminho, { criar = false } = {}) {
  const base = baseDoProjeto(env, projeto);
  const segs = segmentosDoCaminho(caminho);
  if (segs.length && ehNomeSensivel(segs.join('/'))) throw falha('Arquivo com nome sensível: acesso negado.');
  let atual = path.join(base, ...segs);
  const resto = [];
  while (!existe(atual)) {
    resto.unshift(path.basename(atual));
    atual = path.dirname(atual);
    if (!dentro(base, atual, { igual: true })) throw falha('Caminho inválido.');
  }
  let real;
  try { real = fs.realpathSync.native(atual); } catch { throw falha('Caminho inválido.'); }
  if (!dentro(base, real, { igual: true })) throw falha('O caminho sai da cópia do projeto (link ou junção): acesso negado.');
  const doReal = path.relative(base, real).split(path.sep).filter(Boolean);
  // o caminho REAL também passa pela regra (um nome curto 8.3 ou um alias de maiúsculas não escapa de .git nem de nome sensível)
  if (doReal.some((s) => s.toLowerCase() === '.git')) throw falha('A pasta .git do laboratório é interna: acesso negado.');
  const relFinal = [...doReal, ...resto];
  if (relFinal.length && ehNomeSensivel(relFinal.join('/'))) throw falha('Arquivo com nome sensível: acesso negado.');
  if (criar && relFinal.some((s) => ehConfigDoLab(s))) throw falha('Arquivo de configuração do próprio laboratório: a escrita é negada.');
  if (resto.length && !criar) throw falha('Não existe esse arquivo ou pasta no laboratório.');
  return { base, completo: path.join(real, ...resto), rel: relFinal.join('/'), existe: resto.length === 0 };
}

// ───────────────────────── utilidades de saída ─────────────────────────

const bytes = (s) => Buffer.byteLength(String(s), 'utf8');
const semControle = (t, max = 300) => String(t ?? '').replace(/[\p{Cc}\p{Cf}`]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const textoLongo = (t, max) => String(t ?? '').replace(/[\0\x01-\x08\x0b\x0c\x0e-\x1f]/g, '').trim().slice(0, max);
const ehBinario = (buf) => buf.subarray(0, 4000).includes(0);
const inteiro = (v, padrao, min, max) => { const n = Number(v); return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : padrao; };

/** Junta linhas até o teto de bytes; devolve { texto, cortouEm } (índice da primeira linha que não coube, ou -1). */
function juntarAteOTeto(linhas, max) {
  let total = 0;
  const saida = [];
  for (let i = 0; i < linhas.length; i += 1) {
    const b = bytes(linhas[i]) + 1;
    if (total + b > max) return { texto: saida.join('\n'), cortouEm: i };
    total += b;
    saida.push(linhas[i]);
  }
  return { texto: saida.join('\n'), cortouEm: -1 };
}

// ───────────────────────── git da cópia ─────────────────────────

/** Roda o git SÓ na cópia: --git-dir e --work-tree explícitos (nunca sobe a procurar um repositório de cima), pela função travada (gitTravado.js: sem hooks, filtros nem executores). */
// O programa vem de YUI_LAB_GIT (caminho absoluto; o notebook não tem git no PATH). Git ausente: erro claro (nunca o erro cru), para a proposta e o descarte.
async function rodarGitDe(env, base, args, { timeoutMs = 60_000 } = {}) {
  const r = await gitDoLaboratorio(args, { cwd: base, gitDir: path.join(base, '.git'), workTree: base, timeoutMs, env });
  if (r.naoEncontrado) throw falha(r.erro);
  return r;
}
function conferirGitDaBase(base) {
  let st;
  try { st = fs.lstatSync(path.join(base, '.git')); } catch { throw falha('A cópia não tem o git da base (refaça a cópia no PC com o script do laboratório).'); }
  if (st.isSymbolicLink() || !st.isDirectory()) throw falha('A cópia não tem o git da base (refaça a cópia no PC com o script do laboratório).');
  // a configuração do git da cópia é só a do script (sem filtro, driver, remoto, hooksPath...): outra coisa = cópia suspeita, nada de git nela
  if (!configDaCopiaSegura(base)) throw falha('A configuração git da cópia não é a do laboratório (refaça a cópia no PC com o script do laboratório).');
}

// ───────────────────────── integridade e sensibilidade das propostas (parecer da Liz) ─────────────────────────

/** Caminhos (relativos à raiz do projeto, em minúsculas, com "/") que mexem em autenticação, autorização, isolamento, segredos ou aprovações: a proposta leva `sensivel: true`. */
export const CAMINHOS_SENSIVEIS = Object.freeze([
  'src/core/security/',
  'src/core/orquestracao/desktopautorizar.js',
  'src/core/orquestracao/desktopaprovacao.js',
  'src/core/desktop/aparelhos.js',
  'src/core/desktop/segredos.js',
  'src/core/api/acessopublico',
  'src/core/laboratorio/',
  'scripts/laboratorio/',
  // a trava de dono dos bancos (um processo dono por banco; a memória pessoal só abre no cérebro)
  'src/database/ownerlock.js',
  'src/database/owners.js',
  'src/core/permissions.js',
  // o WhatsApp do dono: quem confirma o envio e o que sai para fora
  'src/core/whatsapp/',
  'src/discord/whatsappdadm.js',
  // os filtros de privacidade da IA (pedido do Braga e parecer da Asuna, 21/12/2026): para onde um dado privado pode ir
  'src/core/politicaaudiencia.js', // quem é tratado como conversa privada (memória e contexto pessoais)
  'src/core/ai/manager.js', // onde a chamada vira "privada" e a falha fechada não segue para a nuvem
  'src/core/ai/localprivada.js', // a rota privada com IA local e o fallback (padrão: fechar)
  'src/core/ai/rotaperfil.js', // a rota privada remota: leitor estrito, bloqueio e perfil privado sem outra rota
  'src/core/ai/verificacaorotaprivada.js', // o dono só pede nova verificação, nunca desbloqueia direto
  'src/core/ai/decisaoomniroute.js', // o leitor estrito do provedor que de fato atendeu
  'src/core/ai/perfis.js', // retenção zero (ZDR) e os provedores que não podem declarar
  'src/core/aisettings.js', // a marca de anônimo dos provedores próprios
  'src/gateway/router.js', // a trava final: conversa sensível sem provedor anônimo nem sem privacidade
  'src/gateway/providers.js', // as marcas anonymous e semPrivado que o roteador lê
  'src/core/ai/researchagent.js', // a pesquisa do agente em conversa privada (padrão: desligada)
  'src/core/ai/searchmanager.js', // a busca automática não sai com conversa sensível
  'src/search/providers.js', // a última trava antes da busca ir para a rede
  'src/core/inteligencia/triagem.js', // a categoria (genérica, pessoal, incerta) que o interpretador respeita
  'src/core/inteligencia/interpretador.js', // texto pessoal ou incerto só vai a provedor com ZDR e não anônimo
  'src/core/liveamigos/groq.js', // a live dos amigos só pela Groq com ZDR atestado
  'src/core/audio/transcreveraudio.js', // o áudio pessoal só vai ao endereço fixo da transcrição
  'src/core/context/contextstore.js', // o contexto pessoal só é lido em conversa sensível
  'src/services/tts/policy.js', // a voz na nuvem negada para texto sensível
  'src/services/tts/engine.js', // sem a marca, o texto conta como sensível (falha fechada da voz)
]);
/** Nomes de arquivo (em qualquer pasta) que também marcam a proposta como sensível (`llmsafety` cobre o filtro e o reexporte em src/handlers). */
export const NOMES_SENSIVEIS_DE_PROPOSTA = Object.freeze(['routeguard', 'permissionmatrix', 'policyengine', 'ownerlock', 'llmsafety']);
export const AVISO_DE_SEGURANCA = 'mexe em segurança: precisa de revisão específica';
/** O caminho do projeto é de segurança? */
export function ehCaminhoSensivelDeProposta(rel) {
  const c = String(rel ?? '').replace(/\\/g, '/').replace(/^\.?\/+/, '').toLowerCase();
  // entrada que é ARQUIVO (termina em .js) casa só com o arquivo inteiro (permissions.js não pega permissions.json); pasta e prefixo ("acessopublico") seguem por prefixo
  const casa = (p) => (/\.[a-z0-9]+$/.test(p) ? c === p || c.endsWith(`/${p}`) : c.startsWith(p) || c.includes(`/${p}`));
  if (CAMINHOS_SENSIVEIS.some(casa)) return true;
  const nome = c.split('/').pop().replace(/\.[a-z0-9]+$/, '');
  return NOMES_SENSIVEIS_DE_PROPOSTA.some((n) => nome === n || nome.startsWith(n));
}
/** `arquivos` guarda "M caminho": o caminho é o que vem depois do status. */
export const caminhoDoArquivoDaProposta = (linha) => String(linha ?? '').replace(/^\S+\s+/, '');
/** sha256 da proposta: o diff e todos os campos que o dono lê (a ordem é fixa). */
export function hashDaProposta(p) {
  const canon = JSON.stringify({
    projeto: p.projeto, titulo: p.titulo, problema: p.problema ?? '', motivo: p.motivo, riscos: p.riscos ?? '', comoTestar: p.comoTestar ?? '', arquivos: p.arquivos ?? [],
    base: p.base ?? null, origem: p.origem ?? '', sensivel: p.sensivel === true, diff: p.diff ?? '',
  });
  return crypto.createHash('sha256').update(canon).digest('hex');
}

// ───────────────────────── as propostas guardadas ─────────────────────────

/** Guarda as propostas em <DATABASE_DIR>/lab-propostas/<id>.json (gravação atômica). */
export function criarPropostas({ env = process.env, agora = () => new Date() } = {}) {
  const pasta = () => pastaDasPropostas(env);
  const arquivo = (id) => path.join(pasta(), `${id}.json`);
  function ler(id) {
    if (!ID_DE_PROPOSTA.test(String(id ?? ''))) return null;
    try { const p = JSON.parse(fs.readFileSync(arquivo(id), 'utf8')); return p && typeof p === 'object' && p.id === id ? p : null; } catch { return null; }
  }
  const resumo = (p) => ({
    id: p.id, projeto: p.projeto, titulo: p.titulo, problema: p.problema ?? '', motivo: p.motivo, riscos: p.riscos, comoTestar: p.comoTestar, estado: p.estado, criadaEm: p.criadaEm, sensivel: p.sensivel === true,
    ...(p.descartadaEm ? { descartadaEm: p.descartadaEm } : {}), ...(p.aplicadaEm ? { ramo: p.ramo, aplicadaEm: p.aplicadaEm } : {}), arquivos: p.arquivos ?? [], tamanhoDoDiff: bytes(p.diff ?? ''),
  });
  return {
    /** Todas, mais novas primeiro, SEM o diff. */
    listar() {
      let nomes = [];
      try { nomes = fs.readdirSync(pasta()); } catch { return []; }
      const out = [];
      for (const n of nomes) { const m = /^([0-9a-f]{12})\.json$/.exec(n); const p = m ? ler(m[1]) : null; if (p) out.push(resumo(p)); }
      return out.sort((a, b) => String(b.criadaEm).localeCompare(String(a.criadaEm)));
    },
    abertas() { return this.listar().filter((p) => p.estado === 'aberta'); },
    /** Uma proposta COM o diff, ou null. */
    obter: (id) => ler(id),
    /** Cria (id novo) e grava. */
    criar({ projeto, titulo, problema = '', motivo, riscos, comoTestar, diff, arquivos, base = null, origem = '', sensivel = false }) {
      fs.mkdirSync(pasta(), { recursive: true });
      let id;
      do { id = crypto.randomBytes(6).toString('hex'); } while (existe(arquivo(id)));
      const p = { id, projeto, titulo, problema, motivo, riscos, comoTestar, arquivos, base, origem, sensivel: sensivel === true, diff, criadaEm: agora().toISOString(), estado: 'aberta' };
      p.hash = hashDaProposta(p);
      const tmp = `${arquivo(id)}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(p, null, 2));
      fs.renameSync(tmp, arquivo(id));
      return p;
    },
    /**
     * O dono aplicou a proposta (no PC, num ramo): marca `aplicada` com o ramo e a data. Só uma proposta aberta, e só com o `hash` IGUAL ao guardado (e ao recalculado do que está no disco):
     * se a proposta mudou desde que o dono a leu, não vale.
     * @returns {{ ok: boolean, motivo?: 'inexistente'|'ja-decidida'|'ramo-invalido'|'hash-invalido'|'mudou', proposta?: object }}
     */
    aplicar(id, ramo, hash) {
      if (typeof ramo !== 'string' || !RAMO_VALIDO.test(ramo)) return { ok: false, motivo: 'ramo-invalido' };
      if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return { ok: false, motivo: 'hash-invalido' };
      const p = ler(id);
      if (!p) return { ok: false, motivo: 'inexistente' };
      if (p.estado !== 'aberta') return { ok: false, motivo: 'ja-decidida' };
      if (typeof p.hash !== 'string' || p.hash !== hash || hashDaProposta(p) !== p.hash) return { ok: false, motivo: 'mudou' };
      const nova = { ...p, estado: 'aplicada', ramo, aplicadaEm: agora().toISOString() };
      const tmp = `${arquivo(id)}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(nova, null, 2));
      fs.renameSync(tmp, arquivo(id));
      return { ok: true, proposta: resumo(nova) };
    },
    /** @returns {{ ok: boolean, motivo?: 'inexistente'|'ja-decidida', proposta?: object }} */
    descartar(id) {
      const p = ler(id);
      if (!p) return { ok: false, motivo: 'inexistente' };
      if (p.estado !== 'aberta') return { ok: false, motivo: 'ja-decidida' };
      const nova = { ...p, estado: 'descartada', descartadaEm: agora().toISOString() };
      const tmp = `${arquivo(id)}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(nova, null, 2));
      fs.renameSync(tmp, arquivo(id));
      return { ok: true, proposta: resumo(nova) };
    },
  };
}

// ───────────────────────── as pendências (achados que não couberam no limite da noite) ─────────────────────────

export const MAX_PENDENCIAS = 200;
export const MAX_DETALHE_DA_PENDENCIA = 1000;
/** Cada pendência aparece no prompt de até 3 noites; depois sai (para a lista não crescer sem fim). */
export const VEZES_NO_PROMPT = 3;

/** <DATABASE_DIR>/lab-pendencias.json: lista de { id, projeto, titulo, detalhe, criadaEm, vistas }. Gravação atômica; título repetido do mesmo projeto não duplica. */
export function criarPendencias({ env = process.env, agora = () => new Date() } = {}) {
  const arquivo = () => arquivoDasPendencias(env);
  const ler = () => { try { const l = JSON.parse(fs.readFileSync(arquivo(), 'utf8')); return Array.isArray(l) ? l.filter((x) => x && typeof x === 'object') : []; } catch { return []; } };
  const gravar = (lista) => {
    fs.mkdirSync(path.dirname(arquivo()), { recursive: true });
    const tmp = `${arquivo()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(lista, null, 2));
    fs.renameSync(tmp, arquivo());
  };
  return {
    listar: (projeto = null) => ler().filter((p) => !projeto || p.projeto === projeto),
    anotar({ projeto, titulo, detalhe = '' }) {
      const t = semControle(titulo, MAX_TITULO);
      const d = textoLongo(detalhe, MAX_DETALHE_DA_PENDENCIA);
      if (!t) throw falha('Falta o título da pendência.');
      const lista = ler();
      const igual = lista.find((p) => p.projeto === projeto && p.titulo === t);
      if (igual) { igual.detalhe = d || igual.detalhe; igual.vistas = 0; gravar(lista); return { id: igual.id, repetida: true }; }
      const nova = { id: crypto.randomBytes(4).toString('hex'), projeto, titulo: t, detalhe: d, criadaEm: agora().toISOString(), vistas: 0 };
      lista.push(nova);
      while (lista.length > MAX_PENDENCIAS) lista.shift();
      gravar(lista);
      return { id: nova.id, repetida: false };
    },
    /** As pendências de um projeto para o prompt desta noite (até `max`); conta uma vista em cada e tira as que já passaram de VEZES_NO_PROMPT. */
    paraOPrompt(projeto, max = 10) {
      const lista = ler();
      const doProjeto = lista.filter((p) => p.projeto === projeto).slice(0, max);
      for (const p of doProjeto) p.vistas = (Number(p.vistas) || 0) + 1;
      if (doProjeto.length) gravar(lista.filter((p) => !(p.projeto === projeto && p.vistas >= VEZES_NO_PROMPT)));
      return doProjeto.map(({ titulo, detalhe }) => ({ titulo, detalhe }));
    },
  };
}

// ───────────────────────── registrar a proposta (o mesmo código no modo local e no modo worker) ─────────────────────────

/** Confere e limpa os campos que o agente escreveu. Falta de título ou de motivo = erro. */
export function validarCamposDaProposta({ titulo, problema = '', motivo, riscos = '', comoTestar = '' } = {}) {
  const t = semControle(titulo, MAX_TITULO);
  const m = textoLongo(motivo, MAX_TEXTO_DA_PROPOSTA);
  if (!t) throw falha('Falta o título da proposta.');
  if (!m) throw falha('Falta o motivo da proposta (por que essa mudança vale a pena).');
  return { titulo: t, problema: textoLongo(problema, MAX_TEXTO_DA_PROPOSTA), motivo: m, riscos: textoLongo(riscos, MAX_TEXTO_DA_PROPOSTA), comoTestar: textoLongo(comoTestar, MAX_TEXTO_DA_PROPOSTA) };
}
/** O dono tem de decidir algumas propostas antes de entrarem outras. */
export function conferirLimiteDePropostas(loja) {
  if (loja.abertas().length >= MAX_PROPOSTAS_ABERTAS) throw falha(`Já existem ${MAX_PROPOSTAS_ABERTAS} propostas abertas: o dono precisa decidir algumas antes.`);
}
/**
 * Guarda a proposta (com o que a PREPARAÇÃO do git devolveu), manda a cópia de volta à base e avisa o dono. A proposta só é guardada com o preparo completo e válido.
 * @param {{ loja: object, projeto: string, campos: object, preparo: { diff: string, arquivos: string[], base: object, origem: string, sensivel: boolean }, voltarABase: () => Promise<{ restaurada: boolean }>, avisar?: Function }} o
 */
export async function registrarProposta({ loja, projeto, campos, preparo, voltarABase, avisar = null }) {
  const c = validarCamposDaProposta(campos);
  const { diff, arquivos, base, origem } = preparo;
  // quem GUARDA a proposta confere de novo os arquivos com a lista ATUAL: o worker roda uma cópia própria do código (C:\YuiLab\worker\app, trocada só pelo
  // ativar-worker.ps1) e pode estar com a lista antiga. A marca do worker nunca é tirada; aqui ela só pode ser acrescentada.
  const sensivel = preparo.sensivel === true || (Array.isArray(arquivos) && arquivos.some((a) => ehCaminhoSensivelDeProposta(caminhoDoArquivoDaProposta(a))));
  const p = loja.criar({ projeto, titulo: c.titulo, problema: c.problema, motivo: c.motivo, riscos: c.riscos, comoTestar: c.comoTestar, diff, arquivos, base, origem, sensivel });
  let restaurada = false;
  try { restaurada = (await voltarABase())?.restaurada === true; } catch { restaurada = false; }
  let aviso = true;
  if (typeof avisar === 'function') { try { aviso = (await avisar(`Nova proposta do laboratório: ${c.titulo} (${projeto}).${sensivel ? ` ${AVISO_DE_SEGURANCA[0].toUpperCase()}${AVISO_DE_SEGURANCA.slice(1)}.` : ''} Veja no app.`)) !== false; } catch { aviso = false; } }
  const texto = `Proposta registrada (id ${p.id}): "${c.titulo}" em ${projeto}, ${arquivos.length} arquivo(s). ${restaurada ? 'A cópia voltou ao estado da base.' : 'ATENÇÃO: a proposta foi guardada, mas não consegui devolver a cópia à base; avise o dono.'} ${aviso ? 'O dono foi avisado na DM e vê o diff no app.' : 'Não consegui avisar o dono na DM; ele vê a proposta no app.'}`;
  return { id: p.id, texto, restaurada, avisado: aviso, arquivos, sensivel, hash: p.hash };
}

// ───────────────────────── o serviço ─────────────────────────

/**
 * @param {object} [o]
 * @param {object} [o.env]
 * @param {object} [o.propostas]  o armazenamento (padrão: criarPropostas)
 * @param {() => Date} [o.agora]
 */
export function criarLaboratorio({ env = process.env, propostas = null, agora = () => new Date(), git = null } = {}) {
  // `git(base, args, o)`: o executor do git (padrão: a função travada; o worker injeta a dele, que confere o git e a cópia antes de CADA comando)
  const rodarGit = (base, args, o) => (git ? git(base, args, o) : rodarGitDe(env, base, args, o));
  const lojaDePropostas = propostas ?? criarPropostas({ env, agora });
  const pendencias = criarPendencias({ env, agora });
  // as escritas e a proposta nunca andam juntas (a proposta lê a cópia inteira e depois a devolve à base)
  let fila = Promise.resolve();
  const serializar = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };

  /** Sem argumento: os projetos do laboratório. Com `projeto`: o conteúdo de uma pasta (`caminho`, padrão a raiz do projeto). */
  async function listar(projeto, caminho = '') {
    if (projeto === undefined || projeto === null || projeto === '') {
      try { fs.realpathSync.native(raizDoLab(env)); } catch { throw falha('O laboratório não está disponível.'); }
      if (motivoDaRaizInsegura(env)) throw falha('O laboratório não está disponível.');
      const linhas = [];
      for (const nome of projetosDoLaboratorio(env)) {
        const e = { name: nome };
        let info = '';
        try {
          const m = JSON.parse(fs.readFileSync(path.join(raizDoLab(env), e.name, MANIFESTO), 'utf8'));
          info = ` (${Number(m.arquivosCopiados) || 0} arquivos, copiado em ${String(m.data ?? '').slice(0, 10)})`;
        } catch { info = ''; }
        linhas.push(`${e.name}${info}`);
      }
      return linhas.length ? `Projetos no laboratório (cópias; editar aqui não muda o projeto real):\n${linhas.sort().join('\n')}` : 'O laboratório está vazio: nenhuma cópia de projeto foi enviada ainda.';
    }
    const r = resolverCaminho(env, projeto, caminho);
    let st;
    try { st = fs.statSync(r.completo); } catch { throw falha('Não existe essa pasta no laboratório.'); }
    if (!st.isDirectory()) throw falha('Isso é um arquivo, não uma pasta: use a leitura.');
    const entradas = fs.readdirSync(r.completo, { withFileTypes: true })
      .filter((e) => !e.isSymbolicLink() && e.name.toLowerCase() !== '.git' && !ehNomeSensivel(e.name))
      .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
    const linhas = entradas.slice(0, MAX_ENTRADAS_LISTA).map((e) => {
      if (e.isDirectory()) return `${e.name}/`;
      let tam = '';
      try { tam = ` (${fs.statSync(path.join(r.completo, e.name)).size} bytes)`; } catch { tam = ''; }
      return `${e.name}${tam}`;
    });
    const extra = entradas.length > MAX_ENTRADAS_LISTA ? `\n[mais ${entradas.length - MAX_ENTRADAS_LISTA} itens não listados]` : '';
    const out = `${projeto}/${r.rel}${r.rel ? '/' : ''}\n${linhas.join('\n') || '(vazia)'}${extra}`;
    return ocultarSegredos(out).texto;
  }

  /** Lê um arquivo de texto com números de linha (`offset` = primeira linha, 1 a N; `limite` = quantas linhas). Segredos ocultos. */
  async function ler(projeto, caminho, { offset = 1, limite = LINHAS_PADRAO } = {}) {
    if (!String(caminho ?? '').trim()) throw falha('Diga o caminho do arquivo.');
    const r = resolverCaminho(env, projeto, caminho);
    let st;
    try { st = fs.statSync(r.completo); } catch { throw falha('Não existe esse arquivo no laboratório.'); }
    if (!st.isFile()) throw falha('Isso é uma pasta, não um arquivo: use a listagem.');
    if (st.size > MAX_LEITURA_BYTES) throw falha(`Arquivo grande demais para ler (${Math.round(st.size / 1024)} KB): use a busca para achar o trecho.`);
    const buf = fs.readFileSync(r.completo);
    if (ehBinario(buf)) throw falha('Arquivo binário: não é lido.');
    const { texto, ocultos } = ocultarSegredos(buf.toString('utf8'));
    const todas = texto.split(/\r?\n/);
    if (todas.length && todas[todas.length - 1] === '') todas.pop();
    const total = todas.length;
    const ini = inteiro(offset, 1, 1, Math.max(1, total));
    const lim = inteiro(limite, LINHAS_PADRAO, 1, LINHAS_MAX);
    const fim = Math.min(total, ini + lim - 1);
    const numeradas = todas.slice(ini - 1, fim).map((l, i) => `${ini + i}\t${l}`);
    const { texto: corpo, cortouEm } = juntarAteOTeto(numeradas, MAX_SAIDA_BYTES);
    const ate = cortouEm === -1 ? fim : ini + cortouEm - 1;
    const rodape = [
      ate < total ? `[o arquivo tem ${total} linhas; leia mais com offset=${ate + 1}]` : '',
      ocultos.length ? `[${ocultos.reduce((n, o) => n + o.quantidade, 0)} segredo(s) ocultado(s) neste arquivo]` : '',
    ].filter(Boolean).join('\n');
    return `${projeto}/${r.rel} (linhas ${total ? ini : 0}-${total ? ate : 0} de ${total}; cada linha vem com o número e um TAB, que não fazem parte do arquivo)\n${corpo}${rodape ? `\n${rodape}` : ''}`;
  }

  /** Procura um TEXTO (sem diferenciar maiúsculas) nos arquivos de texto do projeto. `incluir`: "*.js" (curinga no nome) ou um pedaço do caminho. */
  async function buscar(projeto, padrao, { incluir } = {}) {
    const alvo = String(padrao ?? '').trim();
    if (!alvo) throw falha('Diga o texto a procurar.');
    if (alvo.length > 200) throw falha('Texto de busca longo demais.');
    const base = baseDoProjeto(env, projeto);
    const filtro = typeof incluir === 'string' && incluir.trim() ? incluir.trim().slice(0, 80) : '';
    let casa = () => true;
    if (filtro.includes('*') || filtro.includes('?')) {
      const re = new RegExp(`^${filtro.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
      casa = (rel) => re.test(rel.split('/').pop());
    } else if (filtro) casa = (rel) => rel.toLowerCase().includes(filtro.toLowerCase());
    const minus = alvo.toLowerCase();
    const achados = [];
    const limiteDeTempo = Date.now() + PRAZO_DA_BUSCA_MS;
    let visitados = 0;
    let truncou = '';
    const pilha = [''];
    busca: while (pilha.length) {
      const relDir = pilha.pop();
      let entradas;
      try { entradas = fs.readdirSync(path.join(base, ...relDir.split('/').filter(Boolean)), { withFileTypes: true }); } catch { continue; }
      entradas.sort((a, b) => a.name.localeCompare(b.name));
      const subpastas = [];
      for (const e of entradas) {
        if (e.isSymbolicLink()) continue; // link e junção nunca são seguidos
        const rel = relDir ? `${relDir}/${e.name}` : e.name;
        if (e.isDirectory()) { if (!PASTAS_DA_BUSCA_FORA.has(e.name.toLowerCase())) subpastas.push(rel); continue; }
        if (!e.isFile() || ehNomeSensivel(e.name) || !casa(rel)) continue;
        visitados += 1;
        if (visitados > MAX_ARQUIVOS_NA_BUSCA) { truncou = 'a busca parou: arquivos demais'; break busca; }
        if (Date.now() > limiteDeTempo) { truncou = 'a busca parou: demorou demais'; break busca; }
        const completo = path.join(base, ...rel.split('/'));
        let buf;
        try { if (fs.statSync(completo).size > MAX_ARQUIVO_NA_BUSCA_BYTES) continue; buf = await fs.promises.readFile(completo); } catch { continue; }
        if (ehBinario(buf)) continue;
        const linhas = buf.toString('utf8').split(/\r?\n/);
        for (let i = 0; i < linhas.length; i += 1) {
          if (!linhas[i].toLowerCase().includes(minus)) continue;
          achados.push(`${rel}:${i + 1}: ${linhas[i].trim().slice(0, 200)}`);
          if (achados.length >= MAX_ACHADOS) { truncou = `a busca parou em ${MAX_ACHADOS} resultados; refine o texto ou use "incluir"`; break busca; }
        }
      }
      for (let i = subpastas.length - 1; i >= 0; i -= 1) pilha.push(subpastas[i]);
    }
    if (!achados.length) return `Nada encontrado para "${semControle(alvo, 80)}" em ${projeto}${truncou ? ` (${truncou})` : ''}.`;
    const { texto, cortouEm } = juntarAteOTeto(achados, MAX_SAIDA_BYTES);
    const aviso = [cortouEm !== -1 ? 'a lista foi cortada no limite de tamanho' : '', truncou].filter(Boolean).join('; ');
    return ocultarSegredos(`${achados.length} resultado(s) em ${projeto} (arquivo:linha: trecho)\n${texto}${aviso ? `\n[${aviso}]` : ''}`).texto;
  }

  const contar = (t, trecho) => { let n = 0; let i = t.indexOf(trecho); while (i !== -1) { n += 1; i = t.indexOf(trecho, i + trecho.length); } return n; };

  /** Altera SÓ a cópia: troca um trecho (`old_string` único -> `new_string`) ou grava o arquivo inteiro (`conteudo`; cria se não existir). Nunca apaga. */
  function editar(projeto, caminho, { old_string: velho, new_string: novo, conteudo } = {}) {
    return serializar(async () => {
      if (!String(caminho ?? '').trim()) throw falha('Diga o caminho do arquivo.');
      // modelos mandam os campos que não usam como texto vazio: "old_string" vazio vale como ausente, e "conteudo" vazio some quando há um trecho para trocar
      const modoTrecho = typeof velho === 'string' && velho !== '';
      const modoConteudo = conteudo !== undefined && conteudo !== null && !(conteudo === '' && modoTrecho);
      if (modoConteudo === modoTrecho) throw falha('Use SÓ um modo: "conteudo" (arquivo inteiro) OU "old_string" com "new_string" (trocar um trecho).');
      const textoNovo = modoConteudo ? conteudo : novo;
      if (typeof textoNovo !== 'string') throw falha(modoConteudo ? '"conteudo" precisa ser texto.' : 'Falta o "new_string" (pode ser vazio para tirar o trecho).');
      if (bytes(textoNovo) > MAX_ESCRITA_BYTES) throw falha('Texto grande demais: grave o arquivo em partes (conteudo curto e depois trocas de trecho).');
      if (ocultarSegredos(textoNovo).ocultos.length) throw falha('O texto parece conter um segredo (chave, token ou senha): não gravei. Use uma variável de ambiente no lugar.');
      const r = resolverCaminho(env, projeto, caminho, { criar: true });
      if (!r.rel) throw falha('Diga o caminho de um arquivo.');
      let existente = null;
      if (r.existe) {
        const st = fs.statSync(r.completo);
        if (!st.isFile()) throw falha('Isso é uma pasta, não um arquivo.');
        if (st.size > MAX_ARQUIVO_EDITAVEL_BYTES) throw falha('Arquivo grande demais para editar aqui.');
        const buf = fs.readFileSync(r.completo);
        if (ehBinario(buf)) throw falha('Arquivo binário: não é editado.');
        existente = buf.toString('utf8');
      }
      const crlf = existente !== null && existente.includes('\r\n');
      const paraOArquivo = (t) => (crlf ? t.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n') : t);
      let resultado;
      let mensagem;
      if (modoConteudo) {
        resultado = paraOArquivo(conteudo);
        mensagem = `${existente === null ? 'Criado' : 'Reescrito'}: ${projeto}/${r.rel} (${conteudo.split(/\r?\n/).length} linhas) só na cópia do laboratório.`;
      } else {
        if (existente === null) throw falha('O arquivo não existe: para criar, use "conteudo".');
                const limpo = existente.replace(/\r\n/g, '\n');
        const alvo = velho.replace(/\r\n/g, '\n');
        const n = contar(limpo, alvo);
        if (n === 0) throw falha('O "old_string" não aparece no arquivo. Leia o arquivo de novo e copie o trecho EXATO (sem o número da linha e o TAB que a leitura põe na frente).');
        if (n > 1) throw falha(`O "old_string" aparece ${n} vezes: use um trecho maior, que apareça uma vez só.`);
        const i = limpo.indexOf(alvo);
        resultado = paraOArquivo(`${limpo.slice(0, i)}${textoNovo.replace(/\r\n/g, '\n')}${limpo.slice(i + alvo.length)}`);
        mensagem = `Editado: ${projeto}/${r.rel} (1 trecho trocado) só na cópia do laboratório.`;
      }
      if (existente === null) {
        fs.mkdirSync(path.dirname(r.completo), { recursive: true });
        // depois de criar as pastas, o destino real ainda tem de estar dentro da cópia
        const paiReal = fs.realpathSync.native(path.dirname(r.completo));
        if (!dentro(r.base, paiReal, { igual: true })) throw falha('O caminho sai da cópia do projeto: acesso negado.');
      }
      // escrita ATÔMICA: arquivo temporário na MESMA pasta e rename (o temporário nunca fica para trás, para não virar mudança na proposta)
      const tmp = `${r.completo}${SUFIXO_TEMPORARIO}${crypto.randomBytes(6).toString('hex')}`; // <arquivo>.yui-tmp-<aleatório>, na mesma pasta (o worker apaga os que sobrarem)
      try {
        fs.writeFileSync(tmp, resultado);
        fs.renameSync(tmp, r.completo);
      } finally {
        try { fs.rmSync(tmp, { force: true }); } catch { /* inofensivo */ }
      }
      return { texto: mensagem, rel: r.rel, criou: existente === null };
    });
  }

  /**
   * A parte do GIT da proposta (a que o worker executa): prepara o diff da cópia SEM registrar nada. `add -A`, nomes e diff (sem executor), a base (`rev-parse HEAD`) e, por fim,
   * `reset -q` (tira da preparação e MANTÉM as edições). Quem registra a proposta é outro passo (registrarProposta), no processo que guarda as propostas.
   * @returns {Promise<{ diff: string, arquivos: string[], base: { commit: string, manifesto: string }, origem: string, sensivel: boolean }>}
   */
  async function prepararSemFila(projeto, { maxDiffBytes = MAX_DIFF_BYTES } = {}) {
    const limiteDoDiff = Math.min(MAX_DIFF_BYTES, Number.isFinite(maxDiffBytes) && maxDiffBytes > 0 ? maxDiffBytes : MAX_DIFF_BYTES);
    const base = baseDoProjeto(env, projeto);
    conferirGitDaBase(base);
    const add = await rodarGit(base, ['add', '-A']);
    if (!add.ok) { await rodarGit(base, ['reset', '-q']); throw falha('Não consegui ler as mudanças da cópia.'); }
    const nomes = await rodarGit(base, ['diff', '--cached', '--name-status', '--no-renames']);
    const diff = await rodarGit(base, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames']);
    if (!nomes.ok || !diff.ok) { await rodarGit(base, ['reset', '-q']); throw falha('Não consegui montar o diff da cópia.'); }
    if (!diff.saida.trim()) { await rodarGit(base, ['reset', '-q']); throw falha('Nenhuma mudança na cópia: não há o que propor. Edite os arquivos antes.'); }
    if (bytes(diff.saida) > limiteDoDiff) {
      await rodarGit(base, ['reset', '-q']); // tira da área de preparação e mantém as edições na cópia
      throw falha(`A mudança é grande demais para uma proposta (${Math.round(bytes(diff.saida) / 1024)} KB; o limite é ${Math.round(limiteDoDiff / 1024)} KB). A cópia ficou como está: reduza as mudanças e proponha de novo.`);
    }
    const arquivos = nomes.saida.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.replace(/^(\S+)\s+/, '$1 ')).slice(0, 200);
    const sensivel = arquivos.some((a) => ehCaminhoSensivelDeProposta(caminhoDoArquivoDaProposta(a)));
    // a integridade: o commit da base da cópia, o hash do manifesto e o commit do projeto ORIGINAL no PC (gravado no manifesto pelo script da cópia)
    const head = await rodarGit(base, ['rev-parse', 'HEAD']);
    let hashDoManifesto = '';
    let origem = '';
    try {
      const bruto = fs.readFileSync(path.join(base, MANIFESTO));
      hashDoManifesto = crypto.createHash('sha256').update(bruto).digest('hex');
      const oc = String(JSON.parse(bruto.toString('utf8')).origemCommit ?? '');
      origem = /^[0-9a-f]{40}$/.test(oc) ? oc : '';
    } catch { /* sem manifesto legível: o hash fica vazio */ }
    // o diff já está na memória: a preparação sai do índice (as edições ficam)
    await rodarGit(base, ['reset', '-q']);
    return { diff: diff.saida, arquivos, base: { commit: head.ok ? head.saida.trim() : '', manifesto: hashDoManifesto }, origem, sensivel };
  }

  /**
   * Devolve a cópia à base: `reset --hard HEAD` + `clean -fdq`, só dentro da cópia (--git-dir e --work-tree explícitos). Sem `sempre`, só se houver mudança; com `sempre`, sempre (idempotente).
   * @returns {Promise<{ suja: boolean, restaurada: boolean }>}
   */
  async function voltarSemFila(projeto, { sempre = false } = {}) {
    const base = baseDoProjeto(env, projeto);
    conferirGitDaBase(base);
    const st = await rodarGit(base, ['status', '--porcelain']);
    const suja = !(st.ok && !st.saida.trim());
    if (!suja && !sempre) return { suja: false, restaurada: true };
    const reset = await rodarGit(base, ['reset', '-q', '--hard', 'HEAD']);
    const limpa = reset.ok ? await rodarGit(base, ['clean', '-fdq']) : { ok: false };
    return { suja, restaurada: reset.ok && limpa.ok };
  }

  const prepararProposta = (projeto, opcoes) => serializar(() => prepararSemFila(projeto, opcoes));
  const voltarABase = (projeto, opcoes) => serializar(() => voltarSemFila(projeto, opcoes));

  /**
   * Junta o que mudou na cópia numa proposta: diff contra a base, guardada em <DATABASE_DIR>/lab-propostas/<id>.json; depois a cópia volta à base.
   * `avisar(texto)`: a DM curta ao dono (falha de aviso nunca derruba a proposta).
   */
  function proposta(projeto, campos = {}, { avisar = null, maxDiffBytes = MAX_DIFF_BYTES } = {}) {
    return serializar(async () => {
      validarCamposDaProposta(campos);
      conferirGitDaBase(baseDoProjeto(env, projeto));
      conferirLimiteDePropostas(lojaDePropostas);
      const preparo = await prepararSemFila(projeto, { maxDiffBytes });
      // a proposta é guardada e a cópia volta à base (reset --hard + clean só dentro da cópia, pelo --work-tree explícito)
      return registrarProposta({ loja: lojaDePropostas, projeto, campos, preparo, voltarABase: () => voltarSemFila(projeto, { sempre: true }), avisar });
    });
  }

  /** Devolve a cópia à base (reset --hard + clean, só dentro da cópia) se houver mudança sem proposta. @returns {Promise<{ suja: boolean, restaurada: boolean }>} */
  function restaurarSeSuja(projeto) {
    return serializar(() => voltarSemFila(projeto));
  }

  /** Guarda um achado que não coube na noite (<DATABASE_DIR>/lab-pendencias.json). O projeto tem de ser um cadastrado. */
  function anotar(projeto, { titulo, detalhe = '' } = {}) {
    baseDoProjeto(env, projeto);
    return pendencias.anotar({ projeto, titulo, detalhe });
  }

  /** Os nomes dos projetos cadastrados (o ciclo e a pré-rota da DM usam; no modo worker o mesmo vem pela fila). */
  async function projetos() { return projetosDoLaboratorio(env); }
  /** As cópias com hash da lista, data, arquivos copiados e o que ficou de fora. */
  async function copias() { return copiasDoLaboratorio(env); }
  return { listar, ler, buscar, editar, proposta, prepararProposta, voltarABase, restaurarSeSuja, anotar, pendencias, propostas: lojaDePropostas, projetos, copias };
}
