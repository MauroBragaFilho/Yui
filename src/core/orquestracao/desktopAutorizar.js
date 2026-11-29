// YUI DESKTOP (prova de conceito): a AUTORIZAÇÃO CENTRAL das ferramentas do PI-Desktop. O PI propõe, a Yui decide (condição 1 da Liz, rodada 5).
// POST /v1/desktop/autorizar recebe { sessao, ferramenta, parametros, cwd, origem: 'pi' } e devolve { decisao: allow|ask|deny, motivo, aprovacaoId? }.
// Nada é executado aqui: a decisão sai da Security da B2 (fachada.avaliarSeguranca: registro + papel + canal + classe) somada às travas do Desktop:
//   - projetos permitidos (YUI_DESKTOP_PROJETOS, separados por ';'; vazio = nada); caminho fora deles, segredos, .env, pastas do sistema e a pasta da Yui -> deny;
//   - bash: só a lista curta de inspeção (git status/diff/log/branch, ls, dir, pwd) passa, como desktop.bash_inspecao (classe 1); todo o resto -> deny;
//   - qualquer erro -> deny (falha fechada).
// Chave YUI_DESKTOP: off (PADRÃO; a rota responde 404) | ativo. Auditoria em logs/desktop.jsonl (YUI_DESKTOP_LOG troca o caminho), sem conteúdo: hashes.
import crypto from 'node:crypto';
import path from 'node:path';
import { avaliarSeguranca, gravadorEmArquivo, hashCurto, hashDosParametros } from './fachada.js';
import { registroPadrao } from '../runtime/registro.js';
import { aprovacoesDoDesktop, vinculoDaChamada } from './desktopAprovacao.js';

export const POLITICA_DO_DESKTOP = 'desktop-poc-v1';

export function desktopLigado(env = process.env) {
  return String(env.YUI_DESKTOP ?? 'off').trim().toLowerCase() === 'ativo';
}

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

const dentro = (alvo, pasta) => alvo === pasta || alvo.startsWith(`${pasta}/`);

const PASTAS_DO_SISTEMA = ['c:/windows', 'c:/program files', 'c:/program files (x86)', 'c:/programdata', 'c:/$recycle.bin', 'c:/system volume information', '/etc', '/usr', '/bin', '/sbin', '/var', '/root'];
// Segredos e credenciais: .env (e variantes), chaves, cofres, pastas de credenciais. Vale para qualquer parte do caminho.
const SEGREDO = /(^|\/)(\.env(\.[^/]*)?|\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker|id_rsa[^/]*|id_ed25519[^/]*|[^/]*\.(pem|key|pfx|p12|kdbx)|credentials?(\.[^/]*)?|secrets?(\.[^/]*)?|tokens?\.json|[^/]*cofre[^/]*|notebook_yui[^/]*|appdata)(\/|$)/i;

/** Pastas da Yui que o PI nunca toca (a raiz do servidor e as extras de YUI_DESKTOP_BLOQUEADOS). */
export function pastasDaYui(env = process.env, raiz = process.cwd()) {
  return [raiz, ...String(env.YUI_DESKTOP_BLOQUEADOS ?? '').split(';')].map((p) => normalizarCaminho(p)).filter(Boolean);
}

