// O PERFIL e o CONSENTIMENTO do amigo na live (etapa 2, docs/fases/PROPOSTA_YUI_LIVE_AMIGOS.md §3.3 e §3.8). PURO: sem arquivo, sem rede, sem relógio.
//
// O perfil é uma LISTA FECHADA (nada de texto livre) e só tem o que o amigo escolhe:
//   puxarAssunto: 'desligado' | 'pouco' | 'padrao'  (nunca acima do teto global; o teto é da etapa 3)
//   soChamado:    true | false                      (só responder quando chamam pelo nome)
//   evitar:       subconjunto de ASSUNTOS            (assuntos que a Yui evita no chat daquele canal)
// O "jeito de falar" NÃO é configurável (decisão do Braga, 27/11, pergunta 17): a Yui tem uma persona só.

/** A versão do TEXTO do consentimento. Mudou o texto: sobe o número e todo amigo concorda de novo. */
export const POLITICA_VERSAO = 1;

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

/** A política de privacidade só vale como "publicada" se for um endereço https:// bem formado, sem espaços. */
export function politicaPublicada(env = process.env) {
  const bruto = String(env?.YUI_LIVE_AMIGOS_POLITICA_URL ?? '').trim();
  if (!bruto || /\s/.test(bruto) || bruto.length > 300) return null;
  try {
    const u = new URL(bruto);
    if (u.protocol !== 'https:' || !u.hostname.includes('.') || u.username || u.password) return null;
    return { url: u.href, versao: POLITICA_VERSAO };
  } catch { return null; }
}

/** O texto do consentimento (proposta §3.8). O amigo só passa a usar a Yui depois de tocar em "Concordo" neste texto. */
export function textoDoConsentimento(politica) {
  return [
    'Antes de usar a Yui na live, leia e decida:',
    '• Quem responde por isto: o Braga, dono da Yui. Fale com ele por aqui, nesta DM.',
    '• O que ela faz: lê o chat da live do seu canal e responde nele. O texto do chat vai para um provedor de IA na nuvem para gerar as respostas; lá valem as condições e a retenção do provedor, e a Yui não promete o que não controla.',
    '• Ela avisa na live que é uma IA que lê o chat.',
    '• O que a Yui guarda: o seu vínculo (ID do Discord e do canal), este aceite (versão e data), o seu perfil e uma auditoria só com códigos. O chat não fica guardado. O nome do canal não é guardado.',
    `• Política de privacidade da Yui: <${politica.url}>`,
    `• Termos de Serviço do YouTube: <${LINK_TERMOS_YOUTUBE}>`,
    `• Política de Privacidade do Google: <${LINK_PRIVACIDADE_GOOGLE}>`,
    '• Como sair: "retirar meu consentimento da live" (apaga o aceite e o perfil e deixa o vínculo parado). Como apagar tudo: "apagar meus dados da live".',
    `Versão do texto: ${politica.versao}. Tocar em "Concordo" vale só para esta versão; se ela mudar, você decide de novo.`,
  ].join('\n');
}
