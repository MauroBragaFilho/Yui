// Laboratório da Yui, YuiLab Worker: a configuração (config.json) do worker e do cliente, lida e conferida. Fica num módulo próprio (sem importar o serviço nem o git) para que a checagem
// "o laboratório está disponível?" do YuiBot, em modo worker, só olhe a configuração, o segredo e a fila, nunca a raiz do laboratório.
import fs from 'node:fs';
import path from 'node:path';

/**
 * Lê e confere o config.json do worker (e do cliente). Campos: raiz, fila, segredo, estado, vazio, tmp, git { exe, manifesto, raiz? }, sids { sistema, administradores, worker }.
 * `git.manifesto`: { "mingw64/bin/git.exe": sha256, ... } (caminhos relativos à raiz do git; padrão: duas pastas acima da pasta do git.exe).
 */
export function lerConfiguracao(caminho) {
  const c = JSON.parse(fs.readFileSync(caminho, 'utf8'));
  return normalizarConfiguracao(c);
}
export function normalizarConfiguracao(c) {
  const erro = (m) => { throw new Error(`Configuração do worker inválida: ${m}`); };
  if (!c || typeof c !== 'object') erro('não é um objeto');
  const abs = (k, v) => { if (typeof v !== 'string' || !path.isAbsolute(v)) erro(`${k} precisa ser um caminho absoluto`); return path.resolve(v); };
  const out = { raiz: abs('raiz', c.raiz), fila: abs('fila', c.fila), segredo: abs('segredo', c.segredo), estado: abs('estado', c.estado), vazio: abs('vazio', c.vazio), tmp: abs('tmp', c.tmp) };
  if (!c.git || typeof c.git !== 'object') erro('falta git');
  const exe = abs('git.exe', c.git.exe);
  const raizGit = c.git.raiz ? abs('git.raiz', c.git.raiz) : path.resolve(path.dirname(exe), '..', '..');
  const manifesto = {};
  if (!c.git.manifesto || typeof c.git.manifesto !== 'object' || !Object.keys(c.git.manifesto).length) erro('falta git.manifesto');
  for (const [rel, sha] of Object.entries(c.git.manifesto)) {
    if (typeof rel !== 'string' || !rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) erro(`caminho do manifesto inválido: ${String(rel).slice(0, 60)}`);
    if (typeof sha !== 'string' || !/^[0-9a-fA-F]{64}$/.test(sha)) erro(`sha256 inválido no manifesto: ${rel}`);
    manifesto[rel.replace(/\\/g, '/')] = sha.toLowerCase();
  }
  out.git = { exe, raiz: raizGit, manifesto };
  const s = c.sids ?? {};
  for (const k of ['sistema', 'administradores', 'worker']) if (typeof s[k] !== 'string' || !s[k].trim()) erro(`falta sids.${k}`);
  out.sids = { sistema: s.sistema.trim(), administradores: s.administradores.trim(), worker: s.worker.trim() };
  out.intervaloMs = Number.isInteger(c.intervaloMs) && c.intervaloMs >= 20 && c.intervaloMs <= 10_000 ? c.intervaloMs : 250;
  return out;
}

export const pastasDaFila = (config) => ({ fila: config.fila, pedidos: path.join(config.fila, 'pedidos'), respostas: path.join(config.fila, 'respostas') });