/** Confere um caminho: { ok, motivo }. */
export function conferirCaminho(caminho, { cwd, env = process.env, raiz = process.cwd() } = {}) {
  const alvo = normalizarCaminho(caminho, cwd);
  if (!alvo) return { ok: false, motivo: 'caminho ausente ou inválido' };
  if (SEGREDO.test(alvo)) return { ok: false, motivo: 'caminho de segredo ou credencial' };
  if (PASTAS_DO_SISTEMA.some((p) => dentro(alvo, p))) return { ok: false, motivo: 'pasta do sistema' };
  if (pastasDaYui(env, raiz).some((p) => dentro(alvo, p) || dentro(p, alvo))) return { ok: false, motivo: 'pasta da Yui (o PI nunca mexe na Yui)' };
  const projetos = projetosPermitidos(env);
  if (!projetos.length) return { ok: false, motivo: 'nenhum projeto permitido (YUI_DESKTOP_PROJETOS vazio)' };
  if (!projetos.some((p) => dentro(alvo, p))) return { ok: false, motivo: 'fora dos projetos permitidos' };
  return { ok: true, motivo: null, alvo };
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

/** O nome da ferramenta do PI -> a ferramenta do registro (desktop.*). Desconhecida = null (deny). */
export function ferramentaDoRegistro(nome, parametros = {}) {
  const n = String(nome ?? '').trim();
  const l = n.toLowerCase();
  // Só o nome real da ferramenta do PI conta: nomes 'desktop.*' vindos do cliente caem em null (deny), não escolhem a própria classe.
  if (['read', 'glob', 'grep', 'ls', 'list', 'notebookread'].includes(l)) return 'desktop.read';
  if (l === 'write') return 'desktop.write';
  if (['edit', 'multiedit', 'notebookedit'].includes(l)) return 'desktop.edit';
  if (l === 'bash') return bashDeInspecao(parametros?.command ?? parametros?.comando) ? 'desktop.bash_inspecao' : 'desktop.bash';
  if (l.startsWith('mcp_') || l.startsWith('mcp__') || l.startsWith('plugin_')) return 'desktop.mcp';
  if (/^task(wait|list|stop|output)?$/.test(l) || l === 'agent' || l === 'subagent') return 'desktop.subagente';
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

/** O alvo toca algo protegido? Devolve o motivo ou null. `ehLeitura`: só a lista de segredos do app vale. */
export function protecaoDoAlvo({ caminhos = [], comando = null, cwd = null, ehLeitura = false } = {}) {
  const textos = [];
  for (const c of caminhos) {
    textos.push(textoParaProtecao(c));
    const r = normalizarCaminho(textoParaProtecao(c), cwd ? textoParaProtecao(cwd) : null);
    if (r) textos.push(r);
  }
  if (comando) textos.push(textoParaProtecao(comando));
  if (cwd) textos.push(textoParaProtecao(cwd));
  for (const t of textos) {
    if (ehLeitura) { if (LEITURA_PROIBIDA.test(t)) return 'segredo do Yui Desktop (token, aparelho ou configuração): leitura negada'; continue; }
    for (const [re, nome] of PROTEGIDOS) if (re.test(t)) return `caminho protegido: ${nome}; o agente nunca altera isso, nem com aprovação`;
    if (LEITURA_PROIBIDA.test(t)) return 'segredo do Yui Desktop: o agente nunca altera isso, nem com aprovação';
  }
  return null;
}
const FERRAMENTAS_DE_LEITURA = ['read', 'glob', 'grep', 'ls', 'list', 'notebookread'];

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

/**
 * Cria o autorizador. Tudo injetável (os testes usam dublês). `autorizar(ctx, corpo)` nunca lança: erro vira deny.
 */
export function criarAutorizadorDesktop({ env = process.env, registro = null, raiz = process.cwd(), gravar = null, agora = () => Date.now(), aprovacoes = null } = {}) {
  const aprov = () => aprovacoes ?? aprovacoesDoDesktop();
  let gravador = gravar;
  const registrar = (linha) => {
    try {
      gravador ??= gravadorEmArquivo({ env: { YUI_FACHADA_LOG: env.YUI_DESKTOP_LOG || path.join(raiz, 'logs', 'desktop.jsonl') } });
      Promise.resolve(gravador(linha)).catch(() => {});
    } catch { /* a auditoria nunca muda a decisão */ }
  };

  function decidir(ctx, corpo) {
    const c = corpo && typeof corpo === 'object' ? corpo : {};
    if (c.origem !== 'pi') return { decisao: 'deny', motivo: 'origem desconhecida (esperado "pi")' };
    if (typeof c.ferramenta !== 'string' || !c.ferramenta.trim()) return { decisao: 'deny', motivo: 'ferramenta ausente' };
    if (typeof c.sessao !== 'string' || !c.sessao.trim() || c.sessao.length > 200) return { decisao: 'deny', motivo: 'sessão ausente ou inválida' };
    const brutos = c.parametros && typeof c.parametros === 'object' && !Array.isArray(c.parametros) ? c.parametros : {};
    // Os parâmetros crus do agente viram um conjunto canônico (apelidos -> path, query -> pattern); a decisão e o vínculo usam só ele.
    const norm = normalizarParametros(c.ferramenta, brutos);
    if (norm.erro) return { decisao: 'deny', motivo: norm.erro };
    const parametros = norm.parametros;
    const ehLeitura = FERRAMENTAS_DE_LEITURA.includes(c.ferramenta.trim().toLowerCase());
    const comandoTexto = ehLeitura ? null : ([parametros.command, parametros.comando, parametros.script, parametros.cmd].filter((x) => typeof x === 'string').join(' ') || null);
    const protegido = protecaoDoAlvo({ caminhos: caminhosDaChamada(parametros), comando: comandoTexto, cwd: typeof c.cwd === 'string' ? c.cwd : null, ehLeitura });
    if (protegido) return { decisao: 'deny', motivo: protegido };
    const toolId = ferramentaDoRegistro(c.ferramenta, parametros);
    if (!toolId) return { decisao: 'deny', motivo: 'ferramenta fora do registro (negada por padrão)' };
    if (toolId === 'desktop.bash') return { decisao: 'deny', toolId, motivo: 'terminal começa negado: só comandos de inspeção (git status, git diff, ls, dir) passam' };

    // Caminhos: o cwd sempre precisa ser um projeto permitido; cada caminho citado também.
    const cwd = typeof c.cwd === 'string' ? c.cwd : null;
    const cw = conferirCaminho(cwd, { env, raiz });
    if (!cw.ok) return { decisao: 'deny', toolId, motivo: `cwd: ${cw.motivo}` };
    for (const p of caminhosDaChamada(parametros)) {
      const r = conferirCaminho(p, { cwd, env, raiz });
      if (!r.ok) return { decisao: 'deny', toolId, motivo: r.motivo };
    }
    // Padrões do Grep/Glob podem citar segredos sem ser caminho.
    // E não podem sair do projeto (glob/include e o pattern do Glob são caminhos): nada de caminho absoluto, ':' nem '..'.
    const ehGlob = c.ferramenta.trim().toLowerCase() === 'glob';
    for (const k of ['pattern', 'glob', 'include']) {
      if (typeof parametros[k] !== 'string') continue;
      const v = parametros[k].replace(/\\/g, '/');
      if (SEGREDO.test(v)) return { decisao: 'deny', toolId, motivo: 'busca por segredo ou credencial' };
      if ((k !== 'pattern' || ehGlob) && (v.startsWith('/') || v.includes(':') || v.split('/').includes('..'))) return { decisao: 'deny', toolId, motivo: 'padrão de busca fora do projeto' };
    }

    const dec = avaliarSeguranca(contextoDoDesktop(ctx, { agora: agora() }), { toolId }, { registro: registro ?? registroPadrao() });
    if (dec.decision === 'allow') return { decisao: 'allow', toolId, riskClass: dec.riskClass, motivo: dec.reason };
    if (dec.decision === 'confirm') {
      // Fluxo do "ask": autorização VINCULADA (ação, hash da chamada inteira, versão da ferramenta, uso único, TTL 10 min) aprovada pelo dono na DM.
      const toolVersion = (registro ?? registroPadrao()).consultar(toolId)?.version ?? null;
      const vinculo = vinculoDaChamada({ ferramenta: c.ferramenta.trim(), parametros, cwd, sessao: c.sessao });
      if (c.aprovacaoId !== undefined && c.aprovacaoId !== null) {
        const r = aprov().conferir({ id: String(c.aprovacaoId).slice(0, 64), toolId, toolVersion, vinculo });
        if (r.ok) return { decisao: 'allow', toolId, riskClass: dec.riskClass, motivo: r.motivo, aprovacaoId: String(c.aprovacaoId).slice(0, 64), aprovada: true };
        if (r.estado === 'pendente') return { decisao: 'ask', toolId, riskClass: dec.riskClass, motivo: 'aguardando a resposta do dono', aprovacaoId: String(c.aprovacaoId).slice(0, 64) };
        return { decisao: 'deny', toolId, riskClass: dec.riskClass, motivo: r.motivo };
      }
      const alvo = normalizarCaminho(caminhosDaChamada(parametros)[0] ?? cwd, cwd) ?? cwd;
      const a = aprov().abrir({ ctx, toolId, riskClass: dec.riskClass, toolVersion, ferramenta: c.ferramenta.trim(), parametros, cwd, sessao: c.sessao, alvo });
      return { decisao: 'ask', toolId, riskClass: dec.riskClass, motivo: `${dec.reason ?? 'exige aprovação'}; aprovação pedida ao dono${a.avisado ? ' pela DM' : ' (sem canal de aviso: aprove pelo painel)'}`, aprovacaoId: a.id };
    }
    return { decisao: 'deny', toolId, riskClass: dec.riskClass ?? null, motivo: dec.reason };
  }

  function autorizar(ctx, corpo) {
    const inicio = agora();
    let r;
    try {
      r = decidir(ctx, corpo);
    } catch (err) {
      r = { decisao: 'deny', motivo: 'falha na autorização (negado por segurança)', erro: String(err?.message ?? err).slice(0, 120) };
    }
    const c = corpo && typeof corpo === 'object' ? corpo : {};
    registrar({
      ts: new Date(inicio).toISOString(), politica: POLITICA_DO_DESKTOP, principalHash: hashCurto(ctx?.userId), papel: ctx?.role ?? null,
      sessaoHash: hashCurto(c.sessao), ferramenta: String(c.ferramenta ?? '').slice(0, 80), toolId: r.toolId ?? null, riskClass: r.riskClass ?? null,
      paramsHash: c.parametros ? hashDosParametros(c.parametros) : null, cwdHash: hashCurto(c.cwd), decisao: r.decisao, motivo: r.motivo,
      aprovacaoId: r.aprovacaoId ?? null, ...(r.erro ? { erro: r.erro } : {}), ms: agora() - inicio,
    });
    return { decisao: r.decisao, motivo: r.motivo, ...(r.aprovacaoId ? { aprovacaoId: r.aprovacaoId } : {}), politica: POLITICA_DO_DESKTOP };
  }

  /** GET /v1/desktop/autorizacao/:id: { estado: pendente|aprovada|negada|expirada|usada } (inexistente = null). Nunca lança. */
  function consultarAutorizacao(ctx, id) {
    try { return aprov().estado(id); } catch { return null; }
  }

  return { autorizar, consultarAutorizacao, ligado: () => desktopLigado(env) };
}
