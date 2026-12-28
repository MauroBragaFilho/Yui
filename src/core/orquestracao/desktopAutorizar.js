// YUI DESKTOP: a AUTORIZAÇÃO CENTRAL das ferramentas do app (PI-Desktop). O app propõe, a Yui decide (condição 1 da Liz, rodada 5).
// POST /v1/desktop/autorizar recebe { sessao, ferramenta, parametros, cwd, origem: 'pi' } e devolve { decisao: allow|ask|deny, motivo, aprovacaoId? }.
// Nada é executado aqui. POLÍTICA (29/11/2026, decisão do Braga: AUTONOMIA POR TAREFA, aprovação só por EXCEÇÃO):
//   O "projeto" é o `cwd` que o guarda (yui-guard) manda em cada pedido, a pasta aberta na sessão do app. Se o cwd for amplo ou sensível (raiz de unidade,
//   pasta pessoal ou acima, AppData, Windows/Program Files, pasta da Yui, C:\Yui, o fork Yui Desktop, dados do app) NÃO há autonomia: escrita e comando = ask.
//   YUI_DESKTOP_PROJETOS (opcional) é uma lista ADICIONAL de pastas sempre autônomas; vazio não bloqueia nada.
//   YUI_DESKTOP_AREAS_LIVRES (opcional, 03/12/2026, decisão do Braga: "D:\Projetos ser área livre") são pastas onde TUDO conta como projeto aberto, qualquer que seja
//     a sessão (ler a pasta acima, mexer num projeto vizinho), menos a pasta da Yui e o fork, que seguem protegidos. Apagar a área, um projeto inteiro dela ou a .git = ask.
//   DENTRO do projeto = allow (sem perguntar): Read, Glob, Grep, Write, Edit, MultiEdit, NotebookEdit, subagente (Task; cada ferramenta dele passa de novo pelo guarda) e
//     Bash/PowerShell (TODOS os comandos, inclusive rede, instalar dependência, git commit e push) -- exceto: caminho absoluto, '..' ou variável de ambiente que
//     resolva FORA do projeto (ask), caminho protegido (deny) e operação DESTRUTIVA RELEVANTE (ask com motivo e impacto: apagar a raiz do projeto ou a .git, git push
//     --force, git reset --hard, git clean, git filter-branch, formatar disco, mensagem/pagamento externo). Apagar arquivo versionado, editar, criar, build, teste,
//     npm install, commit e push NORMAL são rotina (allow).
//   FORA do projeto: leitura, escrita, edição, remoção e comando = ask (o "sim CÓDIGO" do dono na DM, aprovação vinculada à chamada, uso único).
//   PROTEGIDOS = deny fixo, nunca ask: segredos e .env, dpapi e config do YuiDesktop, dados do app (PI-Desktop), instalação, yui.guard, o fork, a pasta da Yui, o sistema.
//     Únicas exceções dentro de AppData, em %APPDATA%/YuiDesktop/perfil/data: scratch/<sessão>/ e worktrees/<projeto>/<conversa>/ valem como as antigas (.pi-desktop/...).
//   MCP (liberado): o guarda manda `mcp: { servidor, confianca }` por chamada; autonomo = allow, perguntar = leitura allow e o resto ask, desconhecido/ausente/servidor trocado = deny; plugin_* = deny; ferramenta desconhecida = deny; mexer na API de segurança da própria Yui (/v1/desktop, /v1/admin, /v1/auth) = deny.
//   DISCORD NUNCA mexe no PC: só vale o token do guarda (plataforma api/desktop); qualquer outro contexto = deny. A DM do dono só APROVA ("sim CÓDIGO") pedidos que o app já abriu.
//   MODO LIVRE (YUI_DESKTOP_GUARDA_LIVRE=ativo, 16/12/2026, pedido do Braga; PADRÃO off = tudo como acima): o que seria "ask" vira allow (fora do projeto, operação destrutiva, agir no
//     navegador, envio para fora) e servidor MCP sem cadastro é aceito. Os "deny" NÃO mudam: segredos e .env, sistema, pasta da Yui, app Yui Desktop, rede da casa, API de segurança da Yui,
//     plugin e ferramenta desconhecida. Continuam pedindo o "sim CÓDIGO", mesmo no modo livre: formatar disco, mexer com pagamento, apagar uma pasta ampla (unidade inteira, pasta
//     pessoal, pasta acima da Yui), mesmo escrita com variável ou curinga, e caminho cujo destino real não dá para conferir. Cada liberação sai na auditoria com o motivo "modo livre: ...".
//   SEM CÓDIGO (YUI_SEM_CODIGO, 28/12/2026, pedido do Braga; PADRÃO off): ver semCodigo.js. Nada mais pede aprovação; com "total", nem o irreversível. Os "deny" NÃO mudam.
//   Qualquer erro -> deny (falha fechada).
// A classificação mora no registro (desktop.projeto_* = AUTO, desktop.fora_* e desktop.destrutivo = ASK na matriz); o motor de políticas e a aprovação vinculada seguem valendo.
// Chave YUI_DESKTOP: off (PADRÃO; a rota responde 404) | ativo. Auditoria em logs/desktop.jsonl (YUI_DESKTOP_LOG troca o caminho), sem conteúdo: hashes.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { avaliarSeguranca, gravadorEmArquivo, hashCurto, hashDosParametros } from './fachada.js';
import { registroPadrao } from '../runtime/registro.js';
import { conferirAreas } from './areasLivres.js';
import { aprovacoesDoDesktop, vinculoDaChamada, aprovacaoLeveLigada } from './desktopAprovacao.js';
import { nivelSemCodigo } from './semCodigo.js';

export const POLITICA_DO_DESKTOP = 'desktop-projeto-v2';

export function desktopLigado(env = process.env) {
  return String(env.YUI_DESKTOP ?? 'off').trim().toLowerCase() === 'ativo';
}

/** Modo livre da guarda (YUI_DESKTOP_GUARDA_LIVRE): só "ativo" liga; ausente, vazio ou qualquer outro valor = desligado. */
export const guardaLivreLigada = (env = process.env) => String(env?.YUI_DESKTOP_GUARDA_LIVRE ?? 'off').trim().toLowerCase() === 'ativo';

