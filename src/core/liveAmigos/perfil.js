// O PERFIL e o CONSENTIMENTO do amigo na live (etapa 2, docs/fases/PROPOSTA_YUI_LIVE_AMIGOS.md §3.3 e §3.8). PURO: sem arquivo, sem rede, sem relógio.
//
// O perfil é uma LISTA FECHADA (nada de texto livre) e só tem o que o amigo escolhe:
//   puxarAssunto: 'desligado' | 'pouco' | 'padrao'  (nunca acima do teto global; o teto é da etapa 3)
//   soChamado:    true | false                      (só responder quando chamam pelo nome)
//   evitar:       subconjunto de ASSUNTOS            (assuntos que a Yui evita no chat daquele canal)
// O "jeito de falar" NÃO é configurável (decisão do Braga, 27/11, pergunta 17): a Yui tem uma persona só.
import { urlSegura } from './politicaUrl.js';

/** A versão do TEXTO do consentimento. Mudou o texto: sobe o número e todo amigo concorda de novo. */
export const POLITICA_VERSAO = 1;

/** O aceite vale por este tempo; depois disso é preciso concordar de novo (a validade é conferida a cada processamento, não só no aceite). */
export const CONSENTIMENTO_VALIDADE_MS = 365 * 86_400_000;

export const PUXAR_ASSUNTO = Object.freeze(['desligado', 'pouco', 'padrao']);
export const ASSUNTOS = Object.freeze(['politica', 'religiao', 'spoilers', 'outros-jogos']);
const ROTULO_ASSUNTO = Object.freeze({ politica: 'política', religiao: 'religião', spoilers: 'spoilers', 'outros-jogos': 'outros jogos' });

/** O perfil de quem ainda não escolheu nada: o mais contido (puxa pouco assunto, responde a todos, nenhum assunto extra evitado). */
export const PERFIL_PADRAO = Object.freeze({ puxarAssunto: 'pouco', soChamado: false, evitar: Object.freeze([]) });

export const CHAVES_DO_PERFIL = Object.freeze(['versao', 'puxarAssunto', 'soChamado', 'evitar', 'atualizadoEm']);

const ordenar = (lista) => ASSUNTOS.filter((a) => lista.includes(a));

/** O perfil de verdade (puxarAssunto, soChamado, evitar) é válido? Só aceita valores da lista fechada, sem repetição e sem chave extra. */
export function perfilValido(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  if (!PUXAR_ASSUNTO.includes(p.puxarAssunto)) return false;
  if (typeof p.soChamado !== 'boolean') return false;
  if (!Array.isArray(p.evitar) || p.evitar.some((a) => !ASSUNTOS.includes(a)) || new Set(p.evitar).size !== p.evitar.length) return false;
  return true;
}

/** Junta as mudanças pedidas ao perfil atual (ou ao padrão). Devolve só os três campos, ou null se algo sair da lista. */
export function aplicarMudancas(atual, mudancas) {
  const base = perfilValido(atual) ? atual : PERFIL_PADRAO;
  const novo = {
    puxarAssunto: mudancas?.puxarAssunto ?? base.puxarAssunto,
    soChamado: mudancas?.soChamado ?? base.soChamado,
    evitar: mudancas?.evitar ? ordenar([...mudancas.evitar]) : [...base.evitar],
  };
  return perfilValido(novo) ? novo : null;
}

const PUXAR_TEXTO = Object.freeze({ desligado: 'não puxar assunto', pouco: 'puxar pouco assunto', padrao: 'puxar assunto no ritmo padrão' });

/** O resumo do perfil, em português, para o próprio amigo. Só os campos fechados; nada de dados de outra pessoa. */
export function resumoDoPerfil(p) {
  const perfil = perfilValido(p) ? p : PERFIL_PADRAO;
  const evitar = perfil.evitar.length ? perfil.evitar.map((a) => ROTULO_ASSUNTO[a]).join(', ') : 'nenhum';
  return [
    `• Puxar assunto: ${PUXAR_TEXTO[perfil.puxarAssunto]}`,
    `• Responder só quando chamam pelo nome: ${perfil.soChamado ? 'sim' : 'não'}`,
    `• Assuntos que evito no seu chat: ${evitar}`,
  ].join('\n');
}

