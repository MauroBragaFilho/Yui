// PASTA SEGURA do Yui Desktop: a REGRA ÚNICA das áreas livres (YUI_DESKTOP_AREAS_LIVRES, pastas separadas por ';' onde o agente do app lê, escreve, roda comando e faz commit sem perguntar).
// Módulo PURO (só node:fs/os/path): o cofre do painel valida com ele ao salvar, e o desktopAutorizar.js usa a MESMA regra a cada pedido (vale para o .env editado à mão também).
//   RECUSA: raiz de unidade, pasta pessoal e acima, AppData, pastas do Windows/sistema, a pasta da Yui (instalação em uso, repositório, produção), o fork do Yui Desktop,
//     os segredos e o banco da Yui, e caminho de rede (\\servidor\pasta). Atalho/junção que aponta para um lugar recusado também é recusado (vale o caminho REAL).
//   MANTÉM pasta que não existe neste computador (o dono usa dois PCs), avisando em `inexistentes`.
// Uma área pode CONTER a pasta da Yui (D:/Projetos contém D:/Projetos/Yui): o agente já trata a Yui e o fork como protegidos dentro dela. O que não vale é a área ficar DENTRO da Yui.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PASTAS_DO_SISTEMA = ['c:/windows', 'c:/program files', 'c:/program files (x86)', 'c:/programdata', 'c:/$recycle.bin', 'c:/system volume information', '/etc', '/usr', '/bin', '/sbin', '/var', '/root', '/proc', '/sys', '/boot', '/dev'];
const PASTAS_FIXAS_DA_YUI = ['c:/yui', 'd:/yui-neon'];
const FORK_DO_DESKTOP = 'd:/projetos/yui desktop';

const dentro = (alvo, pasta) => alvo === pasta || alvo.startsWith(`${pasta}/`);
const ehRede = (s) => /^[\\/]{2}/.test(s);

/** Barras '/', '.' e '..' resolvidos, sem barra no fim; mantém as maiúsculas. Relativo, vazio ou com ':' fora da letra do drive = null. */
export function normalizarArea(p) {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0')) return null;
  const s = p.trim().replace(/\\/g, '/');
  const drive = /^[a-z]:\//i.test(s) ? s.slice(0, 2) : '';
  if (!drive && !s.startsWith('/')) return null;
  if (s.slice(drive.length).includes(':')) return null;
  const resto = path.posix.normalize(s.slice(drive.length) || '/');
  return `${drive}${resto}`.replace(/\/+$/, '') || '/';
}

const comparavel = (n) => n.toLowerCase();
const semPrefixoLongo = (s) => s.replace(/^\\\\\?\\(?=[a-z]:)/i, '');

function pastasProtegidas(env, raiz) {
  const dasVariaveis = String(env.YUI_DESKTOP_BLOQUEADOS ?? '').split(';');
  return [raiz, ...PASTAS_FIXAS_DA_YUI, ...dasVariaveis].map(normalizarArea).filter(Boolean).map(comparavel);
}

/** Por que esta pasta (já normalizada) não pode ser uma área livre? Devolve o motivo ou null. */
export function motivoDaArea(n, { env = process.env, raiz = process.cwd() } = {}) {
  const c = comparavel(n);
  if (/^[a-z]:$/.test(c) || c === '/') return 'é a raiz de uma unidade';
  const home = normalizarArea(String(env.USERPROFILE ?? env.HOME ?? os.homedir() ?? ''));
  if (/^[a-z]:\/users(\/[^/]+)?$/.test(c) || c === '/home' || c === '/users') return 'é a pasta pessoal ou fica acima dela';
  if (home && (c === comparavel(home) || dentro(comparavel(home), c))) return 'é a pasta pessoal ou fica acima dela';
  if (/(^|\/)appdata(\/|$)/.test(c)) return 'fica no AppData';
  if (PASTAS_DO_SISTEMA.some((p) => dentro(c, p) || dentro(p, c))) return 'é pasta do sistema';
  if (/(^|\/)(secrets?|database)(\/|$)/.test(c) && pastasProtegidas(env, raiz).some((p) => dentro(c, p))) return 'é a pasta de segredos ou do banco da Yui';
  if (pastasProtegidas(env, raiz).some((p) => dentro(c, p))) return 'é a pasta da própria Yui (ou fica dentro dela)';
  if (dentro(c, FORK_DO_DESKTOP)) return 'é a pasta do Yui Desktop (o app nunca mexe nele)';
  if (/(^|\/)(\.ssh|\.aws|\.gnupg|\.azure|\.kube|\.docker)(\/|$)/.test(c)) return 'é pasta de credenciais';
  return null;
}

/**
 * Confere uma lista de pastas ('; ' como separador, ou array). Devolve { ok, aceitas, recusadas: [{ caminho, motivo }], inexistentes, duplicadas }.
 * `aceitas` vêm normalizadas (barras '/'), sem repetir. Pasta que existe é conferida também pelo caminho REAL (atalho/junção). `extra(n)`: regra a mais, devolve motivo ou null.
 */
export function conferirAreas(bruto, { env = process.env, raiz = process.cwd(), extra = null, existe = (p) => fs.existsSync(p), real = (p) => fs.realpathSync.native(p) } = {}) {
  const itens = (Array.isArray(bruto) ? bruto : String(bruto ?? '').split(';')).map((s) => String(s ?? '').trim()).filter(Boolean);
  const aceitas = []; const recusadas = []; const inexistentes = []; const vistas = new Set();
  const recusar = (caminho, motivo) => recusadas.push({ caminho, motivo });
  for (const item of itens) {
    if (ehRede(item)) { recusar(item, 'é um caminho de rede'); continue; }
    const n = normalizarArea(item);
    if (!n) { recusar(item, 'precisa ser um caminho completo (por exemplo D:/Projetos)'); continue; }
    let motivo = motivoDaArea(n, { env, raiz }) ?? (extra ? extra(n) : null);
    let existente = false;
    if (!motivo) {
      let fisico = null;
      try { existente = existe(n); if (existente) fisico = real(n); } catch { existente = false; }
      if (fisico) {
        if (ehRede(semPrefixoLongo(fisico))) motivo = 'aponta para um caminho de rede';
        else {
          const r = normalizarArea(semPrefixoLongo(fisico));
          if (!r) motivo = 'aponta para um lugar que não deu para conferir';
          else if (comparavel(r) !== comparavel(n)) { const m = motivoDaArea(r, { env, raiz }) ?? (extra ? extra(r) : null); if (m) motivo = `aponta (atalho ou junção) para um lugar que ${m}`; }
        }
      }
    }
    if (motivo) { recusar(item, motivo); continue; }
    const chave = comparavel(n);
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    aceitas.push(n);
    if (!existente) inexistentes.push(n);
  }
  return { ok: recusadas.length === 0, aceitas, recusadas, inexistentes };
}

/** Texto em português para a recusa do cofre: lista o que foi recusado e por quê (os caminhos são do dono, não segredo). */
export function mensagemDeRecusa(recusadas) {
  return recusadas.map((r) => `"${r.caminho}" ${r.motivo}`).join('; ');
}
