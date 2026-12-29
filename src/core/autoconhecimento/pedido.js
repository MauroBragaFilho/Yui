// AUTOCONHECIMENTO, parte 1: a fala é uma pergunta sobre a PRÓPRIA Yui? Só código (sem IA), puro e sem imports.
//
// Reconhecer aqui não executa nada nem muda a rota do pedido: só decide se o retrato dela (retrato.js) entra no bloco pessoal desta resposta. Mesmo assim a regra é estreita: um
// retrato fora de hora atrapalha ("você pode abrir o Spotify?" é um pedido; "o seu código deu erro" é do script que ela escreveu; "como você cria um bot?" é sobre bots). Na dúvida, fica fora.
//
//   quem      "quem é você?", "me fala sobre você", "você tem consciência?"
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
const FIM = '(?: (?:ai|agora|hoje|yui|mesma|mesmo|exatamente|por dentro|de verdade|afinal|ultimamente|recentemente|essa semana|esta semana|esse mes|este mes|nos ultimos dias|desde ontem|ontem|ate agora|no geral|em geral|atualmente|ainda|e me (?:diz|fala|conta|explica|mostra)\\b.*))*$';
// o que pode vir antes
const COMECO = /^(?:(?:oi|ola|ei|hey|e ai|yui|alo|bom dia|boa tarde|boa noite|entao|mas|e|ah|me diz|me diga|me fala|me fale|me conta|me conte|me explica|me explique|explica|conta|diz|queria saber|quero saber|pode me dizer|pode me falar|voce pode me dizer|uma pergunta|serio|so|ta|beleza|legal|tem como|alice) )+/;

/** As partes dela, em palavras de gente: "como funciona a sua X", "e a X?". */
const PARTES = new Set(('memoria memorias lembranca lembrancas voz fala audio audios call escuta audicao whatsapp zap wpp agenda calendario lembrete lembretes tarefa tarefas lista listas desktop code guarda laboratorio lab programadora '
  + 'visao imagem imagens foto fotos arte artes pesquisa pesquisas busca web internet musica musicas radio letra letras live lives moderacao seguranca aprovacao aprovacoes cerebro persona personalidade automelhoria autoconhecimento '
  + 'iniciativa objetivo objetivos plano planos monitores modos backup supervisor modelo modelos contexto conversa conversas historico interpretador celular app codigo sistema funcionamento avisos orion inteligencia testes ferramentas canal').split(' '));
/** O que se pergunta se ela consegue ("você consegue ver imagens?"). */
const COISAS = '(?:imagem|imagens|foto|fotos|print|prints|video|videos|audio|audios|documento|documentos|pdf|pdfs|planilhas?|arquivos?|mensagens?|whatsapp|zap|agenda|calendario|emails?|e mails?|tela|camera|codigo|codigos|musicas?|letras?|luz|luzes|casa|tomadas?|tv|celular|computador|pc|'
  + 'internet|web|sites?|desktop|discord|youtube|lives?|call|gta|desenhos?|artes?|lembretes?|voz|sozinha)';
const CAPAZ = re(`^${VOCE} (?:ja |ainda )?(?:consegue|sabe|tem como|e capaz de) (?:ver|enxergar|ouvir|escutar|ler|gerar|criar|fazer|desenhar|editar|controlar|acessar|usar|mexer|entrar|mandar|enviar|programar|pesquisar|navegar|falar|tocar|baixar|ligar|desligar|lembrar|aprender|abrir|entender|moderar)`
  + `(?: (?:em|no|na|nos|nas|com|por|pelo|pela|de|do|da|o|a|os|as|meu|minha|meus|minhas))*(?: ${COISAS})(?: (?:no|na|do|da|pelo|pela|de|em)(?: (?:meu|minha))? ${COISAS})?${FIM}`);
// reclamação ou conserto do código que ela ESCREVEU para ele, e outros "códigos"
const CODIGO_DE_OUTRA_COISA = /\b(?:erro|erros|nao (?:funciona|funcionou|rodou|roda|compila|compilou|deu|serve)|errad[oa]|quebr\w+|bug\w*|que (?:voce|vc|tu) (?:mandou|fez|escreveu|gerou|criou|passou)|meu|minha|script|testa|testar|arruma\w*|corrig\w+|conserta\w*|amigo|promocional|desconto|cupom|verificacao|convite|steam|esse|este|desse|nesse)\b/;

const VAZIAS = new Set(('a o as os um uma uns umas de do da dos das em no na nos nas por pra para pro com sem e ou que se ao aos seu seus sua suas teu teus tua tuas voce vc ce tu yui proprio propria '
  + 'dentro isso isto ai la aqui ja ainda bem mais muito so tambem funciona funcionam codigo codigos fonte me explica explicar mostra mostrar conta olha olhar le ler analisa analisar parte sobre como qual quais '
  + 'hoje agora tudo coisa coisas jeito forma vez quando onde voces cuida diz fala').split(' '));
