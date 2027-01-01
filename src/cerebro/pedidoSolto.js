// O PEDIDO SOLTO na DM do dono (YUI_PEDIDO_SOLTO, padrão off).
//
// O laço da DM (lacoDaDm.js) só recebia o pedido dito com as palavras de costume ("agenda", "lembrete", "marca ... sexta"). "Tô livre sexta de tarde?", "o que falta eu fazer?" e
// "quando vence o aluguel?" caíam na conversa comum, sem ferramenta nenhuma. São dois caminhos novos para o mesmo laço, com as mesmas ferramentas, a mesma política e as mesmas conferências:
//  - a PORTA (`pedidoSolto`): as perguntas soltas mais comuns, por código, sem gastar uma chamada. É estreita de propósito: o que ela não pega não se perde, porque existe o outro caminho;
//  - a PASSAGEM (`convite` e `pediuAsCoisas`): a conversa comum sabe que pode pedir para ver as coisas dele. Quem entende a frase é o modelo, e não uma lista de palavras: se ele responder
//    com o pedido, a mensagem vai ao laço; se não, a resposta é a de sempre.
// As REGRAS a mais (`regrasDoPedidoSolto`) mandam procurar antes de perguntar. Contar uma pendência ("tenho que pagar o boleto amanhã") não é pedido: nada é criado (`soContouPendencia`).
const LIGADA = new Set(['on', '1', 'true', 'sim', 'ativo']);
/** Lida a cada uso. Padrão off; qualquer outro valor = off. */
export const pedidoSoltoLigado = (env = process.env) => LIGADA.has(String(env?.YUI_PEDIDO_SOLTO ?? '').trim().toLowerCase());

const MAX_CHARS = 300;
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const OI = '^(?:(?:yui|e|ei|oi|ola|ah|entao|bom dia|boa tarde|boa noite)[ ,!.]+)*';
const DIA = '(?:hoje|hj|amanha|amnha|segunda(?! (?:temporada|parte|vez|guerra|fase))|terca|quarta|quinta|sexta|sab(?:ado)?|domingo|fim de semana|fds|semana(?: que vem)?|mes|feriado|dia \\d{1,2})';
const PARTE = `(?:dia|manha|tarde|noite|agenda|${DIA})`;
const O_QUE = '(?:o que|oq|o q)';
const CHEIO = '(?:livre|corrid[oa]|chei[oa]|vazi[oa]|ocupad[oa]|tranquil[oa]|lotad[oa]|apertad[oa])';
const MARCADO = '(?:dentista|medic[oa]|consulta|reuniao|call|vistoria|exame|compromisso)';

