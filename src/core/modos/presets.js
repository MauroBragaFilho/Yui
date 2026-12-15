// MODOS DE TRABALHO (Frente 3): o validador ESTRITO do arquivo de presets (workspace-presets.json) de cada máquina.
// Este módulo é a regra única: o servidor valida com ele (POST /v1/desktop/modos/declarar) e o Desktop deve usar as MESMAS regras ao ler o arquivo.
//
// Formato:
//   { "maquina": "orion",
//     "modos": { "live": { "rotulo": "Modo live", "exigeConfirmacao": false,
//                          "acoes": [ { "tipo": "abrir_app", "caminho": "C:\\Program Files\\OBS\\obs64.exe" },
//                                     { "tipo": "abrir_url", "url": "https://studio.youtube.com" },
//                                     { "tipo": "volume_sistema", "valor": 40 } ] } } }
//
// Regras: nada fora do formato é aceito (campo desconhecido, tipo desconhecido, argumento, shell, fechar processo, http:, caminho relativo).
// A IA nunca produz caminho, comando ou argumento: ela só escolhe o id de um modo já declarado pelo dono.
export const MAX_MODOS = 20;
export const MAX_ACOES = 10;
export const MAX_ROTULO = 60;
export const MAX_BYTES_DO_ARQUIVO = 64 * 1024;
export const MAX_CAMINHO = 260;
export const MAX_URL = 2000;
export const RE_ID = /^[a-z0-9_-]{1,32}$/;
export const RE_MAQUINA = /^[A-Za-z0-9_-]{1,32}$/;
export const TIPOS_DE_ACAO = Object.freeze(['abrir_app', 'abrir_url', 'volume_sistema', 'yui_acao']);
/**
 * A lista FECHADA de ações da Yui que um modo pode pedir (tipo yui_acao). Na v1 ela está VAZIA de propósito: nenhuma ação existente da Yui
 * (lembrete, agenda, comentários de música) roda no PC do dono pelo Desktop sem aprovação própria, então nada entra até o dono pedir.
 * Com a lista vazia, todo yui_acao é recusado.
 */
export const YUI_ACOES_PERMITIDAS = Object.freeze([]);