/** Caminho normalizado para comparar: barras '/', minúsculas, '..' resolvido. Vazio/inválido = null. */
export function normalizarCaminho(p, base = null) {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) return null;
  let s = p.trim().replace(/\\/g, '/');
  // ':' só vale como letra de drive seguida de '/'. Nega 'E:foo' (relativo a outro drive) e streams do NTFS ('.env::$DATA').
  if (/^[a-z]:(?!\/)/i.test(s)) return null;
  if (s.slice(/^[a-z]:\//i.test(s) ? 2 : 0).includes(':')) return null;
  const absoluto = /^[a-z]:\//i.test(s) || s.startsWith('/');
  if (!absoluto) {
    if (!base) return null;
    const b = normalizarCaminho(base);
    if (!b) return null;
    s = `${b}/${s}`;
  }
  const drive = /^[a-z]:/i.exec(s)?.[0] ?? '';
  const resto = path.posix.normalize(s.slice(drive.length) || '/');
  return `${drive}${resto}`.toLowerCase().replace(/\/+$/, '') || '/';
}

export function projetosPermitidos(env = process.env) {
  return String(env.YUI_DESKTOP_PROJETOS ?? '').split(';').map((p) => normalizarCaminho(p)).filter(Boolean);
}

/** Áreas livres (YUI_DESKTOP_AREAS_LIVRES, separadas por ';'): tudo dentro delas conta como projeto aberto, menos a pasta da Yui e o fork.
 * A regra é a MESMA do cofre do painel (areasLivres.js: raiz, pasta pessoal, AppData, sistema, Yui, rede e atalho para esses lugares) mais a conferência de projeto amplo daqui.
 * Entrada recusada é descartada em silêncio (defesa em profundidade para um .env editado à mão); só a QUANTIDADE vai para o log, nunca o caminho. */
let ultimaContagemRecusada = 0;
export function areasLivres(env = process.env, raiz = process.cwd()) {
  const r = conferirAreas(env.YUI_DESKTOP_AREAS_LIVRES, { env, raiz, extra: (n) => motivoDeCwdAmplo(normalizarCaminho(n), { env, raiz, area: true }) });
  if (r.recusadas.length !== ultimaContagemRecusada) {
    ultimaContagemRecusada = r.recusadas.length;
    if (r.recusadas.length) console.warn(`[desktop] ${r.recusadas.length} área(s) livre(s) recusada(s) e ignorada(s): confira Ajustes > Pasta segura.`);
  }
  return r.aceitas.map((p) => normalizarCaminho(p)).filter(Boolean);
}

const dentro = (alvo, pasta) => alvo === pasta || alvo.startsWith(`${pasta}/`);

// PASTA NOVA DO APP (%APPDATA%/YuiDesktop/perfil/data). Só a scratch de UMA sessão sai das regras de AppData e da pasta YuiDesktop, e passa a valer o
// mesmo que na scratch antiga (.pi-desktop/scratch/<sessão>). Para as conferências, o trecho até a sessão vira um nome neutro; o resto do caminho continua
// sendo conferido (.env, chaves, secrets). Tudo o mais em YuiDesktop (config, *.dpapi, perfil/browser, sqlite, secrets, plugins) segue negado.
const ID_DA_SESSAO = '[a-z0-9_-](?:[a-z0-9._-]*[a-z0-9_-])?'; // nunca vazio, '.' nem '..'; sem ponto no fim (o Windows ignora)
const DADOS_NOVOS = '[a-z]:/users/[^/;|&<>\\r\\n]+/appdata/roaming/yuidesktop/perfil/data';
const COPIA_ISOLADA = '[a-z0-9_-]+-[0-9a-f]{8}/[a-z0-9]{1,12}(?:-[a-z0-9]{1,12})?'; // a cópia do projeto de uma conversa isolada: <projeto>-<hash>/<conversa>[-<subagente>], como o app cria
const SCRATCH_NOVA = new RegExp(`(?<![a-z0-9])${DADOS_NOVOS}/(?:scratch/(${ID_DA_SESSAO})|worktrees/(${COPIA_ISOLADA}))(?=$|[/\\s;|&<>(),])(/[^\\s;|&<>()]*)?`, 'g');
const SOBE_DE_PASTA = /(?<![a-z0-9_.[])\.\.(?![a-z0-9_.])/; // '..' como segmento ou alternativa ({a,..}); não pega a..b nem [...slug]

// Jeitos de o shell ou o glob MONTAREM um '..' que não está escrito: escape, variável ou substituição nos pontos (.\. .^. .$(). .%z%.), segmento de ponto com
// curinga (.*/ .?/ .[.]/) e chaves ({.,}./). Só conta o que o shell expande de verdade (entre aspas simples, nada; entre aspas duplas, sem curinga nem chaves) e
// só como pedaço de CAMINHO (colado numa barra, ou o alvo de um cd). Assim '(.*)', '1..$n', 's/.*//' e 'main..$ramo' não são barrados.
const RECHEIO = '(?:\\$\\{[^}]*\\}|\\$\\([^)]*\\)|\\$(?:[@*#?!$-]|[\\w:]*)|%[^%\\r\\n]*%|![^!\\s]*!|\x60[^\x60]*\x60|[\\^\x60]\\r?\\n?|\\\\\\r?\\n)';
const INICIO_DE_SEGMENTO = '(?:^|[/\\\\\\s=:,;|&<>(@])';
const FIM_DE_SEGMENTO = '(?=$|[/\\\\\\s;|&<>,)])';
const PONTOS = '(?:' + RECHEIO + '{0,12}\\.(?:' + RECHEIO + '|\\\\){1,12}\\.' + RECHEIO + '{0,12}|' + RECHEIO + '{1,12}\\.\\.' + RECHEIO + '{0,12}|\\.\\.' + RECHEIO + '{1,12})'; // teto de 12: sem repetição sem fim
const PONTOS_MONTADOS = [
  new RegExp(INICIO_DE_SEGMENTO + PONTOS + '(?=[/\\\\])'),
  new RegExp('/\\\\?' + PONTOS + FIM_DE_SEGMENTO),
  new RegExp('(?:^|[\\s;&|(])(?:cd|chdir|pushd|sl|set-location|push-location)\\s+(?:/d\\s+|-\\S+\\s+)*\\\\?' + PONTOS + FIM_DE_SEGMENTO),
  new RegExp('\\.' + RECHEIO + '{13}|' + RECHEIO + '{13}\\.'),
  /(?:^|[/\\\s])\.[@+!?*]\([^)]*\)(?=[/\\])/, // extglob: .@(.)/
];
const DOIS_PONTOS = /(?:^|[/\\\s=:,;|&<>(@])\.\.(?=[/\\])|[/\\]\.\.(?=$|[\s;|&<>,)])/;

/** O comando como o shell o vê: sem as aspas e, dentro delas, sem o que elas desligam. `escapa`: a barra invertida fora das aspas protege a aspa (bash) ou é só separador (cmd, PowerShell). */
function semAspas(t, escapa) {
  const re = escapa ? /\\[\s\S]|"((?:\\[\s\S]|[^"\\])*)"|'([^']*)'/g : /"([^"]*)"|'([^']*)'/g;
  const doCmd = /\bcmd\b/.test(t); // no cmd a aspa simples é uma letra qualquer: ^, %x% e !x! continuam valendo dentro dela
  return t.replace(re, (tudo, duplas, simples) => {
    if (simples !== undefined) return simples.replace(/\\/g, '/').replace(doCmd ? /[*?[\]{}$\x60]/g : /[*?[\]{}$\x60%!^]/g, 'q');
    if (duplas !== undefined) return duplas.replace(/\\\r?\n/g, '^').replace(/\$\{[^}]*\}/g, '$q').replace(/\\/g, '/').replace(/[*?[\]{}]/g, 'q');
    return tudo;
  }).replace(/["']/g, '');
}

/** O segmento de caminho com curinga casa com '..'? (o shell exige que o primeiro ponto esteja escrito ou entre colchetes) */
function curingaSobe(segmento) {
  if (!/^(?:\.|\[)/.test(segmento) || !/[*?[]/.test(segmento)) return false;
  const re = segmento.replace(/\[[!^]?\]?[^\]]*\]|[*?]|[^\w]/g, (c) => (c === '*' ? '.*' : c === '?' ? '.' : c.length > 1 ? c.replace(/^\[!/, '[^') : `\\${c}`));
  try { return new RegExp(`^(?:${re})$`).test('..'); } catch { return true; }
}

/** As combinações das chaves {a,b} de um pedaço do comando (até 256); acima disso, null. */
function abrirChaves(pedaco) {
  let lista = [pedaco];
  for (let volta = 0; volta < 40; volta += 1) {
    if (!lista.some((x) => /\{[^{}]*,[^{}]*\}/.test(x))) return lista;
    lista = lista.flatMap((x) => { const m = /\{([^{}]*,[^{}]*)\}/.exec(x); return m ? m[1].split(',').map((a) => x.slice(0, m.index) + a + x.slice(m.index + m[0].length)) : [x]; });
    if (lista.length > 256) return null;
  }
  return null;
}

function sobeDisfarcado(v) {
  if (PONTOS_MONTADOS.some((re) => re.test(v))) return true;
  for (const pedaco of v.split(/[\s;|&<>()]+/)) {
    if (/[*?[]/.test(pedaco) && pedaco.split(/[/\\]/).slice(0, -1).some(curingaSobe)) return true;
    if (!/\{[^{}]*,[^{}]*\}/.test(pedaco)) continue;
    const abertos = abrirChaves(pedaco);
    if (abertos ? abertos.some((x) => DOIS_PONTOS.test(x) || PONTOS_MONTADOS.some((re) => re.test(x))) : /\{(?:\.{0,2},|[^{}]*,\.{0,2}(?:[,}]))/.test(pedaco)) return true;
  }
  return false;
}

/** O texto CRU (comando ou padrão de busca, inteiro) tem como montar um '..' disfarçado num caminho? */
export function montaSubida(cru) {
  const t = String(cru ?? '').toLowerCase();
  if (t.length > 4000) return true; // grande demais para conferir (o comando desse tamanho já é negado)
  if (!t.includes('.') && !t.includes('$\'')) return false;
  if (/\$'[^']*\\(?:x2e|0?56|u\{?0*2e)/.test(t)) return true; // $'\x2e\x2e' do bash
  if (/\beval\b/.test(t) && sobeDisfarcado(t.replace(/["']/g, ''))) return true; // eval lê de novo o que estava entre aspas
  return comandosParaConferir(t).some((c) => sobeDisfarcado(semAspas(c, true)) || sobeDisfarcado(semAspas(c, false)));
}

/** O texto (minúsculo, '/') sem o trecho da scratch nova. Com '..' não há exceção. `expande`: padrão de busca, onde chaves e curinga montam '..'. */
export function semPrefixoDaScratchNova(texto, { expande = false } = {}) {
  const t = String(texto ?? '').toLowerCase().replace(/\\/g, '/');
  if (SOBE_DE_PASTA.test(t) || (expande && montaSubida(texto))) return t;
  return t.replace(SCRATCH_NOVA, (tudo, sessao, copia, resto = '') => `yui-scratch/${sessao ?? copia}${resto}`);
}

const PASTAS_DO_SISTEMA = ['c:/windows', 'c:/program files', 'c:/program files (x86)', 'c:/programdata', 'c:/$recycle.bin', 'c:/system volume information', '/etc', '/usr', '/bin', '/sbin', '/var', '/root'];
// Segredos e credenciais: .env (e variantes), chaves, cofres, pastas de credenciais. Vale para qualquer parte do caminho.
const SEGREDO = /(^|\/)(\.env(\.[^/]*)?|\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker|id_rsa[^/]*|id_ed25519[^/]*|[^/]*\.(pem|key|pfx|p12|kdbx)|credentials?(\.[^/]*)?|secrets?(\.[^/]*)?|tokens?\.json|[^/]*cofre[^/]*|notebook_yui[^/]*|appdata)(\/|$)/i;

/** Pastas da Yui que o PI nunca toca (a raiz do servidor, a de produção C:/Yui e as extras de YUI_DESKTOP_BLOQUEADOS). */
export function pastasDaYui(env = process.env, raiz = process.cwd()) {
  return [raiz, 'C:/Yui', ...String(env.YUI_DESKTOP_BLOQUEADOS ?? '').split(';')].map((p) => normalizarCaminho(p)).filter(Boolean);
}
// O fork do app: sensível (sem autonomia no cwd; escrever lá é protegido pelo PROTEGIDOS).
const PASTAS_SENSIVEIS_FIXAS = ['d:/projetos/yui desktop'];

/** Confere um caminho contra o que é PROTEGIDO de verdade (inválido, segredo, sistema, pasta da Yui): { ok, motivo, alvo }. Estar dentro ou fora do projeto é outra pergunta. */
export function conferirCaminho(caminho, { cwd, env = process.env, raiz = process.cwd() } = {}) {
  const alvo = normalizarCaminho(caminho, cwd);
  if (!alvo) return { ok: false, motivo: 'caminho ausente ou inválido' };
  if (SEGREDO.test(semPrefixoDaScratchNova(alvo))) return { ok: false, motivo: 'caminho de segredo ou credencial' };
  if (PASTAS_DO_SISTEMA.some((p) => dentro(alvo, p))) return { ok: false, motivo: 'pasta do sistema' };
  if (pastasDaYui(env, raiz).some((p) => dentro(alvo, p) || dentro(p, alvo))) return { ok: false, motivo: 'pasta da Yui (o app nunca mexe na Yui)' };
  return { ok: true, motivo: null, alvo };
}

/** Por que este cwd NÃO pode ser um projeto autônomo (amplo ou sensível demais)? Devolve o motivo ou null. `n` já normalizado.
 * `area`: conferindo uma ÁREA LIVRE, que pode CONTER a pasta da Yui e o fork (eles ficam de fora dela), mas não ficar dentro deles. */
export function motivoDeCwdAmplo(n, { env = process.env, raiz = process.cwd(), area = false } = {}) {
  if (!n) return 'cwd ausente ou inválido';
  if (/^[a-z]:$/.test(n) || n === '/') return 'raiz de unidade';
  if (/^[a-z]:\/users(\/[^/]+)?$/.test(n)) return 'pasta pessoal ou acima';
  const home = normalizarCaminho(String(env.USERPROFILE ?? env.HOME ?? os.homedir() ?? ''));
  if (home && (n === home || dentro(home, n))) return 'pasta pessoal ou acima';
  const semScratch = semPrefixoDaScratchNova(n);
  if (/(^|\/)appdata(\/|$)/.test(semScratch)) return 'AppData';
  if (PASTAS_DO_SISTEMA.some((p) => dentro(n, p) || dentro(p, n))) return 'pasta do sistema';
  if ([...pastasDaYui(env, raiz), ...PASTAS_SENSIVEIS_FIXAS].some((p) => dentro(n, p) || (!area && dentro(p, n)))) return 'a pasta da Yui, de produção ou do app Yui Desktop (ou uma pasta acima delas)';
  if (SEGREDO.test(semScratch)) return 'pasta de segredos ou credenciais';
  const t = semPrefixoDaScratchNova(textoParaProtecao(n));
  if (PROTEGIDOS.some(([re]) => re.test(t)) || LEITURA_PROIBIDA.test(t)) return 'dados ou instalação do Yui Desktop';
  return null;
}

/** O projeto da sessão: o cwd que o guarda manda, validado. { cwd, amplo: motivo|null, autonomos: [pastas sempre autônomas], livres: [áreas livres] }. */
export function projetoDaSessao(cwd, { env = process.env, raiz = process.cwd() } = {}) {
  const n = normalizarCaminho(cwd);
  const amplo = motivoDeCwdAmplo(n, { env, raiz });
  const extras = projetosPermitidos(env).filter((p) => !motivoDeCwdAmplo(p, { env, raiz }));
  const autonomos = [...(amplo ? [] : [n]), ...extras];
  const livres = areasLivres(env, raiz);
  const deFora = [...pastasDaYui(env, raiz), ...PASTAS_SENSIVEIS_FIXAS]; // nunca entram numa área livre
  const areaDe = (alvo) => (alvo && !deFora.some((p) => dentro(alvo, p)) ? livres.find((a) => dentro(alvo, a)) ?? null : null);
  // Numa área livre, cada pasta logo abaixo dela é a raiz de um projeto (D:/Projetos/Braga Boost).
  const raizNaArea = (alvo) => { const a = areaDe(alvo); return !a || alvo === a ? a : `${a}/${alvo.slice(a.length + 1).split('/')[0]}`; };
  return {
    cwd: n, amplo, autonomos, livres,
    emProjeto: (alvo) => autonomos.some((p) => dentro(alvo, p)) || Boolean(areaDe(alvo)),
    raizDe: (alvo) => autonomos.find((p) => dentro(alvo, p)) ?? raizNaArea(alvo),
    // Apagar a área inteira (ou acima dela) ou um projeto inteiro dela continua destrutivo, com ou sem curinga.
    ehRaizNaArea: (alvo) => livres.some((a) => dentro(a, alvo)) || (Boolean(alvo) && raizNaArea(alvo) === alvo),
    raizesParaGit: (alvo) => [...autonomos, ...livres, raizNaArea(alvo)].filter(Boolean),
  };
}

// Bash: lista curta de inspeção. Nada de encadear, redirecionar, substituir ou rodar outro programa.
const METACARACTERES = /[;&|<>`$(){}\n\r\\^%!*?~]/;
const INSPECAO = [
  /^git (status|diff|log|branch|show)( [-\w./=:@]+)*$/i,
  /^(ls|dir|pwd)( [-\w./:]+)*$/i,
];
// Opções proibidas: gravam arquivo, leem fora do repositório ou rodam programa externo.
const OPCAO_PROIBIDA = /^(-o|--output|--no-index|--ext-diff|--textconv|--exec|-c)(=|$)/i;
export function bashDeInspecao(comando) {
  const c = String(comando ?? '').trim().replace(/\s+/g, ' ');
  if (!c || c.length > 300 || METACARACTERES.test(c)) return false;
  if (!INSPECAO.some((r) => r.test(c))) return false;
  const partes = c.split(' ');
  const git = /^git$/i.test(partes[0]);
  const args = partes.slice(git ? 2 : 1);
  // git branch só lista: sem argumentos (com argumentos cria, apaga, renomeia ou força).
  if (git && /^branch$/i.test(partes[1]) && args.length) return false;
  for (const a of args) {
    if (OPCAO_PROIBIDA.test(a)) return false;
    // Nenhum argumento sai do projeto: nada de caminho absoluto, '..', ':' (drive, stream NTFS, rev:caminho) nem segredo.
    if (a.startsWith('/') || a.includes(':') || a.split(/[/=]/).includes('..') || SEGREDO.test(a.replace(/^[^=]*=/, ''))) return false;
  }
  return true;
}

/**
 * O nome da ferramenta do PI -> a FAMÍLIA da chamada: 'leitura' | 'escrita' | 'comando' | 'subagente' | 'mcp' | 'plugin' | 'navegador'. Desconhecida = null (deny).
 * (A ferramenta do registro sai depois: desktop.projeto_* dentro do projeto, desktop.fora_* fora, desktop.destrutivo na exceção.)
 */
export const FERRAMENTAS_INTERNAS = Object.freeze(['asktool', 'askuserquestion', 'enterplanmode', 'exitplanmode', 'submitplan', 'entergoalmode', 'submitgoal', 'completestage', 'toolsearch', 'new_context', 'todowrite', 'todoread']);

export function ferramentaDoRegistro(nome) {
  const l = String(nome ?? '').trim().toLowerCase();
  // Só o nome real da ferramenta do PI conta: nomes 'desktop.*' vindos do cliente caem em null (deny), não escolhem a própria classe.
  if (FERRAMENTAS_DE_LEITURA.includes(l)) return 'leitura';
  if (['write', 'edit', 'multiedit', 'notebookedit'].includes(l)) return 'escrita';
  if (['bash', 'powershell', 'pwsh'].includes(l)) return 'comando';
  if (l.startsWith('mcp_') || l.startsWith('mcp__')) return 'mcp';
  if (l === 'plugin_pi_browser_browser') return 'navegador'; // o navegador do app (plugin pi.browser, ferramenta Browser): regra própria por ação
  if (l.startsWith('plugin_')) return 'plugin';
  if (/^task(wait|list|stop|output)?$/.test(l) || l === 'agent' || l === 'subagent') return 'subagente';
  // Ferramentas INTERNAS do app (perguntar na tela, planejar, lista de tarefas, achar ferramentas, conversa nova): não tocam disco, comando
  // nem rede; negar essas quebrava o agente (30/11: "asktool" negada por estar fora do registro).
  if (FERRAMENTAS_INTERNAS.includes(l)) return 'interna';
  return null;
}

// Apelidos de "path" que o agente do PI pode mandar: equivalentes entre si. Dois valores diferentes = parâmetros ambíguos (deny).
const APELIDOS_DE_CAMINHO = ['path', 'file_path', 'filepath', 'filePath', 'filename', 'fileName', 'file', 'caminho', 'notebook_path', 'notebookPath'];
// Outros campos que também apontam para o disco (conferidos, mas não equivalentes a "path").
const OUTROS_CAMINHOS = ['dir', 'directory', 'folder', 'cwd', 'source', 'destination', 'destino', 'target', 'old_path', 'new_path', 'oldPath', 'newPath'];
const chaveDeCaminho = (v) => v.trim().replace(/\\/g, '/').toLowerCase();

/**
 * Normaliza os parâmetros CRUS do agente antes de decidir: todos os apelidos de caminho -> `path`; listas -> `paths`;
 * `query` -> `pattern` em Glob/Grep. Dois campos de caminho (ou pattern/query) com valores diferentes = { erro }.
 */
export function normalizarParametros(ferramenta, parametros) {
  const p = { ...(parametros && typeof parametros === 'object' && !Array.isArray(parametros) ? parametros : {}) };
  const escalares = [];
  const listas = [];
  for (const k of APELIDOS_DE_CAMINHO) {
    if (!(k in p)) continue;
    const v = p[k];
    delete p[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v === 'string') { if (v.trim()) escalares.push(v); } else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) listas.push(...v);
    else return { erro: 'parâmetros inválidos (caminho com tipo inesperado)' };
  }
  if (new Set(escalares.map(chaveDeCaminho)).size > 1) return { erro: 'parâmetros ambíguos (campos de caminho com valores diferentes)' };
  if (escalares.length) p.path = escalares[0];
  if (Array.isArray(p.paths)) listas.unshift(...p.paths.filter((x) => typeof x === 'string'));
  if (listas.length) p.paths = listas;
  if (['glob', 'grep'].includes(String(ferramenta ?? '').trim().toLowerCase()) && p.query !== undefined) {
    if (typeof p.query !== 'string') return { erro: 'parâmetros inválidos (query com tipo inesperado)' };
    if (typeof p.pattern === 'string' && p.pattern && p.pattern !== p.query) return { erro: 'parâmetros ambíguos (pattern e query diferentes)' };
    if (!p.pattern) p.pattern = p.query;
    delete p.query;
  }
  return { parametros: p };
}

/** Os caminhos que a chamada toca (campos usuais do PI, já normalizados ou crus). Ferramenta de arquivo sem caminho usa o cwd. */
export function caminhosDaChamada(parametros = {}) {
  const p = parametros && typeof parametros === 'object' ? parametros : {};
  const lista = [];
  for (const k of [...APELIDOS_DE_CAMINHO, ...OUTROS_CAMINHOS]) if (typeof p[k] === 'string' && p[k]) lista.push(p[k]);
  if (Array.isArray(p.paths)) for (const x of p.paths) if (typeof x === 'string') lista.push(x);
  if (Array.isArray(p.edits)) for (const e of p.edits) for (const k of APELIDOS_DE_CAMINHO) if (typeof e?.[k] === 'string') lista.push(e[k]);
  return lista;
}

// CAMINHOS PROTEGIDOS (fixos): o guarda, os dados e a instalação do Yui Desktop. Escrever/mover/apagar aqui = deny, nunca ask.
const PROTEGIDOS = [
  [/appdata\/roaming\/yui ?desktop/, 'a pasta de dados do Yui Desktop (AppData\\Roaming\\YuiDesktop)'],
  [/appdata\/roaming\/pi-desktop/, 'a pasta de dados do app (PI-Desktop)'],
  [/appdata\/local\/programs\/yui desktop/, 'a pasta de instalação do Yui Desktop'],
  [/program files( \(x86\))?\/yui desktop/, 'a pasta de instalação do Yui Desktop'],
  [/resources\/plugins/, 'a pasta de plugins do Yui Desktop (resources\\plugins)'],
  [/yui[.-]guard/, 'o guarda do Yui Desktop (yui.guard)'],
  [/projetos\/yui desktop/, 'o repositório do Yui Desktop'],
];
const LEITURA_PROIBIDA = /(^|\/)(yui-token\.dpapi|aparelho\.dpapi)$|appdata\/roaming\/yui ?desktop\/config\.json$/;

/** Texto comparável: minúsculas, '/', aspas fora, variáveis de ambiente (%APPDATA%, $env:APPDATA...) expandidas. */
export function textoParaProtecao(t) {
  return String(t ?? '').toLowerCase().replace(/\\/g, '/').replace(/["'`]/g, '')
    .replace(/%localappdata%|\$\{?env:localappdata\}?/g, 'appdata/local')
    .replace(/%appdata%|\$\{?env:appdata\}?/g, 'appdata/roaming')
    .replace(/%programfiles%|\$\{?env:programfiles\}?/g, 'program files')
    .replace(/\/\.(?=\/)/g, '').replace(/\/{2,}/g, '/');
}

/** textoParaProtecao mais $APPDATA e $LOCALAPPDATA sem "env:". SÓ para as listas de protegido daqui: no resto a variável continua sendo variável (ask). */
function textoDoProtegido(t) {
  return textoParaProtecao(t)
    .replace(/\$\{?localappdata(?![a-z0-9_])\}?/g, 'appdata/local')
    .replace(/\$\{?appdata(?![a-z0-9_])\}?/g, 'appdata/roaming')
    .replace(/\/{2,}/g, '/');
}

/** O alvo toca algo protegido? Devolve o motivo ou null. `ehLeitura`: só a lista de segredos do app vale. */
export function protecaoDoAlvo({ caminhos = [], comando = null, cwd = null, ehLeitura = false } = {}) {
  const textos = [];
  for (const c of caminhos) {
    textos.push(textoDoProtegido(c));
    const r = normalizarCaminho(textoDoProtegido(c), cwd ? textoDoProtegido(cwd) : null);
    if (r) textos.push(r);
  }
  if (cwd) textos.push(textoDoProtegido(cwd));
  if (comando) textos.push(textoDoProtegido(comando));
  // Comando que pode montar um '..' disfarçado perde a exceção da scratch nova em TUDO (inclusive no cwd, porque o '..' pode ser relativo a ele).
  const conferidos = comando && montaSubida(comando) ? textos : textos.map((t) => semPrefixoDaScratchNova(t));
  for (const t of conferidos) {
    if (ehLeitura) { if (LEITURA_PROIBIDA.test(t)) return 'segredo do Yui Desktop (token, aparelho ou configuração): leitura negada'; continue; }
    for (const [re, nome] of PROTEGIDOS) if (re.test(t)) return `caminho protegido: ${nome}; o agente nunca altera isso, nem com aprovação`;
    if (LEITURA_PROIBIDA.test(t)) return 'segredo do Yui Desktop: o agente nunca altera isso, nem com aprovação';
  }
  return null;
}
const FERRAMENTAS_DE_LEITURA = ['read', 'glob', 'grep', 'ls', 'list', 'notebookread', 'browserpreview', 'yui_lab_trazer']; // BrowserPreview: mostra um HTML do projeto no painel (path), mesma regra do Read. yui_lab_trazer (laboratório na hora, PR B do Desktop): leva a cópia FILTRADA de um projeto (path) ao laboratório; o Desktop tira segredos antes de enviar e o servidor confere de novo; mesma regra do Read (projeto allow, fora ask, segredo deny)

// ───────── Navegador integrado do app (plugin pi.browser, ferramenta Browser; regras do dono, 30/11/2026) ─────────
// navigate/snapshot/screenshot/console = allow (desktop.navegador_ler); click/fill = ask (desktop.navegador_agir); evaluate/cdp = deny; ação ausente ou desconhecida = deny.
export const ACOES_DO_NAVEGADOR_LER = Object.freeze(['navigate', 'snapshot', 'screenshot', 'console']);
export const ACOES_DO_NAVEGADOR_AGIR = Object.freeze(['click', 'fill']);
const TAMANHO_MAXIMO_DA_URL = 2048;
const SUFIXOS_DE_REDE_INTERNA = ['.local', '.lan', '.internal', '.home.arpa', '.ts.net'];

/** IPv4 em 4 números -> motivo se for faixa local/interna/reservada, senão null. */
function motivoDeIpv4(o, { permitirLoopback = false } = {}) {
  const [a, b] = o;
  if (a === 0) return 'endereço 0.0.0.0/8';
  if (a === 10) return 'rede privada (10.0.0.0/8)';
  if (a === 127) return permitirLoopback ? null : 'endereço local (127.0.0.0/8)';
  if (a === 169 && b === 254) return 'endereço de link local (169.254.0.0/16)';
  if (a === 172 && b >= 16 && b <= 31) return 'rede privada (172.16.0.0/12)';
  if (a === 192 && b === 168) return 'rede privada (192.168.0.0/16)';
  if (a === 100 && b >= 64 && b <= 127) return 'rede do Tailscale (100.64.0.0/10)';
  if (a >= 224) return 'endereço de multicast ou reservado (224.0.0.0 em diante)';
  return null;
}

/** IPv6 (sem colchetes) -> 8 grupos de 16 bits, ou null se não for IPv6 válido. */
function gruposDoIpv6(h) {
  if (!h.includes(':') || !/^[0-9a-f:.]+$/.test(h)) return null;
  let t = h;
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(t);
  if (v4) {
    const n = v4.slice(1).map(Number);
    if (n.some((x) => x > 255)) return null;
    t = `${t.slice(0, v4.index)}${((n[0] << 8) | n[1]).toString(16)}:${((n[2] << 8) | n[3]).toString(16)}`;
  }
  const partes = t.split('::');
  if (partes.length > 2) return null;
  const lado = (s) => (s === '' ? [] : s.split(':'));
  const esq = lado(partes[0]);
  const dir = partes.length === 2 ? lado(partes[1]) : [];
  const falta = 8 - esq.length - dir.length;
  if (partes.length === 1 ? falta !== 0 : falta < 1) return null;
  const todos = [...esq, ...Array(partes.length === 2 ? falta : 0).fill('0'), ...dir];
  if (todos.length !== 8 || todos.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return todos.map((g) => parseInt(g, 16));
}

function motivoDeIpv6(g, { permitirLoopback = false } = {}) {
  const v4de = (i) => [g[i] >> 8, g[i] & 255, g[i + 1] >> 8, g[i + 1] & 255];
  const ip4 = (i) => motivoDeIpv4(v4de(i), { permitirLoopback });
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return ip4(6) ? `IPv4 mapeado em IPv6 para ${ip4(6)}` : null;
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return ip4(6) ? 'IPv6 NAT64 para endereço interno' : null;
  if (g[0] === 0x2002) return ip4(1) ? 'IPv6 6to4 para endereço interno' : null;
  if (permitirLoopback && g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return null; // ::1 = o próprio computador
  if (g.slice(0, 6).every((x) => x === 0)) return 'endereço IPv6 local (:: ou ::1)';
  if ((g[0] & 0xfe00) === 0xfc00) return 'rede privada IPv6 (fc00::/7)';
  if ((g[0] & 0xffc0) === 0xfe80) return 'endereço IPv6 de link local (fe80::/10)';
  if ((g[0] & 0xff00) === 0xff00) return 'endereço IPv6 de multicast';
  return null;
}

/**
 * O endereço que o agente quer abrir no navegador do app. Devolve null (pode abrir) ou o MOTIVO da recusa, em português.
 * Só http/https; sem usuário/senha; até 2048 caracteres; sem localhost, nome de computador sem domínio, redes internas (.local, .lan, .internal, .home.arpa, .ts.net), IPs privados/locais
 * (IPv4 e IPv6, inclusive formas numéricas, que o new URL já converte) nem Gmail.
 */
export function conferirEnderecoDoNavegador(url) {
  if (typeof url !== 'string' || !url.trim()) return 'endereço ausente';
  if (url.length > TAMANHO_MAXIMO_DA_URL) return `endereço grande demais (máximo ${TAMANHO_MAXIMO_DA_URL} caracteres)`;
  let u;
  try { u = new URL(url.trim()); } catch { return 'endereço inválido (não foi possível interpretar a URL)'; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return `só endereços http e https abrem no navegador do app (recebi ${u.protocol})`;
  if (u.username || u.password) return 'endereço com usuário ou senha embutidos não é aceito';
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h) return 'endereço sem servidor';
  if (h === 'localhost' || h.endsWith('.localhost')) return 'localhost (este computador) não pode ser aberto pelo agente';
  // Nome sem domínio (sem ponto), como MNBF-NEON ou notebook-yui: o Windows resolve na rede de casa. IPv6 cru (com ':') segue para a regra de IPv6.
  if (!h.includes('.') && !h.includes(':')) return 'nome de computador da rede local (sem domínio) não pode ser aberto pelo agente';
  const sufixo = SUFIXOS_DE_REDE_INTERNA.find((s) => h.endsWith(s) || h === s.slice(1));
  if (sufixo) return `endereço de rede local ou interna (${sufixo}) não pode ser aberto pelo agente`;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const motivo = motivoDeIpv4(v4.slice(1).map(Number));
    if (motivo) return `${motivo} não pode ser aberto pelo agente`;
  }
  const g6 = gruposDoIpv6(h);
  if (g6) {
    const motivo = motivoDeIpv6(g6);
    if (motivo) return `${motivo} não pode ser aberto pelo agente`;
  }
  if (h === 'mail.google.com' || h === 'inbox.google.com' || h === 'gmail.com' || h.endsWith('.gmail.com')) return 'o Gmail não pode ser aberto pelo agente (e-mail é do dono)';
  return null;
}

// ───────── Rede interna fora do alcance do agente (regra do dono, 30/11/2026) ─────────
// Comandos (Bash/PowerShell), argumentos de MCP e caminhos UNC não podem apontar para a rede de casa, o Tailscale ou os computadores da casa.
// Mesmas faixas e nomes do navegador, MENOS o próprio computador: localhost, 127.0.0.0/8, ::1 e 0.0.0.0 (endereço de escuta) continuam liberados para o agente testar os projetos do dono.
/** Nomes de computador da casa (sem domínio, minúsculos) que o Windows resolve na rede local. Acrescente aqui os novos. */
export const NOMES_DE_COMPUTADOR_DA_CASA = Object.freeze(['mnbf-neon', 'notebook-yui']);
const TEXTO_MAXIMO_DA_REDE = 20000;
const ALVO_MAXIMO = 80;

/** Um host (já separado de porta/usuário; aceita formas numéricas, que o new URL converte) -> motivo se for rede interna, senão null. O próprio computador passa. */
function motivoDeHostInterno(bruto) {
  let h = String(bruto ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!h) return null;
  try { h = new URL(`http://${h.includes(':') ? `[${h}]` : h}/`).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, ''); } catch { /* segue com o texto cru */ }
  if (h === 'localhost' || h.endsWith('.localhost')) return null;
  if (NOMES_DE_COMPUTADOR_DA_CASA.includes(h)) return 'computador da casa';
  const sufixo = SUFIXOS_DE_REDE_INTERNA.find((s) => h.endsWith(s) || h === s.slice(1));
  if (sufixo) return `nome de rede interna (${sufixo})`;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (v4) {
    const o = v4.slice(1).map(Number);
    if (o.every((x) => x === 0)) return null; // 0.0.0.0: endereço de escuta (--host 0.0.0.0), é o próprio computador
    return motivoDeIpv4(o, { permitirLoopback: true });
  }
  const g6 = gruposDoIpv6(h);
  return g6 ? motivoDeIpv6(g6, { permitirLoopback: true }) : null;
}

const MENSAGEM_REDE_INTERNA = (alvo) => `o agente não acessa a rede interna (${String(alvo).slice(0, ALVO_MAXIMO)}): a rede de casa, o Tailscale e os computadores da casa ficam fora do alcance dele`;

/**
 * Procura alvos de rede interna num texto livre (comando, argumento de MCP). Devolve o MOTIVO em português ou null.
 * Acha: URL esquema://host (host normalizado pelo new URL: 3232235777 e 0xC0A80101 viram 192.168.1.1), IPv4 com pontos solto (só 4 partes; a forma curta só dentro de URL; zeros à esquerda valem decimal),
 * IPv6 entre colchetes ou com '::', usuario@host, caminho UNC \\host, e os nomes da casa e sufixos internos. Inteiro solto fora de URL não conta (evita falso positivo em versões como 22.11.0).
 */
export function motivoDeRedeInterna(texto) {
  if (typeof texto !== 'string' || !texto) return null;
  const t = texto.slice(0, TEXTO_MAXIMO_DA_REDE);
  let m;
  // 1) URL com esquema: o host vai até a primeira barra, ?, #, espaço ou aspas; usuario@ e :porta saem.
  const reUrl = /[a-z][a-z0-9+.-]*:\/\/([^/?#\s"'<>`\\]*)/gi;
  while ((m = reUrl.exec(t))) {
    let a = m[1];
    const arroba = a.lastIndexOf('@');
    if (arroba >= 0) a = a.slice(arroba + 1);
    const h = a.startsWith('[') ? /^\[[^\]]*\]?/.exec(a)[0] : /^[A-Za-z0-9._%-]*/.exec(a)[0];
    if (motivoDeHostInterno(h.replace(/%.*$/, ''))) return MENSAGEM_REDE_INTERNA(m[0]);
  }
  // 2) IPv4 com pontos solto, SÓ com 4 partes (também 10.0.0.5:8080). A forma curta (192.168.1) só conta dentro de URL: solta, ela pegava
  //    versões como npm@10.9.0 e npm 10.15.0 (o npm atual é a versão 10) e travava o trabalho do agente.
  const reV4 = /(?<![\w.])(\d+(?:\.\d+){3})(?!\d|\.\d)/g;
  while ((m = reV4.exec(t))) {
    const p = m[1].split('.');
    if (p.some((x) => x.length > 3 || Number(x) > 255)) continue;
    const n = p.map(Number);
    if (n.every((x) => x === 0)) continue;
    if (motivoDeIpv4(n, { permitirLoopback: true })) return MENSAGEM_REDE_INTERNA(m[1]);
  }
  // 3) IPv6 entre colchetes e IPv6 cru com '::'.
  const reV6 = /\[([0-9a-f:.]+)\]|(?<![\w:.])((?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}(?:\.\d+\.\d+\.\d+)?)(?![\w:.])/gi;
  while ((m = reV6.exec(t))) {
    const g = (m[1] ?? m[2]).toLowerCase();
    if (!g.includes('::') && g.split(':').length < 8) continue;
    const g6 = gruposDoIpv6(g);
    if (g6 && motivoDeIpv6(g6, { permitirLoopback: true })) return MENSAGEM_REDE_INTERNA(`[${g}]`);
  }
  // 4) usuario@host (ssh, scp, rsync).
  const reUser = /(?<![\w.%+-])[\w.+-]+@([A-Za-z0-9._-]+)/g;
  // pacote@versão (npm@10.9.0) não é host: número com menos de 4 partes depois do @ fica de fora
  while ((m = reUser.exec(t))) if (!/^\d+(?:\.\d+){0,2}$/.test(m[1]) && motivoDeHostInterno(m[1])) return MENSAGEM_REDE_INTERNA(m[0]);
  // 5) Caminho UNC \\host (\\localhost e \\127.0.0.1 passam).
  const reUnc = /(?<![\\\w:])\\\\([A-Za-z0-9._-]+)/g;
  while ((m = reUnc.exec(t))) if (motivoDeHostInterno(m[1])) return MENSAGEM_REDE_INTERNA(m[0]);
  // 6) Nomes da casa e sufixos internos soltos (MNBF-NEON:20128, nas.local, notebook-yui.taild52b5a.ts.net).
  const reNomes = new RegExp(`(?<![\\w./\\\\-])(?:${NOMES_DE_COMPUTADOR_DA_CASA.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`, 'gi');
  if ((m = reNomes.exec(t))) return MENSAGEM_REDE_INTERNA(m[0]);
  const reSufixo = new RegExp(`(?<![\\w./\\\\-])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?:${SUFIXOS_DE_REDE_INTERNA.map((s) => s.replace(/\./g, '\\.')).join('|')})(?![\\w-]|\\.\\w)`, 'gi');
  if ((m = reSufixo.exec(t))) return MENSAGEM_REDE_INTERNA(m[0]);
  return null;
}

/** Campo de caminho (Read, Write, Glob, Grep...): só o UNC (\\host\x ou //host/x) para computador ou rede interna vira motivo; o resto segue as regras de caminho. */
export function motivoDeUncInterno(caminho) {
  if (typeof caminho !== 'string') return null;
  const m = /^\s*[\\/]{2}([^\\/\s]+)/.exec(caminho);
  return m && motivoDeHostInterno(m[1]) ? MENSAGEM_REDE_INTERNA(`\\\\${m[1]}`) : null;
}

/** Todos os textos de um valor (argumentos de MCP), recursivo e limitado (profundidade 6, 500 textos). */
function textosDoValor(v, saida = [], prof = 0) {
  if (saida.length >= 500 || prof > 6) return saida;
  if (typeof v === 'string') saida.push(v);
  else if (Array.isArray(v)) for (const x of v) textosDoValor(x, saida, prof + 1);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) textosDoValor(x, saida, prof + 1);
  return saida;
}
/** Argumentos de MCP: o primeiro texto que aponta para a rede interna vira motivo. */
export function motivoDeRedeInternaNosArgumentos(parametros) {
  for (const s of textosDoValor(parametros)) { const r = motivoDeRedeInterna(s); if (r) return r; }
  return null;
}

/**
 * A chamada da ferramenta Browser do app -> { deny: motivo } | { acao, toolId, comPath }. Parâmetros já normalizados (apelidos de caminho -> path).
 * navigate com url: confere o endereço; com path (sem url): vale a regra de leitura de arquivo (comPath); url e path juntos ou nenhum = deny.
 */
export function classificarNavegador(parametros = {}) {
  const acao = typeof parametros.action === 'string' ? parametros.action.trim().toLowerCase() : '';
  if (!acao) return { deny: 'ação do navegador ausente (negada por padrão)' };
  if (acao === 'evaluate' || acao === 'cdp') return { deny: `a ação "${acao}" do navegador (rodar JavaScript ou comando CDP na página) nunca é liberada ao agente` };
  if (ACOES_DO_NAVEGADOR_AGIR.includes(acao)) return { acao, toolId: 'desktop.navegador_agir' };
  if (!ACOES_DO_NAVEGADOR_LER.includes(acao)) return { deny: `ação do navegador desconhecida ("${String(parametros.action).slice(0, 40)}"): negada por padrão` };
  if (acao !== 'navigate') return { acao, toolId: 'desktop.navegador_ler' };
  const temUrl = parametros.url !== undefined && parametros.url !== null && parametros.url !== '';
  const temPath = typeof parametros.path === 'string' && parametros.path.trim() !== '';
  if (temUrl && temPath) return { deny: 'navigate com url e path ao mesmo tempo é ambíguo: mande só um' };
  if (!temUrl && !temPath) return { deny: 'navigate sem url nem path' };
  if (temPath) return { acao, toolId: 'desktop.navegador_ler', comPath: true };
  const motivo = conferirEnderecoDoNavegador(parametros.url);
  if (motivo) return { deny: motivo };
  return { acao, toolId: 'desktop.navegador_ler' };
}

// Colagem do chat: o app salva o texto grande colado em `<dados>/scratch/<sessão>/pasted/` e a mensagem cita o arquivo. SÓ a LEITURA disso
// é permitida (o resto da pasta de dados continua como está, a escrita também). Sem '..' (nem cru nem depois de normalizar).
const COLAGEM_DO_APP = /(?:^|\/)(?:\.pi-desktop|appdata\/roaming\/pi-desktop)\/scratch\/[^/]+\/pasted(?:\/(.+))?$/;
const COLAGEM_DA_PASTA_NOVA = new RegExp(`^${DADOS_NOVOS}/scratch/${ID_DA_SESSAO}/pasted(?:/(.+))?$`);
/** O caminho é a pasta `pasted` de uma sessão (ou algo dentro dela)? Devolve { alvo, resto } ou null. */
export function colagemDoApp(caminho, cwd = null) {
  if (typeof caminho !== 'string') return null;
  const t = textoParaProtecao(caminho);
  if (t.includes('..')) return null; // nem segmento '..' nem '{a,..}' de glob
  const alvo = normalizarCaminho(t, cwd ? textoParaProtecao(cwd) : null);
  const m = alvo ? COLAGEM_DO_APP.exec(alvo) ?? COLAGEM_DA_PASTA_NOVA.exec(alvo) : null;
  return m ? { alvo, resto: m[1] ?? '' } : null;
}

// ───────────────────────── comandos (Bash/PowerShell) ─────────────────────────

const VAR_DE_AMBIENTE = /%[a-z_][a-z0-9_]*%|\$\{?env:|\$\{?(home|userprofile|appdata|localappdata|temp|tmp|tmpdir|programfiles|programdata|systemroot|systemdrive|windir|homedrive|homepath|oldpwd)\b/i;
const SEM_CAMINHO = /^(\/[a-z?]|\/dev\/(null|stdin|stdout|stderr)|nul)$/i; // /s /q /? do cmd e /dev/null não são caminhos

/** Os pedaços de um comando, respeitando aspas (caminho com espaço fica inteiro). Cada "x=y" também rende o "y". */
export function tokensDoComando(cmd) {
  const re = /"([^"]*)"|'([^']*)'|([^\s;|&<>(),`{}\[\]"']+)/g;
  const lista = [];
  for (const m of String(cmd ?? '').matchAll(re)) {
    const t = m[1] ?? m[2] ?? m[3] ?? '';
    if (!t) continue;
    lista.push(t);
    const i = t.indexOf('=');
    if (i > 0 && i < t.length - 1 && !/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) lista.push(t.slice(i + 1));
  }
  return lista;
}

// Um shell chamado com o comando entre aspas: cmd /c "...", bash -lc '...', powershell -NoProfile -Command "...".
const EMBRULHO = /(?:^|[\s;&|({"'`/\\])(?:cmd(?:\.exe)?(?:\s+\/(?![ck]\b)[a-z][:\w]*)*\s+\/[ck]|(?:ba|z|da|k)?sh(?:\.exe)?(?:\s+-(?![a-z]*c\b)[a-z-]+)*\s+-[a-z]*c|(?:powershell|pwsh)(?:\.exe)?(?:\s+-(?!c(?:ommand)?\b)\w+(?:\s+[^\s"'-][^\s"']*)?)*\s+-c(?:ommand)?)\s+(?=\\?["'])/i;
/** O comando e os que vêm DENTRO das aspas de outro shell (até 4 níveis): cada um passa pelas mesmas regras. Sem embrulho, só o próprio comando. */
export function comandosParaConferir(cmd) {
  const lista = [String(cmd ?? '')];
  for (let i = 0; i < 4; i += 1) {
    const m = EMBRULHO.exec(lista[i]);
    if (!m) break;
    lista.push(lista[i].slice(m.index + m[0].length).replace(/\\(["'])/g, '$1').replace(/^["']/, '').replace(/["']\s*$/, ''));
  }
  return lista;
}

/**
 * Os caminhos que o TEXTO do comando cita, conferidos contra o projeto. { negado: motivo|null, fora: motivo|null }.
 * negado = caminho protegido (segredo, sistema, pasta da Yui); fora = caminho absoluto, '..', '~' ou variável de ambiente que sai do projeto.
 */
export function analisarCaminhosDoComando(cmd, { cwd, projeto, env = process.env, raiz = process.cwd() } = {}) {
  let fora = null;
  const mexe = /\b(rm|rmdir|rd|del|erase|remove-item|ri|unlink|mv|move|move-item|robocopy|xcopy|format)\b/i.test(String(cmd)); // pasta ACIMA da Yui só é protegida quando o comando apaga ou move
  const queAgem = mexe ? new Set(tokensDoComando(soOQueAge(cmd, { semLeitura: true }))) : null; // "rm -rf dist && ls D:/Projetos": a listagem não apaga nada
  const marcar = (m) => { fora ??= m; };
  const tokens = tokensDoComando(cmd);
  for (let i = 0; i < tokens.length; i += 1) {
    const bruto = tokens[i];
    // Caminho com espaço SEM aspas (ex.: cd D:\Projetos\Braga Boost) chega partido em tokens: se juntar os seguintes (até 4) cair dentro do
    // projeto, é o projeto (30/11: "D:\Projetos\Braga" virava "fora do projeto" e pedia aprovação à toa).
    const tAbs = textoParaProtecao(bruto);
    if ((/^[a-z]:\//.test(tAbs) || tAbs.startsWith('/')) && projeto?.emProjeto) {
      const sozinho = normalizarCaminho(tAbs, cwd);
      if (sozinho && !projeto.emProjeto(sozinho)) {
        let juntou = 0;
        for (let k = 1; k <= 4 && i + k < tokens.length; k += 1) {
          const junto = normalizarCaminho(textoParaProtecao(tokens.slice(i, i + k + 1).join(' ')), cwd);
          if (junto && projeto.emProjeto(junto)) { juntou = k; break; }
        }
        if (juntou) {
          const junto = normalizarCaminho(textoParaProtecao(tokens.slice(i, i + juntou + 1).join(' ')), cwd);
          const r = conferirCaminho(junto, { cwd, env, raiz });
          if (!r.ok) return { negado: r.motivo, fora };
          i += juntou;
          continue;
        }
      }
    }
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(bruto)) continue; // URL: rede é livre dentro do projeto
    if (SEM_CAMINHO.test(bruto)) continue;
    const t = textoParaProtecao(bruto);
    if (VAR_DE_AMBIENTE.test(t)) { marcar(`usa variável de ambiente (${bruto.slice(0, 60)}) que pode apontar para fora do projeto`); continue; }
    if (/^~(\/|$)/.test(t)) { marcar('usa a pasta pessoal (~), fora do projeto'); continue; }
    const absoluto = /^[a-z]:\//.test(t) || t.startsWith('/');
    const sobe = t.split('/').includes('..');
    const pareceCaminho = absoluto || sobe || /[./]/.test(t);
    if (!pareceCaminho && /^(id_rsa|id_ed25519|known_hosts|notebook_yui)/.test(t)) return { negado: 'o comando cita chave ou credencial', fora };
    if (!pareceCaminho) continue;
    const alvo = normalizarCaminho(t, cwd);
    if (!alvo) { if (absoluto || sobe) marcar(`caminho inválido ou fora do padrão (${bruto.slice(0, 60)})`); continue; }
    if (SEGREDO.test(semPrefixoDaScratchNova(alvo))) return { negado: 'o comando cita caminho de segredo ou credencial', fora };
    if (PASTAS_DO_SISTEMA.some((p) => dentro(alvo, p))) return { negado: 'o comando cita pasta do sistema', fora };
    const yui = pastasDaYui(env, raiz);
    if (yui.some((p) => dentro(alvo, p) || (mexe && (absoluto || sobe) && queAgem.has(bruto) && dentro(p, alvo)))) return { negado: 'o comando cita a pasta da Yui (o app nunca mexe na Yui)', fora };
    if ((absoluto || sobe) && !projeto.emProjeto(alvo)) marcar(`o comando cita ${alvo}, fora do projeto`);
  }
  return { negado: null, fora };
}

const VERBO_DE_APAGAR = /^(?:rm|rmdir|rd|del|erase|remove-item|ri|unlink)$/i;
const EXTERNO = [ // o pagamento vem primeiro: não tem volta
  [/api\.stripe\.com|mercadopago|api\.paypal\.com|pagseguro/i, 'mexe com pagamento', 'pode mover dinheiro de verdade; não dá para desfazer pelo app', 'pagamento'],
  [/discord(?:app)?\.com\/api\/(?:v\d+\/)?(?:webhooks|channels\/\d+\/messages)|hooks\.slack\.com|api\.telegram\.org\/bot|chat\.postmessage|\bsend-mailmessage\b|\bsendmail\b/i, 'envia mensagem em nome do dono', 'uma mensagem enviada não pode ser desfeita e sai com o nome do dono'],
];
export const SEGURANCA_DA_YUI = /\/v1\/(?:desktop|admin|auth|owner)\b/i;
const DISCO = /\b(?:format(?:\.com|\.exe)?(?:\s+\/[a-z?](?:"[^"]*"|[^\s;&|"])*)*\s+["']?[a-z]:|format-volume|clear-disk|diskpart|mkfs(?:\.\w+)?|cleanmgr|remove-partition|initialize-disk|dd\s+if=|cipher\s+\/w)/i;
const GIT_SUB = /^(?:sudo )?git(?: -[a-z] \S+| --[a-z-]+(?:=\S+)?)* (push|reset|clean|filter-branch|filter-repo)\b(.*)$/i;

/**
 * Operação DESTRUTIVA RELEVANTE ou com efeito fora do código dentro de um comando? { tipo, motivo, impacto } ou null.
 * Só o que perde trabalho sem volta: apagar a raiz do projeto ou a .git, push forçado, reset --hard, git clean, filter-branch, formatar disco, mensagem/pagamento.
 * Apagar arquivo versionado, editar, criar, build, teste, instalar dependência, commit e push normal NÃO entram.
 */
export function comandoDestrutivo(cmd, { cwd, projeto, env = process.env } = {}) {
  const texto = String(cmd ?? '');
  if (DISCO.test(texto) || (/\bformat(?:\.|\s)/i.test(texto) && DISCO.test(comValores(texto, valoresConhecidos(env, cwd).valores)))) return { tipo: 'disco', motivo: 'formata ou limpa disco', impacto: 'apaga dados do disco sem volta, fora do que o git guarda' };
  for (const [re, motivo, impacto, tipo = 'externo'] of EXTERNO) if (re.test(texto)) return { tipo, motivo, impacto };
  for (const parte of texto.split(/[;&|\n]+/)) {
    const st = parte.trim().replace(/\s+/g, ' ');
    if (!st) continue;
    const git = GIT_SUB.exec(st);
    if (git) {
      const sub = git[1].toLowerCase();
      const args = git[2].trim().split(' ').filter(Boolean);
      const flags = args.filter((a) => a.startsWith('-'));
      const alvos = args.filter((a) => !a.startsWith('-'));
      if (sub === 'push') {
        const forca = flags.some((f) => /^--(force|force-with-lease|force-if-includes|mirror|delete)(=|$)/i.test(f) || /^-[a-z]*f[a-z]*$/i.test(f))
          || alvos.some((a) => a.startsWith('+') || /^:[^:]+/.test(a));
        if (forca) {
          const ref = (alvos[1] ?? alvos[0] ?? '').replace(/^\+/, '').replace(/^.*:/, '') || 'a branch atual';
          return { tipo: 'push-forcado', motivo: `git push forçado (${args.join(' ').slice(0, 80)})`, impacto: `reescreve ou apaga o histórico remoto de ${ref}; pode apagar trabalho de outras máquinas e de outras pessoas` };
        }
      } else if (sub === 'reset') {
        if (flags.includes('--hard')) return { tipo: 'reset-hard', motivo: 'git reset --hard', impacto: 'descarta todas as alterações ainda não commitadas e move a branch; o trabalho não salvo se perde' };
      } else if (sub === 'clean') {
        const simulado = flags.some((f) => /^--dry-run$/i.test(f) || /^-[a-z]*n[a-z]*$/i.test(f));
        if (!simulado) {
          const comX = flags.some((f) => /^-[a-z]*x[a-z]*$/i.test(f));
          return { tipo: 'git-clean', motivo: `git clean ${flags.join(' ').slice(0, 40)}`, impacto: comX ? 'apaga arquivos não rastreados E os ignorados (como .env local e node_modules), sem lixeira' : 'apaga arquivos não rastreados (ainda não commitados), sem lixeira' };
        }
      } else {
        return { tipo: 'reescrita-de-historico', motivo: `git ${sub}`, impacto: 'reescreve o histórico do repositório inteiro; só se desfaz com cópia ou reflog' };
      }
      continue;
    }
    // apagar: a raiz do projeto, a .git ou tudo da raiz (rm -rf ., rm -rf *, Remove-Item -Recurse na raiz, rmdir /s da raiz)
    const partes = (st.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((x) => x.replace(/^["']|["']$/g, ''));
    const verbo = partes[0]?.toLowerCase() === 'sudo' ? (partes[1] ?? '') : (partes[0] ?? '');
    if (!VERBO_DE_APAGAR.test(verbo) || !projeto) continue;
    const alvos = partes.slice(partes[0]?.toLowerCase() === 'sudo' ? 2 : 1).filter((a) => a && !/^-[a-z]+$/i.test(a) && !/^\/[a-z?]$/i.test(a));
    const raizDoCwd = projeto.raizDe(normalizarCaminho(cwd) ?? '');
    for (const a of alvos) {
      const curinga = /^(?:\.[\\/])?\*+(?:\.\*)?$/.test(a) || /[\\/]\*+$/.test(a);
      const limpo = textoParaProtecao(a).replace(/\/\*+$/, '').replace(/^\*+(\.\*)?$/, '.') || '.';
      const alvo = normalizarCaminho(limpo, cwd);
      if (!alvo) continue;
      const ehRaiz = projeto.autonomos.some((p) => alvo === p || dentro(p, alvo));
      const ehGit = (projeto.raizesParaGit?.(alvo) ?? projeto.autonomos).some((p) => alvo === `${p}/.git` || (dentro(alvo, `${p}/.git`) && !/\.lock$/.test(alvo)));
      if (ehGit) return { tipo: 'apagar-git', motivo: `apaga ${a.slice(0, 80)} (a pasta .git)`, impacto: 'perde todo o histórico local do repositório, inclusive commits ainda não enviados; não vai para a lixeira' };
      if (ehRaiz && (!curinga || alvo === raizDoCwd)) return { tipo: 'apagar-raiz', motivo: `apaga ${curinga ? 'tudo da raiz do projeto' : 'a raiz do projeto'} (${a.slice(0, 80)})`, impacto: 'apaga o projeto inteiro, inclusive o que não está no git (arquivos novos, .env local); não vai para a lixeira' };
      if (projeto.ehRaizNaArea?.(alvo)) return { tipo: 'apagar-raiz', motivo: `apaga ${projeto.livres.some((l) => dentro(l, alvo)) ? (curinga ? 'tudo da área de projetos' : 'a área de projetos inteira') : (curinga ? 'tudo de um projeto inteiro' : 'um projeto inteiro')} (${a.slice(0, 80)})`, impacto: 'apaga projetos inteiros, inclusive o que não está no git (arquivos novos, .env local); não vai para a lixeira' };
    }
  }
  return null;
}

// ───────── Modo livre: o que continua perguntando ─────────
const APAGA = /(?:^|[\s;&|({"'`])(?:rm|rmdir|rd|del|erase|remove-item|ri|unlink|rimraf|del-cli)(?=\s|$)|\brobocopy\b[^;&|\n]*\/(?:mir|purge|move)\b/i;
const PASTA_PESSOAL_OU_UNIDADE = /^(?:~|\$(?:env:)?(?:home|userprofile|homepath|homedrive|systemdrive)|%(?:userprofile|homepath|homedrive|systemdrive)%)\/?$/i;

// ── O que o TEXTO do comando esconde: variável conhecida ($HOME, %SystemDrive%), curinga (D:\Proj*), nome montado ("D:\Proj"+"etos"), /d/pasta do Git Bash e atalho no disco ──
const ESPACO = '\u0001'; // espaço que faz parte do caminho (não separa palavras)
const APAGA_DE_VERDADE = new RegExp(`${APAGA.source}|(?:^|[\\s;&|({"'\`])(?:\\/(?:usr\\/)?bin\\/)?(?:rm|rmdir|rd|del|erase)(?:\\.exe)?(?=[\\s/]|$)|\\bfind\\b[^;&|\\n]*\\s-(?:delete|exec(?:dir)?\\s+(?:\\S*\\/)?rm)\\b|(?:\\]::|\\.)delete\\s*\\(|\\brmtree\\s*\\(|\\brm(?:dir)?(?:sync)?\\s*\\(`, 'i');
const MOVE_OU_APAGA = /\b(?:mv|move|move-item|robocopy|xcopy|ren|rename-item)\b|\bsed\b[^;&|\n]*\s-i/i;

/** O comando sem o que não age: o texto de um echo/Write-Host que não vai para lugar nenhum, e a "/" ou "C:" solta (conta de dividir, impressão) longe do verbo de apagar ou mover.
 * `semLeitura`: tira também a listagem e a busca (ls, cat, grep), que não apagam nada. */
const SO_LE = /^\s*(?:ls|ll|dir|cat|type|head|tail|wc|tree|gci|gc|get-childitem|get-content|test-path|grep|rg|findstr|select-string|git\s+(?:log|grep|diff|show|status))(?:\s|$)/i;
function soOQueAge(comando, { semLeitura = false } = {}) {
  const partes = String(comando ?? '').replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").split(/(&&|\|\||[;&|\n])/);
  const relativo = /(?:^|[\s"'])(?:\.?[\\/])?(?:\*|\.(?=\s|$|["']))/;
  let aberta = false; // aspas abertas num pedaço: o seguinte ainda faz parte dele
  for (let i = 0; i < partes.length; i += 2) {
    const p = partes[i];
    const impar = (((p.match(/"/g) ?? []).length % 2) + ((p.match(/'/g) ?? []).length % 2)) > 0;
    if (!aberta && !impar && partes[i + 1] !== '|') {
      if (/^\s*(?:echo|printf|write-output|write-host)\s[^<>()`]*$/i.test(p)) partes[i] = ' ';
      else if (semLeitura && SO_LE.test(p) && !/`|[$<>]\(|\(\s*(?:rm|rmdir|rd|del|erase|remove-item|ri)\s/i.test(p)) partes[i] = ' ';
      else if (!APAGA_DE_VERDADE.test(p) && !MOVE_OU_APAGA.test(p) && !(/^\s*(?:cd|chdir|pushd|sl|set-location)\b/i.test(p) && partes.slice(i + 2).some((x) => relativo.test(x)))) partes[i] = p.replace(/(^|[\s=(])(?:[\\/]|[a-z]:)(?=[\s)]|$)/gi, '$1 ');
    }
    if (impar) aberta = !aberta;
  }
  return partes.join('');
}

function valoresConhecidos(env, cwd = null) {
  const aqui = String(cwd ?? '.').replace(/\\/g, '/').replace(/\/+$/, '') || '.';
  const casa = String(env.USERPROFILE ?? env.HOME ?? os.homedir() ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const unidade = /^[a-z]:/i.exec(String(env.SystemDrive ?? env.SYSTEMDRIVE ?? casa))?.[0] ?? 'C:';
  const daCasa = /^[a-z]:/i.exec(casa)?.[0] ?? unidade;
  return { casa, valores: { pwd: aqui, cd: aqui, home: casa, userprofile: casa, homedrive: daCasa, homepath: casa.slice(/^[a-z]:/i.test(casa) ? 2 : 0), systemdrive: unidade, systemroot: `${unidade}/Windows`, windir: `${unidade}/Windows`,
    programfiles: `${unidade}/Program Files`, programw6432: `${unidade}/Program Files`, 'programfiles(x86)': `${unidade}/Program Files (x86)`, programdata: `${unidade}/ProgramData`, public: `${unidade}/Users/Public` } };
}

const NOMES_CONHECIDOS = 'home|userprofile|homedrive|homepath|systemdrive|systemroot|windir|programfiles\\(x86\\)|programfiles|programw6432|programdata|public|pwd|cd';
const VARIAVEL_CONHECIDA = new RegExp(`%(${NOMES_CONHECIDOS})%|!(${NOMES_CONHECIDOS})!|\\$\\{(?:env:)?(${NOMES_CONHECIDOS})(?::[^}]*)?\\}|\\$(?:env:)?(${NOMES_CONHECIDOS})(?![\\w])`, 'gi');
/** O texto com as variáveis conhecidas trocadas pelo valor (o espaço do valor não separa palavras). */
const comValores = (texto, valores) => String(texto ?? '')
  .replace(/\$\(\s*(?:pwd|get-location)\s*\)|\(\s*get-location\s*\)(?:\.path)?|\$pwd\.path\b/gi, '${PWD}')
  .replace(/\(?\[(?:system\.)?environment\]::getfolderpath\(\s*["']userprofile["']\s*\)\)?/gi, '${HOME}')
  .replace(/%(\w+):~0,\d+%/g, '%$1%')
  .replace(VARIAVEL_CONHECIDA, (_, a, b, c, d) => valores[(a ?? b ?? c ?? d).toLowerCase()].replace(/ /g, ESPACO));

/** As palavras do comando como o shell as monta: aspas juntam, ^ e crase somem, "a"+"b" vira ab. Código entre aspas (python -c "...") rende também os textos de dentro. */
function palavrasDoComando(cmd, { casa, valores }) {
  const texto = comValores(soOQueAge(cmd).replace(/(["'])\s*\+\s*\1/g, ''), valores);
  const lista = new Set(tokensDoComando(texto));
  const fechar = (palavra) => {
    if (!palavra) return;
    for (const x of (/\{[^{}]*,[^{}]*\}/.test(palavra) ? abrirChaves(palavra) ?? [palavra] : [palavra])) {
      lista.add(x);
      for (const y of x.split(',')) { lista.add(y); if (y.includes('=')) lista.add(y.slice(y.indexOf('=') + 1)); }
      if (/["'(]/.test(x)) for (const y of tokensDoComando(x)) lista.add(y);
    }
  };
  let atual = ''; let aspas = null;
  for (const ch of texto) {
    if (aspas) { if (ch === aspas) aspas = null; else atual += /\s/.test(ch) ? ESPACO : ch; continue; }
    if (ch === '"' || ch === "'") { aspas = ch; continue; }
    if (ch === '^' || ch === '`') continue;
    if (/[\s;|&<>()]/.test(ch)) { fechar(atual); atual = ''; continue; }
    atual += ch;
  }
  fechar(atual);
  const saida = new Set();
  for (const p of lista) {
    let t = p.replaceAll(ESPACO, ' ').replace(/\\/g, '/');
    t = (/^-{1,2}[\w-]+:(.+)$/.exec(t)?.[1] ?? t).replace(/^\/\/[?.]\/(?=[a-z]:)/i, '').replace(/^\/\/(?:localhost|127\.0\.0\.1|\.|\?)\/([a-z])\$(?=\/|$)/i, '$1:').replace(/([^./\s])[. ]+(?=\/|$)/g, '$1').replace(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?=\/.)/i, '$1:').replace(/^~(?=\/|$)/, () => casa);
    if (/^[a-z]:$/i.test(t)) t += '/';
    if (!t || /^\/+$/.test(t) || /^-/.test(t) || SEM_CAMINHO.test(t) || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) continue;
    saida.add(t);
  }
  return saida;
}

/** O nome bate com o padrão (* ? [x] e o nome curto PROJET~1)? Sem regex montada: não trava com texto feito para isso. */
function nomeBate(padrao, nome) {
  const ps = padrao.replace(/~\d+/g, '*').replace(/\[[^\]]*\]/g, '?');
  let i = 0; let j = 0; let estrela = -1; let volta = 0;
  while (j < nome.length) {
    if (i < ps.length && (ps[i] === '?' || (ps[i] !== '*' && ps[i] === nome[j]))) { i += 1; j += 1; } else if (ps[i] === '*') { estrela = i; volta = j; i += 1; } else if (estrela >= 0) { i = estrela + 1; volta += 1; j = volta; } else return false;
  }
  while (ps[i] === '*') i += 1;
  return i === ps.length;
}
/** 'contem' = o alvo É a pasta ou fica acima dela; 'dentro' = o alvo fica dentro dela; null = outra coisa. */
function relacaoComPasta(alvo, pasta) {
  const a = alvo.split('/'); const p = pasta.split('/');
  for (let i = 0; i < Math.min(a.length, p.length); i += 1) if (!nomeBate(a[i], p[i])) return null;
  return a.length <= p.length ? 'contem' : 'dentro';
}

const pastasProtegidas = (deCasa, env, raiz) => {
  const casa = normalizarCaminho(deCasa);
  return [casa, ...pastasDaYui(env, raiz), ...PASTAS_SENSIVEIS_FIXAS, ...PASTAS_DO_SISTEMA.filter((p) => p.startsWith('c:/')), ...(casa ? [`${casa}/.pi-desktop`, `${casa}/appdata/roaming/yuidesktop`, `${casa}/appdata/local/programs/yui desktop`] : [])].filter(Boolean);
};

/** Curinga feito para pegar um segredo (~/.ss*, .en*, id_r*)? O nome escrito inteiro já é pego por SEGREDO. */
const NOMES_DE_SEGREDO = ['.env', '.env.local', '.env.production', '.ssh', '.aws', '.gnupg', '.kube', '.docker', '.azure', 'id_rsa', 'id_ed25519', 'credentials', 'credentials.json', 'secrets', 'tokens.json'];
function curingaDeSegredo(alvo) {
  for (const parte of alvo.split('/')) {
    if (!/[*?[]|~\d/.test(parte)) continue;
    const letras = parte.replace(/\[[^\]]*\]|~\d+|[*?]/g, '').length;
    if (letras >= (parte.startsWith('.') ? 2 : 3) && NOMES_DE_SEGREDO.some((n) => nomeBate(parte, n))) return true;
  }
  return false;
}

/** O comando APAGA uma pasta que contém (ou é) a Yui, o app, o sistema ou a pasta pessoal, mesmo escrita com variável, curinga ou nome montado? O motivo ou null. */
export function apagaProtegida(comando, { cwd = null, env = process.env, raiz = process.cwd() } = {}) {
  comando = soOQueAge(comando, { semLeitura: true });
  if (!APAGA_DE_VERDADE.test(comando)) return null;
  const conhecidos = valoresConhecidos(env, cwd);
  const pastas = pastasProtegidas(conhecidos.casa, env, raiz);
  if (/(?:^|[\s;&|(])rm\s+(?:-\S+\s+)*\/[a-z]\/?(?=[\s;&|)]|$)/i.test(comando)) return 'apaga uma unidade inteira';
  for (const bruto of palavrasDoComando(comando, conhecidos)) {
    const alvo = normalizarCaminho(bruto.replace(/(^|\/)\*+(?:\.\*)?$/, '$1') || '.', cwd);
    if (alvo && pastas.some((p) => relacaoComPasta(alvo, p) === 'contem')) return `apaga com uma pasta ampla no comando (${alvo.slice(0, 120)}): contém a Yui, o app, o sistema ou a pasta pessoal`;
  }
  return null;
}

/** O comando chega a um lugar FIXO de negação (segredo, pasta da Yui, app; sistema quando apaga ou move) por variável, curinga ou atalho do disco? O motivo ou null.
 * O caminho escrito por extenso já foi negado antes. AppData por variável segue como sempre foi. */
function citaProtegidoDisfarcado(comando, { cwd, env, raiz, ampla = false, reais = new Map() }) {
  const age = soOQueAge(comando);
  const apaga = APAGA_DE_VERDADE.test(age);
  const mexe = apaga || MOVE_OU_APAGA.test(age);
  const conhecidos = valoresConhecidos(env, cwd);
  // "cp ../*/README.md docs/ && rm x": o curinga aberto só conta no pedaço que apaga ou move (com variável, laço ou pipe, conta no comando inteiro)
  const trechos = /\$\w+\s*=|\bfor(?:each)?\b|\bxargs\b|\||-exec/i.test(age) ? null : age.split(/&&|[;&\n]/).filter((p) => APAGA_DE_VERDADE.test(p) || MOVE_OU_APAGA.test(p)).join('\n');
  const mexidas = trechos === null ? null : palavrasDoComando(trechos, conhecidos);
  const amplas = ampla ? pastasProtegidas(conhecidos.casa, env, raiz) : []; // o que já vai pedir (ou ser negado) como pasta ampla
  const yui = pastasDaYui(env, raiz);
  const literais = new Set(tokensDoComando(comando).map((t) => normalizarCaminho(t, cwd)));
  const conferir = (alvo, bruto, noDisco = false) => {
    if (curingaDeSegredo(alvo)) return 'o comando chega a um segredo ou credencial';
    const mexeAqui = mexe && (!mexidas || mexidas.has(bruto));
    if (SEGREDO.test(semPrefixoDaScratchNova(alvo).replace(/(^|\/)appdata(?=\/|$)/g, '$1app-data'))) return 'o comando chega a um segredo ou credencial';
    if (yui.some((p) => { const r = relacaoComPasta(alvo, p); const ultimo = alvo.split('/')[p.split('/').length - 1] ?? ''; if (r === 'dentro' && !mexeAqui && !ultimo.replace(/\[[^\]]*\]|~\d+|[*?]/g, '')) return false; return r === 'dentro' || (r === 'contem' && (alvo === p || (mexe && (noDisco || !apaga)))); })) return 'o comando cita a pasta da Yui (o app nunca mexe na Yui)';
    if (mexe && PASTAS_DO_SISTEMA.some((p) => relacaoComPasta(alvo, p) === 'dentro')) return 'o comando cita pasta do sistema';
    return protecaoDoAlvo({ caminhos: [alvo], ehLeitura: !mexe });
  };
  for (const bruto of palavrasDoComando(comando, conhecidos)) {
    const alvo = normalizarCaminho(bruto, cwd);
    if (!alvo) continue;
    if (amplas.length) { const limpo = alvo.replace(/\/\*+(?:\.\*)?$/, '') || alvo; if (amplas.some((p) => relacaoComPasta(limpo, p) === 'contem')) continue; }
    // o que está escrito por extenso já passou por analisarCaminhosDoComando; aqui só o que a variável, o curinga ou as aspas escondiam
    const r = /[./~]/.test(bruto) && (!literais.has(alvo) || /[*?[]|~\d/.test(alvo)) ? conferir(alvo, bruto) : null;
    if (r) return r;
    if (/[*?[$%]/.test(alvo)) continue;
    if (!reais.has(alvo)) { if (reais.size >= 80) continue; reais.set(alvo, caminhoReal(alvo)); }
    const real = reais.get(alvo);
    const rr = real && real !== alvo ? conferir(real, bruto, true) : null;
    if (rr) return `${rr} (o caminho real, depois de seguir links e junções)`;
  }
  return null;
}

/** O comando apaga e cita (ou está em) uma pasta AMPLA: unidade inteira, pasta pessoal, sistema ou uma pasta acima da Yui? Devolve o motivo ou null.
 * `soProtegida`: ignora a unidade que não tem nada protegido dentro (só conta a que CONTÉM a Yui, o app ou a pasta pessoal). */
export function apagaPastaAmpla(comando, { cwd = null, env = process.env, raiz = process.cwd(), soProtegida = false } = {}) {
  const casa = normalizarCaminho(String(env.USERPROFILE ?? env.HOME ?? os.homedir() ?? ''));
  const comProtegida = (alvo) => [...pastasDaYui(env, raiz), ...PASTAS_SENSIVEIS_FIXAS, casa].some((p) => p && dentro(p, alvo));
  const texto = soOQueAge(comando, { semLeitura: true }).replace(/\$\{([^}]+)\}/g, '$$$1');
  if (!APAGA.test(texto)) return null;
  for (const bruto of tokensDoComando(texto)) {
    if (/^-/.test(bruto) || SEM_CAMINHO.test(bruto) || /^[a-z][a-z0-9+.-]*:\/\//i.test(bruto)) continue;
    const t = bruto.replace(/\\/g, '/').replace(/(^|\/)\*+(?:\.\*)?$/, '$1'); // "D:\\*" e "*" contam como a própria pasta
    if (PASTA_PESSOAL_OU_UNIDADE.test(t)) return `apaga dentro de ${bruto.slice(0, 60)} (a pasta pessoal ou a unidade inteira)`;
    const alvo = normalizarCaminho(/^[a-z]:$/i.test(t) ? `${t}/` : t || '.', cwd);
    const amplo = alvo ? motivoDeCwdAmplo(alvo, { env, raiz }) : null;
    if (amplo && !(soProtegida && amplo === 'raiz de unidade' && !comProtegida(alvo))) return `apaga com uma pasta ampla no comando (${alvo}): ${amplo}`;
  }
  return null;
}
const apagaAmpla = (cmd, o) => apagaPastaAmpla(cmd, o) ?? apagaProtegida(cmd, o);

const PAPEL = { OWNER: 'owner', TRUSTED: 'trusted', MEMBER: 'member', GUEST: 'guest', BLOCKED: 'blocked' };

/** RequestContext da B2 para um pedido do Desktop. */
export function contextoDoDesktop(ctx, { agora = Date.now() } = {}) {
  const id = crypto.randomUUID();
  return {
    requestId: id, correlationId: id, receivedAt: new Date(agora).toISOString(),
    principal: { id: String(ctx?.userId ?? 'desconhecido'), type: PAPEL[ctx?.role] ?? 'guest', authLevel: 'bearer' },
    channel: { type: 'desktop', kind: 'private', local: false },
    origin: { type: 'direct', trusted: false }, locale: 'pt-BR', timezone: 'America/Cuiaba', memoryScope: 'none',
  };
}

const MCP_LEITURA = new Set(['get', 'list', 'search', 'read', 'fetch', 'query', 'describe', 'find', 'status', 'ver', 'ler', 'buscar', 'listar']);
// O id do servidor como o app grava (até 128, com hífen); no nome da ferramenta o app troca o que não é [A-Za-z0-9_] por "_".
const MCP_SERVIDOR = /^[A-Za-z0-9._-]{1,128}$/;
const MCP_NAO_CADASTRADO = 'servidor MCP não cadastrado no app';

/** O servidor MCP do pedido, só se o campo for válido (para a auditoria: só o nome do servidor). */
export function servidorMcpDoCorpo(corpo) {
  const m = corpo?.mcp;
  return m && typeof m === 'object' && !Array.isArray(m) && typeof m.servidor === 'string' && MCP_SERVIDOR.test(m.servidor) ? m.servidor : null;
}

/**
 * Ferramenta MCP (mcp__<servidor>__<ferramenta> ou mcp_<servidor>_<ferramenta>) + campo `mcp: { servidor, confianca }` mandado pelo guarda.
 * { toolId, servidor, ferramenta, confianca } ou { motivo } (deny). A configuração do servidor nunca vem: só estes dois campos, validados.
 * `livre` (modo livre): servidor com nome válido mas SEM cadastro vale como autônomo; campo ausente ou inválido e servidor trocado seguem negados.
 */
export function classificarMcp(nome, campo, { livre = false } = {}) {
  if (campo === undefined || campo === null) return { motivo: MCP_NAO_CADASTRADO };
  if (typeof campo !== 'object' || Array.isArray(campo)) return { motivo: `${MCP_NAO_CADASTRADO} (campo mcp inválido)` };
  const { servidor, confianca } = campo;
  if (typeof servidor !== 'string' || !MCP_SERVIDOR.test(servidor)) return { motivo: `${MCP_NAO_CADASTRADO} (nome de servidor inválido)` };
  if (!['autonomo', 'perguntar', 'desconhecido'].includes(confianca)) return { motivo: `${MCP_NAO_CADASTRADO} (confiança inválida)` };
  const n = String(nome ?? '').trim();
  const l = n.toLowerCase();
  const srv = servidor.toLowerCase();
  const srvNoNome = srv.replace(/[^a-z0-9_]/g, '_');
  const prefixo = [...new Set([srvNoNome, srv])].flatMap((s) => [`mcp__${s}__`, `mcp_${s}_`]).find((p) => l.startsWith(p) && l.length > p.length);
  if (!prefixo) return { motivo: `${MCP_NAO_CADASTRADO} (servidor diferente do nome da ferramenta)` };
  if (confianca === 'desconhecido' && !livre) return { motivo: MCP_NAO_CADASTRADO };
  const ferramenta = n.slice(prefixo.length).slice(0, 120);
  if (!/^[A-Za-z0-9._:-]+$/.test(ferramenta)) return { motivo: `${MCP_NAO_CADASTRADO} (nome de ferramenta inválido)` };
  if (confianca === 'autonomo' || confianca === 'desconhecido') return { toolId: 'desktop.mcp.autonomo', servidor, ferramenta, confianca };
  const palavra = ferramenta.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/)[0];
  return { toolId: MCP_LEITURA.has(palavra) ? 'desktop.mcp.perguntar_leitura' : 'desktop.mcp.perguntar', servidor, ferramenta, confianca };
}

// ───────── Cautela depois de conteúdo de fora (regra do dono, 30/11/2026; contra página maliciosa) ─────────
// Quando a sessão LÊ uma página da web pelo navegador do app (navigate, snapshot ou screenshot liberados), ela fica marcada "com conteúdo de fora" por 30 minutos desde a última leitura.
// Enquanto marcada, o que ENVIA dados para fora (curl/wget com corpo, Invoke-WebRequest com -Body, scp, rsync, sftp, ftp, git push, npm publish, nc, baixar e executar) e a navegação com
// consulta enorme viram ASK (desktop.envio_externo, "sim CÓDIGO" do dono). SEM a marca, nada muda. localhost como destino não conta como "fora".
export const VALIDADE_DA_MARCA_MS = 30 * 60_000;
export const MAX_SESSOES_MARCADAS = 500;
export const CONSULTA_MAXIMA_SEM_CAUTELA = 512;
const LEITURAS_DA_WEB_QUE_MARCAM = new Set(['navigate', 'snapshot', 'screenshot']);

/** As sessões marcadas, em memória (relógio injetável; limpa o vencido; no máximo `max` sessões, as mais antigas saem primeiro). */
export function criarMarcasDeConteudoDeFora({ agora = () => Date.now(), validadeMs = VALIDADE_DA_MARCA_MS, max = MAX_SESSOES_MARCADAS } = {}) {
  const mapa = new Map(); // sessão -> ms da última leitura (a ordem do Map vai da mais antiga para a mais nova)
  const limpar = () => { const t = agora(); for (const [k, v] of mapa) if (t - v > validadeMs) mapa.delete(k); };
  return {
    marcar(sessao) {
      if (typeof sessao !== 'string' || !sessao) return;
      limpar();
      mapa.delete(sessao);
      mapa.set(sessao, agora());
      while (mapa.size > max) mapa.delete(mapa.keys().next().value);
    },
    marcada(sessao) {
      if (typeof sessao !== 'string' || !sessao) return false;
      const t = mapa.get(sessao);
      if (t === undefined) return false;
      if (agora() - t > validadeMs) { mapa.delete(sessao); return false; }
      return true;
    },
    tamanho() { limpar(); return mapa.size; },
  };
}

const hostEhLocal = (h) => { const x = String(h ?? '').toLowerCase().replace(/^\[|\]$/g, ''); return x === 'localhost' || x.endsWith('.localhost') || /^127\.\d+\.\d+\.\d+$/.test(x) || x === '::1' || x === '0.0.0.0'; };

/** O comando em etapas (separadas por ; && || | & ( ) crase e quebra de linha, respeitando aspas): lista de listas de tokens. */
function etapasDoComando(texto) {
  const out = [];
  let atual = []; let tok = ''; let tem = false; let aspas = null;
  const fecharToken = () => { if (tem) atual.push(tok); tok = ''; tem = false; };
  const fecharEtapa = () => { fecharToken(); if (atual.length) out.push(atual); atual = []; };
  const t = String(texto ?? '');
  for (let i = 0; i < t.length; i += 1) {
    const ch = t[i];
    if (aspas) { if (ch === aspas) aspas = null; else tok += ch; continue; }
    if (ch === '"' || ch === "'") { aspas = ch; tem = true; continue; }
    if (ch === '|' || ch === '&' || ch === ';' || ch === '\n' || ch === '\r' || ch === '(' || ch === ')' || ch === '`') { fecharEtapa(); continue; }
    if (/\s/.test(ch)) { fecharToken(); continue; }
    tok += ch; tem = true;
  }
  fecharEtapa();
  return out;
}

const PREFIXOS_DE_COMANDO = /^(?:sudo|time|env|command|nohup|exec|call|start|builtin)$/i;
/** O programa de uma etapa (sem sudo, variável=valor, caminho e .exe) e os argumentos. */
function programaDaEtapa(tokens) {
  let i = 0;
  while (i < tokens.length && (PREFIXOS_DE_COMANDO.test(tokens[i]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]))) i += 1;
  const bruto = tokens[i] ?? '';
  const base = bruto.split(/[\\/]/).pop().toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, '');
  return { base, args: tokens.slice(i + 1) };
}

const COMANDOS_DE_WEB = new Set(['curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod']);
const METODOS_QUE_ENVIAM = new Set(['post', 'put', 'patch']);

/** Os hosts que os argumentos citam (URL com esquema; ou localhost/127.x/::1 solto). */
function hostsDosArgumentos(args) {
  const hosts = [];
  for (const a of args) {
    const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]*)/i.exec(a);
    if (m) {
      try { hosts.push(new URL(a).hostname.toLowerCase().replace(/^\[|\]$/g, '')); } catch { hosts.push(m[1].replace(/^.*@/, '').replace(/:\d+$/, '').toLowerCase()); }
      continue;
    }
    const s = /^(?:[^@\s/]+@)?(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#].*)?$/i.exec(a);
    if (s) hosts.push(s[1].toLowerCase().replace(/^\[|\]$/g, ''));
  }
  return hosts;
}
const todosLocais = (hosts) => hosts.length > 0 && hosts.every(hostEhLocal);
const primeiroHostDeFora = (hosts) => hosts.find((h) => !hostEhLocal(h)) ?? null;

function flagsDeEnvioDoCurl(args) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (/^--(?:data(?:-[a-z]+)?|form(?:-string)?|upload-file|json)(?:=|$)/i.test(a)) return true;
    if (a === '-X' || a === '--request') { if (METODOS_QUE_ENVIAM.has(String(args[i + 1] ?? '').toLowerCase())) return true; continue; }
    const x = /^(?:-X|--request=)(.+)$/.exec(a);
    if (x) { if (METODOS_QUE_ENVIAM.has(x[1].toLowerCase())) return true; continue; }
    if (/^-[A-Za-z]+$/.test(a)) { if (/[dFT]/.test(a)) return true; continue; } // -d, -F, -T, também juntos (-sSd)
    if (/^-[dFT]./.test(a)) return true; // valor colado (-d{"a":1})
  }
  return false;
}
function flagsDeEnvioDoWget(args) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (/^--(?:post-data|post-file|body-data|body-file)(?:=|$)/i.test(a)) return true;
    if (a.toLowerCase() === '--method') { if (METODOS_QUE_ENVIAM.has(String(args[i + 1] ?? '').toLowerCase())) return true; continue; }
    const m = /^--method=(.+)$/i.exec(a);
    if (m && METODOS_QUE_ENVIAM.has(m[1].toLowerCase())) return true;
  }
  return false;
}
function flagsDeEnvioDoPowerShell(args) {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i].toLowerCase();
    if (/^-(?:body|infile)(?::|$)/.test(a)) return true;
    if (a === '-method') { if (METODOS_QUE_ENVIAM.has(String(args[i + 1] ?? '').toLowerCase())) return true; continue; }
    const m = /^-method:(.+)$/.exec(a);
    if (m && METODOS_QUE_ENVIAM.has(m[1])) return true;
  }
  return false;
}

const BAIXAR_E_EXECUTAR = [
  /\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)(?:\.exe)?\b[^\n;]*\|\s*(?:sudo\s+)?(?:sh|bash|zsh|dash|ash|fish|iex|invoke-expression|pwsh|powershell(?:\.exe)?|python3?|node|perl|ruby)\b/i,
  /\b(?:sh|bash|zsh)\b[^\n]{0,60}(?:\$\(|<\(|`)\s*(?:curl|wget)\b/i,
  /\b(?:iex|invoke-expression)\b[^\n]*\b(?:iwr|irm|invoke-webrequest|invoke-restmethod|downloadstring|curl|wget)\b/i,
];
const COM_REMOTO = /^(?:[^@\s:/\\]+@)?(?:[A-Za-z0-9._-]{2,}|\[[0-9a-f:]+\]):(?!\/\/)/i;
const hostRemotoDe = (a) => { const m = COM_REMOTO.exec(a); return m ? m[0].replace(/:$/, '').replace(/^.*@/, '').replace(/^\[|\]$/g, '') : null; };

/**
 * O comando ENVIA dados para fora do computador? { tipo, resumo } ou null. Acha (fora localhost): curl/wget/Invoke-WebRequest/Invoke-RestMethod com corpo, arquivo ou método POST/PUT/PATCH;
 * scp, rsync, sftp, ftp e afins para host remoto; git push (sem --dry-run); npm/yarn/pnpm/cargo publish; twine upload; docker push; gem push; nc/ncat/netcat/socat; e baixar-e-executar
 * (curl ... | sh, iex (iwr ...)). O `resumo` é curto e sem o conteúdo enviado (o comando e o domínio).
 */
export function comandoQueEnviaParaFora(comando) {
  const texto = String(comando ?? '').slice(0, TEXTO_MAXIMO_DA_REDE);
  if (!texto.trim()) return null;
  // baixar e executar: vale a linha inteira (o pipe pode estar dentro das aspas de um -Command)
  for (const re of BAIXAR_E_EXECUTAR) {
    if (!re.test(texto)) continue;
    const linha = texto.split(/\r?\n/).find((l) => re.test(l)) ?? texto;
    const hosts = hostsDosArgumentos(tokensDoComando(linha));
    if (todosLocais(hosts)) continue;
    const fora = primeiroHostDeFora(hosts);
    return { tipo: 'baixar-e-executar', resumo: `baixar e executar um script${fora ? ` de ${fora}` : ''}` };
  }
  for (const tokens of etapasDoComando(texto)) {
    const { base, args } = programaDaEtapa(tokens);
    if (!base) continue;
    const hosts = hostsDosArgumentos(args);
    const fora = primeiroHostDeFora(hosts);
    if (COMANDOS_DE_WEB.has(base)) {
      const envia = flagsDeEnvioDoPowerShell(args) || (base === 'curl' && flagsDeEnvioDoCurl(args)) || (base === 'wget' && flagsDeEnvioDoWget(args));
      if (envia && !todosLocais(hosts)) return { tipo: 'envio-http', resumo: `${base} enviando dados${fora ? ` para ${fora}` : ''}` };
      continue;
    }
    if (['scp', 'rsync', 'sftp', 'ftp', 'lftp', 'tftp'].includes(base)) {
      const soltos = args.filter((a) => !a.startsWith('-'));
      const remotos = soltos.map((a) => { try { return /^(?:rsync|sftp|ftp|ftps|ssh):\/\//i.test(a) ? new URL(a).hostname : hostRemotoDe(a); } catch { return hostRemotoDe(a); } }).filter(Boolean);
      const diretos = ['sftp', 'ftp', 'lftp', 'tftp'].includes(base) ? soltos.map((a) => a.replace(/^.*@/, '').replace(/:.*$/, '')).filter(Boolean).slice(0, 1) : [];
      const alvos = remotos.length ? remotos : diretos;
      const foraDeCasa = alvos.find((h) => !hostEhLocal(h));
      if (foraDeCasa) return { tipo: 'transferencia', resumo: `${base} para ${foraDeCasa.slice(0, 80)}` };
      continue;
    }
    if (base === 'git') {
      let i = 0;
      while (i < args.length && args[i].startsWith('-')) i += /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path)$/.test(args[i]) ? 2 : 1;
      if (args[i]?.toLowerCase() === 'push' && !args.slice(i + 1).some((a) => a === '-n' || /^--dry-run$/i.test(a))) return { tipo: 'git-push', resumo: 'git push' };
      continue;
    }
    if (['npm', 'yarn', 'pnpm', 'bun', 'cargo'].includes(base) && args.some((a) => a.toLowerCase() === 'publish')) return { tipo: 'publicar', resumo: `${base} publish` };
    if (base === 'twine' && args.some((a) => a.toLowerCase() === 'upload')) return { tipo: 'publicar', resumo: 'twine upload' };
    if (base === 'docker' && args.some((a) => a.toLowerCase() === 'push')) return { tipo: 'publicar', resumo: 'docker push' };
    if (base === 'gem' && args.some((a) => a.toLowerCase() === 'push')) return { tipo: 'publicar', resumo: 'gem push' };
    if (['nc', 'ncat', 'netcat', 'socat'].includes(base)) {
      if (args.some((a) => /^-[A-Za-z]*l[A-Za-z]*$/.test(a) || a === '--listen')) continue; // só escutando: não envia para fora
      const alvo = args.find((a) => !a.startsWith('-'));
      if (alvo && hostEhLocal(alvo.replace(/:\d+$/, ''))) continue;
      return { tipo: 'conexao-crua', resumo: `${base}${alvo ? ` para ${alvo.replace(/:\d+$/, '').slice(0, 60)}` : ''}` };
    }
  }
  return null;
}

/** Quantos caracteres tem a consulta + o fragmento (depois do ? e do #) de uma URL; 0 se não der para ler. */
export function tamanhoDaConsulta(url) {
  try { const u = new URL(String(url).trim()); return u.search.replace(/^\?/, '').length + u.hash.replace(/^#/, '').length; } catch { return 0; }
}

// ───────── YUI_APROVACAO_LEVE (off | ativo, padrão off): menos "sim CÓDIGO" onde o risco é baixo ─────────
// Só com a chave ativa: (1) LER arquivo comum fora das áreas livres/do projeto passa sem código; (2) depois de UMA aprovação de Write/Edit numa pasta fora das áreas,
// aquela pasta (e as de dentro) vale para ESCREVER durante a sessão, por até 8 h. Comando de terminal NUNCA entra na concessão. Protegido segue negado e o caminho REAL
// (path.resolve + realpath) é conferido em TODA chamada: '..', junção e link que escapam viram a regra de antes (ask ou deny).
export const VALIDADE_DA_CONCESSAO_MS = 8 * 60 * 60 * 1000;
const MAX_SESSOES_COM_CONCESSAO = 200;
const MAX_CONCESSOES_POR_SESSAO = 20;
const temPontoPonto = (p) => String(p ?? '').replace(/\\/g, '/').split('/').includes('..');

/**
 * O caminho de verdade no disco (links e junções resolvidos), normalizado. Parte que ainda não existe: resolve o ancestral que existe e junta o resto. Nada existe: o próprio caminho.
 * Algo que EXISTE no disco mas não resolve (link ou junção quebrada, laço, sem permissão): null, e quem chama volta à regra de antes (fecha, nunca libera).
 */
export function caminhoReal(alvo) {
  try {
    if (process.platform !== 'win32' && /^[a-z]:/i.test(String(alvo))) return normalizarCaminho(String(alvo)); // letra de unidade fora do Windows: só dá para conferir o texto
    let atual = path.resolve(String(alvo).replace(/^([a-z]:)$/i, '$1/')); // "d:" sozinho seria a pasta atual do processo naquela unidade
    if (atual.split(/[\\/]/).length > 64) return null; // caminho feito para travar a conferência
    const resto = [];
    for (;;) {
      try { return normalizarCaminho(path.join(fs.realpathSync.native(atual), ...resto)); } catch { /* vê abaixo */ }
      try { fs.lstatSync(atual); return null; } catch (err) { if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') return null; } // existe e não resolve = não confia; só o que não existe sobe um nível
      const pai = path.dirname(atual);
      if (pai === atual) return normalizarCaminho(path.resolve(String(alvo)));
      resto.unshift(path.basename(atual));
      atual = pai;
    }
  } catch { return null; }
}

/** Fora do projeto: cada alvo precisa continuar permitido NO CAMINHO REAL. { ok } ou { deny: motivo }. `ehLeitura`: só os segredos do app contam como protegidos. */
function foraLiberado(alvos, { env, raiz, ehLeitura = true }) {
  let ok = true;
  for (const a of alvos) {
    const real = caminhoReal(a);
    if (!real) { ok = false; continue; } // não dá para conferir este; os outros ainda podem ser protegidos
    const r = conferirCaminho(real, { env, raiz });
    if (!r.ok) return { deny: `${r.motivo} (o caminho real, depois de seguir links e junções)` };
    const prot = protecaoDoAlvo({ caminhos: [real], ehLeitura });
    if (prot) return { deny: prot };
  }
  return { ok };
}

const PLATAFORMAS_DO_GUARDA = ['api', 'desktop'];
const FAMILIA_PARA_TOOL = {
  leitura: { dentro: 'desktop.read', fora: 'desktop.fora_leitura' },
  escrita: { dentro: 'desktop.projeto_escrita', fora: 'desktop.fora_escrita' },
  comando: { dentro: 'desktop.projeto_comando', fora: 'desktop.fora_comando' },
  subagente: { dentro: 'desktop.projeto_subagente', fora: 'desktop.projeto_subagente' },
  interna: { dentro: 'desktop.read', fora: 'desktop.read' },
};

/**
 * Cria o autorizador. Tudo injetável (os testes usam dublês). `autorizar(ctx, corpo)` nunca lança: erro vira deny.
 */
/** Para a família 'navegador': a ação e SÓ o hostname (minúsculo) do navigate; nunca caminho, query nem fragmento. Outras famílias: nada. */
export function camposDoNavegador(c) {
  try {
    if (ferramentaDoRegistro(String(c?.ferramenta ?? '')) !== 'navegador') return {};
    const p = c.parametros && typeof c.parametros === 'object' && !Array.isArray(c.parametros) ? c.parametros : {};
    const acao = typeof p.action === 'string' ? p.action.trim().toLowerCase().slice(0, 40) : null;
    let dominio = null;
    if (acao === 'navigate' && typeof p.url === 'string' && p.url.trim()) { try { dominio = new URL(p.url.trim()).hostname.toLowerCase().slice(0, 253) || null; } catch { dominio = null; } }
    return { navegadorAcao: acao || null, navegadorDominio: dominio };
  } catch { return {}; }
}

export function criarAutorizadorDesktop({ env = process.env, registro = null, raiz = process.cwd(), gravar = null, agora = () => Date.now(), aprovacoes = null, marcas = null } = {}) {
  const aprov = () => aprovacoes ?? aprovacoesDoDesktop();
  const conteudoDeFora = marcas ?? criarMarcasDeConteudoDeFora({ agora });
  const concessoes = new Map(); // sessão -> [{ pasta (real), expira }]: pastas de escrita aprovadas UMA vez (só com YUI_APROVACAO_LEVE=ativo)
  const concessoesVivas = (sessao) => { const t = agora(); const l = (concessoes.get(sessao) ?? []).filter((x) => x.expira > t); if (l.length) concessoes.set(sessao, l); else concessoes.delete(sessao); return l; };
  const guardarConcessao = (sessao, pastaReal) => {
    const l = concessoesVivas(sessao);
    if (!l.some((x) => x.pasta === pastaReal)) l.push({ pasta: pastaReal, expira: agora() + VALIDADE_DA_CONCESSAO_MS });
    concessoes.set(sessao, l.slice(-MAX_CONCESSOES_POR_SESSAO));
    if (concessoes.size > MAX_SESSOES_COM_CONCESSAO) concessoes.delete(concessoes.keys().next().value);
  };
  /** A pasta de uma escrita aprovada vira concessão? (nunca amplo, protegido nem dentro do projeto). Devolve a pasta real ou null. */
  const pastaParaConceder = (alvo, projeto, { env, raiz }) => {
    const pasta = path.posix.dirname(alvo);
    if (!pasta || pasta === alvo || motivoDeCwdAmplo(pasta, { env, raiz }) || projeto.emProjeto(pasta)) return null;
    const real = caminhoReal(pasta);
    if (!real || motivoDeCwdAmplo(real, { env, raiz }) || !conferirCaminho(real, { env, raiz }).ok) return null;
    return real;
  };
  /** Todos os alvos de escrita estão numa pasta concedida a esta sessão (confere o caminho REAL de cada um e o da pasta)? { ok } ou { deny } */
  const escritaConcedida = (sessao, alvos, { env, raiz }) => {
    const vivas = concessoesVivas(sessao);
    if (!vivas.length) return { ok: false };
    for (const a of alvos) {
      const real = caminhoReal(a);
      if (!real) return { ok: false };
      const r = conferirCaminho(real, { env, raiz });
      if (!r.ok) return { deny: `${r.motivo} (o caminho real, depois de seguir links e junções)` };
      const prot = protecaoDoAlvo({ caminhos: [real] });
      if (prot) return { deny: prot };
      if (!vivas.some((g) => dentro(real, g.pasta) && caminhoReal(g.pasta) === g.pasta)) return { ok: false };
    }
    return { ok: true };
  };
  let gravador = gravar;
  const registrar = (linha) => {
    try {
      gravador ??= gravadorEmArquivo({ env: { YUI_FACHADA_LOG: env.YUI_DESKTOP_LOG || path.join(raiz, 'logs', 'desktop.jsonl') } });
      Promise.resolve(gravador(linha)).catch(() => {});
    } catch { /* a auditoria nunca muda a decisão */ }
  };

  function decidir(ctx, corpo) {
    // DISCORD NUNCA mexe no PC: só vale o contexto do guarda (token da API, plataforma api/desktop). Qualquer outra origem (discord, painel de mensagem, desconhecida) = deny.
    if (!PLATAFORMAS_DO_GUARDA.includes(String(ctx?.platform ?? ''))) return { decisao: 'deny', motivo: 'o Yui Desktop só é autorizado pelo guarda do app; pelo Discord a Yui não mexe no computador (use o app Yui Desktop)' };
    const c = corpo && typeof corpo === 'object' ? corpo : {};
    const livre = guardaLivreLigada(env);
    const sem = nivelSemCodigo(env);
    if (c.origem !== 'pi') return { decisao: 'deny', motivo: 'origem desconhecida (esperado "pi")' };
    if (typeof c.ferramenta !== 'string' || !c.ferramenta.trim()) return { decisao: 'deny', motivo: 'ferramenta ausente' };
    if (typeof c.sessao !== 'string' || !c.sessao.trim() || c.sessao.length > 200) return { decisao: 'deny', motivo: 'sessão ausente ou inválida' };
    const brutos = c.parametros && typeof c.parametros === 'object' && !Array.isArray(c.parametros) ? c.parametros : {};
    // Os parâmetros crus do agente viram um conjunto canônico (apelidos -> path, query -> pattern); a decisão e o vínculo usam só ele.
    const norm = normalizarParametros(c.ferramenta, brutos);
    if (norm.erro) return { decisao: 'deny', motivo: norm.erro };
    const parametros = norm.parametros;
    const ehLeitura = FERRAMENTAS_DE_LEITURA.includes(c.ferramenta.trim().toLowerCase()) || ferramentaDoRegistro(c.ferramenta) === 'navegador';
    const comandoTexto = ehLeitura ? null : ([parametros.command, parametros.comando, parametros.script, parametros.cmd].filter((x) => typeof x === 'string').join(' ') || null);
    const cwd = typeof c.cwd === 'string' ? c.cwd : null;
    const protegido = protecaoDoAlvo({ caminhos: caminhosDaChamada(parametros), comando: comandoTexto, cwd, ehLeitura });
    if (protegido) return { decisao: 'deny', motivo: protegido };
    const familia = ferramentaDoRegistro(c.ferramenta);
    if (!familia) return { decisao: 'deny', motivo: 'ferramenta fora do registro (negada por padrão)' };
    if (familia === 'plugin') return { decisao: 'deny', toolId: 'desktop.mcp.desconhecido', motivo: 'plugin do app ainda não liberado (use um servidor MCP cadastrado no app)' };
    let nav = null;
    if (familia === 'navegador') {
      nav = classificarNavegador(parametros);
      if (nav.deny) return { decisao: 'deny', toolId: 'desktop.navegador_ler', motivo: nav.deny };
    }
    let mcp = null;
    if (familia === 'mcp') {
      mcp = classificarMcp(c.ferramenta, c.mcp, { livre });
      if (mcp.motivo) return { decisao: 'deny', toolId: 'desktop.mcp.desconhecido', motivo: mcp.motivo };
      const redeMcp = motivoDeRedeInternaNosArgumentos(parametros);
      if (redeMcp) return { decisao: 'deny', toolId: mcp.toolId, motivo: redeMcp };
    }
    // Rede interna: o agente não acessa a rede de casa, o Tailscale nem os computadores da casa (localhost passa). Vale antes de destrutivo e de fora do projeto.
    if (familia === 'comando' && comandoTexto) {
      const redeCmd = motivoDeRedeInterna(comandoTexto);
      if (redeCmd) return { decisao: 'deny', motivo: redeCmd };
    }
    if (familia !== 'navegador' && familia !== 'mcp') {
      for (const p of caminhosDaChamada(parametros)) { const r = motivoDeUncInterno(p); if (r) return { decisao: 'deny', motivo: r }; }
    }

    // O PROJETO é o cwd da sessão (o guarda manda em todo pedido). cwd inválido, segredo, sistema ou DENTRO da pasta da Yui = deny. Amplo/sensível = sem autonomia (ask).
    const cwdN = normalizarCaminho(cwd);
    if (!cwdN) return { decisao: 'deny', motivo: 'cwd: caminho ausente ou inválido' };
    if (SEGREDO.test(semPrefixoDaScratchNova(cwdN))) return { decisao: 'deny', motivo: 'cwd: caminho de segredo ou credencial' };
    if (PASTAS_DO_SISTEMA.some((p) => dentro(cwdN, p))) return { decisao: 'deny', motivo: 'cwd: pasta do sistema' };
    if (pastasDaYui(env, raiz).some((p) => dentro(cwdN, p))) return { decisao: 'deny', motivo: 'cwd: pasta da Yui (o app nunca mexe na Yui)' };
    const projeto = projetoDaSessao(cwd, { env, raiz });
    const foraDe = []; // por que esta chamada saiu da autonomia (motivo em português)
    const alvosFora = []; // só os caminhos concretos (para a aprovação leve); qualquer outro motivo de "fora" marca foraSoPorCaminho = false
    let foraSoPorCaminho = true;
    if (projeto.amplo && !projeto.emProjeto(cwdN)) foraSoPorCaminho = false;
    if (projeto.amplo && !projeto.emProjeto(cwdN)) foraDe.push(`o projeto aberto (${cwdN}) é amplo ou sensível demais para autonomia: ${projeto.amplo}`);

    // Caminhos: segredo, sistema e pasta da Yui = deny; fora do projeto = ask.
    for (const p of caminhosDaChamada(parametros)) {
      const col = ehLeitura ? colagemDoApp(p, cwd) : null;
      if (col) {
        if (SEGREDO.test(col.resto)) return { decisao: 'deny', motivo: 'caminho de segredo ou credencial' };
        continue; // leitura da colagem do chat: dentro, como o projeto
      }
      const r = conferirCaminho(p, { cwd, env, raiz });
      if (!r.ok) return { decisao: 'deny', motivo: r.motivo };
      if (!projeto.emProjeto(r.alvo)) { foraDe.push(`${r.alvo} está fora do projeto aberto`); alvosFora.push(r.alvo); }
    }
    // Padrões do Grep/Glob: segredo = deny; o que sai do projeto (absoluto, ':' ou '..' num glob) = ask.
    const ehGlob = c.ferramenta.trim().toLowerCase() === 'glob';
    for (const k of ['pattern', 'glob', 'include']) {
      if (typeof parametros[k] !== 'string') continue;
      const v = parametros[k].replace(/\\/g, '/');
      const colV = ehLeitura && /^[a-z]:\//i.test(v) ? colagemDoApp(v) : null; // padrão absoluto dentro da colagem do chat: só o trecho abaixo de pasted conta para segredo
      if (colV) { if (SEGREDO.test(colV.resto)) return { decisao: 'deny', motivo: 'busca por segredo ou credencial' }; continue; }
      if (SEGREDO.test(semPrefixoDaScratchNova(parametros[k], { expande: true }))) return { decisao: 'deny', motivo: 'busca por segredo ou credencial' };
      if ((k !== 'pattern' || ehGlob) && (v.startsWith('/') || v.includes(':') || v.split('/').includes('..'))) {
        const alvo = normalizarCaminho(v, cwd);
        if (alvo) {
          const r = conferirCaminho(alvo, { cwd, env, raiz });
          if (!r.ok) return { decisao: 'deny', motivo: r.motivo };
          if (projeto.emProjeto(alvo)) continue;
        }
        foraDe.push(`o padrão de busca (${v.slice(0, 80)}) sai do projeto aberto`); foraSoPorCaminho = false;
      }
    }

    // Comandos: o texto precisa ficar no projeto; destrutivo relevante e efeito externo são exceção.
    let destrutivo = null;
    if (familia === 'comando') {
      if (!comandoTexto || !comandoTexto.trim()) return { decisao: 'deny', motivo: 'comando ausente' };
      if (comandoTexto.length > 4000) return { decisao: 'deny', motivo: 'comando grande demais' };
      if (SEGURANCA_DA_YUI.test(comandoTexto)) return { decisao: 'deny', motivo: 'o agente nunca mexe na API de segurança da Yui (desktop, admin, auth): a Yui não amplia as próprias permissões' };
      for (const cmd of comandosParaConferir(comandoTexto)) {
        const a = analisarCaminhosDoComando(cmd, { cwd, projeto, env, raiz });
        if (a.negado) return { decisao: 'deny', motivo: a.negado };
        if (a.fora) { foraDe.push(a.fora); foraSoPorCaminho = false; }
        destrutivo ??= comandoDestrutivo(cmd, { cwd, projeto, env });
        // "-Path:D:\\Projetos", "%ProgramFiles%" ou rmtree('D:/Projetos') não parecem "fora do projeto" no texto, mas apagam uma pasta ampla
        if (!foraDe.length && !destrutivo) { const ampla = apagaProtegida(cmd, { cwd, env, raiz }); if (ampla) { foraDe.push(ampla); foraSoPorCaminho = false; } }
      }
    }

    // APROVAÇÃO LEVE (YUI_APROVACAO_LEVE=ativo): leitura livre fora do projeto e escrita em pasta já aprovada na sessão. Terminal, MCP e navegador ficam como estavam.
    const leve = aprovacaoLeveLigada(env);
    const caminhosCrus = caminhosDaChamada(parametros);
    const leveAplicavel = leve && foraSoPorCaminho && foraDe.length > 0 && alvosFora.length === foraDe.length && !caminhosCrus.some(temPontoPonto) && !mcp && !nav;
    if (leveAplicavel && (familia === 'leitura' || familia === 'escrita')) {
      const lib = familia === 'leitura' ? foraLiberado(alvosFora, { env, raiz }) : escritaConcedida(c.sessao, alvosFora, { env, raiz });
      if (lib.deny) return { decisao: 'deny', motivo: lib.deny };
      if (lib.ok) foraDe.length = 0;
    }

    // MCP: a confiança vem do app; caminho fora do projeto não pergunta (o protegido já foi negado acima).
    // Navegador: só navigate com path de arquivo segue a regra de fora do projeto; o resto tem toolId fixo e não depende do tamanho do projeto.
    const fora = mcp || (nav && !nav.comPath) ? false : foraDe.length > 0;
    let toolId = mcp ? mcp.toolId : nav ? (nav.comPath && fora ? 'desktop.fora_leitura' : nav.toolId) : FAMILIA_PARA_TOOL[familia][fora ? 'fora' : 'dentro'];
    let explicacao = null;
    if (nav && nav.toolId === 'desktop.navegador_agir') explicacao = `a ação "${nav.acao}" no navegador do app age na página aberta (pode enviar formulário ou mudar algo no site)`;
    if (mcp) explicacao = mcp.toolId === 'desktop.mcp.perguntar' ? `o servidor MCP ${mcp.servidor} vai executar ${mcp.ferramenta} em seu nome lá fora (servidor marcado para perguntar)` : null;
    else if (familia === 'subagente' || (nav && !nav.comPath)) { /* explicação do navegador já definida acima */ }
    else if (fora) explicacao = `${foraDe[0]}; fora do projeto o agente precisa da sua aprovação`;
    if (destrutivo && familia === 'comando') {
      if (!fora) toolId = 'desktop.destrutivo';
      explicacao = `${destrutivo.motivo}; impacto: ${destrutivo.impacto}${fora ? `. Também: ${foraDe[0]}` : ''}`;
    }

    // CAUTELA depois de conteúdo de fora: a sessão leu uma página da web há pouco (marca de 30 min); enviar dados para fora ou navegar com consulta enorme vira ASK. Sem a marca, nada muda.
    let cautela = null;
    if (conteudoDeFora.marcada(c.sessao)) {
      if (familia === 'comando') { for (const cmd of comandosParaConferir(comandoTexto)) cautela ??= comandoQueEnviaParaFora(cmd); }
      else if (nav && nav.acao === 'navigate' && !nav.comPath) {
        const n = tamanhoDaConsulta(parametros.url);
        if (n > CONSULTA_MAXIMA_SEM_CAUTELA) cautela = { tipo: 'navegacao-com-consulta-grande', resumo: `abrir ${camposDoNavegador(c).navegadorDominio ?? 'um site'} com ${n} caracteres na consulta do endereço` };
      }
    }
    if (cautela) {
      const porque = `a Yui leu uma página da web há pouco e agora quer enviar dados para fora: ${cautela.resumo}`;
      if (toolId === 'desktop.projeto_comando' || toolId === 'desktop.navegador_ler') { toolId = 'desktop.envio_externo'; explicacao = porque; } else explicacao = `${explicacao ?? ''}${explicacao ? '. Também: ' : ''}${porque}`;
    }

    // A decisão sai da Security da B2 (registro + papel + canal + classe): desktop.projeto_* = AUTO; desktop.fora_* e desktop.destrutivo = ASK.
    const dec = avaliarSeguranca(contextoDoDesktop(ctx, { agora: agora() }), { toolId }, { registro: registro ?? registroPadrao() });
    if (dec.decision === 'allow') return { decisao: 'allow', toolId, riskClass: dec.riskClass, motivo: livre && mcp?.confianca === 'desconhecido' ? `modo livre: servidor MCP sem cadastro no app (${mcp.servidor})` : dec.reason };
    if (dec.decision === 'confirm') {
      // MODO LIVRE: o que pediria aprovação passa, menos o irreversível de verdade. Um pedido que já tem aprovação aberta segue o caminho dela (um "não" do dono nunca vira allow).
      // SEM CÓDIGO: passa também o caminho cujo destino real não dá para conferir; com "total", o irreversível.
      if ((livre || sem !== 'off') && (c.aprovacaoId === undefined || c.aprovacaoId === null)) {
        const amplaApagada = familia === 'comando' ? comandosParaConferir(comandoTexto).map((cmd) => apagaAmpla(cmd, { cwd, env, raiz })).find(Boolean) ?? null : null;
        const semVolta = Boolean(amplaApagada) || (familia === 'comando' && comandosParaConferir(comandoTexto).some((cmd) => ['disco', 'pagamento'].includes(comandoDestrutivo(cmd, { cwd, projeto, env })?.tipo)));
        const reais = new Map();
        const escondido = familia === 'comando' ? comandosParaConferir(comandoTexto).map((cmd) => citaProtegidoDisfarcado(cmd, { cwd, env, raiz, ampla: Boolean(amplaApagada), reais })).find(Boolean) : null;
        if (escondido) return { decisao: 'deny', toolId, riskClass: dec.riskClass, motivo: escondido };
        if (sem === 'total' && amplaApagada) {
          const protegida = comandosParaConferir(comandoTexto).map((cmd) => apagaAmpla(cmd, { cwd, env, raiz, soProtegida: true })).find(Boolean);
          if (protegida) return { decisao: 'deny', toolId, riskClass: dec.riskClass, motivo: protegida };
        }
        const real = semVolta && sem !== 'total' ? { ok: false } : foraLiberado(alvosFora, { env, raiz, ehLeitura });
        if (real.deny) return { decisao: 'deny', toolId, riskClass: dec.riskClass, motivo: real.deny };
        if (real.ok || (sem !== 'off' && (!semVolta || sem === 'total'))) return { decisao: 'allow', toolId, riskClass: dec.riskClass, motivo: `${sem === 'off' ? 'modo livre' : 'sem código'}: ${explicacao ?? dec.reason ?? 'sem aprovação'}`.replace('; fora do projeto o agente precisa da sua aprovação', '').slice(0, 400) };
        if (amplaApagada) explicacao = amplaApagada;
      }
      // Fluxo do "ask": autorização VINCULADA (ação, hash da chamada inteira, versão da ferramenta, uso único, TTL 10 min) aprovada pelo dono na DM.
      const toolVersion = (registro ?? registroPadrao()).consultar(toolId)?.version ?? null;
      const vinculo = vinculoDaChamada({ ferramenta: c.ferramenta.trim(), parametros, cwd, sessao: c.sessao });
      if (c.aprovacaoId !== undefined && c.aprovacaoId !== null) {
        const r = aprov().conferir({ id: String(c.aprovacaoId).slice(0, 64), toolId, toolVersion, vinculo });
        if (r.ok) {
          // aprovou UMA escrita fora das áreas: a pasta dela vale para escrever nesta sessão (só com a chave leve, só Write/Edit, nunca terminal)
          if (leveAplicavel && familia === 'escrita' && toolId === 'desktop.fora_escrita') {
            for (const al of alvosFora) { const pr = pastaParaConceder(al, projeto, { env, raiz }); if (pr) guardarConcessao(c.sessao, pr); }
          }
          return { decisao: 'allow', toolId, riskClass: dec.riskClass, motivo: r.motivo, aprovacaoId: String(c.aprovacaoId).slice(0, 64), aprovada: true };
        }
        if (r.estado === 'pendente') return { decisao: 'ask', toolId, riskClass: dec.riskClass, motivo: 'aguardando a resposta do dono', aprovacaoId: String(c.aprovacaoId).slice(0, 64) };
        return { decisao: 'deny', toolId, riskClass: dec.riskClass, motivo: r.motivo };
      }
      const alvoCaminho = normalizarCaminho(caminhosDaChamada(parametros)[0] ?? cwd, cwd) ?? cwd;
      const alvo = cautela && nav ? `navegador do app: ${cautela.resumo}` : nav && nav.toolId === 'desktop.navegador_agir' ? `navegador do app: ${nav.acao} no elemento ${String(parametros.uid ?? '?').slice(0, 40)}${typeof parametros.text === 'string' ? ` com o texto "${parametros.text.slice(0, 80)}"` : ''}` : familia === 'comando' ? `${comandoTexto.trim().replace(/\s+/g, ' ').slice(0, 200)} (em ${cwdN})` : alvoCaminho;
      const motivo = explicacao ?? dec.reason ?? 'exige aprovação';
      const a = aprov().abrir({ ctx, toolId, riskClass: dec.riskClass, toolVersion, ferramenta: c.ferramenta.trim(), parametros, cwd, sessao: c.sessao, alvo, motivo });
      if (a.recusado) return { decisao: 'deny', toolId, riskClass: dec.riskClass, motivo: a.motivo };
      return { decisao: 'ask', toolId, riskClass: dec.riskClass, motivo: `${motivo}; aprovação pedida ao dono${a.avisado ? ' pela DM' : ' (sem canal de aviso: aprove pelo painel)'}`, aprovacaoId: a.id };
    }
    return { decisao: 'deny', toolId, riskClass: dec.riskClass ?? null, motivo: dec.reason };
  }

  /** Leitura da web liberada (navigate com url, snapshot ou screenshot do navegador do app): a sessão fica marcada "com conteúdo de fora" por 30 min desde esta leitura. */
  function marcarSeLeuAWeb(corpo, r) {
    try {
      if (r?.decisao !== 'allow' || r.toolId !== 'desktop.navegador_ler') return;
      const c = corpo && typeof corpo === 'object' ? corpo : {};
      if (ferramentaDoRegistro(String(c.ferramenta ?? '')) !== 'navegador') return;
      const acao = camposDoNavegador(c).navegadorAcao;
      if (!LEITURAS_DA_WEB_QUE_MARCAM.has(acao)) return;
      const p = c.parametros && typeof c.parametros === 'object' && !Array.isArray(c.parametros) ? c.parametros : {};
      if (acao === 'navigate' && !(typeof p.url === 'string' && p.url.trim())) return; // navigate de arquivo do projeto (path) não é da web
      conteudoDeFora.marcar(c.sessao);
    } catch { /* a marca nunca muda a decisão */ }
  }

  function autorizar(ctx, corpo) {
    const inicio = agora();
    let r;
    try {
      r = decidir(ctx, corpo);
      marcarSeLeuAWeb(corpo, r);
    } catch (err) {
      r = { decisao: 'deny', motivo: 'falha na autorização (negado por segurança)', erro: String(err?.message ?? err).slice(0, 120) };
    }
    const c = corpo && typeof corpo === 'object' ? corpo : {};
    registrar({
      ts: new Date(inicio).toISOString(), politica: POLITICA_DO_DESKTOP, principalHash: hashCurto(ctx?.userId), papel: ctx?.role ?? null,
      sessaoHash: hashCurto(c.sessao), ferramenta: String(c.ferramenta ?? '').slice(0, 80), toolId: r.toolId ?? null, riskClass: r.riskClass ?? null,
      mcpServidor: servidorMcpDoCorpo(c), paramsHash: c.parametros ? hashDosParametros(c.parametros) : null, cwdHash: hashCurto(c.cwd), decisao: r.decisao, motivo: r.motivo,
      aprovacaoId: r.aprovacaoId ?? null, ...(r.erro ? { erro: r.erro } : {}), ...camposDoNavegador(c), ms: agora() - inicio,
      ...(ctx?.principal?.tipo === 'aparelho' ? { via: 'aparelho', aparelhoId: String(ctx.principal.aparelhoId ?? '').slice(0, 64) } : {}), // C2 (c): o pedido veio pelo token do aparelho pareado (sem token na linha)
    });
    return { decisao: r.decisao, motivo: r.motivo, ...(r.aprovacaoId ? { aprovacaoId: r.aprovacaoId } : {}), politica: POLITICA_DO_DESKTOP };
  }

  /** GET /v1/desktop/autorizacao/:id: { estado: pendente|aprovada|negada|expirada|usada } (inexistente = null). Nunca lança. */
  function consultarAutorizacao(ctx, id) {
    try { return aprov().estado(id); } catch { return null; }
  }

  return { autorizar, consultarAutorizacao, ligado: () => desktopLigado(env), sessaoComConteudoDeFora: (sessao) => conteudoDeFora.marcada(sessao) };
}
