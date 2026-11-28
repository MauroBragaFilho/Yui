// B2.2: a ToolDefinition versionada e o validador dela. Só METADADOS: nada aqui importa um executor nem executa uma ferramenta.
// Fonte: docs/inteligencia/B2_1_Auditoria_e_Contratos.md §C.4 e docs/inteligencia/03 (classes de risco 1 a 7).
import { CANAIS } from './contratos.js';

export const CLASSES_DE_RISCO = Object.freeze([1, 2, 3, 4, 5, 6, 7]);
export const ORIGENS_DE_FERRAMENTA = Object.freeze(['agent', 'planos', 'mcp', 'radio', 'discord', 'api', 'live', 'google', 'desktop']);
export const PAPEIS = Object.freeze(['owner', 'trusted', 'member', 'guest', 'system']);
export const OPERACOES = Object.freeze(['read', 'create', 'update', 'delete', 'execute', 'send']);
export const REVERSIBILIDADES = Object.freeze(['reversible', 'compensable', 'irreversible', 'unknown', 'n/a']);
export const POLITICAS_DE_CONFIRMACAO = Object.freeze(['none', 'ask', 'critical']);
export const CLASSIFICACOES_DE_DADOS = Object.freeze(['public', 'personal', 'sensitive', 'secret']);
export const NIVEIS_DE_AUDITORIA = Object.freeze(['summary', 'full']);
const TIPOS_DE_PARAMETRO = Object.freeze(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const RE_ID = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
const RE_VERSAO = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Confere um esquema de parâmetros (subconjunto de JSON Schema que a Yui usa). Devolve a lista de erros. */
export function validarEsquema(esquema, caminho = 'paramsSchema') {
  const e = [];
  if (!ehObjeto(esquema)) return [`${caminho} precisa ser um objeto`];
  if (esquema.type !== 'object') e.push(`${caminho}.type precisa ser "object"`);
  if (!ehObjeto(esquema.properties)) { e.push(`${caminho}.properties precisa ser um objeto`); return e; }
  if (typeof esquema.additionalProperties !== 'boolean') e.push(`${caminho}.additionalProperties precisa ser booleano`);
  if (esquema.required !== undefined && (!Array.isArray(esquema.required) || esquema.required.some((r) => typeof r !== 'string'))) e.push(`${caminho}.required precisa ser uma lista de nomes`);
  for (const r of Array.isArray(esquema.required) ? esquema.required : []) if (!(r in esquema.properties)) e.push(`${caminho}.required cita "${r}", que não está em properties`);
  for (const [nome, p] of Object.entries(esquema.properties)) {
    if (!ehObjeto(p)) { e.push(`${caminho}.properties.${nome} precisa ser um objeto`); continue; }
    if (!TIPOS_DE_PARAMETRO.includes(p.type)) e.push(`${caminho}.properties.${nome}.type desconhecido`);
    if (p.enum !== undefined && (!Array.isArray(p.enum) || p.enum.length === 0)) e.push(`${caminho}.properties.${nome}.enum precisa ser uma lista não vazia`);
    if (p.maxLength !== undefined && (!Number.isInteger(p.maxLength) || p.maxLength < 1)) e.push(`${caminho}.properties.${nome}.maxLength inválido`);
  }
  return e;
}

/** Confere uma ToolDefinition. @returns {{ ok: boolean, erros: string[] }} */
export function validarDefinicao(def) {
  const e = [];
  if (!ehObjeto(def)) return { ok: false, erros: ['definição ausente ou não é um objeto'] };
  if (typeof def.id !== 'string' || !RE_ID.test(def.id)) e.push('id inválido (minúsculas, números, "_" e pontos)');
  if (typeof def.version !== 'string' || !RE_VERSAO.test(def.version)) e.push('version inválida (esperado MAJOR.MINOR.PATCH)');
  if (typeof def.description !== 'string' || def.description.trim().length < 5) e.push('description ausente');
  if (def.riskClass === undefined || def.riskClass === null) e.push('riskClass ausente (ferramenta sem classe é recusada)');
  else if (!CLASSES_DE_RISCO.includes(def.riskClass)) e.push('riskClass fora de 1 a 7');
  e.push(...validarEsquema(def.paramsSchema));
  if (def.resultSchema !== undefined && !ehObjeto(def.resultSchema)) e.push('resultSchema precisa ser um objeto');
  if (!REVERSIBILIDADES.includes(def.reversibility)) e.push('reversibility desconhecida');
  if (typeof def.idempotent !== 'boolean') e.push('idempotent precisa ser booleano');
  if (!Array.isArray(def.sideEffects) || def.sideEffects.some((s) => typeof s !== 'string')) e.push('sideEffects precisa ser uma lista de textos');
  if (!OPERACOES.includes(def.operation)) e.push('operation desconhecida');
  if (!Array.isArray(def.allowedChannels) || def.allowedChannels.length === 0) e.push('allowedChannels precisa ter ao menos um canal');
  else for (const c of def.allowedChannels) if (!CANAIS.includes(c)) e.push(`canal desconhecido: ${String(c)}`);
  if (!Array.isArray(def.roles) || def.roles.length === 0) e.push('roles precisa ter ao menos um papel');
  else for (const r of def.roles) if (!PAPEIS.includes(r)) e.push(`papel desconhecido: ${String(r)}`);
  if (!ORIGENS_DE_FERRAMENTA.includes(def.origin)) e.push('origin desconhecida');
  if (!Array.isArray(def.requiredPermissions) || def.requiredPermissions.some((p) => typeof p !== 'string' || !p)) e.push('requiredPermissions precisa ser uma lista de nomes');
  if (!POLITICAS_DE_CONFIRMACAO.includes(def.confirmationPolicy)) e.push('confirmationPolicy desconhecida');
  if (!Number.isInteger(def.timeoutMs) || def.timeoutMs < 100) e.push('timeoutMs inválido');
  if (typeof def.enabled !== 'boolean') e.push('enabled precisa ser booleano');
  if (!CLASSIFICACOES_DE_DADOS.includes(def.dataClassification)) e.push('dataClassification desconhecida');
  if (!NIVEIS_DE_AUDITORIA.includes(def.auditLevel)) e.push('auditLevel desconhecido');
  if (def.aliases !== undefined && (!Array.isArray(def.aliases) || def.aliases.some((a) => typeof a !== 'string' || !RE_ID.test(a)))) e.push('aliases precisa ser uma lista de nomes válidos');
  if (typeof def.fluxoCentral !== 'boolean') e.push('fluxoCentral precisa ser booleano');
  if (def.acaoMatriz !== null && typeof def.acaoMatriz !== 'string') e.push('acaoMatriz precisa ser texto ou null');
  if (!ehObjeto(def.scope) || typeof def.scope.ownerOnly !== 'boolean') e.push('scope.ownerOnly precisa ser booleano');
  // coerência: classe 1 só lê; classes 5 a 7 nunca andam sem confirmação
  if (CLASSES_DE_RISCO.includes(def.riskClass)) {
    if (def.riskClass >= 5 && def.confirmationPolicy === 'none') e.push('classes 5 a 7 exigem confirmationPolicy ask ou critical');
    if (def.riskClass === 1 && def.operation !== 'read') e.push('classe 1 só pode ter operation "read"');
  }
  return { ok: e.length === 0, erros: e };
}

/** Valida parâmetros de uma chamada contra o `paramsSchema` (campos desconhecidos, obrigatórios, tipo, enum e tamanho). */
export function validarParametros(def, params) {
  const e = [];
  const esq = def?.paramsSchema;
  if (!ehObjeto(esq)) return { ok: false, erros: ['ferramenta sem esquema'] };
  const src = params === undefined || params === null ? {} : params;
  if (!ehObjeto(src)) return { ok: false, erros: ['os parâmetros precisam ser um objeto'] };
  if (esq.additionalProperties === false) for (const k of Object.keys(src)) if (!(k in esq.properties)) e.push(`parâmetro desconhecido: ${k}`);
  for (const r of esq.required ?? []) if (src[r] === undefined || src[r] === null || src[r] === '') e.push(`parâmetro obrigatório ausente: ${r}`);
  for (const [k, p] of Object.entries(esq.properties)) {
    const v = src[k];
    if (v === undefined || v === null) continue;
    const tipoOk = p.type === 'integer' ? Number.isInteger(v) : p.type === 'number' ? typeof v === 'number' && Number.isFinite(v) : p.type === 'array' ? Array.isArray(v) : p.type === 'object' ? ehObjeto(v) : typeof v === p.type;
    if (!tipoOk) { e.push(`parâmetro ${k} com tipo errado (esperado ${p.type})`); continue; }
    if (p.enum && !p.enum.includes(v)) e.push(`parâmetro ${k} fora da lista permitida`);
    if (p.maxLength && typeof v === 'string' && v.length > p.maxLength) e.push(`parâmetro ${k} passa de ${p.maxLength} caracteres`);
  }
  return { ok: e.length === 0, erros: e };
}
