// O ASSUNTO da pesquisa entre uma mensagem e outra, e a FICHA TÉCNICA.
//
// O problema (15/12/2026, na DM do dono): "me fala do Mitsubishi Galant" pesquisou e respondeu; 4 minutos depois, "quero a ficha técnica" pesquisou
// só essas palavras, sem o carro. Duas causas: a troca que pesquisou na web não entrava no contexto por horas (nem a pergunta da pessoa), e a consulta
// da conversa privada sai só do texto literal da mensagem.
//
// O que este módulo decide (só funções puras, sem rede e sem estado):
//  - NOTA_DA_PESQUISA: o que vai ao contexto NO LUGAR da resposta. É texto fixo do código: nada que veio da web entra no contexto (seria uma injeção
//    persistida). Com ela, a pergunta da pessoa fica no fio;
//  - completarPedido: a mensagem não diz de quê ("quero a ficha técnica dele")? O assunto vem da consulta de uma pesquisa ANTERIOR da mesma conversa.
//    Esse texto já tinha ido ao buscador, então nada novo da pessoa sai. Sem pesquisa anterior, e sendo ficha técnica, a Yui pergunta de qual modelo é;
//  - a ficha técnica lê mais das páginas e responde em lista (FICHA, recorteDaFicha).

/** No contexto por horas, o lugar da resposta que veio da web. */
export const NOTA_DA_PESQUISA = '(nota interna: respondi com uma pesquisa na web sobre isso e o conteúdo dela não fica guardado aqui; se a pessoa continuar o assunto, pesquise de novo)';
/** A pergunta de quando a ficha técnica é pedida sem dizer de quê. */
export const PERGUNTA_DO_ASSUNTO = 'Ficha técnica de qual modelo? Me diz a marca, o nome e, se souber, o ano ou a versão.';

/** O que entra no contexto no lugar da resposta de uma pesquisa (sempre texto fixo daqui), ou null quando a troca não entra (a pesquisa falhou ou foi recusada). */
export function notaDoResultado(resultado) {
  if (resultado?.kind === 'ask') return PERGUNTA_DO_ASSUNTO;
  return resultado?.ok === true ? NOTA_DA_PESQUISA : null;
}

/** Os limites da ficha técnica: os dados ficam numa tabela no meio da página, então lê mais e recorta o trecho com os números. */
export const FICHA = Object.freeze({ maxPages: 3, pageChars: 12_000, recorteChars: 2600, maxEvidenceChars: 12_000, maxSources: 4 });

const MAX_TEXTO = 300;
const MAX_PALAVRAS = 6;

const dobrar = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const umaLinha = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// Palavras que não dizem DE QUE se fala: pedido, ligação, pronome, o nome genérico da coisa e os itens de uma ficha.
const SEM_ASSUNTO = new Set((
  'a o as os um uma uns umas de do da dos das e ou em no na nos nas num numa por pelo pela pra pro para com sem sob sobre entre ate que se ao aos '
  + 'bom boa dia tarde noite qual quais como quando onde quem quanto quanta quantos quantas yui ei oi ola opa eai ai la aqui ali agora hoje entao tambem ainda ja so mais menos muito muita bem '
  + 'eu tu voce vc voces me te mim nos ele ela eles elas dele dela deles delas nele nela isso isto aquilo disso disto daquilo nisso '
  + 'esse essa esses essas este esta estes estas aquele aquela desse dessa desses dessas deste desta destes destas daquele daquela nesse nessa neste nesta mesmo mesma seu sua '
  + 'quero queria quer preciso precisa gostaria pode poderia consegue manda mande mandar mandou passa passe passar fala fale falar diz diga dizer conta conte mostra mostre mostrar '
  + 'traz traga trazer da de dar envia envie ve veja ver acha ache achar faz faca fazer pega pegue tem ter e eh ser sao foi era saber sabe favor obrigado obrigada valeu blz beleza '
  + 'pesquisa pesquise pesquisar procura procure procurar busca busque buscar internet web google '
  + 'ficha fichas tecnica tecnicas tecnico tecnicos especificacao especificacoes spec specs dados dado informacao informacoes info infos detalhe detalhes completa completo completas completos toda todo todas todos tudo geral '
  + 'lista tabela resumo carro carros moto motos veiculo veiculos automovel modelo modelos versao versoes geracao ano anos celular aparelho produto coisa '
  + 'motor potencia torque cambio cavalos cv hp consumo medidas medida dimensoes peso altura largura comprimento porta malas tanque velocidade maxima aceleracao preco valor tracao suspensao freio freios pneu pneus '
  + 'cidade estrada gasolina etanol alcool diesel flex litros litro km '
  + 'ok okay certo legal top massa show nossa uau ah hmm entendi verdade bacana lindo linda bonito bonita gosto gostei adoro adorei amo amei curti acho parece'
).split(' '));