// ── a vida dele ──
/** "tô livre sexta?", "onde cabe uma call?", "dá tempo de ir na academia hoje?", "como tá minha quarta?" */
const RE_LIVRE = new RegExp([
  '\\b(?:to|tou|estou|vou (?:estar|ta|tar)|fico) (?:mesmo )?(?:livre|livri|ocupad[oa]|de folga)\\b(?! d[eoa]s? (?!tarde|manha|noite))(?! (?:com|demais|nao)\\b)(?! (?:pra|para) (?:opinar|falar|xingar|zoar|jogar)\\b)[^.!]*\\?',
  `${OI}${DIA}(?: de (?:manha|tarde|noite))? (?:eu )?(?:to|ta|tou|estou|esta) (?:livre|livri|sussa|de boa|de folga)\\?$`,
  `(?<!\\b(?:seu|sua|teu|tua) )\\b(?:horarios?|horas?|hrs?|tempo|janelas?|tarde|manha|noite) (?:vag[oa]s?|livres?|disponive(?:l|is))\\b(?=[^.!]*(?:\\?|\\b${DIA}\\b))`,
  `\\b(?:meu|minha) ${PARTE}\\b[^.!?]{0,25}\\b(?:ta|esta|vai (?:ser|estar|ta)) (?:muito |bem )?${CHEIO}\\b(?! de\\b)[^.!]*\\?`, `\\bcomo (?:ta|esta|vai (?:ser|estar|ta)|fica|ficou) (?:o |a )?(?:meu|minha) ${PARTE}\\b`, `\\b(?:meu|minha) ${PARTE} como (?:ta|esta)\\b`,
  `\\b(?:da|vai dar|sobra|tenho) tempo (?:de|pra|para)\\b(?=[^.!?]*\\b(?:${DIA}|${MARCADO}|aula)\\b)`, `\\b(?:buraco|janela|brecha|folga|horinha)s?\\b[^.!?]{0,15}\\b${DIA}\\b[^.!]*\\?`,
  '\\bonde (?:cabe|encaixa|da pra encaixar) (?:uma? |o |a |ess[ea] )?(?:call|reuniao|consulta|treino|compromisso|hora|estudo|aula|conversa)\\b', '\\bsem bater com (?:[oa]s? )?(?:reuniao|aula|consulta|compromissos?|meus?|minhas?|trabalho|nada)\\b',
].join('|'));
/** "o que tem amanhã?", "sexta tenho o quê?" */
const O_QUE_TEM = [
  `(?:${OI}|, )${O_QUE} (?:(?:e )?que )?(?:eu )?(?:tem|tenho|temos|rola) (?:(?:pra|para|no|na|nesse|nessa|esse|essa|este|esta|o|a) )*${DIA}(?: de (?:manha|tarde|noite)| a noite)?(?: (?:pra|para) mim)?\\??$`, `${OI}${DIA} (?:eu )?(?:tem|tenho|temos) (?:${O_QUE}|alguma (?:coisa|parada))\\??$`, `${OI}(?:tem|tenho) ${O_QUE} (?:pra )?${DIA}\\??$`,
].join('|');
/** "o que falta eu fazer?", "tem algo marcado pra sábado?", "que dia é o dentista?", "quando vence o aluguel?" */
const RE_PENDENTE = new RegExp([
  `\\b(?:${O_QUE}|quais|qual|que)\\b[^.!?]{0,25}\\b(?:eu (?:ainda )?(?:tenho|preciso)|ainda tenho|tenho|(?:me )?faltam?(?: eu)?|ficou|sobrou|ta|esta)\\b(?:(?!\\bfazer (?:pra|para|pro) )[^.!?]){0,15}\\b(?:fazer|entregar|resolver|terminar|pagar|responder|marcad[oa]s?|agendad[oa]s?|pendentes?|atrasad[oa]s?)\\b(?! (?:pra|para|pro) (?!${DIA}|o dia|a semana|est[ea]|ess[ea]|mim))`,
  `\\b(?:tem|tenho) (?:algo|alguma coisa|coisa|o que) (?:(?:eu|pra|para|no|na|nesse|nessa|esse|essa|este|esta) )*(?:${DIA}|marcad[oa]|agendad[oa]|pendente|urgente|pra mim)\\b(?! (?:de (?:bom|lancamento|noticia|jogo)|(?:pra|para) (?:jogar|ver|assistir|comer|ouvir)|(?:na|no) (?:steam|tv|netflix)|entre)\\b)`, '\\b(?:tem|tenho) (?:algum (?:compromisso|evento|aviso|alarme)|alguma (?:reuniao|conta(?! (?:gratis|fake|de teste|d[ao] netflix))|pendencia))\\b',
  O_QUE_TEM, '\\b(?:quero|queria|deixa eu|me deixa) ver o que (?:eu )?tenho\\b', '\\b(?:meus?|minhas?|quais|tenho) (?:to-dos?|afazeres|pepinos|pendencias|prioridades)\\b', '\\bfalt(?:a|am|ou) (?:eu |a gente )?(?:fazer|pagar|entregar|resolver|responder)\\b(?! (?:muito|pouco|caro|uma pergunta)\\b)[^.!]*\\?',
  `\\b(?:que dia|q dia|quando|qdo|qnd|que horas|q horas)(?: mesmo)? (?:(?:e|eh|vai ser|ficou|sera)(?: mesmo)? )?(?:(?:o |a )?(?:meu|minha) (?:prox\\w+ )?(?:${MARCADO}|voo|prova|entrevista|plantao|turno|aula|viagem|pagamento)|(?:o |a )?(?:dentista|consulta|call|vistoria))\\b`, `\\b(?:qual|quando) (?:e |eh )?(?:o |a )?(?:meu|minha) prox\\w+ (?:${MARCADO}|aula|prova|voo|tarefa)\\b`,
  '\\b(?:contas?|boletos?|faturas?|aluguel|cartao|ipva|iptu)\\b[^.!?]{0,20}\\bvence\\w*', '\\bvence\\w*\\b[^.!?]{0,20}\\b(?:contas?|boletos?|faturas?|aluguel|cartao|ipva|iptu)\\b', '\\b(?:contas?|boletos?|faturas?) (?:pra|para|a) pagar\\b[^.!]*\\?',
  '\\b(?:deixei passar|to esquecendo|esqueci) (?:de )?(?:algo|alguma coisa)\\b', '\\bo que (?:ficou|sobrou) (?:pra|para) tras\\b', '\\b(?:resumo do (?:meu )?dia|me passa (?:o )?(?:meu )?dia)(?: de (?:hoje|hj|amanha))?\\??$',
].join('|'));