const IDS_PROIBIDOS = new Set(['__proto__', 'constructor', 'prototype', 'tostring', 'valueof']);
// tem caractere de controle, aspas, ou de shell/redirecionamento no meio do caminho? (a pasta pode ter espaço, parênteses e acento)
// eslint-disable-next-line no-control-regex
const CAMINHO_PROIBIDO = /[\u0000-\u001f<>"|?*%^&;$`'!,]/;
// eslint-disable-next-line no-control-regex
const TEM_CONTROLE_OU_ESPACO_ESTRANHO = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;

const ehObjetoSimples = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const idSeguro = (s) => (typeof s === 'string' && RE_ID.test(s) ? s : '<id inválido>');

function camposExtras(obj, permitidos, onde, erros) {
  for (const k of Object.keys(obj)) if (!permitidos.includes(k)) erros.push(`${onde}: campo desconhecido "${RE_ID.test(k) ? k : '?'}"`);
}

/** Um caminho absoluto do Windows para .exe ou .lnk, sem argumento, sem ".." e sem rede. */
export function caminhoValido(c) {
  if (typeof c !== 'string' || c.length < 4 || c.length > MAX_CAMINHO) return false;
  if (!/^[A-Za-z]:[\\/]/.test(c)) return false; // relativo, UNC (\\servidor) e "\\?\" ficam de fora
  if (CAMINHO_PROIBIDO.test(c.slice(2)) || c.slice(2).includes(':') || TEM_CONTROLE_OU_ESPACO_ESTRANHO.test(c)) return false;
  if (!/\.(?:exe|lnk)$/i.test(c)) return false; // "obs.exe --x" termina em outra coisa: argumento não passa
  const partes = c.slice(3).split(/[\\/]/);
  if (partes.some((p) => p === '' || p === '.' || p === '..' || /[. ]$/.test(p) || /^\s/.test(p))) return false;
  if (partes.some((p) => /\s[-/]{1,2}[A-Za-z0-9]/.test(p))) return false; // "pasta -flag" ou "app.exe /s" no meio: parece argumento
  return true;
}

/** Só https://, sem usuário e senha, sem espaço e sem controle. */
export function urlValida(u) {
  if (typeof u !== 'string' || u.length < 12 || u.length > MAX_URL) return false;
  if (!u.startsWith('https://') || /\s/.test(u) || TEM_CONTROLE_OU_ESPACO_ESTRANHO.test(u) || u.includes('\\')) return false;
  try {
    const p = new URL(u);
    return p.protocol === 'https:' && p.hostname.length > 0 && p.username === '' && p.password === '';
  } catch { return false; }
}

function validarAcao(a, onde, erros) {
  if (!ehObjetoSimples(a)) { erros.push(`${onde}: a ação precisa ser um objeto`); return null; }
  const tipo = a.tipo;
  if (typeof tipo !== 'string' || !TIPOS_DE_ACAO.includes(tipo)) { erros.push(`${onde}: tipo de ação não permitido`); return null; }
  if (tipo === 'abrir_app') {
    camposExtras(a, ['tipo', 'caminho'], onde, erros);
    if (!caminhoValido(a.caminho)) { erros.push(`${onde}: "caminho" precisa ser um caminho absoluto do Windows de um .exe ou .lnk, sem argumentos`); return null; }
    return { tipo, caminho: a.caminho };
  }
  if (tipo === 'abrir_url') {
    camposExtras(a, ['tipo', 'url'], onde, erros);
    if (!urlValida(a.url)) { erros.push(`${onde}: "url" precisa começar com https://`); return null; }
    return { tipo, url: a.url };
  }
  if (tipo === 'volume_sistema') {
    camposExtras(a, ['tipo', 'valor'], onde, erros);
    if (!Number.isInteger(a.valor) || a.valor < 0 || a.valor > 100) { erros.push(`${onde}: "valor" precisa ser um inteiro de 0 a 100`); return null; }
    return { tipo, valor: a.valor };
  }
  camposExtras(a, ['tipo', 'id'], onde, erros);
  if (typeof a.id !== 'string' || !YUI_ACOES_PERMITIDAS.includes(a.id)) { erros.push(`${onde}: ação da Yui não permitida`); return null; }
  return { tipo, id: a.id };
}

/**
 * Valida o arquivo de presets inteiro (já lido do JSON). Nunca lança.
 * @returns {{ ok: true, valor: { maquina: string, modos: Array<{ id, rotulo, exigeConfirmacao, acoes: object[] }> } } | { ok: false, erros: string[] }}
 *   Os erros nunca repetem caminho, URL nem rótulo do arquivo: só posições e regras.
 */
export function validarPresets(bruto) {
  const erros = [];
  try {
    if (!ehObjetoSimples(bruto)) return { ok: false, erros: ['o arquivo precisa ser um objeto'] };
    if (Buffer.byteLength(JSON.stringify(bruto), 'utf8') > MAX_BYTES_DO_ARQUIVO) return { ok: false, erros: [`o arquivo passa de ${MAX_BYTES_DO_ARQUIVO / 1024} KB`] };
    camposExtras(bruto, ['maquina', 'modos'], 'arquivo', erros);
    if (typeof bruto.maquina !== 'string' || !RE_MAQUINA.test(bruto.maquina)) erros.push('"maquina" precisa ter de 1 a 32 letras, números, _ ou -');
    if (!ehObjetoSimples(bruto.modos)) { erros.push('"modos" precisa ser um objeto'); return { ok: false, erros }; }
    const ids = Object.keys(bruto.modos);
    if (ids.length === 0) erros.push('declare pelo menos um modo');
    if (ids.length > MAX_MODOS) { erros.push(`no máximo ${MAX_MODOS} modos`); return { ok: false, erros }; }
    const modos = [];
    for (const id of ids) {
      const onde = `modo ${idSeguro(id)}`;
      if (!RE_ID.test(id) || IDS_PROIBIDOS.has(id)) { erros.push(`${onde}: o id precisa casar com ^[a-z0-9_-]{1,32}$`); continue; }
      const m = bruto.modos[id];
      if (!ehObjetoSimples(m)) { erros.push(`${onde}: precisa ser um objeto`); continue; }
      camposExtras(m, ['rotulo', 'exigeConfirmacao', 'acoes'], onde, erros);
      const rotulo = typeof m.rotulo === 'string' ? m.rotulo.normalize('NFC').trim() : '';
      if (!rotulo || rotulo.length > MAX_ROTULO || TEM_CONTROLE_OU_ESPACO_ESTRANHO.test(rotulo)) erros.push(`${onde}: "rotulo" precisa ter de 1 a ${MAX_ROTULO} caracteres, sem quebra de linha`);
      if (typeof m.exigeConfirmacao !== 'boolean') erros.push(`${onde}: "exigeConfirmacao" precisa ser true ou false`);
      if (!Array.isArray(m.acoes) || m.acoes.length < 1 || m.acoes.length > MAX_ACOES) { erros.push(`${onde}: "acoes" precisa ser uma lista de 1 a ${MAX_ACOES} ações`); continue; }
      const acoes = m.acoes.map((a, i) => validarAcao(a, `${onde}, ação ${i + 1}`, erros));
      if (acoes.some((a) => a === null)) continue;
      modos.push({ id, rotulo, exigeConfirmacao: m.exigeConfirmacao === true, acoes });
    }
    if (erros.length) return { ok: false, erros: erros.slice(0, 20) };
    return { ok: true, valor: { maquina: bruto.maquina, modos } };
  } catch {
    return { ok: false, erros: ['arquivo ilegível'] };
  }
}

/** O que o SERVIDOR guarda de um modo: id, rótulo, confirmação e os TIPOS das ações (nunca caminho nem URL). */
export function resumoDoModo(m) {
  return { id: m.id, rotulo: m.rotulo, exigeConfirmacao: m.exigeConfirmacao === true, tipos: [...new Set(m.acoes.map((a) => a.tipo))] };
}

/** Contagem de ações por tipo (para a auditoria: só números). */
export function contarTipos(modos) {
  const c = {};
  for (const m of modos) for (const a of m.acoes) c[a.tipo] = (c[a.tipo] ?? 0) + 1;
  return c;
}
