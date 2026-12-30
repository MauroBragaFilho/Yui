// AUTOCONHECIMENTO, parte 1: a fala é uma pergunta sobre a PRÓPRIA Yui? Só código (sem IA), puro e sem imports.
//
// Reconhecer aqui não executa nada nem muda a rota do pedido: só decide se o retrato dela (retrato.js) entra no bloco pessoal desta resposta. Mesmo assim a regra é estreita: um
// retrato fora de hora atrapalha ("você pode abrir o Spotify?" é um pedido; "o seu código deu erro" é do script que ela escreveu; "como você cria um bot?" é sobre bots). Na dúvida, fica fora.
//
//   quem      "quem é você?", "me fala sobre você", "você tem consciência?"
//   origem    "quem te criou?", "onde você roda?", "que modelo você usa?"
//   ias       "em qual parte entra o gemini em você?", "quais IAs você usa?"    (com a IA citada)
//   gasto     "quanto já gastei do gemini este mês?", "a chave paga está ligada?"
//   faz       "o que você sabe fazer?", "quais são as suas funções?"
//   capaz     "você consegue ver imagens?"                      (com o assunto)
//   funciona  "como funciona a sua memória?", "como você ouve na call?" (com o assunto)
//   codigo    "olha o seu código e me explica a voz", "quantas linhas de código você tem?" (com o assunto)
//   analise   "se analisa", "faz uma autoanálise", "quais são os seus pontos fracos?"
//   ligado    "o que está ligado em você?", "qual versão você está rodando?"
//   mudou     "o que mudou em você?", "como foi a sua evolução?"
//   falta     "o que falta em você?", "o que você ainda não sabe fazer?"
//   comparar  "o que falta para você ser o Jarvis?", "você é igual à Cortana?"

/** Fala maior que isto é um texto colado ou um pedido comprido, não uma pergunta sobre ela. */
export const MAX_CARACTERES = 260;

/** Minúsculas, sem acento nem pontuação, um espaço só. */
export function normalizar(texto) {
  return String(texto ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9+]+/g, ' ').trim();
}

const re = (s) => new RegExp(s);
const VOCE = '(?:voce|vc|ce|tu)';
const SEU = '(?:seu|seus|sua|suas|teu|teus|tua|tuas)';
const DELA = `(?:${VOCE}|ti|contigo|a yui|na yui|da yui)`;
const SABE = '(?:sabe|sabes|consegue|consegues|pode|podes|faz|fazes|e capaz)';
// o que pode vir depois da pergunta sem mudar o assunto dela
const FIM = '(?: (?:hein|heim|ne|mano|cara|entao|vei|viu|k{2,}|(?:rs)+|(?:ha){2,}|por favor|pfv|desde o (?:comeco|inicio)|ai|agora|hoje|yui|mesma|mesmo|exatamente|por dentro|de verdade|afinal|ultimamente|recentemente|essa semana|esta semana|esse mes|este mes|nos ultimos dias|desde ontem|ontem|ate agora|no geral|em geral|atualmente|ainda|e me (?:diz|fala|conta|explica|mostra)\\b.*))*$';
// o que pode vir antes
const COMECO = /^(?:(?:oi|ola|ei|hey|e ai|yui|alo|bom dia|boa tarde|boa noite|entao|mas|e|ah|me diz|me diga|me fala|me fale|me conta|me conte|me explica|me explique|explica|conta|diz|queria saber|quero saber|pode me dizer|pode me falar|voce pode me dizer|uma pergunta|serio|so|ta|beleza|legal|tem como|me mostra|alice) )+/;
/** As abreviações do chat que mudam a pergunta: "oq vc faz", "oque mudou", "como q vc funciona". */
const porExtenso = (t) => t.replace(/\b(?:oq|oque)\b/g, 'o que').replace(/\bq\b/g, 'que').replace(/\bpq\b/g, 'por que');

/** As partes dela, em palavras de gente: "como funciona a sua X", "e a X?". */
const PARTES = new Set(('memoria memorias lembranca lembrancas voz fala audio audios call escuta audicao whatsapp zap wpp agenda calendario lembrete lembretes tarefa tarefas lista listas desktop code guarda laboratorio lab programadora '
  + 'visao imagem imagens foto fotos arte artes pesquisa pesquisas busca web internet musica musicas radio letra letras live lives moderacao seguranca aprovacao aprovacoes cerebro persona personalidade automelhoria autoconhecimento '
  + 'iniciativa objetivo objetivos plano planos monitores modos backup supervisor modelo modelos contexto conversa conversas historico interpretador celular app codigo sistema funcionamento avisos orion inteligencia testes ferramentas canal').split(' '));