// ── entregou uma coisa para ela cuidar ──
const TOQUE = '(?:um|uma|aquele|aquela) (?:toque|alo|grito|berro|cutucada|puxao de orelha|ping)';
/** "não deixa eu esquecer de …", "me cobra depois", "me dá um toque às 16h", "me acorda amanhã" */
const RE_COBRA = new RegExp([
  '\\bnao (?:me |deixa |deixe |vai )*(?:deixa |deixe |deixar )(?:eu |que eu |me )?(?:esquecer|esqueca|perder a hora)\\b', '\\bnao (?:posso|quero) (?:(?:me )?esquecer d(?!el[ea]\\b|e como\\b|ess[ea] (?:musica|filme|serie|jogo|momento|dia)\\b)|perder (?:o prazo|a hora))',
  '(?:^(?:(?:yui|ei|oi|ah|entao|nao)[ ,!]+)*|[,.!?] ?|\\b(?:yui|depois|ai|e|favor|pfv?|amanha|amnha|hoje|hj|cedo|tarde|noite|sabado|domingo|segunda|terca|quarta|quinta|sexta|\\d{1,2}h?) )(?<!\\bnao )me (?:cobr|cutuc|acord|despert)(?:a|e|ue)\\b(?! (?:de(?! (?:manha|tarde|noite))|demais|muito|sempre|todo|nao|pra vida|quando o hexa)\\b)', '\\b(?:quero|queria|preciso) que (?:(?:voce|vc|tu) )?me (?:cobre|acorde|cutuque|desperte|avise|chame|lembre)\\b', '\\b(?:fica|pega) no meu pe\\b', '\\btoca o (?:alarme|despertador)\\b', `\\bme cham(?:a|e) (?:as |la |daqui|${DIA}|cedo|mais tarde|na hora)`,
  `\\bme (?:da|de|manda|mande|dar) ${TOQUE}\\b(?! (?:de(?! (?:manha|tarde|noite))|sobre|no texto|na receita|se o)\\b)`, `\\b(?:da|de|manda|mande) ${TOQUE} (?:pra|para|em) mim\\b(?! (?:de(?! (?:manha|tarde|noite))|sobre)\\b)`, `^(?:yui[ ,]+)?(?:da|de) um (?:toque|alo) (?:hoje|hj|amanha|as \\d|daqui|mais tarde|depois|quando)\\b`,
  '(?:^|[,.!?] ?|\\b(?:yui|depois|ai|e) )lembra (?:eu|a gente|nois) (?:de|q|que|d[oa])\\b', '\\b(?:quero|queria|preciso|gostaria de) (?:de )?ser (?:lembrad|avisad|cobrad|acordad)[oa]\\b', '\\bdepois me (?:pergunta|cobra) se\\b',
].join('|'));
/** "resolve aquilo do dentista", "o do contador pode dar baixa" */
const RE_RESOLVE = new RegExp([
  '\\b(?:resolv[ea]|cuid[ae]|adiant[ae]|agiliz[ae]|toma conta|desenrola|da um jeito|corre atras) (?:n|d)?(?:isso|aquilo|[oa] (?:lance|negocio|parada|coisa)) d[oa]s? (?!codigo|script|jogo|texto|questao|erro|bug|trabalho de|windows|pc|python|excel|servidor|site|app|sistema|driver|mod)\\w+', '\\b(?:resolv[ea]|cuid[ae] d[oa]|ve|corre atras d[oa]) (?:o |a )?(?:dentista|medico|contador|boleto)\\b(?! de)', '\\bdar baixa\\b', '\\bpode riscar\\b',
].join('|'));
/** "separa o que tenho amanhã", "monta meu dia": quer ver, e não que ela faça */
const RE_MOSTRA = new RegExp([
  `\\b(?:separ[ae]|organiz[ae]|arrum[ae]|junt[ae]|list[ae]|resum[ae]|mostr[ae]|ve)\\b[^.!?]{0,15}\\b(?:o que (?:eu )?tenho (?:pra |para )?(?:${DIA}|fazer)|minhas? (?:coisas|semana|tarefas|pendencias)|meus? (?:dia|compromissos|horarios|afazeres))\\b`, `${OI}(?:(?:me ajuda a|pode) )?(?:monta|organiza|organizar|montar) (?:o |meu |o meu )(?:dia|semana)\\b(?! d[oe] (?!${DIA}))`,
].join('|'));
/** "põe leite no mercado", "bota ração nas compras", "acabou o café, anota aí" */
const RE_COMPRA = new RegExp([
  '\\b(?:poe|ponha|bota|bote|coloca|coloque|inclui|inclua|adiciona|adicione|anota|anote|acrescenta|risca)\\b[^.!?]{1,60}\\bn[oa]s? (?:lista|listinha|compras|mercado|feira|rol|super(?:mercado)?|farmacia)\\b(?! (?:negro|financeiro|livre|de (?:trabalho|santana|capitais)))',
  '\\b(?:acabou|faltou|ta acabando|ta faltando|acabaram)\\b[^.!?]{1,50}\\b(?:anota|anote|poe|bota|coloca)\\b(?! (?:fe|pra tocar|uma musica))',
].join('|'));
/** "o que falta comprar?", "tô no mercado, o que falta?" */
const RE_FALTA_COMPRAR = new RegExp([
  `\\b${O_QUE} (?:eu |a gente |ta )?(?:falta|faltando|preciso|precisa|tenho que|tem que) (?:eu )?comprar\\b(?! (?:pra|para) \\w+[aei]r\\b)`, '\\bto (?:no|indo no|passando n[oa]) (?:mercado(?! de )|farmacia|feira)\\b[^.!]*\\?',
].join('|'));