/**
 * A PRÉVIA de como a Yui vai se comportar, montada só com frases fixas (nenhuma IA, nenhuma chamada): mostra o efeito do perfil, não o tom,
 * porque o jeito de falar é o mesmo em todo lugar.
 */
export function previaDoPerfil(p) {
  const perfil = perfilValido(p) ? p : PERFIL_PADRAO;
  const linhas = [];
  linhas.push(perfil.soChamado
    ? 'Ela só responde a quem chamar "Yui" no chat.'
    : 'Ela responde a quem falar com ela, não só a quem a chama pelo nome.');
  linhas.push(perfil.puxarAssunto === 'desligado'
    ? 'Ela nunca puxa assunto sozinha: só fala quando falam com ela.'
    : perfil.puxarAssunto === 'pouco'
      ? 'Ela puxa assunto de vez em quando, com calma.'
      : 'Ela puxa assunto no ritmo padrão (sempre abaixo do teto da Yui).');
  linhas.push(perfil.evitar.length
    ? `Se o chat for para ${perfil.evitar.map((a) => ROTULO_ASSUNTO[a]).join(', ')}, ela muda de assunto com educação.`
    : 'Nenhum assunto está na lista de evitar.');
  linhas.push('O jeito de falar é o mesmo da Yui em todo lugar; ele não muda com o perfil. Mudanças valem a partir da próxima live.');
  return linhas.join('\n');
}

export const LINK_TERMOS_YOUTUBE = 'https://www.youtube.com/t/terms';
export const LINK_PRIVACIDADE_GOOGLE = 'https://policies.google.com/privacy';

/** O provedor de IA (texto curto, YUI_LIVE_AMIGOS_PROVEDOR), ou null. Sem ele, o aceite não é apresentado: o amigo precisa saber para quem o chat vai. */
export function provedorConfigurado(env = process.env) {
  const cru = String(env?.YUI_LIVE_AMIGOS_PROVEDOR ?? '');
  if (/[\u0000-\u001f\u007f]/.test(cru)) return null; // quebra de linha ou controle no nome: recusado, não consertado
  const bruto = cru.replace(/\s+/g, ' ').trim();
  if (bruto.length < 2 || bruto.length > 60 || !/^[\p{L}\p{N} ._()+/-]+$/u.test(bruto)) return null;
  return bruto;
}

/**
 * O que a política precisa para valer: endereço https seguro (politicaUrl.js) E provedor de IA informado. Sem os dois, nada de termos e nenhum aceite vale.
 * @returns {{ url: string, versao: number, provedor: string } | null}
 */
export function politicaPublicada(env = process.env) {
  const u = urlSegura(env?.YUI_LIVE_AMIGOS_POLITICA_URL);
  const provedor = provedorConfigurado(env);
  return u && provedor ? { url: u.href, versao: POLITICA_VERSAO, provedor } : null;
}

const MAX_PARTE = 1800;
function dividir(paragrafos) {
  const partes = [];
  let atual = '';
  for (const p of paragrafos) {
    if (atual && atual.length + p.length + 1 > MAX_PARTE) { partes.push(atual); atual = p; } else atual = atual ? `${atual}\n${p}` : p;
  }
  if (atual) partes.push(atual);
  return partes;
}

/**
 * O TEXTO DOS TERMOS, versão 1 (redação da Liz, 28/11/2026), em partes que cabem numa DM do Discord. `aceite` = false é a versão de INFORMAÇÃO (sem a frase do "Concordo").
 * @returns {string[]}
 */
