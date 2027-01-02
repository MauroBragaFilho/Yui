// AUTOCONHECIMENTO, parte 1 (continuação): duas perguntas que a pessoa faz de muitos jeitos. Só código, puro. Recebem o texto já normalizado (palavras.js).
//
//   perguntaSeConsegue      "consegue ler PDF?", "dá pra você mandar WhatsApp?", "você lê planilha?"  -> o assunto ("ler pdf") ou null
//   perguntaDoQueAconteceu  "por que você demorou?", "o que deu errado hoje?", "você errou"           -> { assunto: 'demora' | 'dia' | 'ultimo' | 'queda' | 'falha' | 'engano' | 'melhorar', periodo } ou null
//
// "Consegue abrir o Spotify?" é um pedido e "consegue ver ISSO?" é sobre uma coisa que ele mostrou: por isso TODA palavra depois do verbo precisa ser genérica (o tipo de coisa, nunca uma coisa
// certa). Nada aqui executa nem muda a rota do pedido: só decide se o retrato dela vai junto da resposta.
import { FIM, SEU, VOCE } from './palavras.js';

const re = (s) => new RegExp(s);
const ELA = `(?:${VOCE}|a yui)`;

const VER = 'ver|enxergar|olhar|ler|assistir|acompanhar';
const FAZER = `${VER}|ouvir|escutar|gerar|criar|fazer|desenhar|editar|alterar|controlar|acessar|usar|mexer|entrar|mandar|enviar|programar|pesquisar|buscar|procurar|navegar|falar|conversar|tocar|baixar|ligar|desligar|acender|apagar|`
  + 'lembrar|aprender|abrir|fechar|entender|moderar|resumir|transcrever|traduzir|marcar|agendar|organizar|cancelar|responder|publicar|postar|guardar|gravar|clicar|digitar|instalar|comprar|pagar|telefonar|funcionar|trabalhar|rodar|participar';
const FAZ = 've|enxerga|olha|le|assiste|acompanha|ouve|escuta|gera|cria|faz|desenha|edita|altera|controla|acessa|usa|mexe|entra|manda|envia|programa|pesquisa|navega|fala|toca|baixa|liga|desliga|acende|apaga|abre|'
  + 'entende|modera|resume|transcreve|traduz|marca|agenda|organiza|cancela|responde|publica|posta|grava|clica|digita|instala|compra|paga|telefona|funciona|roda|participa';
// o TIPO de coisa; um nome próprio, um dia, uma hora ou "isso" não está aqui, e a pergunta deixa de ser genérica
const COISA = new Set(('imagem imagens foto fotos print prints video videos audio audios documento documentos pdf pdfs word excel powerpoint planilha planilhas apresentacao apresentacoes slide slides arquivo arquivos pasta pastas '
  + 'mensagem mensagens whatsapp zap wpp grupo grupos contato contatos agenda calendario evento eventos compromisso compromissos tarefa tarefas lista listas email emails gmail sms ligacao ligacoes telefone chamada chamadas call '
  + 'tela telas camera cameras webcam janela janelas aba abas mouse teclado programa programas aplicativo aplicativos app apps codigo codigos projeto projetos script scripts musica musicas radio letra letras som volume '
  + 'luz luzes lampada lampadas casa tomada tomadas tv televisao ar aparelho aparelhos celular computador pc notebook windows internet web site sites navegador chrome edge firefox opera discord youtube spotify instagram facebook tiktok twitter google maps waze '
  + 'live lives gta desenho desenhos arte artes logo logos lembrete lembretes alarme alarmes voz sozinha memoria texto textos link links noticia noticias pesquisa pesquisas servidor servidores ingles espanhol lingua linguas idioma idiomas '
  + 'texto voz conversa conversas comando comandos jogo jogos clima previsao rota rotas').split(' '));
const LIGACAO = new Set(('a o as os ao aos um uma uns umas de do da dos das em no na nos nas com por pelo pela pelos pelas pra pro para e ou meu minha meus minhas seu sua seus suas que eu te voce vc qualquer algum alguma alguns algumas '
  + 'tipo outro outra outros outras todo toda todos todas aberto aberta abertos abertas tambem ja ate so me aqui la ai sem ajuda maos mandar mando').split(' '));
