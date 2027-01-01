// A pergunta veio por VOZ ("Falar com a Yui" do Yui Desktop: a tecla hoje, o nome dela depois). O app manda o cabeçalho X-Yui-Voz: 1 só nos pedidos desse turno, e a
// resposta vai ser FALADA: sem isto ela escreveria lista, tabela e link, que não servem para o ouvido, e o app fala só o começo.
// É só uma linha a mais no contexto: nada muda em ferramentas, memória, limites ou permissões. Puro.

/** X-Yui-Voz: só "1" vale. Ausente ou qualquer outro valor = pergunta digitada (nunca 400, nunca lança). */
export function veioPorVoz(headers) {
  try { return headers?.['x-yui-voz'] === '1'; } catch { return false; }
}

export const LINHA_DA_VOZ = 'ESTA RESPOSTA VAI SER FALADA: o dono perguntou por voz e vai ouvir, sem olhar para a tela. Responda em uma a três frases curtas, do jeito que se fala. '
  + 'Não use lista, tabela, título, código, link nem emoji. Com muito conteúdo, diga o principal e ofereça contar o resto. A pergunta foi transcrita: se uma palavra parecer trocada, '
  + 'entenda pelo sentido, e só confirme quando isso mudar o que vai ser feito. Se ele pedir um texto pronto (código, lista, mensagem), entregue o texto completo e comece com uma frase que o resuma.';

/** A linha do contexto do turno, ou vazio. */
export const linhaDaVoz = (porVoz) => (porVoz === true ? LINHA_DA_VOZ : '');