/** O que se pergunta se ela consegue ("você consegue ver imagens?"). */
const COISAS = '(?:imagem|imagens|foto|fotos|print|prints|video|videos|audio|audios|documento|documentos|pdf|pdfs|planilhas?|arquivos?|mensage(?:m|ns)|whatsapp|zap|agenda|calendario|emails?|e mails?|tela|camera|codigo|codigos|musicas?|letras?|luz|luzes|casa|tomadas?|tv|celular|computador|pc|'
  + 'internet|web|sites?|desktop|discord|youtube|lives?|call|gta|desenhos?|artes?|lembretes?|voz|sozinha)';
const CAPAZ = re(`^${VOCE} (?:ja |ainda )?(?:consegue|sabe|tem como|e capaz de) (?:ver|enxergar|ouvir|escutar|ler|gerar|criar|fazer|desenhar|editar|controlar|acessar|usar|mexer|entrar|mandar|enviar|programar|pesquisar|navegar|falar|tocar|baixar|ligar|desligar|lembrar|aprender|abrir|entender|moderar)`
  + `(?: (?:em|no|na|nos|nas|com|por|pelo|pela|de|do|da|o|a|os|as|meu|minha|meus|minhas))*(?: ${COISAS})(?: (?:no|na|do|da|pelo|pela|de|em)(?: (?:meu|minha))? ${COISAS})?${FIM}`);
const CAPAZ_ME = re(`^${VOCE} (?:ja |ainda )?(?:consegue|sabe) me (?:ouvir|escutar|ver|enxergar|ligar)${FIM}`);
// reclamação ou conserto do código que ela ESCREVEU para ele, e outros "códigos"
const CODIGO_DE_OUTRA_COISA = /\b(?:erro|erros|nao (?:funciona|funcionou|rodou|roda|compila|compilou|deu|serve)|errad[oa]|quebr\w+|bug\w*|que (?:voce|vc|tu) (?:mandou|fez|escreveu|gerou|criou|passou)|meu|minha|script|testa|testar|arruma\w*|corrig\w+|conserta\w*|amigo|promocional|desconto|cupom|verificacao|convite|steam|esse|este|desse|nesse|trav\w+|falt\w+|exception|erro|rod[aeo]\w*|col[aeo]r?|complet[oa]|de novo|postal|amizade|github|html|css|python|javascript|import|excel|planilha)\b/;

const VAZIAS = new Set(('a o as os um uma uns umas de do da dos das em no na nos nas por pra para pro com sem e ou que se ao aos seu seus sua suas teu teus tua tuas voce vc ce tu yui proprio propria '
  + 'dentro isso isto ai la aqui ja ainda bem mais muito so tambem funciona funcionam codigo codigos fonte me explica explicar mostra mostrar conta olha olhar le ler analisa analisar parte sobre como qual quais '
  + 'hoje agora tudo coisa coisas jeito forma vez quando onde voces cuida diz fala').split(' '));
const MIUDEZAS = new Set('longo curto prazo discord yui desktop pc celular computador carro noite casa nuvem pesquisar procurar buscar responder falar ouvir usar gerar criar fazer lembrar guardar decide sozinha minha minhas meu meus'.split(' '));
/** O trecho fala SÓ de uma parte dela? "memória de longo prazo" sim; "plano de estudos", "lista de compras" e "letra dessa música" são coisas do dono. */
const soDeParte = (texto) => { const p = String(texto ?? '').split(' ').filter(Boolean); return p.some((x) => PARTES.has(x)) && p.every((x) => PARTES.has(x) || VAZIAS.has(x) || MIUDEZAS.has(x)); };
/** O assunto da pergunta, sem as palavras vazias ("a sua memoria por dentro" -> "memoria"). */
const assuntoDe = (texto) => String(texto ?? '').split(' ').filter((p) => p && !VAZIAS.has(p)).join(' ').slice(0, 120);
const falaDeParte = (texto) => String(texto ?? '').split(' ').some((p) => PARTES.has(p));

