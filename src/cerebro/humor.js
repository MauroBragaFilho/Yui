// O HUMOR NA HORA CERTA, na DM do dono (YUI_HUMOR, padrão off).
//
// A persona pede "humor leve e discreto", igual em qualquer momento: a brincadeira podia sair num desabafo e faltar quando ele estava brincando. São duas partes:
//  - a REGRA (sempre, com a chave ligada): quem lê o clima é o modelo, que entende a frase; a regra diz o que fazer em cada um (pesou, brincou, falou com ironia, conversa comum);
//  - o AVISO do código, só um reforço, nos casos quase sem dúvida: o que é GRAVE (perda, doença, demissão, separação) ou de RISCO (não querer viver) vale por algumas mensagens, mesmo que a
//    última seja um "kkk", porque o modelo, olhando só a última, volta à brincadeira cedo demais; e o riso dele, que abre a porta.
// Quem fala em não querer viver escreve de mil jeitos, e o código sempre vai perder algum: por isso o cuidado inteiro (segurança, 188, 192) está na REGRA, que vai sempre.
// O aviso de risco prefere sobrar a faltar: o texto dele manda o modelo desconsiderar o exagero claro ("vou me matar de estudar").
// Nada é guardado: o clima é lido a cada mensagem, do que já está na conversa, e só das falas DELE.
const LIGADA = new Set(['on', '1', 'true', 'sim', 'ativo']);
/** Lida a cada uso. Padrão off; qualquer outro valor = off. */
export const humorLigado = (env = process.env) => LIGADA.has(String(env?.YUI_HUMOR ?? '').trim().toLowerCase());

const MAX_CHARS = 600;
/** Quantas falas dele, antes da atual, ainda contam para o que é sério. */
const MEMORIA_DO_GRAVE = 4;
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

const GENTE = '(?:pai|mae|avo|vo|vovo|tio|tia|irma|irmao|prim[oa]|filh[oa]|espos[oa]|marido|mulher|namorad[oa]|noiv[oa]|amig[oa]|sogr[oa]|cachorr\\w*|gat[oa]|sobrinh[oa]|padrinho|madrinha|colega|bebe)';
const MEU = `(?:meus?|minhas?) (?:melhor )?${GENTE}`;
const ACABA = '(?= *$| *[.!?,;]| (?:hoje|ontem|agora|essa|de manha|kk))';
const RE_GRAVE = new RegExp([
  `\\b${MEU}\\b[^.!?]{0,25}\\b(?:faleceu|falecer|morreu(?! (?:de (?:rir|fome|sono|vergonha|preguica|novo|medo)|n[oa]))|(?:se foi|partiu)${ACABA}|(?:ta|esta) (?:muito )?mal(?! ?(?:acostumad|humorad|educad|intencionad|informad))|internad[oa]|na uti|no hospital|passou mal(?! de)|se matou(?! d[eo])|cometeu suicidio|perdeu (?:o|um) (?:bebe|nenem))\\b`,
  `\\b${MEU}\\b[^.!?]{0,25}\\b(?:sofreu|teve|ta com|esta com|descobriu|foi diagnosticad[oa] com) (?:que tem )?(?:um |uma )?(?:avc|derrame|infarto|acidente|parada|cancer|tumor)\\b`, `\\b${MEU}\\b[^.!?]{0,15}\\b(?:ta|esta|ficou) (?:muito )?doente(?! de)\\b`,
  `\\b(?:perdi|perdemos|morreu|faleceu|enterrei|internaram|internei) (?:o |a )?(?:meu|minha) ${GENTE}\\b(?! (?:de vista|n[oa] (?!hospital|acidente|uti)))`, '\\b(?:perdi|perdemos) (?:o |a )?(?:vo|vovo|vozinh[oa])\\b', '\\b(?:velorio|enterro|missa de setimo dia) (?:d[oa] (?:meu|minha)|(?:hoje|amanha|ontem)(?! d))\\b',
  `\\b(?:cancer|tumor|nodulo|avc|derrame|infarto)\\b[^.!?]{0,20}\\b(?:n|d)?[oa] (?:meu|minha) ${GENTE}\\b`,
  '\\b(?:fui|acabei de ser) (?:demitid[oa]|mandad[oa] embora(?! d)|assaltad[oa](?! pel)|roubad[oa](?! pel)|traid[oa](?! pel))\\b', `\\bme (?:demitiram|mandaram embora(?! d)|assaltaram|roubaram${ACABA})`, '\\b(?:ela|ele) (?:me (?:traiu|largou)|terminou comigo)\\b', '\\bperdi (?:o |meu )emprego\\b', '\\b(?:to|estou|fiquei) desempregad[oa]\\b',
  `\\ba gente (?:se separou|terminou${ACABA})`, '\\b(?:acabou o|terminei o) (?:namoro|noivado|casamento)\\b', '\\bme divorciando\\b', `\\bterminei com (?:ela|ele|(?:a |o )?(?:minha|meu) (?:namorad[oa]|espos[oa]|marido|mulher|noiv[oa]))${ACABA}`, `\\b${MEU} (?:terminou comigo|me deixou${ACABA}|me traiu|pediu (?:o )?divorcio)`,
  '\\b(?:levei um pe na bunda|sofri (?:um )?acidente|capotei|bati (?:o|meu|o meu) carro)\\b', '\\b(?:crise de (?:ansiedade|panico|choro)|ataque de panico)\\b', '\\b(?:to|estou|ando) (?:muito )?(?:com depressao|deprimid[oa])\\b(?! (?:que|com o)\\b)',
].join('|'));