const COMUM = `(?:(?:ja|ainda|tambem|agora|realmente|mesmo|nao) )*`;
const MODELOS = [
  // "(você) consegue ler PDF?", "sabe ver tela?"
  { r: re(`^(${ELA} )?${COMUM}(?:consegue|sabe|e capaz de|seria capaz de|da conta de|tem capacidade de|tem condicoes de|conseguiria)(?: ${VOCE})? ${COMUM}(${FAZER})( .+)?$`), eu: 1, verbo: 2, resto: 3 },
  // "tem como você ver a tela?", "dá pra você mandar WhatsApp?", "será que você consegue...?", "é possível você...?"
  { r: re(`^(?:sera que )?(?:tem como|da pra|da para|e possivel|seria possivel)( ${ELA}) ${COMUM}(?:conseguir |saber )?(${FAZER})( .+)?$`), eu: 1, verbo: 2, resto: 3 },
  { r: re(`^sera que( ${ELA}) ${COMUM}(?:consegue|sabe|da conta de) (${FAZER})( .+)?$`), eu: 1, verbo: 2, resto: 3 },
  // "tem como você ver a tela?" depois de pedido.js tirar o "tem como" do começo
  { r: re(`^(${ELA}) ${COMUM}(${FAZER})( .+)?$`), eu: 1, verbo: 2, resto: 3 },
  // "tem acesso à minha agenda?"
  { r: re(`^(${ELA} )?${COMUM}tem acesso()( (?:a|as|ao|aos|no|na|nos|nas) .+)$`), eu: 1, verbo: 2, resto: 3 },
  // "você lê PDF?": só com o ponto de interrogação, senão pode ser um pedido ou uma afirmação
  { r: re(`^(${ELA}) ${COMUM}(${FAZ})( .+)?$`), eu: 1, verbo: 2, resto: 3, soPergunta: true },
];
const NO_FIM = re(FIM);
/** O que se pergunta sem dizer de quê: "você sabe programar?" */
const SEM_COISA = new Map([...'programar desenhar pesquisar traduzir transcrever moderar conversar falar ouvir escutar enxergar aprender lembrar navegar resumir'.split(' ').map((v) => [v, v]),
  ['programa', 'programar'], ['desenha', 'desenhar'], ['traduz', 'traduzir'], ['transcreve', 'transcrever'], ['modera', 'moderar'], ['enxerga', 'enxergar']]);

/** O que ele quer saber se ela consegue ("ler pdf"), ou null. `pergunta`: a fala termina com "?" (sem o "você" dito, só assim). */
export function perguntaSeConsegue(t, { pergunta = false } = {}) {
  for (const m of MODELOS) {
    const x = m.r.exec(t);
    // "você não consegue ver imagens?" pergunta; sem o "?", reclama
    if (!x || ((!x[m.eu] || m.soPergunta || /\bnao (?:consegue|sabe|tem|\w+r )/.test(t)) && !pergunta)) continue;
    const resto = (x[m.resto] ?? '').replace(/ ou nao$/, '').replace(NO_FIM, '').trim();
    const palavras = resto.split(' ').filter(Boolean);
    if (!palavras.length && SEM_COISA.has(x[m.verbo])) return SEM_COISA.get(x[m.verbo]);
    if (!palavras.some((p) => COISA.has(p)) || !palavras.every((p) => COISA.has(p) || LIGACAO.has(p))) continue;
    return `${x[m.verbo] || 'acessar'} ${resto}`;
  }
  return null;
}

