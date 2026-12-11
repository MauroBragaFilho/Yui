import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { safeEnv } from '../dev/terminal.js';
import { registerToolPolicy, clearToolPolicies, ROLES, TOOL_ACCESS } from '../permissions.js';
import { readBdsConfig, runLibraryAction, FOLDER_ALIASES } from '../../services/bdsLibrary.js';
import { FERRAMENTA_DE_IMAGEM, PEDIDO_MAX, PRAZO_DA_IMAGEM_MS, imagensDoApp } from '../imagemDoApp.js';

/**
 * Registro de ferramentas do Agent.
 *
 * Cada ferramenta declara: nome, descrição (o LLM vê), parâmetros tipados
 * (validados no backend), política de acesso (papel mínimo, só canal privado,
 * confirmação) e `run(args, ctx)`.
 *
 * Princípios:
 *  - Nada de shell livre. Ferramentas do PC trabalham com ALLOWLISTS definidas
 *    pelo dono no .env (projetos, apps, pastas).
 *  - O LLM só escolhe o NOME e os ARGUMENTOS; caminhos e executáveis reais
 *    vêm das allowlists, nunca do texto do usuário/LLM.
 *  - Ferramentas do PC só existem se YUI_TOOLS_PC_ENABLED=true (ligue apenas
 *    na máquina onde o Core roda como assistente pessoal).
 */

const tools = new Map();

export function registerTool(def) {
  const required = ['name', 'description', 'run'];
  for (const k of required) if (!def[k]) throw new Error(`Ferramenta inválida: falta "${k}"`);
  // `access` ausente = "write" (bloqueado no modo somente leitura). Ver permissions.js.
  const tool = { params: {}, minRole: ROLES.OWNER, confirm: false, access: TOOL_ACCESS.WRITE, ...def };
  tools.set(tool.name, tool);
  registerToolPolicy(tool.name, { minRole: tool.minRole, privateOnly: tool.privateOnly, confirm: tool.confirm, access: tool.access });
  return tool;
}

export function getTool(name) {
  return tools.get(name) || null;
}

export function listTools() {
  return [...tools.values()];
}

export function clearTools() {
  tools.clear();
  clearToolPolicies();
}

/** Valida e normaliza os argumentos contra o esquema da ferramenta. */
export function validateArgs(tool, rawArgs) {
  const args = {};
  const src = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  for (const key of Object.keys(src)) {
    if (!(key in tool.params) && !tool.lenient) throw new Error(`argumento desconhecido: ${key}`);
  }
  for (const [key, spec] of Object.entries(tool.params)) {
    let v = src[key];
    if (v === undefined || v === null || v === '') {
      if (spec.required) throw new Error(`argumento obrigatório ausente: ${key}`);
      continue;
    }
    if (spec.type === 'number') {
      v = Number(v);
      if (!Number.isFinite(v)) throw new Error(`${key} deve ser número`);
    } else {
      v = String(v).trim();
      if (!v) { // só espaços = vazio
        if (spec.required) throw new Error(`argumento obrigatório ausente: ${key}`);
        continue;
      }
      if (v.length > (spec.max || 200)) throw new Error(`${key} muito longo`);
    }
    if (spec.enum && !spec.enum.includes(v) && spec.enum.includes(v.toLowerCase())) v = v.toLowerCase();
    if (spec.enum && !spec.enum.includes(v)) throw new Error(`${key} deve ser um de: ${spec.enum.join(', ')}`);
    args[key] = v;
  }
  return args;
}

/** Descrição das ferramentas para o prompt do LLM. */
export function describeTools(names) {
  return names.map((n) => {
    const t = tools.get(n);
    const params = Object.entries(t.params)
      .map(([k, s]) => `${k}${s.required ? '*' : ''}:${s.enum ? s.enum.join('|') : s.type || 'string'}`)
      .join(', ');
    return `- ${t.name}(${params}) — ${t.description}`;
  }).join('\n');
}