// Número que não é nome: ano (1998, 2024), cilindrada (2.0, 1,6), válvulas e potência (16v, 150cv), ano curto com apóstrofo.
const RISADA = /^(?:k{2,}|(?:ha){2,}h?|(?:rs)+)$/;
const NUMERO_SEM_NOME = /^(?:(?:19|20)\d{2}|\d{1,2}[.,]\d|\d{1,4}(?:v|cv|hp|l|km|kg|cc))$/;

const palavras = (texto) => [...umaLinha(texto).matchAll(/[\p{L}\p{N}](?:[\p{L}\p{N}.,/-]*[\p{L}\p{N}])?/gu)].map((m) => m[0]);

/** A pessoa pediu a ficha técnica (ou as especificações) de algo? */
export function pedeFichaTecnica(texto) {
  return /\bfichas?\s+tecnicas?\b|\bespecificac(?:ao|oes)(?:\s+tecnicas?)?\b/.test(dobrar(texto));
}

/** O que a mensagem diz DE QUE se fala ("as informações do Mitsubishi Galant 1998" -> "Mitsubishi Galant 1998"); '' quando ela não diz ("quero a ficha técnica dele"). */
export function assuntoProprio(texto) {
  const lista = palavras(texto);
  const marcadas = lista.map((p) => {
    const d = dobrar(p);
    if (NUMERO_SEM_NOME.test(d)) return { p, tipo: 'numero' };
    return { p, tipo: SEM_ASSUNTO.has(d) || RISADA.test(d) || (d.length < 2 && !/\d/.test(d)) ? 'vazia' : 'nome' };
  });
  // "iPhone 15 Pro": no fim do nome, "pro" é o modelo; no meio da frase ("pro meu amigo") é só "para o"
  marcadas.forEach((x, i) => { if (dobrar(x.p) === 'pro' && i > 0 && marcadas[i - 1].tipo !== 'vazia' && (!marcadas[i + 1] || dobrar(marcadas[i + 1].p) === 'max')) x.tipo = 'numero'; });
  if (!marcadas.some((x) => x.tipo === 'nome')) return '';
  // o ano e a versão acompanham o nome; sozinhos não são assunto
  return marcadas.filter((x) => x.tipo !== 'vazia').slice(0, MAX_PALAVRAS).map((x) => x.p).join(' ');
}

/**
 * O pedido de pesquisa com o assunto da conversa.
 *  - `texto`: a fala da pessoa; `turnos`: o contexto por horas ([{role, content}], do mais velho ao mais novo);
 *  - `consultaDe(fala)`: a consulta que AQUELA fala mandou ao buscador (a mesma regra da pesquisa: só o pedido, sem a justificativa pessoal).
 * Devolve { pergunta, assunto, falta }: `pergunta` é o texto a pesquisar; `assunto`, o que completa a consulta ('' = a mensagem já diz); `falta`, a ficha
 * técnica foi pedida e ninguém disse de quê. Se depois da pesquisa a pessoa falou de outra coisa sem pesquisar ("agora tô olhando um Civic"), o assunto pode
 * ter mudado: não completa com o antigo.
 */
export function completarPedido({ texto = '', turnos = [], consultaDe = (t) => t } = {}) {
  const pergunta = umaLinha(texto);
  const nada = { pergunta: String(texto ?? ''), assunto: '', falta: false };
  if (!pergunta || pergunta.length > MAX_TEXTO) return nada;
  const lista = Array.isArray(turnos) ? turnos : [];
  if (assuntoProprio(pergunta)) {
    // resposta ao "ficha técnica de qual modelo?": a mensagem traz só o nome
    const ultima = lista.at(-1);
    const respondendo = ultima?.role === 'assistant' && ultima.content === PERGUNTA_DO_ASSUNTO;
    return respondendo && !pedeFichaTecnica(pergunta) ? { ...nada, pergunta: `ficha técnica ${pergunta}` } : nada;
  }
  for (let i = lista.length - 1; i >= 0; i -= 1) {
    if (lista[i]?.role !== 'user') continue;
    const pesquisou = lista[i + 1]?.role === 'assistant' && lista[i + 1].content === NOTA_DA_PESQUISA;
    const assunto = assuntoProprio(pesquisou ? consultaDe(lista[i].content) ?? '' : lista[i].content);
    if (!assunto) continue;
    if (pesquisou) return { ...nada, assunto };
    break;
  }
  return { ...nada, falta: pedeFichaTecnica(pergunta) };
}