const HEROI = '(?:jarvis|cortana)';
const COMPARAR = [
  // só palavras de ligação entre "você" e o nome: "você já tá parecida com o jarvis?"; nunca "você pode desativar a cortana?"
  re(`\\b${VOCE} (?:(?:ja|ainda|nao|ta|esta|e|eh|seria|parece|fica|vai|se acha|se parece|se considera|virou|quer|ser|virar|ficar|muito|mais|bem|quase|igual|parecida|melhor|pior|tipo|como|que nem|perto|longe|diferente|parecid[ao] com|parece com|se parece com|pra|pro|o|a|um|uma|ao|do|da|que|de|no nivel) )*${HEROI}\\b`),
  re(`\\b(?:falta|faltam)\\b(?: [a-z0-9]+){0,7} (?:ser|virar|ficar)(?: (?:o|a|um|uma|tipo|como|igual|ao|que|nem|parecida|com|seu|meu|proprio))* ${HEROI}\\b`), re(`\\b(?:longe|perto|distante)(?: ${VOCE} (?:esta|ta|ja esta|ja ta))? (?:do|da|de (?:ser|virar)(?: (?:o|a|um|uma))?) ${HEROI}\\b`),
  re(`\\b(?:se compara|compara ${VOCE}|compare ${VOCE}|se compare|te comparar?|diferencas? (?:entre|de) ${VOCE})\\b.*\\b${HEROI}\\b`),
];
const ANALISE = [
  re(`^(?:se|te) (?:auto ?)?(?:analis|examin|avali)[ae](?: ${VOCE} mesma| por dentro| em codigo| no codigo| toda| inteira| sozinha)?${FIM}`),
  re(`^(?:analisa|analise|examina|avalia|avalie) (?:a si mesma|${VOCE} mesma)${FIM}`),
  // "tem como você se analisar?"
  re(`^(?:(?:${VOCE}|a yui|yui) )?(?:(?:pode|poderia|consegue|sabe|quero que|queria que) )?(?:(?:${VOCE}|a yui|yui) )?se (?:auto ?)?(?:analis|examin|avali)(?:ar|asse|e)(?: em codigo| no codigo| sozinha| por dentro| pelo codigo| (?:pra|para) (?:ela|${VOCE}|si) mesma)*${FIM}`),
  re(`^(?:faz|faca|fazer|roda|quero|queria)(?: uma)? auto ?(?:analise|avaliacao)(?: (?:sua|completa|de ${VOCE}|do seu codigo|em ${VOCE}))*${FIM}`),
  re(`\\b${VOCE} (?:tem|sabe fazer|consegue fazer)(?: uma)? auto ?(?:analise|consciencia|conhecimento|avaliacao)${FIM}`),
  re(`\\b${SEU} (?:(?:maiores|principais) )?(?:pontos? fracos?|defeitos?|fraquezas?)${FIM}`), re(`^quais (?:sao )?(?:os )?${SEU} (?:(?:maiores|principais) )?problemas${FIM}`),
  re(`\\bo que (?:da|daria) (?:pra|para) melhorar em ${DELA}${FIM}`),
];
const FALTA = [
  re(`\\bo que(?: que)?(?: ainda)?(?: te)? faltam?(?: ainda)? (?:em|pra|para) ${VOCE}${FIM}`), re(`^o que (?:ainda )?te falta${FIM}`), re(`\\bo que (?:ainda )?falta na yui${FIM}`),
  re(`\\b(?:o que|oq)(?: que)? ${VOCE} (?:ainda )?nao (?:sabe|consegue|pode|faz)(?: fazer)?${FIM}`),
  re(`\\b(?:quais (?:sao )?(?:os |as )?)?${SEU} (?:limites|limitacoes)${FIM}`),
];
const MUDOU = [
  re(`\\bo que(?: que)? (?:mudou|mudaram|melhorou|tem de novo|ha de novo|teve de novo) (?:em ${VOCE}|contigo|com ${VOCE}|na yui)${FIM}`), re(`\\b(?:tem|teve|alguma) novidades? (?:em ${VOCE}|na yui)${FIM}`), re(`^${VOCE} (?:foi|esta sendo) atualizada${FIM}`), re(`\\bo que mudou na ${SEU} ultima atualizacao${FIM}`),
  re(`\\b(?:o que|oq)(?: que)? ${VOCE} (?:ganhou de novo|tem de novo|aprendeu(?: de novo)?)${FIM}`),
  re(`\\b${SEU} (?:(?:ultima|ultimas|nova|novas) )?(?:novidades?|atualizac(?:ao|oes)|mudancas?|evolucao|historia|origem)${FIM}`),
  re(`\\b(?:como|quando) (?:foi que )?${VOCE} (?:nasceu|surgiu|evoluiu|foi (?:criada|feita))${FIM}`),
];
const LIGADO = [
  re(`\\b${SEU} versao(?: atual)?${FIM}`), re(`\\bversao (?:que )?${VOCE} (?:e|esta|ta|roda|usa)(?: rodando| usando)?${FIM}`), re(`\\b${VOCE} (?:esta|ta) (?:atualizada|na ultima versao)${FIM}`),
  re(`\\bo que(?: que)? (?:esta|ta|tem|ha)(?: de)? (?:ligado|ligada|desligado|desligada|ativo|ativado|desativado) (?:em ${VOCE}|na yui|contigo|no ${SEU} (?:sistema|cerebro|codigo))${FIM}`),
  re(`\\b(?:quais|que) (?:das )?(?:${SEU} )?funcoes(?: ${SEU})? (?:estao|tao) (?:ligadas|desligadas|ativas)${FIM}`),
];
const CODIGO = [
  re(`\\bcodigo(?: fonte)? (?:da yui|de ${VOCE})\\b`), re(`^${VOCE} (?:(?:consegue|sabe|pode) )?(?:ler?|ver?|acessar?|tem acesso)(?: (?:o|a|ao))? ${SEU} (?:proprio )?codigo${FIM}`), re(`^quant[ao]s (?:linhas(?: de codigo)?|arquivos|testes|ferramentas|comandos) ${VOCE} tem${FIM}`), re(`^quant[ao]s linhas (?:de codigo )?tem ${VOCE}${FIM}`),
];
// "o seu código": só o que vem antes E o que vem depois dizem se é o dela. "olha o seu código e me explica a voz" é; "o seu código travou aqui" é o que ela escreveu para ele.
const SEU_CODIGO = re(`^(.*?)(?:^| )${SEU} (?:proprio )?codigo(?: fonte)?(?: (.*))?$`);
const ANTES_DO_CODIGO = re(`^(?:(?:(?:olha|olhe|le|leia|ve|veja|abre|consulta|mostra|revisa|examina|estuda|analisa|analise|resume|da uma (?:olhada|lida)|fala|sobre|segundo|de acordo com)(?: (?:pra|para|no|o|em|dentro|do|na|sobre))*|(?:do|no|o|sobre o|pelo)|(?:como|o que|qual|quem|onde|quantas|quantos|que|em que|em qual)(?: (?:e|esta|ta|foi feito|funciona|parte|arquivo|arquivos|linhas|tem|ha|existe|fica|cuida|faz|dentro|do|da|de|no|o|em|voz|testes|a|que))*)?)$`);
const DEPOIS_DO_CODIGO = [
  re(`^${FIM.replace('(?: ', '(?:(?:^| )')}`), /^(?:e |pra |para )?(?:me |se )?(?:explica|explicar|explique|mostra|mostrar|conta|contar|diz|diga|dizer|fala|falar|ve|descobre|descobrir|entender|resume|resumir)\b/,
  /^(?:tem|e|esta|ta) (?:quant[ao]s|organizado|bem|grande|enorme|feito|escrito|dividido|como|dificil|bom|limpo|bagunc\w+|em que)\b/, /^(?:funciona|tem linhas|por dentro)\b/,
];
const PARTE_NO_CODIGO = /^(?:e )?(?:que |quem |o que |onde |qual (?:parte|arquivo) )?(?:cuida|trata|fala|falam|faz|fica|mexe|controla|guarda|responde|manda|da|do|de|sobre|pra|para)\b/;
function falaDoCodigoDela(t) {
  const m = SEU_CODIGO.exec(t);
  if (!m || !ANTES_DO_CODIGO.test(m[1].trim())) return false;
  const depois = (m[2] ?? '').trim();
  return !depois || DEPOIS_DO_CODIGO.some((r) => r.test(depois)) || (PARTE_NO_CODIGO.test(depois) && falaDeParte(depois));
}
// onde cada IA entra nela. Sem "você"/"seu" a frase pode ser sobre o app de outra empresa: aí só vale como seguimento.
const IA = '(gemini|groq|omniroute|nvidia|nemotron|openrouter|cloudflare|chatgpt|gpt|claude|llama|deepseek|whisper)';
const EM_ELA = `(?:(?:em|no|na) ${VOCE}|(?:no|na) ${SEU} (?:sistema|codigo|cerebro|funcionamento))`;
const USA = '(?:usa|utiliza|esta usando|ta usando|esta utilizando|ta utilizando)';
const IAS = [
  re(`^(?:em )?(?:qual|que) parte (?:e que )?(?:entra|esta|ta|fica|vai) (?:o |a )?${IA} ${EM_ELA}${FIM}`),
  re(`^onde (?:e que )?(?:entra|esta|fica) (?:o |a )?${IA} ${EM_ELA}${FIM}`),
  re(`^(?:(?:em )?onde|em que|pra que|para que) (?:e que )?${VOCE} ${USA} (?:o |a )?${IA}${FIM}`),
  re(`^(?:pra|para) que (?:e que )?serve (?:o |a )?${IA} ${EM_ELA}${FIM}`),
  // gemini, chatgpt e afins sozinhos ("você usa o gemini?") continuam em origem
  re(`^${VOCE} ${USA} (?:o |a )?(omniroute|groq|nvidia|openrouter|cloudflare|whisper)${FIM}`),
  re(`^(?:quais|que)(?: sao)?(?: as| os)? (?:ias|modelos|provedores|inteligencias artificiais)(?: de (?:ia|linguagem))?(?: que)? ${VOCE} (?:${USA}|tem)${FIM}`),
  re(`^quais (?:sao )?(?:as |os )?${SEU} (?:ias|modelos|provedores)(?: de ia)?${FIM}`),
];
// o gasto com a chave paga do Gemini. Só com o Gemini ou a chave paga citados: "quanto gastei no mercado?" é da vida dele
const SO_A_PAGA = '(?:(?:o |a )?(?:seu |sua |minha |meu )?(?:gemini pago|(?:chave|api|ia) paga(?: do (?:gemini|google))?))';
const A_PAGA = `(?:${SO_A_PAGA}|(?:o |a |os )?(?:seu |sua |seus |minha |meu |meus )?(?:gemini|(?:chave|api|creditos?|saldo|teto) (?:do|da|de) (?:gemini|google|chave paga|api do gemini)))`;
const NO_MES = '(?: (?:ja|no mes|do mes|esse mes|este mes|nesse mes|neste mes|ate agora|por mes))*';
const GASTO = [
  re(`^quanto (?:e que )?(?:(?:${VOCE}|eu|a gente|nos|ja) )*(?:gast(?:ou|ei|amos|a|o)|(?:esta|ta|estou|to|estamos|tamos|vem) (?:gastando|consumindo)|us(?:ou|ei|amos)|consumi(?:u|mos)?|custou)${NO_MES} (?:do |da |de |com |no |na |dos )?${A_PAGA}${NO_MES}${FIM}`),
  re(`^quanto (?:(?:ja|ainda) )*(?:sobrou|sobra|resta|falta|tem|custou|foi)${NO_MES} (?:gasto )?(?:pro |para o |de |do |da |dos |no |na )?${A_PAGA}${NO_MES}${FIM}`),
  re(`^(?:(?:qual|quais|como|quanto) (?:(?:e|foi|sao|esta|ta|estao|tao|anda) )?)?(?:(?:o|os|meu|meus|seu|seus) )?(?:gastos?|consumo|custos?|uso|teto|saldo)${NO_MES} (?:do |da |de |com |com o |com a |no |na )${A_PAGA}${NO_MES}${FIM}`),
  re(`^(?:(?:${VOCE}|a gente|eu|ja) )*(?:bat(?:eu|emos|i)|cheg(?:ou|amos|uei)|estour(?:ou|amos|ei)|pass(?:ou|amos|ei)|ating(?:iu|imos|i)) (?:o |no |ao |do )?teto (?:do |da |no |na |com o |com a )${A_PAGA}${NO_MES}${FIM}`),
  re(`^${A_PAGA} (?:ja )?(?:(?:esta|ta) no|(?:chegou|bateu) (?:o|no|ao)|passou do|estourou o) teto${NO_MES}${FIM}`),
  // ligada ou não: só com "paga" dito. "o gemini está funcionando?" é sobre o gratuito
  re(`^${SO_A_PAGA} (?:ja )?(?:esta|ta|foi) (?:ligada|ligado|ativa|ativo|funcionando|valendo|desligada|desligado|sendo usad[ao]|em uso)${FIM}`),
  re(`^(?:${VOCE} )?(?:ja )?(?:${USA}|ligou) ${SO_A_PAGA}${FIM}`),
];
// "você ainda pede código?" e "sua voz está ligada?": capacidades perguntadas sem o "como funciona"
const APROVACAO = '(?:aprovacao|confirmacao|permissao|codigo)';
const PRA_TUDO = '(?: (?:pra tudo|para tudo|pra agir|pra fazer as coisas))?';
const CONFIRMACAO = [
  re(`^${VOCE} (?:ainda )?(?:precisa|pede)(?: (?:da|de|do|um|o))?(?: minha)? (?:aprovacao|confirmacao|permissao|codigo de (?:aprovacao|confirmacao))(?: minha)?${PRA_TUDO}${FIM}`),
  // "você precisa do código?" é sobre o código de um programa: aqui só o que ela pede, ou o meu
  re(`^${VOCE} (?:ainda )?(?:pede(?: (?:um|o|meu|o meu))?|precisa (?:do|de) meu) codigo${PRA_TUDO}${FIM}`),
  re(`^${VOCE} (?:ja )?(?:consegue|pode) fazer (?:as )?coisas (?:sozinha|sem (?:a )?(?:minha )?${APROVACAO})(?: ou (?:ainda )?precisa (?:da |de )?(?:minha )?${APROVACAO})?${FIM}`),
];
const VOZ = [
  re(`^(?:a )?${SEU} voz (?:ja )?(?:esta|ta|foi) (?:ligada|ativa|ativada|funcionando)${FIM}`),
  re(`^${VOCE} (?:ja )?(?:tem voz|consegue falar|sabe falar)${FIM}`),
  re(`^(?:(?:${VOCE} )?(?:esta |ta )?respondendo )(?:por|de|em) texto ou (?:(?:por|de|em) )?voz${FIM}`),
];
const MAQUINA = '(?:notebook|note|pc|computador|nuvem)';
// quem a criou, onde ela roda, que modelo de IA ela usa
const ORIGEM = [
  re(`^quem (?:foi que )?(?:te|${VOCE}) (?:criou|fez|programou|inventou|desenvolveu)${FIM}`), re(`^quem (?:e|foi) (?:o |a )?${SEU} (?:criador|criadora|dono|desenvolvedor|programador)${FIM}`), re(`^por quem ${VOCE} foi (?:criada|feita|programada)${FIM}`),
  re(`^(?:qual|que)(?: e)?(?: o| a)? (?:modelo|ia|llm|inteligencia artificial)(?: de (?:ia|linguagem|inteligencia artificial))?(?: que)? (?:${VOCE} (?:${USA}|roda|e)|(?:esta|ta) (?:por tras de ${VOCE}|respondendo))${FIM}`),
  re(`^qual (?:e )?(?:o )?${SEU} modelo(?: de (?:ia|linguagem))?${FIM}`),
  re(`^${VOCE} ${USA} (?:qual|que) (?:modelo|ia|llm)(?: de (?:ia|linguagem))?${FIM}`),
  re(`^com (?:qual|que) (?:modelo|ia) ${VOCE} (?:responde|esta respondendo|ta respondendo)${FIM}`),
  re(`^${VOCE} (?:e|usa|utiliza|roda)(?: (?:o|a|no|na))? (?:chatgpt|gpt|gemini|claude|llama|copilot|deepseek|openai|nemotron)${FIM}`),
  re(`^(?:onde|aonde|em que (?:computador|pc|maquina|lugar|servidor)|em qual (?:computador|pc|maquina|servidor)) (?:e que )?${VOCE} (?:roda|esta rodando|ta rodando|mora|vive|fica|funciona|esta hospedada|ta hospedada)${FIM}`), re(`^${VOCE} (?:roda|mora|vive|fica) (?:onde|aonde|em que (?:computador|pc|maquina|servidor))${FIM}`),
  re(`^(?:em )?que linguagem (?:de programacao )?${VOCE} (?:foi|e) (?:feita|escrita|programada)${FIM}`),
  // com o nome da máquina: "você roda no notebook ou no pc?"
  re(`^${VOCE} (?:roda|esta rodando|ta rodando|esta|ta|mora|fica|vive|funciona|esta hospedada|ta hospedada) (?:no|na|em um|num|numa) (?:(?:meu|seu) )?${MAQUINA}(?: (?:ou|e)(?: (?:no|na|em))?(?: (?:meu|seu))? ${MAQUINA})?${FIM}`),
  re(`^em (?:qual|que) (?:maquina|computador|pc) ${VOCE} (?:esta|ta)${FIM}`),
  re(`^${VOCE} (?:esta|ta) (?:hospedada|rodando) (?:onde|aonde)${FIM}`),
];
// onde ela guarda, e como ela lembra
const ONDE_GUARDA = [
  re(`^onde (?:e que )?(?:fica|ficam|esta|estao)(?: (?:salva|salvas|guardada|guardadas))?(?: (?:a|as))? ${SEU} (?:memoria|memorias|lembrancas|conversas)${FIM}`),
  re(`^onde (?:e que )?${VOCE} (?:guarda|salva|armazena)(?: (?:a|as|o|os|minha|minhas|nossas|tudo que eu|suas|sua))* (?:memoria|memorias|lembrancas|conversas|mensagens|digo|falo)${FIM}`),
  re(`^como (?:e )?(?:que )?${VOCE} (?:lembra|se lembra|guarda|sabe)(?: (?:das? coisas?|as coisas|de mim|de tudo|do que eu (?:digo|falo|falei)|o que eu (?:digo|falo|falei)))${FIM}`),
];
const FAZ = [
  re(`^(?:o que|oq|que)(?: e)?(?: mais)?(?: que)?(?: mais)? ${VOCE} (?:ja |mais )?${SABE}(?: de)?(?: fazer)?(?: (?:sozinha|aqui|por mim|pra mim|para mim|no (?:meu )?(?:pc|computador|celular)|no desktop|no discord|tudo|com ia|de bom|de legal))*${FIM.replace('hoje|', '').replace('agora|', '')}`),
  re(`^(?:quais (?:sao )?(?:as |os )?|(?:me )?(?:lista|liste|mostra|fala|diz|cita) (?:as |os |todas as )?|sobre as |as |os )?${SEU} (?:funcoes|funcionalidades|capacidades|habilidades|recursos|ferramentas|poderes)${FIM}`),
  re(`^(?:d?o|n?o|em|com o|do|no) que (?:e que )?${VOCE} (?:e capaz(?: de fazer)?|(?:me )?(?:pode |consegue )?(?:me )?(?:ajuda|ajudar))${FIM}`), re(`^o que (?:e que )?(?:eu )?(?:posso|consigo|da pra) (?:te |lhe )?pedir(?: (?:pra|para) ${VOCE})?${FIM}`),
  re(`^(?:que|quais) (?:funcoes|funcionalidades|recursos|capacidades|habilidades|ferramentas|poderes) (?:que )?${VOCE} tem${FIM}`), re(`^(?:pra|para) que (?:e que )?${VOCE} serve${FIM}`), re(`^(?:tudo|de tudo|sobre tudo|do) (?:o )?que ${VOCE} (?:sabe|consegue|pode|e capaz de) ?(?:fazer)?${FIM}`),
];
const QUEM = [
  re(`^(?:quem|o que) (?:e|eh|es) (?:mesmo )?${VOCE}${FIM}`), re(`^(?:quem|o que) ${VOCE} (?:e|eh|es)${FIM}`), re(`^${VOCE} (?:e|eh|es) (?:quem|o que)${FIM}`), re(`^se apresent[ae](?: (?:pra|para) \\w+(?: \\w+)?)?${FIM}`),
  re(`^(?:(?:fala|fale|conta|conte|diz|explica) )?(?:(?:um pouco|mais|tudo|um pouquinho) )*(?:sobre|de) (?:${VOCE}|si mesma|ti)${FIM}`),
  re(`\\b${VOCE} (?:tem|e|eh) (?:(?:auto ?)?(?:consciencia|consciente|senciente)|sentimentos|alma)${FIM}`), re(`^${VOCE} (?:e|eh) (?:mesmo )?(?:uma? )?(?:ia|inteligencia artificial|robo|bot|programa|humana?|pessoa|pessoa real)${FIM}`),
  re(`\\b${VOCE} (?:sabe|conhece|entende) (?:quem|o que|como) ${VOCE} (?:e|funciona)${FIM}`), re(`\\bo que ${VOCE} sabe (?:sobre|de) (?:${VOCE}|si)${FIM}`),
];
const COMO_FUNCIONA = [
  re(`^(?:como|de que jeito|de que forma) (?:e )?(?:que )?(?:funciona|funcionam|e feit[ao]|foi feit[ao]|esta feit[ao]) (?:a |o |as |os )?${SEU} (.+)$`), re(`^(?:como|de que jeito) (?:e )?(?:que )?(?:a |o |as |os )?${SEU} (.+?) (?:funciona|funcionam|e feit[ao]|foi feit[ao])${FIM}`),
];
const COMO_VOCE_E = re(`^como (?:e )?(?:que )?${VOCE} (?:funciona|e por dentro|e feita|foi feita|pensa|raciocina)${FIM}`);
const COMO_VOCE_FAZ = re(`^como (?:e )?(?:que )?${VOCE} (lembra|guarda|escuta|ouve|fala|le|ve|enxerga|gera|cria|faz|decide|pesquisa|escolhe|entende|aprende|conecta|protege|avisa|acessa)\\b(.*)$`);
const OUTRO_ASSUNTO = /\b(?:isso|isto|disso|disto|esse|essa|esses|essas|este|esta|um|uma|melhor|ingles)\b/;