const QUE_DIA = '(?: (?:hoje|ontem|agora|(?:n?essa|esta|nesta) semana|nos ultimos dias|ultimamente|de novo|dessa vez|agora ha pouco|agora pouco|antes|mais cedo|hoje cedo|de manha|a tarde|de tarde|a noite|de noite|de madrugada|essa noite|essa madrugada|aquela hora|naquela hora))*';
const RESPONDER = '(?: (?:tanto|muito|tanto tempo|demais|assim|um tempao|pra|para|a|me|responder|resposta|na|no|em|essa|ultima|mensagem|por que|voltar|falar|comigo|caramba))*';
const LENTA = '(?:lenta|lento|lerda|devagar|travada|travando|demorando|pensando tanto)';
const ESTA = '(?:ta|esta|tava|estava|ficou|anda|foi)';
const PORQUE = '(?:por que|porque|pq|por qual motivo|como assim|o que houve que|qual o motivo de)';
const CAIU = '(?:caiu|reiniciou|desligou|saiu do ar|(?:ficou|esteve) (?:fora(?: do ar)?|offline))';
const ALGUM = '(?: (?:algum|alguma|algo|muito|muitos|muita|muitas))?';
const NO_DIA = '(?: (?:hoje|ontem|(?:n?essa|esta) semana|nos ultimos dias))';
/** Sem dizer "você", só como pergunta: "deu problema hoje" é o dia dele, e "tem problema hoje?" quer dizer "pode ser hoje?". */
const DIA_SEM_VOCE = re(`^(?:deu|teve|houve|aconteceu)${ALGUM} (?:erros?|problemas?|falhas?|bugs?)${NO_DIA}${FIM}`);
const MELHORIA = '(?:melhorias?|ideias? de melhoria|propostas? de melhoria|sugestao de melhoria|sugestoes de melhoria)';
const DO_DIA = [
  ['demora', [`^${PORQUE} (?:que )?${VOCE} (?:${ESTA} )?(?:tao )?(?:demorou|demora|levou|${LENTA})${RESPONDER}${QUE_DIA}${FIM}`, `^${PORQUE} (?:que )?(?:${ESTA} )?(?:demorou|demora|demorando)${RESPONDER}${QUE_DIA}${FIM}`, `^${PORQUE} (?:que )?(?:a |essa |esta )?(?:${SEU} )?(?:ultima )?resposta (?:${ESTA} )?(?:demorou|demora|demorando)${RESPONDER}${QUE_DIA}${FIM}`, `^${PORQUE} (?:a|essa|tanta|dessa|da) demora${RESPONDER}${QUE_DIA}${FIM}`,
    `^${VOCE} demorou${RESPONDER}${QUE_DIA}${FIM}`, `^que demora(?: hein| ne)?${FIM}`, `^quanto tempo (?:e que )?${VOCE} (?:demora|demorou|leva|levou)${RESPONDER}${QUE_DIA}${FIM}`, `^${VOCE} (?:ta|esta) (?:muito |meio |tao )?${LENTA}${QUE_DIA}${FIM}`]],
  ['ultimo', [`^qual (?:foi |e )?(?:o |a )?(?:${SEU} )?ultim[oa] (?:erro|problema|falha|bug)(?: ${SEU}| que (?:${VOCE} )?(?:teve|deu|aconteceu)(?: (?:com|em) ${VOCE})?| d[ea] ${VOCE})?${FIM}`, `^quando (?:foi )?(?:a )?(?:ultima vez )?(?:que )?${VOCE} (?:errou|falhou|travou|deu erro)(?: pela ultima vez)?${FIM}`]],
  ['queda', [`^(?:quando|quantas vezes|quanto tempo) (?:foi )?(?:a )?(?:ultima vez )?(?:e )?(?:que )?${VOCE} (?:ja )?${CAIU}(?: pela ultima vez)?${QUE_DIA}${FIM}`, `^${VOCE} (?:ja )?${CAIU}(?: sozinha)?${QUE_DIA}${FIM}`, `^(?:quais (?:foram )?)?(?:as )?${SEU} (?:ultimas )?quedas${QUE_DIA}${FIM}`]],
  ['dia', [`^o que (?:e que )?(?:deu|foi|saiu|tem dado|ta dando|esta dando) (?:de )?errado(?: (?:com|em) ${VOCE}| contigo)(?:${QUE_DIA})${FIM}`, `^o que (?:e que )?(?:deu|foi|saiu) (?:de )?errado (?:hoje|ontem|(?:n?essa|esta) semana)${FIM}`,
    `^${VOCE} (?:deu|teve|tem|tem tido)${ALGUM} (?:erros?|problemas?|falhas?|bugs?)${NO_DIA}${FIM}`, `^(?:deu|teve|tem|tem tido|aconteceu|houve)${ALGUM} (?:erros?|problemas?|falhas?|bugs?)(?: (?:com|em) ${VOCE}| contigo)${NO_DIA}${FIM}`,
    `^(?:quais|que|quantos|quantas) (?:foram )?(?:os |as )?(?:${SEU} )?(?:erros|problemas|falhas)(?: (?:que )?${VOCE} (?:teve|deu|cometeu))?(?: (?:de|hoje|ontem|(?:n?essa|esta|da) semana|nos ultimos dias))+${FIM}`]],
  ['falha', [`^${PORQUE} (?:que )?${VOCE} (?:(?:ja|as vezes|sempre|tanto) )*(?:falhou|falha|caiu|cai|travou|trava|parou|sumiu|bugou|deu erro|da erro|deu problema|desligou|reiniciou|ficou muda|ficou quieta|ficou fora(?: do ar)?|saiu do ar|nao (?:me )?(?:respondeu|responde|falou|avisou)|parou de (?:responder|falar))${RESPONDER}${QUE_DIA}${FIM}`,
    `^o que (?:e que )?(?:aconteceu|houve|rolou|deu) (?:com ${VOCE}|contigo|em ${VOCE})${QUE_DIA}${FIM}`]],
  ['engano', [`^${VOCE} (?:errou|se enganou|se confundiu|vacilou)(?: (?:de novo|nessa|nisso|ai|feio|a resposta|na resposta))*${FIM}`, `^${PORQUE} (?:que )?${VOCE} (?:errou|se enganou|se confundiu|erra)(?: (?:tanto|de novo|nessa|nisso|a resposta|na resposta))*${FIM}`]],
  ['melhorar', [`^(?:o que|no que|em que|onde) (?:e que )?${VOCE} (?:(?:mais|ainda|mesma) )*(?:(?:acha|pensa|sente) que )?(?:quer|queria|gostaria de|precisa|pode|poderia|deve|deveria|pretende|tem que|tem para|tem pra) (?:mais )?melhorar(?: (?:em|na|no) (?:${VOCE}|si|voce mesma|si mesma))?${QUE_DIA}${FIM}`,
    `^o que (?:e que )?${VOCE} (?:mudaria|melhoraria|consertaria|arrumaria) (?:em|na|no) (?:${VOCE}|si)(?: mesma)?${FIM}`, `^${VOCE} tem (?:alguma |uma )?${MELHORIA}(?: (?:pra|para|em) (?:${VOCE}|si)(?: mesma)?)?${FIM}`,
    // "quais propostas?" sozinho pode ser de qualquer conversa: precisa dizer que são dela
    `^(?:qual|quais|que) (?:e |sao )?(?:a |as )?${SEU} (?:proximas? )?(?:${MELHORIA}|propostas?)(?: (?:pra|para|em) (?:${VOCE}|si)(?: mesma)?)?${FIM}`, `^(?:qual|quais|que) (?:e |sao )?(?:a |as )?(?:${MELHORIA}|propostas?) (?:(?:que )?${VOCE} (?:tem|propoe|quer)|(?:pra|para|em) ${VOCE})(?: mesma)?${FIM}`]],
].map(([assunto, l]) => [assunto, l.map(re)]);
const periodoDe = (t) => (/\bontem\b/.test(t) ? 'ontem' : /\b(?:semana|ultimos dias|ultimamente)\b/.test(t) ? 'semana' : 'hoje');

/** O que ele quer saber do que aconteceu com ela, ou null. */
export function perguntaDoQueAconteceu(t, { pergunta = false } = {}) {
  const achado = pergunta && DIA_SEM_VOCE.test(t) ? ['dia'] : DO_DIA.find(([, l]) => l.some((r) => r.test(t)));
  return achado ? { assunto: achado[0], periodo: periodoDe(t) } : null;
}