const PRONOME = /\s*\b(?:d|n)?(?:ele|ela|eles|elas|esse|essa|esses|essas|este|esta|aquele|aquela|isso|isto|aquilo)\b(?:\s+(?:carro|moto|modelo|ve[ií]culo|celular|aparelho|produto))?/giu;
const PEDIDO = /^(?:yui[\s,]+)?(?:(?:eu|me|voc[eê]|quero|queria|preciso|gostaria|pode|poderia|consegue|manda|mande|mandar|passa|passe|passar|mostra|mostre|mostrar|traz|traga|trazer|diz|diga|ver|saber|pesquis[ae]r?|procur[ae]r?|busc[ae]r?|busque|de|a|o|as|os)\s+)+/iu;

/** A consulta final: sem o pronome ("dele", "desse carro"), com o assunto da conversa; na ficha técnica, também sem o "quero a". */
export function consultaComAssunto(consulta, { assunto = '', ficha = false } = {}) {
  let q = umaLinha(consulta);
  if (ficha) q = q.replace(PEDIDO, '');
  if (assunto) q = `${umaLinha(q.replace(PRONOME, ' '))} ${assunto}`;
  return umaLinha(q);
}

const ITENS = /\b(?:motor|cilindrada|cilindros?|valvulas?|potencia|torque|cambio|marchas?|tracao|suspensao|freios?|pneus?|rodas?|consumo|tanque|porta-malas|comprimento|largura|altura|entre-eixos|peso|velocidade|aceleracao|autonomia|bateria|tela|processador|memoria|armazenamento|camera|resolucao|dimensoes)\b|\b\d+(?:[.,]\d+)?\s?(?:cv|hp|kgfm|nm|rpm|cc|cm3|mm|kg|km\/h|km\/l|litros?|mah|gb|mp|hz|polegadas)\b/g;

/** O trecho da página com mais itens de ficha por caractere (a tabela), em vez do começo dela. Página que cabe inteira volta como veio. */
export function recorteDaFicha(texto, max = FICHA.recorteChars) {
  const t = String(texto ?? '');
  if (t.length <= max) return t;
  const dobrado = dobrar(t);
  // o texto dobrado muda de tamanho quando a página vem com acento decomposto: sem a mesma régua, o corte sairia do lugar
  if (dobrado.length !== t.length) return recorteDaFicha(t.normalize('NFC').length < t.length ? t.normalize('NFC') : t.slice(0, max), max);
  const pontos = [...dobrado.matchAll(ITENS)].map((m) => m.index);
  if (!pontos.length) return t.slice(0, max);
  let melhor = { inicio: 0, n: 0 };
  for (let i = 0, j = 0; i < pontos.length; i += 1) {
    if (j < i) j = i;
    while (j < pontos.length && pontos[j] < pontos[i] + max - 80) j += 1;
    if (j - i > melhor.n) melhor = { inicio: pontos[i], n: j - i };
  }
  const inicio = Math.max(0, Math.min(melhor.inicio - 60, t.length - max));
  return t.slice(inicio, inicio + max);
}

/** Como responder uma ficha técnica (entra no prompt da síntese no lugar do "até uns 8 linhas"). */
export const REGRAS_DA_FICHA = Object.freeze([
  '- A pessoa quer a FICHA TÉCNICA: comece dizendo o modelo, o ano e a versão dos dados e depois faça uma lista, um item por linha, no formato "**Potência:** 150 cv".',
  '- Para carro ou moto, nesta ordem, só o que estiver nos trechos: motor, potência, torque, câmbio, tração, 0 a 100 km/h, velocidade máxima, consumo, tanque, medidas, porta-malas e peso. Para outro produto, os itens equivalentes.',
  '- Não misture versões, anos ou gerações diferentes na mesma lista. Se os trechos trouxerem mais de uma, use a mais completa e diga quais outras apareceram.',
  '- No fim, diga numa linha o que não apareceu nas fontes. Nunca complete com um número que não está nos trechos.',
  '- Fale como a Yui (português casual), em até 20 linhas. Sem JSON, sem ferramentas.',
]);