// ── o que já foi dito entre os dois ──
const DISSE = '(?:falei|contei|disse|pedi|mandei|passei|avisei|expliquei)';
/** "o que eu te falei sobre o projeto?", "qual era o combinado?", "qual o nome do meu contador?", "o que você sabe sobre mim?" */
const RE_JA_DITO = new RegExp([
  `\\b(?:${O_QUE}|qual|quais|quanto|que dia|que horas)\\b[^.!?]{0,40}\\b(?:te|lhe) ${DISSE}\\b`, `\\b(?:te|lhe) ${DISSE} (?:d[oa]s?|sobre)\\b[^.!]*\\?`, `\\bja te ${DISSE}\\b(?=[^.!]*\\?)`,
  '\\blembra (?:d[oae]s?|daquel[ea]s?|daquilo|aquel[ea]|aquilo|quando|qual|o que|o nome|quem|onde)\\b(?=[^.!?]{0,40}\\b(?:eu|meus?|minhas?|nos|noss[oa]s?|a gente|\\w{3,}ei)\\b)',
  `\\b(?:qual|${O_QUE})(?: mesmo)? (?:(?:e|era|foi|ficou) )?(?:mesmo )?(?:o |a )?(?:nosso |nossa )?combinad[oa]\\b(?! de\\b)`, `\\b(?:${O_QUE}|quanto|qual|quando)\\b[^.!?]{0,20}\\b(?:a gente|nos|eu) (?:tinha )?(?:combin(?:ou|amos|ei|ado)|decid(?:iu|imos|i|ido)|acert(?:ou|amos|ei|ado)|fech(?:ou|amos|ei|ado))\\b`,
  '\\b(?:lembra|anotou|guardou|guardad[oa]|memorias?)\\b[^.!?]{0,25}\\b(?:sobre|de|do|da) (?:mim|minhas?|meus?|noss[oa])\\b', '\\b(?:sabe|sabes|tem)\\b[^.!?]{0,25}\\bsobre (?:mim|minhas?|meus?|noss[oa])\\b', '\\bo que (?:voce |vc |tu )?sabe de mim\\b',
  '\\bqual (?:(?:e|era) )?(?:mesmo )?(?:o |a )?(?:nome|placa|endereco|aniversario) d[oa] (?:meu|minha)\\b', '\\bcomo (?:se )?chama (?:o |a )?(?:meu|minha)\\b', '\\bonde (?:eu )?(?:guardei|anotei)\\b', '\\brefresca (?:a )?minha memoria\\b',
].join('|'));
/** "guarda aí que eu odeio coentro", "não esquece que eu sou alérgico": é memória, e ela já é guardada pelo caminho de sempre */
const RE_GUARDA = /\b(?:guard[ae]|anot[ae]|registr[ae]|memoriz[ae]|salv[ae]|grav[ae]|fix[ae])\b(?: (?:ai|isso|la|bem|na cachola|na cabeca|pra sempre|para sempre|na memoria))*\s?(?:que|q|:)|\bnao (?:se )?esquec[ea] (?:que|q)\b|\blembra (?:que|q) (?:eu|meu|minha|a gente)\b|\b(?:fica|fique) sabendo (?:que|q)\b|\bquero que (?:voce|vc) saiba\b|, (?:lembra|guarda|anota) (?:disso|isso)$/;