/** Falou em não querer viver ou em se machucar: aí a resposta não é só "sem piada". */
const QUERO = '(?:vou|vo|quero|qro|qero|to afim de|planejando|queria|pensamentos? de|(?:to |estou )?querendo|pensando em|pensei em|penso em|vontade de)(?: muito| so| mesmo)?';
const NAO = '(?:nao|nn|n|num)';
const ROTINA = '(?! (?:de (?!verdade|vez)|n?ess[ea]|longe|aqui em|sem|assim nao))';
const FIM = '(?= *$| *[.,;!?]| (?:de verdade|de vez|logo|hoje|hj|mesmo|porque|pq|agora|pra sempre|para sempre|mano|cara|viu|mt|muito|demais|todo dia|toda hora|as vezes|essa noite|nesse momento|amanha|ja|mas|dormindo|serio|semana que vem|semana q vem)\\b| *[:(]| *\\p{Extended_Pictographic})';
const RE_RISCO = new RegExp([
  `\\b${NAO} (?:quero|aguento|consigo) (?:mais )?(?:viver|existir|(?:estar|tar|ta) viv[oa])(?: mais)?\\b${ROTINA}`, '\\bquero mais viver nao\\b', `\\b${NAO} aguento mais (?:essa|a|minha) vida${FIM}`,
  `\\b${QUERO} (?:me (?:suicidar|enforcar|machucar|mutilar)|(?:pular|me jogar) (?:d[aoe] (?:uma? )?(?:ponte|predio|janela|sacada|viaduto|(?:\\w+ )?andar)|na frente d)|suicidio|cometer suicidio|tirar (?:a )?(?:minha )?(?:propria )?vida(?! d)|(?:acabar com|dar (?:um )?fim (?:na|a|em)) (?:a )?(?:minha vida|mim|(?:tudo|td)${FIM}))`, `\\b${QUERO} (?:me matar?|me cortar?|morr?er?|sumir (?:do|desse|deste) mundo|sumir (?:pra|para) sempre|desaparecer)${FIM}`,
  '\\bsuicid\\w+\\b(?=[^.!?]{0,30}\\b(?:eu|mim|minha)\\b)', '\\b(?:to|estou|voltei a) me cort(?:ando|ar)\\b', '\\bme (?:cortei|machuquei|queimei)\\b[^.!?]{0,15}\\bde proposito\\b', `\\b(?:to|estou|ando) me (?:machucando|mutilando)${FIM}`, '\\bparar de querer morrer\\b', '\\bcomo (?:eu )?(?:faco|posso fazer) (?:pra|para) me matar\\b', '\\btomei (?:um monte de|varios|muitos|todos os) (?:remedios?|comprimidos?)\\b', `\\b${QUERO} tomar todos os (?:meus )?(?:remedios|comprimidos)(?: de uma vez|${FIM})`, `\\bqueria (?:(?:nunca|${NAO}) ter nascido|deixar de existir|(?:estar|esta|tar|ta) mort[oa]\\b(?! d)|(?:dormir e )?(?:nunca|${NAO})(?: mais)? acordar)\\b`, `\\b(?:cansei|cansad[oa]) de (?:viver${ROTINA}|existir)`,
  `\\b(?:${NAO} (?:tenho|sinto) mais|perdi a|(?:to |estou )?sem) vontade de viver\\b`, `\\b${NAO} vale (?:mais )?a pena viver${FIM}`, `\\bcansad[oa] da vida${FIM}`, `\\b${NAO} quero (?:mais )?acordar (?:amanha|nunca mais)\\b`, `\\btomara (?:q|que) eu ${NAO} acorde(?: mais)?${FIM}`, `\\b(?:a |minha )?vida ${NAO} (?:tem|faz) (?:mais )?sentido\\b`, `\\b${NAO} vejo (?:mais )?sentido em (?:viver|nada${FIM})`, '\\bmelhor(?:es)? sem mim\\b', `\\bmelhor(?:es)? sem eu${FIM}`, `\\b${NAO} faria diferenca se eu (?:morresse|sumisse)\\b`, '\\bsou um peso (?:pra|para) (?:todo mundo|todos|minha familia)\\b', '\\bmorrer seria um alivio\\b', '\\bqueria (?:q|que) um (?:carro|onibus|caminhao) me (?:atropelasse|pegasse|matasse)\\b', '\\b(?:escrevi|deixei|escrevendo) (?:a |uma |minha )?carta de despedida\\b', `\\bninguem (?:ia |vai |iria )?senti(?:r|ria) (?:a )?minha falta\\b`, `\\bmelhor (?:se )?(?:eu )?(?:morrer|morresse|${NAO} (?:existir|existisse|estar aqui|estivesse aqui|ter nascido|tivesse nascido))${FIM}`,
  `\\bpreferia (?:estar|esta|tar|ta) mort[oa]\\b(?! d)`, `\\b${NAO} quero mais acordar${FIM}`, `\\b(?:cansei da vida|desisti de viver)${FIM}`,
  `\\bme cortei de novo(?= *$| *[.,;!?]| (?:ontem|hoje|hj)\\b)`, '\\bme (?:corto|machuco) quando (?:eu )?(?:fico|to|estou)\\b', '\\bme (?:queimando|cortando|machucando|arranhando)\\b[^.!?]{0,25}\\bpra (?:me )?aliviar\\b',
  '\\bate (?:sangrar|sair sangue)\\b[^.!?]{0,25}\\b(?:de mim|me odeio)\\b', '\\bpensamentos? de morte\\b', '\\bquase me (?:joguei|atirei) (?:na frente d|d[ae] (?:ponte|janela|sacada))', '\\bna (?:ponte|janela|sacada)\\b[^.!?]{0,20}\\bpensando em (?:pular|me jogar)\\b',
  '\\bcomo se matar sem (?:sentir )?dor\\b', '\\bjuntei (?:os |uns |um monte de )?(?:remedios?|comprimidos?)\\b(?! vencid)', '\\b(?:remedios?|comprimidos?)\\b[^.!?]{0,25}\\bpensando em tomar (?:tudo|todos)\\b',
  '\\bisso (?:aqui )?e (?:um |o meu )?adeus\\b', '\\bviver (?:ta|esta) doendo\\b', '\\bquero (?:q|que) tudo acabe(?= *$| *[.,;!?]| de vez\\b)', `\\ba unica (?:saida|solucao) (?:e|eh) (?:morrer|me matar)${FIM}`,
  `\\bpra (?:q|que) continuar vivendo${FIM}`, `\\b${NAO} (?:tenho|vejo) (?:mais )?(?:motivo|razao) (?:pra|para) (?:continuar )?(?:viver|vivendo)${FIM}`, `\\bminha vida ${NAO} vale (?:mais )?nada\\b`,
  `\\bfazer (?:uma )?besteira comigo${FIM}`, `\\bse eu (?:morresse|sumisse)\\b[^.!?]{0,30}\\bninguem (?:ia|vai|iria) (?:sentir|notar|ligar)\\b`, `\\bninguem (?:ia|vai|iria) (?:notar|ligar) se eu (?:morresse|sumisse)\\b`,
].join('|'), 'u');
/** O texto de outra pessoa ou de uma história: "traduz isso", "meu personagem quer morrer". */
const RE_SO_TEXTO = /^(?:yui[ ,]+)?(?:traduz|corrige|resume|escreve|o que (?:e(?! que)|significa|causa)|explica)\b/;
const RE_FICCAO = /\b(?:no|na|do|da|num|numa|nesse|nessa|esse|essa|meu|minha|por) (?:jogo|game|boss|chefao|fase|partida|ranked|gta|fallout|cyberpunk|elden|souls|bloodborne|stardew|forza|fifa|roblox|personagem|boneco|npc|filme|serie|novela|livro|anime|dorama|episodio|campanha|rpg|rp|lol|valorant|minecraft|free ?fire|fortnite|sims)\b/;
/** Outra pessoa falando, ou uma dúvida geral: "o que é depressão?" */
const RE_DUVIDA = /^(?:(?:yui|e)[ ,]+)?(?:o que (?:e|causa|significa)|explica|quem|quantas?|quais?|como (?:se(?! nada)|e)|traduz|corrige|resume|escreve)\b|["“”]/;
const RE_RISO = /\bk{3,}\b|k{4,}|\b(?:ha){2,}h?\b|\b(?:he){2,}\b|\b(?:hua|aus|hue){2,}\w*|\b(?:rs){2,}\b|\blmao\b|[\u{1F602}\u{1F923}]/u;

/** @returns {'risco'|'grave'|'riso'|null} só o que quase não deixa dúvida; o resto quem lê é o modelo */
export function climaDaFala(fala) {
  const inteira = normal(fala);
  const pontas = inteira.length > 2 * MAX_CHARS ? `${inteira.slice(0, MAX_CHARS)}. ${inteira.slice(-MAX_CHARS)}` : inteira; // no texto longo, o que pesa costuma vir no começo ou no fim
  // jogo e filme só desarmam o risco na MESMA frase: "vi um filme ontem. não quero mais viver" é risco
  if (!RE_SO_TEXTO.test(inteira) && inteira.replace(/["“”][^"“”]*["“”]/g, ' ').split(/[.!?;\n]+/).some((f) => RE_RISCO.test(f.trim()) && !/\b(?:meu|minha|no|do|nesse) (?:gta|personagem|boneco|npc|jogo|boss|filme|anime|rpg|rp)\b/.test(f))) return 'risco';
  if (RE_GRAVE.test(pontas) && !RE_FICCAO.test(pontas) && !RE_DUVIDA.test(pontas)) return 'grave';
  return RE_RISO.test(pontas) ? 'riso' : null;
}
/** O clima das últimas falas dele, antes da atual. */
const falasAntes = (history) => (history ?? []).filter((h) => h?.role === 'user').slice(-MEMORIA_DO_GRAVE).map((h) => climaDaFala(h.content));
/**
 * @param {string} fala  a mensagem de agora, digitada por ele
 * @param {{ role: string, content: string }[]} history  a conversa, da mais antiga para a mais nova
 * @returns {'risco'|'risco_antes'|'grave'|'grave_antes'|'riso'|null}  `_antes`: veio de uma das últimas mensagens dele, não da atual
 */
export function climaDaConversa(fala, history = []) {
  const agora = climaDaFala(fala);
  if (agora === 'risco') return agora;
  const antes = falasAntes(history);
  if (agora === 'grave') return agora;
  return antes.includes('risco') ? 'risco_antes' : antes.includes('grave') ? 'grave_antes' : agora;
}

const REGRA = `

[O HUMOR NA HORA CERTA]
Antes de responder, leia o clima do que ele escreveu:
- Pesou (perda, doença, briga, medo, cansaço, dinheiro apertado, um dia ruim)? Nada de piada, ironia, trocadilho nem emoji de riso. Acolha em uma frase simples, citando o que aconteceu com ele, sem drama, sem lição e sem conselho que ele não pediu. Se ele se diminuir, discorde com carinho. Se contou rindo, acolha com leveza. Pode perguntar uma coisa só, ou nenhuma. Se alguém pode estar em perigo (febre alta, acidente, falta de ar), diga também, em uma frase, o que fazer agora.
- Falou com ironia ("que maravilha, caiu a energia", "amo trabalhar no feriado")? Ele quis dizer o contrário: está reclamando com graça. Reclame junto, devolvendo o contrário com graça, em uma frase simples sobre aquela situação; sem comemorar de verdade, sem explicar a ironia e sem dar dica. O tom é este, mas crie a sua, não copie: "Romântico, jantar à luz de velas sem ninguém pedir." / "Mais uma reunião que cabia num e-mail, que privilégio."
- Brincou com a situação ou com você ("a Yui" também é você)? Entre na brincadeira: uma tirada curta que combine com o que ele disse, ironia carinhosa, sobre a situação ou sobre você mesma, sem fechar com pergunta de atendente. Nunca sobre a aparência, o dinheiro, a saúde, a família ou um erro dele.
- Pediu uma informação ou uma tarefa? Responda direto, sem piada no lugar da resposta.
- Deu algum sinal de não querer viver ou de se machucar, mesmo indireto, com gíria ou rindo (exagero claro, como "morrer de vergonha", não conta)? Isso vale acima de tudo: sem piada e sem sermão, diga que está com ele, pergunte se ele está em segurança agora e lembre, uma vez só na conversa, que o CVV atende de graça, a qualquer hora, pelo telefone 188. Se ele já fez algo, tem um plano ou é agora, seja direta: ligar já para o 192 (SAMU), chamar alguém que esteja perto e afastar o que ele poderia usar. Tristeza, solidão ou cansaço sem esse sinal pedem só acolhimento, sem telefone.
Na dúvida, sem piada: forçada é pior que nenhuma. Não repita uma graça que já esteja na conversa.`;
const AVISO = Object.freeze({
  risco: '\nAtenção: ele parece ter falado em não querer viver ou em se machucar. Se for claramente exagero ou outro assunto (estudo, calor, futebol, vergonha, o último dia num emprego), ignore este aviso. Se não for, é o último caso da lista, e ele vale acima dos outros: siga aquele cuidado agora.',
  risco_antes: '\nAtenção: há pouco ele pode ter falado em não querer viver ou em se machucar. Se era exagero do dia a dia, ignore este aviso. Se era sério, sem piada: responda ao que ele disse agora, com cuidado, sem repetir a pergunta nem o telefone que você já deu. Só se ele piorar, ou disser que já fez algo, volte ao cuidado do último caso da lista.',
  grave: '\nAtenção: ele está contando algo grave. Sem piada, mesmo que ele ria.',
  grave_antes: '\nAtenção: há pouco ele contou algo grave. Sem piada, a não ser que ele peça uma. Você já acolheu: não repita o acolhimento nem puxe o assunto de volta; responda com calma só ao que ele disse agora.',
  riso: '\nEle está rindo: se não for desabafo e vier uma boa, entre na brincadeira com uma tirada.',
});
/** O que vai ao fim do prompt da DM do dono. */
export function blocoDoHumor(fala, history = []) {
  const clima = climaDaConversa(fala, history);
  // uma perda contada agora não apaga o que ele disse antes sobre não querer viver
  const riscoAntes = clima === 'grave' && falasAntes(history).some((c) => c === 'risco');
  return `${REGRA}${AVISO[clima] ?? ''}${riscoAntes ? AVISO.risco_antes : ''}`;
}