/** O assunto da pergunta, sem as palavras vazias ("a sua memoria por dentro" -> "memoria"). */
const assuntoDe = (texto) => String(texto ?? '').split(' ').filter((p) => p && !VAZIAS.has(p)).join(' ').slice(0, 120);
const falaDeParte = (texto) => String(texto ?? '').split(' ').some((p) => PARTES.has(p));

const HEROI = '(?:jarvis|cortana)';
const COMPARAR = [
  // só palavras de ligação entre "você" e o nome: "você já tá parecida com o jarvis?"; nunca "você pode desativar a cortana?"
  re(`\\b${VOCE} (?:(?:ja|ainda|nao|ta|esta|e|eh|seria|parece|fica|vai|se acha|se parece|se considera|virou|quer|ser|virar|ficar|muito|mais|bem|quase|igual|parecida|melhor|pior|tipo|como|que nem|perto|longe|diferente|o|a|um|uma|com|ao|do|da|que|de|no nivel) )*${HEROI}\\b`),
  re(`\\b(?:falta|faltam|longe|perto|distante)\\b(?: [a-z0-9]+){0,7} (?:ser|virar|chegar|ficar|do|da)(?: [a-z0-9]+){0,4} ${HEROI}\\b`),
  re(`\\b(?:se compara|compara ${VOCE}|compare ${VOCE}|se compare|te comparar?|diferencas? (?:entre|de) ${VOCE})\\b.*\\b${HEROI}\\b`),
];
const ANALISE = [
  re(`^(?:se|te) (?:auto ?)?(?:analis|examin|avali)[ae](?: ${VOCE} mesma| por dentro| em codigo| no codigo| toda| inteira| sozinha)?${FIM}`),
  re(`^(?:analisa|analise|examina|avalia|avalie) (?:a si mesma|${VOCE} mesma)${FIM}`),
  // "tem como você se analisar?"
  re(`^(?:(?:${VOCE}|a yui|yui) )?(?:(?:pode|poderia|consegue|sabe|quero que|queria que) )?(?:(?:${VOCE}|a yui|yui) )?se (?:auto ?)?(?:analis|examin|avali)(?:ar|asse|e)(?: em codigo| no codigo| sozinha| por dentro| pelo codigo| (?:pra|para) (?:ela|${VOCE}|si) mesma)*${FIM}`),
  re(`^(?:faz|faca|fazer|roda|quero|queria)(?: uma)? auto ?(?:analise|avaliacao)(?: (?:sua|completa|de ${VOCE}|do seu codigo|em ${VOCE}))*${FIM}`),
  re(`\\b${VOCE} (?:tem|sabe fazer|consegue fazer)(?: uma)? auto ?(?:analise|consciencia|conhecimento|avaliacao)${FIM}`),
  re(`\\b${SEU} (?:(?:maiores|principais) )?(?:pontos? fracos?|defeitos?|fraquezas?|problemas?)${FIM}`),
  re(`\\bo que (?:da|daria) (?:pra|para) melhorar em ${DELA}${FIM}`),
];
const FALTA = [
  re(`\\bo que(?: que)?(?: ainda)?(?: te)? faltam?(?: ainda)? (?:em|pra|para) ${VOCE}${FIM}`), re(`^o que (?:ainda )?te falta${FIM}`), re(`\\bo que (?:ainda )?falta na yui${FIM}`),
  re(`\\b(?:o que|oq)(?: que)? ${VOCE} (?:ainda )?nao (?:sabe|consegue|pode|faz)(?: fazer)?${FIM}`),
  re(`\\b(?:quais (?:sao )?(?:os |as )?)?${SEU} (?:limites|limitacoes)${FIM}`),
];
const MUDOU = [
  re(`\\bo que(?: que)? (?:mudou|mudaram|melhorou|tem de novo|ha de novo|teve de novo) (?:em ${VOCE}|contigo|com ${VOCE}|na yui)${FIM}`), re(`\\bo que mudou na ${SEU} ultima atualizacao${FIM}`),
  re(`\\b(?:o que|oq)(?: que)? ${VOCE} (?:ganhou de novo|aprendeu(?: de novo)?)${FIM}`),
  re(`\\b${SEU} (?:(?:ultima|ultimas|nova|novas) )?(?:novidades?|atualizac(?:ao|oes)|mudancas?|evolucao|historia|origem)${FIM}`),
  re(`\\b(?:como|quando) (?:foi que )?${VOCE} (?:nasceu|surgiu|evoluiu|foi (?:criada|feita))${FIM}`),
];
const LIGADO = [
  re(`\\b${SEU} versao(?: atual)?${FIM}`), re(`\\bversao (?:que )?${VOCE} (?:e|esta|ta|roda|usa)(?: rodando| usando)?${FIM}`), re(`\\b${VOCE} (?:esta|ta) (?:atualizada|na ultima versao)${FIM}`),
  re(`\\bo que(?: que)? (?:esta|ta|tem|ha)(?: de)? (?:ligado|ligada|desligado|desligada|ativo|ativado|desativado) (?:em ${VOCE}|na yui|contigo|no ${SEU} (?:sistema|cerebro|codigo))${FIM}`),
  re(`\\b(?:quais|que) (?:das )?(?:${SEU} )?funcoes(?: ${SEU})? (?:estao|tao) (?:ligadas|desligadas|ativas)${FIM}`),
];
const CODIGO = [
  re(`^(?:olha|olhe|le|leia|ve|veja|abre|consulta|mostra|revisa|examina|estuda|analisa|analise|resume)(?: (?:pra|para|no|o|em|dentro|do))* ${SEU} (?:proprio )?codigo\\b`), re(`^(?:como|o que|qual|quais|quantas|quantos|onde|quem|por que|${SEU}|sobre|o|no)\\b.*\\b${SEU} (?:proprio )?codigo\\b`),
  re(`\\bcodigo(?: fonte)? (?:da yui|de ${VOCE})\\b`), re(`^quant[ao]s (?:linhas(?: de codigo)?|arquivos|testes|ferramentas|comandos) ${VOCE} tem${FIM}`), re(`^quant[ao]s linhas (?:de codigo )?tem ${VOCE}${FIM}`),
];
const FAZ = [
  re(`^(?:o que|oq|que)(?: e)?(?: mais)?(?: que)?(?: mais)? ${VOCE} (?:ja |mais )?${SABE}(?: de)?(?: fazer)?(?: (?:sozinha|aqui|por mim|pra mim|para mim|no (?:meu )?(?:pc|computador|celular)|no desktop|no discord|tudo|com ia))*${FIM.replace('hoje|', '').replace('agora|', '')}`),
  re(`^(?:quais (?:sao )?(?:as |os )?|(?:lista|liste|mostra|fala|diz|cita) (?:as |os |todas as )?|sobre as )${SEU} (?:funcoes|capacidades|habilidades|recursos|ferramentas|poderes)${FIM}`),
  re(`^(?:que|quais) (?:funcoes|capacidades|habilidades|ferramentas|poderes) (?:que )?${VOCE} tem${FIM}`), re(`^(?:pra|para) que (?:e que )?${VOCE} serve${FIM}`), re(`^(?:tudo|de tudo|sobre tudo|do) (?:o )?que ${VOCE} (?:sabe|consegue|pode|e capaz de) ?(?:fazer)?${FIM}`),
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
  const t = normalizar(bruto).replace(COMECO, '');
  if (!t) return null;
  const um = (lista) => lista.some((r) => r.test(t));
  const de = (tipo, assunto = '') => ({ tipo, assunto: assuntoDe(assunto) });

  if (um(COMPARAR)) return de('comparar');
  if (um(ANALISE)) return de('analise');
  if (um(FALTA)) return de('falta');
  if (um(MUDOU)) return de('mudou');
  if (um(LIGADO)) return de('ligado');
  if (um(CODIGO) && !CODIGO_DE_OUTRA_COISA.test(t)) return de('codigo', t.replace(/\bquant[ao]s (?:linhas|arquivos|testes|ferramentas|comandos)\b.*$/, ''));
  for (const r of COMO_FUNCIONA) { const m = r.exec(t); if (m && falaDeParte(m[1]) && !OUTRO_ASSUNTO.test(m[1])) return de('funciona', m[1]); }
  if (COMO_VOCE_E.test(t)) return de('funciona');
  const m = COMO_VOCE_FAZ.exec(t);
  if (m && falaDeParte(m[2]) && !OUTRO_ASSUNTO.test(m[2])) return de('funciona', `${m[1]} ${m[2]}`);
  if (um(FAZ)) return de('faz');
  if (um(QUEM)) return de('quem');
  if (CAPAZ.test(t)) return de('capaz', t.replace(re(`^${VOCE} (?:ja |ainda )?(?:consegue|sabe|tem como|e capaz de) `), ''));
  return null;
}

/** "e a voz?", "e o whatsapp?": o seguimento curto de uma pergunta sobre ela, só com uma parte dela (só vale se a anterior, há pouco, foi sobre ela). @returns {{tipo: string, assunto: string} | null} */
export function detectarSeguimento(texto) {
  const bruto = String(texto ?? '').trim();
  if (!bruto || bruto.length > 80) return null;
  const m = /^e (?:quanto a |sobre |como fica )?(?:a|o|as|os|na|no|da|do|pela|pelo) (?:sua |seu |suas |seus )?([a-z]+(?: [a-z]+)?)$/.exec(normalizar(bruto));
  return m && falaDeParte(m[1]) && !OUTRO_ASSUNTO.test(m[1]) ? { tipo: 'funciona', assunto: assuntoDe(m[1]) } : null;
}