// ── o que nunca é um pedido sobre ele ──
const RE_DE_OUTRO = /["“”]|(?:^|[\s:(])'[^']{6,}'|\b(?:alguem|ele|ela|cara|professor\w*|mae|pai|irmao|irma|namorad[oa]|esposa|marido|chefe|amig[oa]|anuncio|texto|contrato|video|grupo|pessoal)\b[^.!?]{0,25}\b(?:disse|falou|falando|fala|diz|dizia|escreveu|comentou|mandou|perguntou|avisou)\b|https?:\/\//;
const RE_TEXTO = /^(?:(?:yui|ei|oi|agora|por favor|pode|me)[\s,!.]+)*(?:traduz\w*|corrig\w+|reescrev\w+|revis[ae]|resum[ae] (?:ess[ea]|est[ea]|o(?! (?:meu|que (?:eu )?tenho)\b)) |melhor[ae] |format[ae]|como (?:se )?(?:fala|diz|escreve)|explic\w+|escrev[ae]|cont[ae] (?:um|uma)|(?:cri[ae]|ger[ae]|faz|faca) (?:um|uma) |segue o|leia|abr[ae] o)\b/;
const RE_DISPENSA = /^(?:(?:yui|ah|nao|calma|opa|e)[\s,.!]+)*(?:nao (?:precisa|quero(?! (?:me )?(?:esquecer|perder))|e (?:pra|para)|anota|guarda|salva|pesquisa)|deixa (?:pra la|quieto|isso)|era (?:brincadeira|so(?! pra saber))|esquece)\b/;
/** "apaga tudo que você sabe sobre mim": a memória tem o caminho dela, com confirmação */
const RE_APAGA = /\b(?:apag|delet|limp|exclu|esquec)\w* (?:tudo|isso|o que|as? memorias?|a conversa)\b/;
const RE_FICCAO = /\b(?:no|do|na|da|nesse|nessa|meu|minha) (?:jogo|personagem|historia|livro|filme|serie|novela|campanha|partida|gta|fallout|elden ring|rp|tv|netflix|cinema|mapa|feed)\b|\bassistir\b/;

/** @returns {boolean} a fala (digitada pelo dono) é uma das perguntas ou pedidos soltos comuns sobre a vida dele */
export function pedidoSolto(fala) {
  const t = normal(fala);
  if (!t || t.length > MAX_CHARS || RE_DE_OUTRO.test(String(fala).normalize('NFC')) || RE_DE_OUTRO.test(t) || RE_TEXTO.test(t) || RE_DISPENSA.test(t) || RE_APAGA.test(t)) return false;
  if (RE_COBRA.test(t) || (RE_COMPRA.test(t) && !RE_FICCAO.test(t)) || RE_FALTA_COMPRAR.test(t)) return true;
  if (RE_FICCAO.test(t) || RE_GUARDA.test(t)) return false;
  return [RE_LIVRE, RE_PENDENTE, RE_RESOLVE, RE_MOSTRA, RE_JA_DITO].some((re) => re.test(t));
}

// ── a passagem: o modelo da conversa pede para ver as coisas dele ──
export const VER_AS_COISAS = 'ver_coisas_do_dono';
/** O que a conversa comum recebe no fim do prompt. */
export const convite = () => `

--- AS COISAS DE QUEM FALA COM VOCÊ ---
Você alcança a agenda, as tarefas, os lembretes, as listas e a memória dele, mas só por esta ferramenta:
- ${VER_AS_COISAS}: use quando ele perguntar ou pedir algo da vida DELE (um compromisso, um horário livre, uma conta, um prazo, um aniversário, uma compra, uma coisa que ele já te contou, um aviso para mais tarde) e a resposta não estiver na conversa nem no que você já sabe dele. Também quando ele disser "sim" a uma oferta sua de lembrar, marcar ou procurar. Por ela você consegue avisar ele depois (é um lembrete): "me cobra o relatório", "fica no meu pé com a academia", "toca o alarme às 7" usam.
Para usar, responda SOMENTE com { "thought": "motivo curto", "tool": "${VER_AS_COISAS}", "args": {} }.
Não use para conversa, opinião, desabafo, jogo, filme, notícia, dúvida geral, nem para texto que ele pediu para escrever, corrigir ou traduzir. Nunca diga que não tem acesso à agenda ou aos lembretes dele, e nunca diga que marcou, anotou ou vai lembrar sem usar a ferramenta.
"quando vence o aluguel?" usa. "quando saiu o GTA V?" não usa. "amanhã tenho que pagar o boleto" não usa: ele só contou; no máximo, ofereça lembrar.`;
/** A resposta da conversa é o pedido para ver as coisas dele? Basta o nome: modelo fraco erra as aspas, a chave e o fim do JSON, e o nome só existe no convite. */
export const pediuAsCoisas = (texto) => String(texto ?? '').toLowerCase().includes(VER_AS_COISAS);
/** O laço desistiu depois da passagem: a conversa responde de novo, sem o convite e com este aviso. */
export const NOTA_SEM_VER = `

[AVISO] Agora não deu para olhar a agenda, as tarefas, os lembretes, as listas nem a memória dele. Se a mensagem depende disso, diga só que não conseguiu olhar agora e peça para ele tentar daqui a pouco: nada de resposta de cabeça, e não diga que marcou ou anotou. Se não depende, responda normalmente, sem falar deste aviso.`;
/** Nem isso funcionou: o JSON nunca chega ao dono. */
export const TEXTO_NAO_VI = 'Não consegui olhar as suas coisas agora. Me pergunta de novo daqui a pouco?';

// ── no laço ──
const RE_TENHO_QUE = /\b(?:tenho (?:que|q|de)|preciso|vou ter (?:que|q|de)|tinha (?:que|q|de)|esqueci (?:d[oae]|de))\b/;
/** "tenho que pagar o boleto amanhã", "esqueci do dentista": contou, sem pedir nada. Aí o laço não tem ferramenta de criar. */
export function soContouPendencia(fala) {
  const t = normal(fala);
  return RE_TENHO_QUE.test(t) && !t.includes('?') && !pedidoSolto(fala) && !/\b(?:marc|anot|agend|cri[ae]|lembr|avis|coloc|poe|ponh|bot[ae]|adicion|registr|inclu|salv|alarme|despertador|preciso que|me (?:chama|liga|cobr|acord))\w*/.test(t.replace(/\b(?:tenho (?:que|q|de)|preciso|vou ter (?:que|q|de)|tinha (?:que|q|de)) (?:marcar|agendar|criar|avisar|colocar|botar|adicionar|registrar|salvar|incluir)\b/g, ' '));
}
/** Pediu para ela fazer ou cobrar algo: aqui "anotado" e "pode deixar", sem nada gravado, são promessa falsa. */
export const pedeParaCuidar = (fala) => { const t = normal(fala); return RE_COBRA.test(t) || RE_COMPRA.test(t) || RE_RESOLVE.test(t); };
/** Perguntou se está livre ou o que está marcado: só a leitura da agenda responde. */
const RE_DA_AGENDA = new RegExp(`\\b(?:algo|alguma coisa|compromisso|reuniao|evento)\\b[^.!?]{0,20}\\b(?:marcad|agendad|${DIA})|\\b(?:que dia|quando|que horas)\\b[^.!?]{0,20}\\b${MARCADO}\\b|${O_QUE_TEM}`);
export const perguntaDaAgenda = (fala) => { const t = normal(fala); return RE_LIVRE.test(t) || RE_DA_AGENDA.test(t); };
/** Perguntou por um horário: qualquer hora dita sem ler a agenda é chute. */
export const perguntaSeCabe = (fala) => RE_LIVRE.test(normal(fala));
const RE_OFERECEU_AVISO = /\bque eu (?:te )?(?:lembr|avis|cobr|acord|cham|anot)\w*|\b(?:quer|prefere) que eu (?:crie|marque|coloque|ponha|deixe)\b|\bquer (?:um |que eu faca um )(?:lembrete|aviso|alarme)\b|\bse (?:voce )?quiser,? (?:eu )?(?:te )?(?:lembro|aviso|cobro|acordo|anoto)\b|\bposso (?:te )?(?:lembrar|avisar|cobrar|acordar|anotar)\b/;
const SIM = '(?:(?:ah )?si+m+|ss?|isso(?: mesmo| ai)?|pode(?: (?:sim|ser|crer|mandar|lembrar|avisar|anotar|criar))?|claro(?: que sim)?|quero(?: sim)?|(?:entao )?ta(?: bom)?|ok|okay|beleza|blz|bora(?: la)?|manda(?: ver)?|por favor|faz(?: isso)?|aham|uhum|fechou|fechado|demorou|com certeza|perfeito|opa)';
const HORA = '(?:(?:la pelas|as|umas|pelas|pras?|la) )*(?:\\d{1,2}(?:\\s?h(?:\\d{2})?|:\\d{2})?|meio[- ]dia|meia[- ]noite)(?: (?:horas?|em ponto|da manha|da tarde|da noite))?';
const QUANDO = `(?:(?:na |no |depois de )?${DIA}|cedo|mais tarde|de manha|de tarde|de noite|a noite|a tarde|depois do almoco|daqui (?:a )?\\d{1,3} ?(?:h|horas?|min\\w*|dias?)|em \\d{1,3} ?(?:min\\w*|horas?)|(?:uma|meia) hora antes|${HORA})`;
/** Um "sim", uma hora ou um dia, e mais nada de importante: "sim 🙂", "pode ser", "amanhã cedo", "quero, às 9h". */
const RE_ACEITOU = new RegExp(`^(?:${SIM}(?![a-z0-9])[ ,.!]*){0,2}(?:mas )?(?:me (?:lembra|avisa|cobra|acorda|chama)[ ,]*)?(?:${QUANDO}(?![a-z0-9:])[ ,]*)*(?:yui|por favor|pfv?|claro|com certeza|obrigad[oa]|valeu|lembra|anota)?[^a-z0-9]*$|\\bme (?:lembra|avisa|cobra|acorda)\\b`);
/** "valeu", "obrigado": agradeceu a oferta, sem aceitar. */
const RE_AGRADECEU = /^(?:(?:yui|ah|opa|muito|mt|kk+)[ ,!.]+)*(?:obrigad[oa]|valeu|vlw|brigad[oa])\b(?:[^a-z0-9]|obrigad[oa]|valeu|vlw|brigad[oa]|yui)*$/;
const RE_RECUSOU = /^(?:nao|nem|agora nao|depois eu)\b|\b(?:nao (?:precisa|quero|me (?:lembr|avis|cobr)\w*)|deixa (?:pra la|quieto))\b/;
/** Ela ofereceu lembrar ou anotar, e ele aceitou ("sim", "às 9h")? */
export const aceitouAviso = (fala, respostaDela) => { const t = normal(fala); return /[a-z0-9]/.test(t) && t.length <= 120 && !RE_RECUSOU.test(t) && !RE_AGRADECEU.test(t) && RE_ACEITOU.test(t) && RE_OFERECEU_AVISO.test(normal(respostaDela)); };

const RE_QUANDO = new RegExp(`\\b(?:${DIA}|cedo|mais tarde|depois d[oae]|antes d[oae]|daqui|em \\d+ ?min\\w*|de manha|de tarde|de noite|a noite|a tarde|meio[- ]dia|meia[- ]noite|qualquer hora|tanto faz|as \\d{1,2}|\\d{1,2} ?(?:h|hr|hrs|horas?|min\\w*)|\\d{1,2}:\\d{2})\\b|^\\d{1,2}$`);
/** A fala completa o pedido anterior ("às 9h", "sexta de manhã", "sim")? A recusa, o "valeu" e o assunto novo, não. */
export const completaPedido = (fala) => { const t = normal(fala); return t.length <= 120 && !RE_RECUSOU.test(t) && !RE_AGRADECEU.test(t) && (RE_QUANDO.test(t) || RE_ACEITOU.test(t)); };

/** Onde cada coisa mora: só a ferramenta oferecida neste pedido é citada. */
const ONDE = Object.freeze([['yui_agenda_ler', 'os compromissos'], ['yui_tarefas_ler', 'o que falta fazer'], ['yui_listas_ler', 'as listas e compras'], ['yui_lembretes_listar', 'os lembretes'], ['yui_memoria_buscar', 'o que ele já contou']]);
/** @param {string[]} nomes as ferramentas oferecidas @returns {string[]} as linhas a mais das regras do laço */
export function regrasDoPedidoSolto(nomes) {
  const tem = (n) => nomes.includes(n); const onde = ONDE.filter(([n]) => tem(n)).map(([n, o]) => `${n} (${o})`);
  return [
    ...(onde.length ? [`- O dono falou solto, sem dizer onde procurar. Antes de perguntar, descubra lendo: ${onde.join(', ')}.`] : []),
    '- Achou uma coisa só que combina: responda sobre ela, dizendo qual é. Achou mais de uma: diga quais, em uma frase, e pergunte qual. Não achou: diga onde procurou e peça só o que falta.',
    '- Ele não disse o que fazer ("resolve", "cuida disso", "vê isso")? Mostre o que achou e pergunte o que fazer: não apague, não conclua e não mude nada.',
    ...(tem('yui_agenda_ler') ? ['- Perguntou se está livre, se dá tempo ou o que está marcado: leia a agenda daquele período, responda sim ou não primeiro e cite só o que está marcado perto.'] : []),
    ...(tem('yui_memoria_buscar') ? ['- Perguntou algo que ele já te contou: olhe a conversa acima e, se não estiver nela, chame yui_memoria_buscar antes de dizer que não lembra, com as palavras dele e outras parecidas que ele pode ter usado ao contar. Nunca complete de cabeça.'] : []),
    ...(tem('yui_lembretes_criar') ? ['- Pediu para você não deixar ele esquecer, cobrar ou chamar: é um lembrete. Falta só a hora? Pergunte só a hora.'] : []),
    ...(tem('yui_listas_ler') ? ['- Pôr ou tirar item de uma lista salva (compras, mercado) não dá por aqui: diga para ele escrever, por exemplo, "adiciona leite na lista de compras", com o item e a lista que ele citou. Não diga que anotou.'] : []),
    '- Só contou algo que tem a fazer, sem pedir: converse e não crie nada. No máximo, ofereça em uma frase curta ("quer que eu te lembre?").',
  ];
}