export function partesDoConsentimento(politica, { aceite = true } = {}) {
  const linhas = [
    `Termos de Participação — Yui Live com Amigos (versão ${politica.versao})`,
    'Antes de participar da utilização da Yui na live, leia estas informações e decida livremente se deseja concordar.',
    '1. Responsável: o responsável pela Yui é Mauro Braga, proprietário do sistema. Para dúvidas, solicitações ou questões sobre seus dados, fale com ele por esta conversa privada no Discord.',
    `2. O que a Yui faz: pode acompanhar as mensagens do chat da live do seu canal e publicar respostas nesse chat. Para gerar respostas, o conteúdo das mensagens processadas é enviado a um provedor de inteligência artificial externo, na nuvem (${politica.provedor}), que tem suas próprias condições de uso, políticas de privacidade e regras de retenção. A Yui não controla integralmente as práticas do provedor e não promete condições fora do seu controle.`,
    '3. Transparência: a Yui informa publicamente que é uma inteligência artificial que acompanha e responde ao chat. As respostas são automáticas e podem ter erros ou imprecisões.',
    '4. Dados armazenados: seu identificador do Discord; o identificador do canal autorizado; seu consentimento (versão e data); seu perfil de preferências; registros técnicos de auditoria só com códigos, sem o conteúdo das mensagens. O nome do canal não é armazenado. O chat não é mantido como histórico pela Yui, mas durante o processamento as mensagens são transmitidas ao provedor externo.',
    '5. Seu perfil: frequência com que a Yui pode puxar assunto (desligado, pouco ou padrão); responder só quando chamado (sim/não); assuntos a evitar (política, religião, spoilers, outros jogos). O perfil é privado e o proprietário da Yui não o consulta. As preferências não permitem ignorar as regras da live nem os limites de segurança.',
    `6. Política de privacidade: <${politica.url}>. Recomendamos também: Termos do YouTube <${LINK_TERMOS_YOUTUBE}> e Política de Privacidade do Google <${LINK_PRIVACIDADE_GOOGLE}>.`,
    "7. Retirada e exclusão: 'retirar meu consentimento da live' interrompe o tratamento, apaga aceite e perfil e deixa o vínculo suspenso. 'apagar meus dados da live' remove o vínculo e os dados pessoais associados, ressalvadas obrigações legítimas de retenção. Nenhuma das duas exige autorização do proprietário.",
    '8. Consentimento e atualização: a autorização administrativa para participar não é consentimento para tratamento de dados; só você pode consentir. O aceite é voluntário, individual e vinculado à versão deste documento. Se os termos mudarem, uma nova confirmação é necessária antes de qualquer processamento.',
  ];
  if (aceite) linhas.push('Ao selecionar Concordo, você confirma que leu e compreendeu estas condições e consente com o tratamento descrito.');
  return dividir(linhas);
}

/** Os termos numa peça só (para testes e leitura); a Yui manda `partesDoConsentimento`. */
export const textoDoConsentimento = (politica, opcoes) => partesDoConsentimento(politica, opcoes).join('\n');

/**
 * O aceite deste vínculo vale AGORA? Condição dinâmica de autorização: confere a versão do texto, o provedor a que o amigo concordou, a data (válida, não futura)
 * e a validade. Quem decide algo que depende do consentimento chama isto NA HORA, nunca guarda o resultado.
 */
export function consentimentoVigente(consentimento, politica, agora = Date.now()) {
  const c = consentimento;
  if (!politica || !c || typeof c !== 'object' || c.versao !== politica.versao || typeof c.aceitoEm !== 'string') return { ok: false, motivo: c ? 'versao-antiga' : 'sem-aceite' };
  if (String(c.provedor ?? '').toLowerCase() !== String(politica.provedor ?? '').toLowerCase()) return { ok: false, motivo: 'provedor-mudou' };
  const t = Date.parse(c.aceitoEm);
  if (!Number.isFinite(t) || t > agora + 5 * 60_000) return { ok: false, motivo: 'data-invalida' };
  if (agora - t > CONSENTIMENTO_VALIDADE_MS) return { ok: false, motivo: 'vencido' };
  return { ok: true, motivo: null };
}