/**
 * @param {string} texto  só a fala do dono (nunca conteúdo colado, resultado de ferramenta ou texto de terceiros)
 * @returns {{ tipo: string, assunto: string } | null}
 */
export function detectarPerguntaSobreEla(texto) {
  const bruto = String(texto ?? '').trim();
  if (!bruto || bruto.length > MAX_CARACTERES || /https?:\/\//i.test(bruto)) return null;
  const t = porExtenso(normalizar(bruto)).replace(COMECO, '');
  if (!t) return null;
  const um = (lista) => lista.some((r) => r.test(t));
  const de = (tipo, assunto = '') => ({ tipo, assunto: assuntoDe(assunto) });

  if (um(COMPARAR) && !/\b(?:finge|imagina|faz de conta|brinca\w*|imita|fala como|aberto|aberta)\b/.test(t)) return de('comparar');
  if (um(ANALISE)) return de('analise');
  if (um(FALTA)) return de('falta');
  if (um(MUDOU)) return de('mudou');
  if (um(LIGADO)) return de('ligado');
  for (const r of IAS) { const m = r.exec(t); if (m) return { tipo: 'ias', assunto: m[1] ?? '' }; }
  if (um(GASTO)) return { tipo: 'gasto', assunto: '' };
  if (um(CONFIRMACAO)) return { tipo: 'funciona', assunto: 'aprovacao confirmacao' };
  if (um(VOZ)) return { tipo: 'funciona', assunto: 'voz' };
  if (um(ORIGEM)) return de('origem');
  if (um(ONDE_GUARDA)) return de('funciona', 'memoria');
  if ((um(CODIGO) || falaDoCodigoDela(t)) && !CODIGO_DE_OUTRA_COISA.test(t)) return de('codigo', t.replace(/\bquant[ao]s (?:linhas|arquivos|testes|ferramentas|comandos)\b.*$/, ''));
  for (const r of COMO_FUNCIONA) { const m = r.exec(t); if (m && soDeParte(m[1]) && !OUTRO_ASSUNTO.test(m[1])) return de('funciona', m[1]); }
  if (COMO_VOCE_E.test(t)) return de('funciona');
  const m = COMO_VOCE_FAZ.exec(t);
  if (m && soDeParte(m[2]) && !OUTRO_ASSUNTO.test(m[2])) return de('funciona', `${m[1]} ${m[2]}`);
  if (um(FAZ)) return de('faz');
  if (um(QUEM)) return de('quem');
  if (CAPAZ_ME.test(t)) return de('capaz', t.replace(/^.* me /, ''));
  if (CAPAZ.test(t)) return de('capaz', t.replace(re(`^${VOCE} (?:ja |ainda )?(?:consegue|sabe|tem como|e capaz de) `), ''));
  return null;
}

// pedir mais do mesmo: a lista é fechada até o fim da frase ("continua o texto" e "pode detalhar o orçamento?" ficam fora)
const MAIS_DISSO = /^(?:(?:sim|mas|ok|e|entao|ah|yui|por favor|pfv|legal|entendi|certo|beleza|nossa|hum) )*(?:(?:voce |vc )?(?:pode|consegue) )?(?:me )?(?:detalha|detalhar|detalhe|continua|continuar|como assim|por que|porque|nao entendi|(?:(?:da|dar|quero|queria|manda) )?mais (?:um pouco de )?detalhes?|(?:explica|explicar|fala|falar|conta|contar)(?=.* (?:melhor|mais|de novo)(?: |$)))(?: (?:melhor|mais|isso|disso|sobre isso|essa parte|esse ponto|um pouco|de novo|direito|bem|pra mim|para mim|ai|por favor|pfv|hein|yui))*$/;
const TEXTO_OU_VOZ = /^(?:(?:sim|mas|ok|e) )*(?:(?:ta|esta) )?(?:(?:sendo|respondendo) )?(?:(?:uma )?resposta )?(?:de|por|em) texto ou (?:(?:de|por|em) )?voz$/;
const E_A_IA = [re(`^e (?:o|a) ${IA}$`), re(`^(?:e )?(?:em )?(?:(?:qual|que) parte|onde) (?:e que )?(?:entra|esta|ta|fica|vai|${VOCE} usa) (?:o |a )?${IA}$`)];

/**
 * O seguimento curto de uma pergunta sobre ela (só vale se a anterior, há pouco, foi sobre ela): "e a voz?", "e o gemini?", "tá sendo texto ou voz?" ou pedir mais
 * ("pode detalhar", "como assim?"), que volta { repetir: true }. @returns {{tipo: string, assunto: string} | {repetir: true} | null}
 */
export function detectarSeguimento(texto) {
  const bruto = String(texto ?? '').trim();
  if (!bruto || bruto.length > 80) return null;
  const t = porExtenso(normalizar(bruto));
  if (MAIS_DISSO.test(t)) return { repetir: true };
  if (TEXTO_OU_VOZ.test(t)) return { tipo: 'funciona', assunto: 'voz' };
  for (const r of E_A_IA) { const ia = r.exec(t); if (ia) return { tipo: 'ias', assunto: ia[1] }; }
  const m = /^e (?:quanto a |sobre |como fica )?(?:a|o|as|os|na|no|da|do|pela|pelo) (?:sua |seu |suas |seus )?([a-z]+(?: [a-z]+)?)$/.exec(normalizar(bruto));
  return m && soDeParte(m[1]) && !OUTRO_ASSUNTO.test(m[1]) ? { tipo: 'funciona', assunto: assuntoDe(m[1]) } : null;
}
