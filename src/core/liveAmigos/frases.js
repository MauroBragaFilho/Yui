// AS FRASES da Yui na live dos amigos, etapa 1 (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA1.md §4). PURA: só reconhece o texto, não decide nada.
//
// Do dono: autorizar, listar, revogar e recomeçar (arquivo ilegível). De qualquer pessoa: "apagar meus dados da live".
// Os IDs só são aceitos no formato imutável: Discord (17 a 20 dígitos, ou a menção <@id>) e canal do YouTube (UC + 22, ou o link /channel/UC...).
// @handle e link de vídeo são recusados (resolvê-los exigiria chamar o YouTube, o que a etapa 1 não faz).

import { ASSUNTOS, PUXAR_ASSUNTO } from './perfil.js';

export const RE_DISCORD_ID = /^\d{17,20}$/;
export const RE_CANAL_ID = /^UC[A-Za-z0-9_-]{22}$/;
export const RE_CODIGO = /^amigo-[a-z2-9]{16}$/;

const limpar = (texto) => String(texto ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const PADROES = [
  ['autorizar', /^autoriz(?:a|ar|e)\s+(?:o\s+|a\s+)?amig[oa]\s+da\s+live\b\s*(.*)$/],
  ['listar', /^(?:lista|listar|liste|mostra|mostrar|mostre)\s+(?:os\s+|as\s+)?amig[oa]s\s+da\s+live$/],
  ['revogar', /^revog(?:a|ar|ue)\s+(?:o\s+|a\s+)?amig[oa]\b(?:\s+da\s+live)?\s*(.*)$/],
  ['recomecar', /^recome[cç](?:a|ar|e)\s+(?:os\s+)?vinculos\s+da\s+live$/],
  ['apagar_meus_dados', /^(?:apag(?:a|ar|ue)|exclu(?:i|ir|a))\s+(?:os\s+)?meus\s+dados\s+da\s+live$/],
  // Etapa 2 (do próprio amigo): consentimento e perfil. A frase NUNCA consente: ela só abre a tela com o texto e o botão "Concordo".
  ['consentir', /^(?:ver|mostrar|mostra|mostre|aceitar|aceito|aceita)\s+(?:os\s+)?termos\s+da\s+live$/],
  ['retirar_consentimento', /^(?:retirar|retira|retire|revogar|revoga|revogue)\s+(?:o\s+)?meu\s+consentimento\s+(?:da|na|para\s+a)\s+live$/],
  ['ver_perfil', /^(?:ver|mostrar|mostra|mostre)\s+(?:o\s+)?meu\s+perfil\s+da\s+live$/],
  // Direitos do titular (revisão da Liz): ACESSO ("meus dados da live") e INFORMAÇÃO sobre o tratamento. A CORREÇÃO é o "mudar meu perfil" acima.
  ['acessar_dados', /^(?:(?:ver|mostrar|mostra|mostre|quais\s+sao)\s+)?(?:os\s+)?meus\s+dados\s+da\s+live$/],
  ['informar', /^(?:como\s+(?:a\s+yui\s+)?(?:trata|usa)\s+(?:os\s+)?meus\s+dados\s+da\s+live|informacao\s+(?:sobre\s+)?(?:o\s+)?tratamento\s+(?:dos\s+)?(?:meus\s+)?dados\s+da\s+live|ver\s+(?:a\s+)?informacao\s+sobre\s+(?:o\s+)?tratamento\s+da\s+live)$/],
  ['mudar_perfil', /^(?:mudar|muda|mude|alterar|altera|altere|ajustar|ajusta|ajuste)\s+(?:o\s+)?meu\s+perfil\s+da\s+live\b\s*[:\-]?\s*(.*)$/],
];

/** As frases que QUALQUER pessoa pode mandar (sempre só sobre o PRÓPRIO vínculo, conferido no serviço). As outras são só do dono. */
export const FRASES_DE_AMIGO = Object.freeze(new Set(['apagar_meus_dados', 'consentir', 'retirar_consentimento', 'ver_perfil', 'mudar_perfil', 'acessar_dados', 'informar']));

const SEM_ESPACO = (s) => s.replace(/-/g, ' ');
const ASSUNTO_POR_TEXTO = new Map([...ASSUNTOS.map((a) => [SEM_ESPACO(a), a]), ['religiao', 'religiao']]);

/**
 * O "mudar perfil" em lista fechada, separado por ";" ou ",": "puxar assunto pouco; so responder quando me chamam sim; evitar politica, spoilers".
 * Qualquer pedaço fora da lista deixa a frase inteira inválida (nada é aplicado pela metade). O texto já vem sem acento e em minúsculas.
 * @returns {{ mudancas: { puxarAssunto?: string, soChamado?: boolean, evitar?: string[] }, formatoInvalido: boolean }}
 */
export function lerMudancasDePerfil(resto) {
  const mudancas = {};
  const texto = String(resto ?? '').trim();
  if (!texto) return { mudancas, formatoInvalido: true };
  let invalido = false;
  // "evitar" pode levar vários assuntos separados por vírgula; os outros ficam separados por ";".
  for (const parte of texto.split(';').map((x) => x.trim()).filter(Boolean)) {
    let m;
    if ((m = /^puxar\s+assunto\s+(\S+)$/.exec(parte))) {
      const v = m[1] === 'normal' ? 'padrao' : m[1];
      if (PUXAR_ASSUNTO.includes(v) && mudancas.puxarAssunto === undefined) mudancas.puxarAssunto = v; else invalido = true;
    } else if ((m = /^(?:so\s+responder|responder\s+so)\s+quando\s+(?:me\s+)?(?:chamam|chamarem)(?:\s+pelo\s+nome)?\s+(sim|nao)$/.exec(parte))) {
      if (mudancas.soChamado === undefined) mudancas.soChamado = m[1] === 'sim'; else invalido = true;
    } else if ((m = /^evitar\s+(.+)$/.exec(parte))) {
      if (mudancas.evitar !== undefined) { invalido = true; continue; }
      if (m[1] === 'nada' || m[1] === 'nenhum') { mudancas.evitar = []; continue; }
      const itens = m[1].split(/\s*(?:,|\be\b)\s*/).map((x) => x.trim()).filter(Boolean);
      const lista = itens.map((i) => ASSUNTO_POR_TEXTO.get(i));
      if (!itens.length || lista.some((x) => !x) || new Set(lista).size !== lista.length) invalido = true; else mudancas.evitar = lista;
    } else {
      invalido = true;
    }
  }
  return { mudancas, formatoInvalido: invalido || !Object.keys(mudancas).length };
}

/** O ID do Discord de um trecho: "123..." ou "<@123...>" / "<@!123...>". */
export function idDoDiscord(trecho) {
  const t = String(trecho ?? '').trim();
  const m = /^<@!?(\d{17,20})>$/.exec(t);
  if (m) return m[1];
  return RE_DISCORD_ID.test(t) ? t : null;
}

/** O ID do canal de um trecho: "UC..." ou o link youtube.com/channel/UC... (com ou sem https/www). Qualquer outro link: null. */
export function idDoCanal(trecho) {
  const t = String(trecho ?? '').trim();
  if (RE_CANAL_ID.test(t)) return t;
  const m = /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})\/?(?:[?#].*)?$/i.exec(t);
  return m && RE_CANAL_ID.test(m[1]) ? m[1] : null;
}

/**
 * Reconhece uma frase. Devolve null quando o texto não é uma frase da live dos amigos (a conversa segue normal).
 * @returns {null | { acao: string, discordId?: string|null, canalId?: string|null, codigo?: string|null, formatoInvalido?: boolean }}
 */
export function reconhecerFrase(texto) {
  const original = limpar(texto);
  if (!original || original.length > 300) return null;
  const chave = semAcento(original);
  for (const [acao, re] of PADROES) {
    const m = re.exec(chave);
    if (!m) continue;
    // O resto da frase é lido do ORIGINAL (o ID do canal diferencia maiúsculas), na mesma posição.
    const resto = m[1] !== undefined ? original.slice(original.length - m[1].length).trim() : '';
    if (acao === 'autorizar') {
      const p = /^(\S+)\s+(?:(?:no\s+|o\s+)?canal\s+)?(\S+)$/i.exec(resto);
      const discordId = p ? idDoDiscord(p[1]) : null;
      const canalId = p ? idDoCanal(p[2]) : null;
      return { acao, discordId, canalId, formatoInvalido: !discordId || !canalId };
    }
    if (acao === 'revogar') {
      const alvo = resto.split(' ')[0] ?? '';
      const codigo = RE_CODIGO.test(alvo.toLowerCase()) ? alvo.toLowerCase() : null;
      const discordId = codigo ? null : idDoDiscord(alvo);
      return { acao, codigo, discordId, formatoInvalido: !codigo && !discordId };
    }
    if (acao === 'mudar_perfil') return { acao, ...lerMudancasDePerfil(m[1]) };
    return { acao };
  }
  return null;
}