// ───────────────────────── Allowlists do .env ─────────────────────────

/** "BDS=C:\\Dev\\BDS|LAC=D:\\LAC" -> Map(chave minúscula -> caminho) */
export function parseAllowlist(raw) {
  const map = new Map();
  for (const item of String(raw || '').split('|')) {
    const i = item.indexOf('=');
    if (i <= 0) continue;
    const key = item.slice(0, i).trim().toLowerCase();
    const value = item.slice(i + 1).trim();
    if (key && value) map.set(key, value);
  }
  return map;
}

function parseRoots(raw) {
  return String(raw || '').split('|').map((s) => s.trim()).filter(Boolean).map((p) => path.resolve(p));
}

/** Abre sem shell, desanexado, com argumentos fixos. */
function launch(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function walk(root, needle, { maxDepth = 5, maxEntries = 8000, maxResults = 20 } = {}) {
  const results = [];
  let visited = 0;
  const stack = [[root, 0]];
  while (stack.length && results.length < maxResults && visited < maxEntries) {
    const [dir, depth] = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      visited++;
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const full = path.join(dir, e.name);
      if (e.name.toLowerCase().includes(needle)) results.push(full);
      if (e.isDirectory() && !e.isSymbolicLink() && depth < maxDepth) stack.push([full, depth + 1]);
      if (results.length >= maxResults) break;
    }
  }
  return results;
}

// ───────────────────────── Informações do sistema ─────────────────────────

const SYSTEM_SECTIONS = ['all', 'cpu', 'memory', 'disk', 'uptime'];

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    for (const v of Object.values(c.times)) total += v;
    idle += c.times.idle;
  }
  return { idle, total };
}

/** Uso de CPU medido durante ~300 ms (os.loadavg não funciona no Windows). */
async function cpuUsagePercent() {
  const a = cpuTimes();
  await new Promise((r) => setTimeout(r, 300));
  const b = cpuTimes();
  const total = b.total - a.total;
  return total > 0 ? Math.round((1 - (b.idle - a.idle) / total) * 100) : 0;
}

function diskLines() {
  const roots = new Set([path.parse(process.cwd()).root]);
  for (const r of parseRoots(process.env.YUI_FILE_ROOTS)) roots.add(path.parse(r).root);
  const gb = (b) => (b / 1024 ** 3).toFixed(0);
  const lines = [];
  for (const root of roots) {
    try {
      const s = fs.statfsSync(root);
      const total = s.blocks * s.bsize;
      const free = s.bavail * s.bsize;
      lines.push(`Disco ${root}: ${gb(total - free)} GB usados de ${gb(total)} GB (${gb(free)} GB livres)`);
    } catch { /* unidade indisponível */ }
  }
  return lines;
}

export async function systemInfo(section = 'all') {
  const gb = (b) => (b / 1024 ** 3).toFixed(1);
  const want = (s) => section === 'all' || section === s;
  const lines = [];
  if (section === 'all') lines.push(`SO: ${os.type()} ${os.release()} (${os.arch()}) — ${os.hostname()}`);
  if (want('cpu')) lines.push(`CPU: ${os.cpus()[0]?.model?.trim() || 'desconhecida'} x${os.cpus().length}, uso agora: ${await cpuUsagePercent()}%`);
  if (want('memory')) {
    const used = os.totalmem() - os.freemem();
    lines.push(`RAM: ${gb(used)} GB usados de ${gb(os.totalmem())} GB (${Math.round((used / os.totalmem()) * 100)}%)`);
  }
  if (want('disk')) lines.push(...diskLines());
  if (want('uptime')) lines.push(`Ligado há: ${(os.uptime() / 3600).toFixed(1)} h`);
  return lines.join('\n');
}

// ───────────────────────── Comandos cadastrados ─────────────────────────

