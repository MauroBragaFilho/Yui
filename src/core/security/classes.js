// B2.5: CLASSE DE RISCO (1 a 7, doc 03) de cada ação da matriz, tirada do registro central de ferramentas (B2.2).
// Único ponto da segurança que consulta o registro (só metadados: nenhum executor). Usado por:
//   - policyEngine.gate: YUI_POLICY_ENFORCE_CLASSES impõe a matriz só nas classes listadas (padrão vazio = nada muda);
//   - discordGuard.guardToolCall: em enforce, ferramenta fora do registro é recusada (default-deny).
import { listar, consultar } from '../runtime/registro.js';
import { canonicalAction, MATRIX } from './permissionMatrix.js';

let cache = null;

/** Mapa ação canônica -> maior classe entre as ferramentas do registro que caem nela. Ação da matriz sem ferramenta: 3 se `modifies`, senão 1. */
function mapa() {
  if (cache) return cache;
  const m = new Map();
  for (const d of listar()) {
    const a = canonicalAction(d.acaoMatriz ?? d.id);
    if (!a) continue;
    m.set(a, Math.max(m.get(a) ?? 0, d.riskClass));
  }
  for (const [a, row] of MATRIX) if (!m.has(a)) m.set(a, row.modifies ? 3 : 1);
  cache = m;
  return m;
}

/** Classe da ação (ou de um apelido/ferramenta), ou null se a ação não está na matriz. */
export function classeDaAcao(action) {
  const a = canonicalAction(action);
  return a ? (mapa().get(a) ?? null) : null;
}

/** YUI_POLICY_ENFORCE_CLASSES: "3,4", "3-7" ou "all". Padrão vazio. Valores fora de 1..7 são ignorados. */
export function classesImpostas(env = process.env) {
  const bruto = String(env.YUI_POLICY_ENFORCE_CLASSES ?? '').trim().toLowerCase();
  const out = new Set();
  if (!bruto) return out;
  if (bruto === 'all' || bruto === 'todas') { for (let i = 1; i <= 7; i += 1) out.add(i); return out; }
  for (const parte of bruto.split(/[,;\s]+/).filter(Boolean)) {
    const faixa = parte.match(/^(\d)-(\d)$/);
    if (faixa) { for (let i = Number(faixa[1]); i <= Number(faixa[2]); i += 1) if (i >= 1 && i <= 7) out.add(i); continue; }
    const n = Number(parte);
    if (Number.isInteger(n) && n >= 1 && n <= 7) out.add(n);
  }
  return out;
}

/** Definição da ferramenta no registro (por id ou apelido), ou null. */
export function ferramentaDoRegistro(tool) {
  try { return consultar(String(tool ?? '')); } catch { return null; }
}
