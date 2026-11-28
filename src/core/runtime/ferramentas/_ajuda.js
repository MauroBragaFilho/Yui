// B2.2: ajudantes para ESCREVER as declarações do catálogo de forma curta. Só montam objetos (metadados); não importam nenhum executor.
// A declaração completa (todos os campos da ToolDefinition) sai daqui e passa pelo validador do registro: erro de declaração falha o teste.

export const C = Object.freeze({
  DISCORD: ['discord'],
  APP: ['panel', 'android', 'desktop'],
  DONO_TODOS: ['discord', 'panel', 'android', 'desktop'],
  PAINEL: ['panel'],
  SISTEMA: ['system'],
});

const REV = { r: 'reversible', c: 'compensable', i: 'irreversible', u: 'unknown', n: 'n/a' };

/**
 * Esquema de parâmetros a partir de um texto curto: "nome:tipo[!][/max][=a|b|c], ...". `!` = obrigatório; `/80` = maxLength; `=a|b` = lista fechada.
 * Sem texto = nenhum parâmetro. `aberto: true` aceita campos a mais (as ferramentas "lenient" do Agent).
 */
export function esquema(texto = '', { aberto = false } = {}) {
  const properties = {};
  const required = [];
  for (const parte of String(texto).split(',').map((s) => s.trim()).filter(Boolean)) {
    const m = /^([a-z_][a-z0-9_]*):([a-z]+)(!)?(?:\/(\d+))?(?:=(.+))?$/i.exec(parte);
    if (!m) throw new Error(`esquema inválido: "${parte}"`);
    const [, nome, tipo, obrig, max, lista] = m;
    properties[nome] = { type: tipo };
    if (max) properties[nome].maxLength = Number(max);
    if (lista) properties[nome].enum = lista.split('|');
    if (obrig) required.push(nome);
  }
  return { type: 'object', properties, required, additionalProperties: aberto };
}

/**
 * Uma ToolDefinition completa. Campos curtos de `o`:
 *  id, desc, risco (1 a 7), rev ('r' reversível, 'c' compensável, 'i' irreversível, 'u' desconhecido, 'n' n/a), idem (bool), params (texto do `esquema`), aberto,
 *  efeitos (lista), canais (lista de C.*), papeis, origem, op (operação), matriz (ação da matriz de políticas ou null), central (passa pelo fluxo central hoje?),
 *  conf ('none'|'ask'|'critical'), perm (permissões; padrão = a ação da matriz), dados, timeout, dono (só dono), ligada (enabled), lacuna (motivo, se fica fora do fluxo central).
 */
export function ferr(o) {
  const dono = o.dono ?? true;
  const papeis = o.papeis ?? (dono ? ['owner'] : ['owner', 'trusted', 'member', 'guest']);
  const matriz = o.matriz ?? null;
  return {
    id: o.id,
    version: o.versao ?? '1.0.0',
    description: o.desc,
    riskClass: o.risco,
    scope: { ownerOnly: dono, resources: o.recursos ?? [] },
    operation: o.op ?? 'read',
    paramsSchema: esquema(o.params ?? '', { aberto: o.aberto === true }),
    reversibility: REV[o.rev ?? 'n'],
    idempotent: o.idem ?? (o.risco === 1),
    sideEffects: o.efeitos ?? [],
    requiredPermissions: o.perm ?? (matriz ? [matriz] : []),
    confirmationPolicy: o.conf ?? 'none',
    requiresFreshAuthorization: o.fresca ?? (o.conf === 'critical'),
    allowedChannels: o.canais ?? C.DONO_TODOS,
    roles: papeis,
    origin: o.origem,
    timeoutMs: o.timeout ?? 30_000,
    enabled: o.ligada ?? true,
    dataClassification: o.dados ?? 'personal',
    auditLevel: o.risco >= 3 ? 'full' : 'summary',
    fluxoCentral: o.central ?? false,
    acaoMatriz: matriz,
    ...(o.lacuna ? { lacuna: o.lacuna } : {}),
    ...(o.semEfeito ? { semEfeito: true } : {}),
    ...(o.aliases ? { aliases: o.aliases } : {}),
  };
}