/** "git -C D:/x status -s" -> ["git","-C","D:/x","status","-s"] (aspas duplas agrupam; sem shell). */
export function splitCommand(line) {
  return (String(line).match(/"[^"]*"|\S+/g) || []).map((p) => (p.startsWith('"') && p.endsWith('"') && p.length >= 2 ? p.slice(1, -1) : p));
}

/** Roda executável + argumentos FIXOS do .env, sem shell, com tempo limite e saída curta. */
function runAllowed(exe, args) {
  return new Promise((resolve, reject) => {
    if (!exe) return reject(new Error('comando vazio'));
    const child = spawn(exe, args, { shell: false, windowsHide: true, env: safeEnv(process.env), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const add = (b) => { if (out.length < 4000) out += b.toString(); };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    const timer = setTimeout(() => { child.kill(); }, 25_000);
    child.once('error', (e) => { clearTimeout(timer); reject(new Error(e.code === 'ENOENT' ? `executável não encontrado: ${exe}` : e.message)); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      const text = out.trim().slice(0, 3500) || '(sem saída)';
      resolve(signal ? `Encerrado por tempo limite.\n${text}` : `Código de saída ${code}.\n${text}`);
    });
  });
}

// ───────────────────────── Biblioteca (BDS Server), somente leitura ─────────────────────────

/** Ferramentas da biblioteca de arquivos: só existem se YUI_BDS_URL estiver no .env. Todas OWNER + leitura (GET na API do BDS Server). */
export function registerBdsTools() {
  const cfg = readBdsConfig();
  if (!cfg.enabled) return [];
  const folders = [...new Set(Object.keys(FOLDER_ALIASES))];
  const base = { minRole: ROLES.OWNER, access: TOOL_ACCESS.READ };
  registerTool({
    ...base,
    name: 'bds.buscar',
    description: 'Procura arquivos e pastas pelo nome na biblioteca (servidor de arquivos: filmes, séries, importações do BDS). Somente leitura.',
    params: { query: { type: 'string', required: true, max: 80 } },
    async run({ query }) {
      if (/[\/]/.test(query) || query.includes('..')) throw new Error('a busca é só por nome, sem caminhos');
      return runLibraryAction('search', { query });
    },
  });
  registerTool({
    ...base,
    name: 'bds.listar',
    description: `Lista o conteúdo de uma pasta da biblioteca. Pastas: ${folders.join(', ')}. Somente leitura.`,
    params: { pasta: { type: 'string', required: true, max: 20, enum: folders } },
    async run({ pasta }) { return runLibraryAction('list', { folder: pasta }); },
  });
  registerTool({
    ...base,
    name: 'bds.recentes',
    description: 'Mostra os últimos arquivos que chegaram na biblioteca. Somente leitura.',
    params: {},
    lenient: true,
    async run() { return runLibraryAction('recent'); },
  });
  registerTool({
    ...base,
    name: 'bds.status',
    description: 'Mostra se o servidor de arquivos está no ar e quanto espaço ainda tem. Somente leitura.',
    params: {},
    lenient: true,
    async run() { return runLibraryAction('status'); },
  });
  return ['bds.buscar', 'bds.listar', 'bds.recentes', 'bds.status'];
}

// ───────────────────────── Imagem no Chat do app ─────────────────────────

/**
 * Lacunas do painel, item 11: gerar imagem pelo chat do app (o mesmo que o generate_image faz no Discord). Registrada pelo startApi (server.js), mas só APARECE
 * (`disponivel`) com YUI_APP_IMAGEM=true, o gerador registrado por quem subiu a API e a generate_image ligada no padrão global; ver src/core/imagemDoApp.js.
 * Papel mínimo MEMBER (a matriz libera chat.generate_image para todos, com o limite por hora; o dono não tem limite). Acesso "read": gerar uma imagem
 * não mexe no computador (o arquivo temporário é apagado na hora), então vale também no modo somente leitura, como no Discord.
 */
export function registerImageTool() {
  registerTool({
    name: FERRAMENTA_DE_IMAGEM,
    description: 'Gera uma imagem NOVA a partir de uma descrição em texto (não edita nem vê imagens enviadas). Use só quando a pessoa pedir claramente uma imagem, foto, desenho ou ilustração; "prompt" é a descrição do que desenhar.',
    params: { prompt: { type: 'string', required: true, max: PEDIDO_MAX } },
    // Modelos costumam mandar os argumentos do generate_image do Discord (negative_prompt, width, height): são ignorados, não viram erro.
    lenient: true,
    minRole: ROLES.MEMBER,
    privateOnly: false,
    access: TOOL_ACCESS.READ,
    timeoutMs: PRAZO_DA_IMAGEM_MS + 5_000, // o serviço responde "demorou" antes deste prazo
    disponivel: (ctx) => imagensDoApp().disponivel(ctx),
    // O runAgent já passou pelo motor de políticas (gate) antes de chegar aqui.
    async run({ prompt }, ctx) { return imagensDoApp().gerar({ ctx, prompt, via: 'ferramenta', conferirPolitica: false }); },
  });
  return [FERRAMENTA_DE_IMAGEM];
}

// ───────────────────────── Ferramentas embutidas ─────────────────────────

/** Registra as ferramentas do PC (apenas se YUI_TOOLS_PC_ENABLED=true). */
export function registerBuiltinTools() {
  registerBdsTools();
  if (String(process.env.YUI_TOOLS_PC_ENABLED || 'false').toLowerCase() !== 'true') return listTools().map((t) => t.name);

  registerTool({
    name: 'system.info',
    description: 'Mostra o estado do computador: SO, CPU (modelo e uso agora), memória, disco e uptime. Use "section" para só uma parte.',
    params: { section: { type: 'string', max: 20, enum: SYSTEM_SECTIONS } },
    // Modelos costumam mandar argumentos próprios ("cpu", "memory"...): são ignorados, não viram erro.
    lenient: true,
    minRole: ROLES.OWNER,
    access: TOOL_ACCESS.READ,
    async run({ section = 'all' } = {}) {
      return systemInfo(section);
    },
  });

  registerTool({
    name: 'commands.list',
    description: 'Lista os comandos do computador que o dono cadastrou (YUI_COMMANDS).',
    minRole: ROLES.OWNER,
    access: TOOL_ACCESS.READ,
    async run() {
      const cmds = parseAllowlist(process.env.YUI_COMMANDS);
      return cmds.size ? [...cmds].map(([n, c]) => `${n}: ${c}`).join('\n') : 'Nenhum comando cadastrado (YUI_COMMANDS).';
    },
  });

  registerTool({
    name: 'commands.run',
    description: 'Executa um comando do computador pelo NOME, entre os cadastrados pelo dono (YUI_COMMANDS). Não aceita argumentos livres.',
    params: { name: { type: 'string', required: true, max: 50 } },
    minRole: ROLES.OWNER,
    access: TOOL_ACCESS.EXECUTE,
    confirm: true,
    async run({ name }) {
      const cmds = parseAllowlist(process.env.YUI_COMMANDS);
      const line = cmds.get(name.toLowerCase());
      if (!line) throw new Error(`comando "${name}" não está cadastrado. Disponíveis: ${[...cmds.keys()].join(', ') || 'nenhum'}`);
      const [exe, ...args] = splitCommand(line);
      return runAllowed(exe, args);
    },
  });

  registerTool({
    name: 'projects.open',
    description: 'Abre um projeto pré-cadastrado (YUI_PROJECTS) no editor/explorador.',
    params: { name: { type: 'string', required: true, max: 50 } },
    minRole: ROLES.OWNER,
    access: TOOL_ACCESS.OPEN,
    async run({ name }) {
      const projects = parseAllowlist(process.env.YUI_PROJECTS);
      const configured = projects.get(name.toLowerCase());
      if (!configured) throw new Error(`projeto "${name}" não está cadastrado. Disponíveis: ${[...projects.keys()].join(', ') || 'nenhum'}`);
      // path.resolve normaliza as barras (no .env podem ser "/" no Windows).
      const target = path.resolve(configured);
      if (!fs.existsSync(target)) throw new Error(`pasta do projeto não existe: ${target}`);
      const editor = (process.env.YUI_EDITOR_COMMAND || '').trim();
      if (editor) await launch(editor, [target]);
      else if (process.platform === 'win32') await launch('explorer.exe', [target]);
      else if (process.platform === 'darwin') await launch('open', [target]);
      else await launch('xdg-open', [target]);
      return `Projeto ${name} aberto.`;
    },
  });

  registerTool({
    name: 'apps.open',
    description: 'Abre um programa pré-cadastrado (YUI_APPS).',
    params: { name: { type: 'string', required: true, max: 50 } },
    minRole: ROLES.OWNER,
    access: TOOL_ACCESS.EXECUTE,
    confirm: true,
    async run({ name }) {
      const apps = parseAllowlist(process.env.YUI_APPS);
      const exe = apps.get(name.toLowerCase());
      if (!exe) throw new Error(`programa "${name}" não está cadastrado. Disponíveis: ${[...apps.keys()].join(', ') || 'nenhum'}`);
      await launch(exe, []);
      return `Programa ${name} aberto.`;
    },
  });

  registerTool({
    name: 'files.search',
    description: 'Procura arquivos/pastas pelo nome dentro das pastas autorizadas (YUI_FILE_ROOTS). Somente leitura.',
    params: { query: { type: 'string', required: true, max: 80 } },
    minRole: ROLES.OWNER,
    access: TOOL_ACCESS.READ,
    async run({ query }) {
      if (/[\\/]/.test(query) || query.includes('..')) throw new Error('a busca é só por nome, sem caminhos');
      const roots = parseRoots(process.env.YUI_FILE_ROOTS);
      if (!roots.length) throw new Error('nenhuma pasta autorizada (YUI_FILE_ROOTS)');
      const needle = query.toLowerCase();
      const found = roots.flatMap((r) => walk(r, needle));
      return found.length ? found.slice(0, 20).join('\n') : 'Nada encontrado.';
    },
  });

  return listTools().map((t) => t.name);
}

/**
 * Ponte para ferramentas MCP. O transporte MCP (stdio/HTTP) ainda não foi
 * implementado; esta função define como as ferramentas de um servidor MCP
 * entram no Agent: SOMENTE as listadas em YUI_MCP_ALLOW ("servidor.ferramenta,...")
 * são registradas, todas como OWNER + canal privado + confirmação.
 */
export function registerMcpTools(serverName, mcpTools, callMcp) {
  const allow = new Set(String(process.env.YUI_MCP_ALLOW || '').split(',').map((s) => s.trim()).filter(Boolean));
  // Ferramentas MCP têm efeito desconhecido: tratadas como "write" (bloqueadas no
  // modo somente leitura) a menos que você as declare de leitura em YUI_MCP_READ_ONLY.
  const readOnly = new Set(String(process.env.YUI_MCP_READ_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean));
  const registered = [];
  for (const t of mcpTools) {
    const full = `${serverName}.${t.name}`;
    if (!allow.has(full)) continue;
    registerTool({
      name: full,
      description: t.description || `Ferramenta MCP ${full}`,
      params: Object.fromEntries(Object.keys(t.inputSchema?.properties || {}).map((k) => [k, { type: 'string', max: 500 }])),
      minRole: ROLES.OWNER,
      access: readOnly.has(full) ? TOOL_ACCESS.READ : TOOL_ACCESS.WRITE,
      confirm: true,
      run: (args) => callMcp(t.name, args),
    });
    registered.push(full);
  }
  return registered;
}
