// FASE F (memória estendida, doc 04 §3 e §4): as REGRAS, módulo puro (sem disco, sem rede). Só é usado com YUI_MEMORIA_V2=ativo, menos ehCredencial, que
// vale sempre: nenhuma gravação na memória (conversa, "guarda na memória", /yui-memoria, app) aceita senha, código ou chave.

export const CLASSES = Object.freeze(['fato', 'hipotese', 'preferencia', 'inferencia']);
export const ORIGENS = Object.freeze(['dono_disse', 'ferramenta', 'observado', 'web', 'inferido']);
export const SENSIBILIDADES = Object.freeze(['normal', 'pessoal', 'sensivel']);
export const ESTADOS = Object.freeze(['ativo', 'contestado', 'arquivado']);
export const TIPOS_V2 = Object.freeze(['episode', 'procedure']);

/** Chave da fase: off (padrão; qualquer outro valor também) ou ativo. */
export function memoriaV2Ligada(env = process.env) {
  return String(env?.YUI_MEMORIA_V2 ?? '').trim().toLowerCase() === 'ativo';
}

/** Precedência (doc 04 §4): maior = mais forte. dono_disse > ferramenta verificada > observação repetida > web > inferência. */
const PRECEDENCIA = Object.freeze({ dono_disse: 5, ferramenta: 4, observado: 3, web: 2, inferido: 1 });
export const precedencia = (origem) => PRECEDENCIA[origem] ?? 0;

const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Credenciais: NUNCA gravam (nem com pedido). Conservador: palavra de segredo seguida de valor, ou formato típico de chave/token/cartão.
const CREDENCIAL_PALAVRA = /\b(?:senha|password|passwd|pwd|pin|token|api[\s_-]?key|chave\s+(?:de\s+)?(?:api|acesso|secreta|privada)|secret|segredo|codigo\s+de\s+verificacao|2fa|otp|cvv|cvc)\b/;
const CREDENCIAL_FORMATO = [
  /\b(?:sk|pk|rk|ghp|gho|xox[abp]|AKIA)[-_][A-Za-z0-9_-]{8,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, // JWT
  /\b(?:\d[ -]?){13,19}\b/, // número de cartão
];
/** O que a Yui diz quando pedem para guardar uma senha, código ou chave. */
export const AVISO_CREDENCIAL = 'Isso parece senha, código ou chave de acesso, e eu não guardo esse tipo de coisa na memória. Não salvei nada.';
export function ehCredencial(texto) {
  const bruto = String(texto ?? '').replace(/<(?:@[!&]?|#|a?:\w+:)\d+>/g, ' '); // menção, canal e emoji do Discord têm um número comprido que não é cartão
  return CREDENCIAL_PALAVRA.test(semAcento(bruto)) || CREDENCIAL_FORMATO.some((re) => re.test(bruto));
}

// Sensível (saúde, finanças, documentos): só grava com pedido explícito do dono.
const SENSIVEL_RE = /\b(?:diagnostic\w*|doenca|remedio|medicament\w*|tratamento|terapia|psiquiatr\w*|depressao|ansiedade|exame|hiv|cancer|salario|divida|emprestimo|saldo|conta\s+bancaria|investiment\w*|renda|cpf|rg|passaporte|religiao|orientacao\s+sexual)\b/;
export function ehSensivel(texto) { return SENSIVEL_RE.test(semAcento(texto)); }

const LEMBRA_RE = /^\s*(?:yui[\s,:]+)?(?:lembra|lembre|lembre-se|grava|guarda|anota)\s+(?:de\s+)?que\s+(.{3,500})$/i;
const PREFERENCIA_RE = /\b(?:prefiro|prefere|gosto|nao gosto|odeio|adoro|quero sempre|sempre quero|nunca quero|detesto)\b/;

/** "lembra que..." do dono -> { classe: 'fato'|'preferencia', conteudo }. Outra fala = null. */
export function detectarLembra(texto) {
  const m = LEMBRA_RE.exec(String(texto ?? '').trim());
  if (!m) return null;
  const conteudo = m[1].replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  return { classe: PREFERENCIA_RE.test(semAcento(conteudo)) ? 'preferencia' : 'fato', conteudo };
}

/**
 * Item novo contradiz um existente do mesmo assunto (doc 04 §4). Automático só quando a origem nova é ESTRITAMENTE mais forte e
 * nenhum dos dois é decisão nem preferência. Nunca por ser mais recente.
 * @returns {'substituir'|'contestar'}
 */
export function resolverConflito(antigo, novo) {
  const protegido = (m) => m?.type === 'decision' || m?.type === 'preference' || m?.classe === 'preferencia';
  if (protegido(antigo) || protegido(novo)) return 'contestar';
  return precedencia(novo?.origem) > precedencia(antigo?.origem) ? 'substituir' : 'contestar';
}

/**
 * A política de gravação (doc 04 §3). Pura: diz se e como gravar.
 * @returns {{ grava: false, motivo: 'credencial'|'sensivel'|'vazio'|'origem' } | { grava: true, type: string, tipoV2: string|null, classe: string, confianca: number, sensibilidade: string }}
 */
export function politicaDeGravacao({ texto, origem, classe = null, tipo = null, pedidoExplicito = false }) {
  const t = String(texto ?? '').trim();
  if (!t) return { grava: false, motivo: 'vazio' };
  if (!ORIGENS.includes(origem)) return { grava: false, motivo: 'origem' };
  if (ehCredencial(t)) return { grava: false, motivo: 'credencial' };
  const sensivel = ehSensivel(t);
  if (sensivel && !(pedidoExplicito && origem === 'dono_disse')) return { grava: false, motivo: 'sensivel' };
  const sensibilidade = sensivel ? 'sensivel' : 'normal';
  // Ferramenta e web: só episódio (não vira fato sozinho).
  if (origem === 'ferramenta' || origem === 'web') {
    return { grava: true, type: 'note', tipoV2: 'episode', classe: 'fato', confianca: origem === 'ferramenta' ? 0.9 : 0.6, sensibilidade };
  }
  if (origem === 'dono_disse') {
    const c = classe === 'preferencia' ? 'preferencia' : 'fato';
    return { grava: true, type: c === 'preferencia' ? 'preference' : 'fact', tipoV2: tipo === 'procedure' ? 'procedure' : null, classe: c, confianca: 1, sensibilidade };
  }
  // observado / inferido: hipótese (inferido) ou inferência (observado) até o "sim" do dono.
  return { grava: true, type: 'note', tipoV2: tipo === 'procedure' ? 'procedure' : null, classe: origem === 'inferido' ? 'hipotese' : 'inferencia', confianca: origem === 'inferido' ? 0.4 : 0.6, sensibilidade };
}
