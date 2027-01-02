// A chamada de voz sem repetição no chat (YUI_VOZ_UNIFICADA): regras PURAS, sem Discord, sem rede e sem relógio próprio. Quem liga é o voiceHandler e o llmHandler.
//
// Três problemas de uma chamada de verdade (01/01/2027):
//  - ela dizia "encerrando a chamada" e ficava: a saída só valia com "sai da call" no começo da frase, e a IA não tinha como sair;
//  - tudo o que ela falava também ia escrito para o chat e para a mensagem privada;
//  - ela dizia "o plano está no chat" e ninguém mandava nada.
//
// Agora: o que foi FALADO não é escrito; o que precisa ser lido ela pede com [ESCREVER] e o código escreve e manda; [SAIR] (ou o pedido da pessoa, reconhecido aqui)
// desliga de verdade, depois da despedida. Nada aqui registra o texto de ninguém.

import { foldText } from '../services/tts/policy.js';

/** Frases fixas que ela fala (nunca derivadas de conversa). */
export const FALA_TCHAU = 'Tá bom, até mais!';
export const FALA_MANDEI_PRIVADO = 'Te mandei na mensagem privada.';
export const FALA_MANDEI_CANAL = 'Mandei no chat.';
export const FALA_UM_INSTANTE = 'Só um instante.';
export const FALA_SEM_PALAVRAS = 'Certo.';
export const FALA_SAIDA_DESLIGADA = 'Sair da chamada por voz está desligado neste servidor.';
export const FALA_CONTINUO = 'Continuo por aqui. Se quiser que eu saia, é só dizer: pode sair da chamada.';
/** Escrito, e não falado: ela prometeu e a IA não conseguiu escrever. */
export const TEXTO_NAO_ESCREVI = 'Eu disse que ia te mandar isso por escrito, mas não consegui escrever agora. Pede de novo?';

// ── O que a resposta da IA pede ao código ─────────────────────────────

const RE_ESCREVER = /[*_`]*\[\s*escrever\s*\][*_`]*[ \t]*:?/gi;
const RE_SAIR = /[*_`]*\[\s*sair\s*\][*_`]*/gi;
const arrumar = (t) => t.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([.,!?])/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
const semRodape = (t) => t.replace(/^-# .*$/gm, '').trim();
/** Tem lista (marcadores ou números)? */
export const temLista = (t) => /\n\s*(?:[-*•]|\d+[.)])\s/.test(`\n${semRodape(t)}`);
/** O texto já é o conteúdo (uma lista, um texto comprido), e não uma frase para falar? */
export const ehConteudo = (t) => semRodape(t).length >= 200 || temLista(t);

/**
 * Lê as marcas da resposta. `fala` = o que sai em voz alta (sem marca nenhuma); `escrito` = o conteúdo, se a IA já o escreveu na própria resposta;
 * `pedeEscrito` = ela marcou e ainda falta escrever; `sair` = ela marcou a saída.
 */
export function lerResposta(texto) {
    const bruto = String(texto ?? '');
    const sair = bruto.search(RE_SAIR) >= 0;
    const limpo = bruto.replace(RE_SAIR, ' ');
    const onde = limpo.search(RE_ESCREVER);
    if (onde < 0) return { fala: sair ? arrumar(limpo) : limpo, escrito: '', pedeEscrito: false, sair };
    const antes = limpo.slice(0, onde);
    const depois = semRodape(limpo.slice(onde).replace(RE_ESCREVER, ' '));
    if (ehConteudo(depois)) return { fala: arrumar(antes), escrito: depois, pedeEscrito: false, sair };
    return { fala: arrumar(`${antes} ${depois}`), escrito: '', pedeEscrito: true, sair };
}

/** A resposta sem as marcas, para quem não tem como cumpri-las (a voz que só escreve, a chave da voz unificada desligada). */
export function semMarcas(texto) {
    const { fala, escrito } = lerResposta(texto);
    return [fala, escrito].filter((t) => t.trim()).join('\n\n');
}

const dobrar = (t) => foldText(String(t ?? '').slice(0, 4000));
/** Frases do texto, sem acento e em minúsculas, cada uma com a pontuação que a fecha. */
const frasesDe = (t) => dobrar(t).split(/(?<=[.!?\n])/).map((f) => f.trim()).filter(Boolean);

// "no canal" sozinho só vale com um verbo de mandar ("o jogo está no canal quatro" é outra coisa), e "no Discord" e "no texto" também.
const lugar = (extra) => String.raw`(?:(?:la|ali|aqui|ai)\s+)?(?:(?:n[oa]s?|pel[oa]|ness[ea]|pro|pra|para\s+[oa])\s+(?:(?:meu|minha|teu|tua|seu|sua|nosso)\s+)?(?:chat|privado|dm|pv|mensagem\s+privada|mensagens\s+privadas|conversa\s+privada${extra})|por\s+(?:escrito|mensagem|texto)|em\s+texto)(?![a-z0-9])(?!\s+d(?:[oae]|ess[ae]|est[ae])\s+(?!discord|servidor))`;
const LUGAR = lugar('');
const LUGAR_DE_MANDAR = lugar(String.raw`|texto|discord|canal(?:\s+(?:de\s+texto|do\s+discord|do\s+servidor)|(?=\s*(?:[,.!;]|$|pr[ao]\b|para\b)))`);
// O que se manda por escrito. Gente e assunto ficam de fora: "o João está no chat", "a música fica boa no texto".
const COISA = String.raw`(?:plano|planejamento|resto|restante|lista|listas|receita|roteiro|passos?|passo\s+a\s+passo|texto|codigo|links?|detalhes?|resumo|cronograma|calendario|tudo|isso|treino|cardapio|dieta|explicacao|resposta|material|conteudo|exemplos?|completo|completa|arquivo|tabela|ideias|sugestoes|dicas|instrucoes|ingredientes|opcoes|nomes|horarios|endereco|comparacao|analise|proposta|rascunho|versao|informacoes|dados|historia|poema|letra|email|e-mail|mensagem|script|comandos?)`;
const PROMESSAS = [
    // "o plano está no chat", "o resto ficou lá no chat do Discord"
    new RegExp(String.raw`\b${COISA}\b[^.!?\n]{0,40}\b(?:esta|estao|ta|tao|ficou|ficaram|fica|vai|vao|segue|seguem)\b[^.!?\n]{0,25}\b${LUGAR}`),
    // "pronto, tá no seu privado", "já tá lá no chat", "segue no chat", "vai chegar na sua dm" (o sujeito ficou oculto: só no começo da frase)
    new RegExp(String.raw`^[^a-z0-9]*(?:(?:pronto|prontinho|feito|ok|certo|beleza|claro|ja)[ ,]+)*(?:esta|ta|ficou|segue|vai\s+(?:chegar|estar|aparecer))\s+(?:tudo\s+|ja\s+)?${LUGAR}`),
    // "mandei por escrito", "te mando no chat", "deixei tudo na sua dm"
    new RegExp(String.raw`\b(?:mandei|mando|enviei|envio|escrevi|escrevo|coloquei|coloco|deixei|deixo|botei|boto|pus|ponho|postei|posto|joguei|jogo|passei|passo|detalhei|detalho|anotei)\b[^.!?\n]{0,60}\b${LUGAR_DE_MANDAR}`),
    // "vou escrever no chat", "já estou mandando por mensagem", "deixa eu mandar no chat"
    new RegExp(String.raw`\b(?:vou|irei|vamos|to|estou|posso|deixa\s+eu|deixe\s+eu)\b[^.!?\n]{0,25}\b(?:mand|envi|escrev|coloc|deix|bot|post|jog|pass|detalh)(?:ar|er|ando|endo)\b[^.!?\n]{0,60}\b${LUGAR_DE_MANDAR}`),
    // "dá uma olhada no chat", "confere lá no chat"
    new RegExp(String.raw`\b(?:confer[ei]|olha|olhada|veja|ve|da\s+uma\s+lida|le)\b[^.!?\n]{0,25}\b${LUGAR}`),
];
// Orientação ou condição, em qualquer ponto da frase: "me pergunta na DM", "se quiser eu mando por escrito".
const ORIENTACAO = /\b(?:me\s+)?(?:pede|peca|pergunta|pergunte|manda|mande|escreve|escreva|digita|digite|chama|chame)\b|\b(?:se|caso|quando)\s+(?:voce|vc|quiser|precisar|eu)\b|\bquer\s+que\b/;
// Recusa, só na mesma oração: "não consigo mandar por escrito" recusa; "não se preocupa, vou mandar no chat" promete.
const RECUSA = /\bnao\b|\b(?:so|somente|apenas)\s+(?:por|pel[oa]|n[oa]|em)\b/;
// Para outra pessoa ("mandei a mensagem pra Maria no privado") é outra coisa, e quem está na chamada não pode ouvir isso como feito.
const PARA_QUEM = /\b(?:pr[ao]s?|para|aos?)\s+(?:(?:os?|as?|seus?|suas?|teus?|tuas?|nossos?|nossas?|meus?|minhas?)\s+)?([a-z0-9]+)/g;
const PARA_A_PESSOA = /^(?:voces?|vc|ti|tu|ca|la|ai|aqui|chat|dm|pv|privado|texto|discord|canal|conversa|mensagem|mensagens|escrito|que|nao|facilitar|[a-z]{2,}(?:ar|er|ir))$/;
const OUTRO_MEIO = /\b(?:e-?mails?|whats\w*|zap|telegram|sms|convites?|instagram)\b/;
const paraOutraPessoa = (f) => OUTRO_MEIO.test(f) || [...f.matchAll(PARA_QUEM)].some((m) => !PARA_A_PESSOA.test(m[1]));

/** Ela disse, a quem está na chamada, que algo está (ou vai) por escrito? É promessa: o código tem de cumprir. Pergunta, recusa, orientação e recado a terceiros não contam. */
export function prometeuEscrever(fala) {
    return frasesDe(fala).some((f) => !f.endsWith('?') && !ORIENTACAO.test(f) && !paraOutraPessoa(f) && PROMESSAS.some((re) => {
        const m = re.exec(f);
        return m !== null && !RECUSA.test(f.slice(f.lastIndexOf(',', m.index) + 1, m.index + m[0].length));
    }));
}

// A pessoa pediu para receber por escrito ("me manda no chat", "escreve isso na minha DM", "quero o plano por escrito").
const DESTINO_DE_OUTRO = String.raw`(?!\s+(?:d[oae]|para|pra|pro)\s+(?!discord|mim|eu\b))`;
// Ordem para ela: abre a oração ou vem depois de uma destas. "Ele manda mensagem no privado" e "o João escreve no chat" são conversa.
const ANTES_DA_ORDEM = String.raw`(?:^|[,;:]|\b(?:me|e|entao|ai|depois|ja|favor|yui|so|tambem|isso|tudo|que|voce|vc|${COISA.slice(3, -1)}))[^a-z0-9]*`;
const PEDIU_ESCRITO = [
    new RegExp(String.raw`${ANTES_DA_ORDEM}(?:manda|mande|envia|envie|escreve|escreva|passa|passe|coloca|coloque|deixa|deixe|bota|bote|poe|ponha)\b[^.!?\n]{0,70}\b${LUGAR_DE_MANDAR}${DESTINO_DE_OUTRO}`),
    new RegExp(String.raw`${ANTES_DA_ORDEM}(?:joga|jogue|posta|poste|anota|anote|digita|digite)\b[^.!?\n]{0,70}\b${LUGAR}${DESTINO_DE_OUTRO}`),
    new RegExp(String.raw`\b(?:(?:pode|podia|poderia|consegue|tem\s+como|da\s+pra)\b[^,.!?\n]{0,15}\b(?:mandar|enviar|escrever|passar|colocar|deixar|botar|jogar|postar|anotar|digitar))\b[^.!?\n]{0,70}\b${LUGAR_DE_MANDAR}${DESTINO_DE_OUTRO}`),
    // "quero o plano por escrito", "prefiro por mensagem"; "quero terminar com ela por mensagem" é outra coisa
    /\b(?:quero|queria|prefiro|preciso)\s+(?:(?:receber|ter|ver|ler)\s+)?(?:(?:d?(?:isso|tudo|[oa]s?|ess[ea]s?|est[ea]s?)|um|uma|seus?|suas?)\b[^.!?\n]{0,40}\s)?(?:por\s+(?:escrito|mensagem)|em\s+texto)\b/,
];
const PERGUNTA = /^[^a-z0-9]*(?:(?:e|mas|yui)[ ,]+)*(?:(?:a|de|por|com|pra|para|em|ate) )?(?:como|quem|o que|que|qual|quais|onde|quando|por ?que|sera)\b/;
/** A pessoa pediu por escrito? */
export function pediuPorEscrito(pedido) {
    return frasesDe(pedido).some((f) => !PERGUNTA.test(f) && !paraOutraPessoa(f.replace(/\bpr[ao]\s+mim\b|\bpara\s+mim\b/g, '')) && PEDIU_ESCRITO.some((re) => {
        const m = re.exec(f);
        return m !== null && !/\bnao\b/.test(f.slice(f.lastIndexOf(',', m.index) + 1, m.index));
    }));
}

/**
 * Esta resposta vai ser cumprida por escrito neste mesmo turno (a marca, a promessa de escrever, ou o pedido da pessoa)? É a mesma conta que a entrega falada faz; serve
 * para as guardas de promessa não trocarem por desculpas um "vou escrever a lista e já te mando" que o código cumpre.
 */
export function vaiPorEscrito(resposta, pedido = '') {
    const lida = lerResposta(resposta);
    return lida.escrito !== '' || lida.pedeEscrito || prometeuEscrever(lida.fala) || pediuPorEscrito(pedido);
}

/** O pedido que vai à IA para ela escrever o que prometeu falando. */
export function instrucaoPorEscrito({ pedido, fala }) {
    const curto = (t, n) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    return `Na chamada de voz eu pedi: "${curto(pedido, 1200)}". Você já me respondeu falando: "${curto(fala, 600)}". `
        + 'Agora escreva o conteúdo completo, pronto para eu ler, com lista ou passos se ajudar e no máximo umas 350 palavras. '
        + 'Escreva só o conteúdo: sem repetir a sua fala, sem falar de chat, mensagem ou chamada e sem prometer nada. Se não houver nada para escrever, responda só: NADA';
}
/** O texto que voltou serve para mandar? Vazio, "NADA" e outra promessa no lugar do conteúdo não servem. */
export function limparEscrito(texto) {
    const t = semRodape(String(texto ?? '').replace(RE_ESCREVER, ' ').replace(RE_SAIR, ' ')).trim();
    if (!t || /^[*_`"'\s]*nada[*_`"'.!\s]*$/i.test(t)) return { texto: '', nada: Boolean(t) };
    if (t.length < 160 && prometeuEscrever(t)) return { texto: '', nada: false };
    return { texto: t, nada: false };
}

// ── O fim da fala ─────────────────────────────────────────────────────

// Calada por gente, ou porque a chamada acabou: quem ouviu (ou preferiu não ouvir) não precisa do texto.
const CALADA_DE_PROPOSITO = new Set(['barge-in', 'user-stop', 'radio', 'radio-active', 'switch-off', 'disposed', 'aborted', 'interrupted', 'shutdown']);

/**
 * A fala acabou: a pessoa ficou sem a resposta e o texto precisa ir? `cortou` = passou do tempo e ela disse "o resto está no chat".
 * `naCall` = quem pediu ainda está na chamada (quem saiu no meio do "até mais" não recebe o "até mais" por escrito).
 */
export function precisaEscrever({ reason, sentencesPlayed = 0, sentencesTotal = 0, cortou = false } = {}, { naCall = true } = {}) {
    if (!naCall) return false;
    if (cortou === true) return true;
    if (reason === 'done') return sentencesPlayed < sentencesTotal;
    return !CALADA_DE_PROPOSITO.has(reason);
}

// ── Sair da chamada ───────────────────────────────────────────────────

/** minúsculas, sem acento, a pontuação vira uma vírgula solta ("Não, pode sair." é diferente de "não pode sair"). */
const normalizar = (t) => dobrar(t).replace(/[.,;:!?…]+/g, ' , ').replace(/[^a-z0-9, ]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');

const INICIO = String.raw`(?:(?:ok|okay|ta bom|ta certo|ta|certo|beleza|blz|entao|agora|ja|por favor|ei|oi|olha|isso|valeu|muito obrigad[oa]|obrigad[oa]|brigad[oa]|entendi|perfeito|otimo|legal|show|bom|sim|pronto|e isso|era so isso|so isso|por hoje e so|por hoje e isso|tchau|falou|boa noite|bom dia|boa tarde|vou dormir|nao ,|nao precisa ,)[ ,]+)*`;
const FIM = String.raw`(?:[ ,]+(?:por favor|agora|ja|entao|ok|ta bom|ta|muito obrigad[oa]|obrigad[oa]|brigad[oa]|valeu|tchau|ate mais|ate logo|ate amanha|ate depois|ate|falou|beijos?|abracos?|bom dia|boa tarde|boa noite|viu|ne|por hoje|aqui|ai|mesmo|sozinha|vai|logo|de voz|do discord|do servidor))*`;
const AUXILIAR = String.raw`(?:(?:voce|vc|ce) )?(?:ja )?(?:pode|podia|poderia|da pra|tem como|(?:eu )?(?:quero|queria|preciso) que)(?: (?:ce|voce|vc|ja|agora|se|ir|por favor))*`;
const ARTIGO = String.raw`(?:(?:d?[ao]|d?ess[ae]|d?est[ae]|n[ao]|noss[ao]|d[ao] noss[ao]|desta|minha) )*`;
const CHAMADA = String.raw`(?:call|cal|chamada|ligacao)`;
const VERBO_SAIR = String.raw`(?:sai fora|sai|saia|sair|cai fora|caia fora|cair fora|vaza|vaze|vazar|desconecta|desconecte|desconectar|se retira|se retire|se retirar|vai embora|va embora|ir embora)`;
const VERBO_FECHAR = String.raw`(?:desliga|desligue|desligar|encerra|encerre|encerrar|finaliza|finalize|finalizar|termina|termine|terminar|fecha|feche|fechar|abandona|abandone|abandonar|larga|largue|largar|deixa|deixe|deixar)`;

const frase = (miolo) => new RegExp(`^${INICIO}${miolo}${FIM}$`);
// Com o lugar dito ("pode sair da chamada", "encerra a call"): vale para qualquer pessoa da chamada.
const COM_LUGAR = [
    frase(`(?:${AUXILIAR} )?${VERBO_SAIR} ${ARTIGO}(?:${CHAMADA}|canal(?: de voz)?|voz|voice|conversa|sala)`),
    frase(`(?:${AUXILIAR} )?${VERBO_FECHAR} ${ARTIGO}${CHAMADA}`),
    frase(`(?:${AUXILIAR} )?(?:encerr(?:a|e|ar)|finaliz(?:a|e|ar)|termin(?:a|e|ar)) ${ARTIGO}conversa`),
];
// Sem o lugar: só a sós com ela ("pode desligar", "pode ir embora"). O verbo seco ("desliga") ainda precisa do nome dela: pode ser com outra pessoa da casa.
const SEM_LUGAR = frase(`${AUXILIAR} (?:sair|saia|desligar|desligue|encerrar|encerre|finalizar|finalize|desconectar|desconecte|vazar|cair fora|ir embora|embora|(?:se )?retirar|se retire)`);
const SO_O_VERBO = frase(String.raw`(?:sai fora|sai daqui|saia daqui|sai|saia|cai fora|vaza|desconecta|desliga|desligue|encerra|encerre|vai embora)`);
const DESPEDIDA = frase(String.raw`(?:(?:tchau|tchauzinho|ate mais(?: tarde)?|ate logo|ate amanha|ate depois|ate a proxima|ate breve|vou desligar|vou sair|vou indo|vou nessa|vou embora|tenho que ir|preciso ir|fui)[ ,]*)+`);

/**
 * A fala inteira é um pedido para ela sair da chamada? `sozinho` = só essa pessoa e ela na chamada; `comNome` = a pessoa disse "Yui" (o texto chega sem o nome);
 * `falado` = a última fala dela: "pode desligar" logo depois de "desligo o alarme?" fica para a IA.
 */
export function pedidoDeSaida(texto, { sozinho = false, comNome = true, falado = '' } = {}) {
    const t = normalizar(texto);
    if (!t || t.length > 140) return false;
    if (COM_LUGAR.some((re) => re.test(t))) return true;
    if (!sozinho) return false;
    if (DESPEDIDA.test(t)) return true;
    return !perguntouOutraCoisa(falado) && (SEM_LUGAR.test(t) || (comNome && SO_O_VERBO.test(t)));
}

// A oferta tem de ser DELA sair da chamada: "quer que eu encerre a lista?" e "quer sair pra caminhar?" não são. `clara` = não há outra coisa que ela pudesse estar
// oferecendo ("posso encerrar?" pode ser o cronômetro); a outra só serve de prova quando a IA, que tem a conversa inteira, também entendeu que é para sair.
const LUGAR_DA_OFERTA = String.raw`(?:\s+(?:agora|ja|entao|(?:d?[ao]|d?ess[ae]|d?est[ae]|nossa|da nossa) (?:call|chamada|ligacao)|daqui))`;
const oferta = (verbos, lugares) => new RegExp(String.raw`\b(?:quer(?:es)? que eu|prefere que eu|posso|devo)\s+(?:(?:tente|tentar|ja|entao|me)\s+)*(?:${verbos})${lugares}\s*\?`);
const OFERTA_CLARA = [
    oferta('saia|sair|desconecte|desconectar|me retire|retire|retirar', `${LUGAR_DA_OFERTA}*`),
    oferta('deslig(?:ue|ar)|encerr(?:e|ar)|finaliz(?:e|ar)', String.raw`(?:\s+(?:agora|ja))*\s+(?:d?[ao]|ess[ae]|est[ae]|nossa)\s+(?:call|chamada|ligacao)(?:\s+(?:agora|ja|entao))*`),
];
const OFERTA_POSSIVEL = [...OFERTA_CLARA, oferta('deslig(?:ue|ar)|encerr(?:e|ar)|finaliz(?:e|ar)', String.raw`(?:\s+(?:agora|ja|entao|por aqui|a nossa conversa|a conversa))*`)];
const fimDaFala = (falado) => dobrar(String(falado ?? '').slice(-220));
const SIM = new RegExp(`^${INICIO}(?:sim|pode sim|pode ser|pode|quero sim|quero|claro|isso|por favor|aham|uhum|ok|okay|beleza|ta bom|ta|tenta|vai|faz isso|com certeza)${FIM}$`);
/** Ela ofereceu sair ("Quer que eu saia da chamada?") e a pessoa disse que sim. `naDuvida` = vale também a oferta que podia ser de outra coisa ("Posso encerrar?"). */
export function aceitouSair(texto, falado, { naDuvida = false } = {}) {
    const fim = fimDaFala(falado);
    return (naDuvida ? OFERTA_POSSIVEL : OFERTA_CLARA).some((re) => re.test(fim)) && SIM.test(normalizar(texto));
}
/** A última coisa que ela disse foi uma pergunta sobre outro assunto? Então "pode encerrar" responde a ela, e não é com a chamada. */
export function perguntouOutraCoisa(falado) {
    const fim = fimDaFala(falado).trim();
    return fim.endsWith('?') && !OFERTA_CLARA.some((re) => re.test(fim));
}

// Ela acabou de se despedir? A despedida abre uma das duas últimas frases ("Até mais! Qualquer coisa é só chamar."); "até mais ou menos" e "tchau em japonês" não são.
const DESPEDIDA_DELA = /^(?:[a-z]+[ ,]+){0,2}(?:tchau\w*|ate (?:mais(?: tarde)?|logo|amanha|depois|a proxima|breve))(?=\s*(?:[,.!]|$))/;
const despediuSe = (falado) => {
    const fim = frasesDe(String(falado ?? '').slice(-300)).slice(-2);
    return fim.length > 0 && !fim.at(-1).endsWith('?') && fim.some((f) => DESPEDIDA_DELA.test(f) || fraseAfirmaSair(f));
};
/**
 * A conversa continua sem o "Yui" (só a pessoa e ela na chamada): a fala é para ela sair? Um "tchau" solto só vale depois de ela já ter se despedido ou oferecido sair:
 * é o que o STT mais inventa em cima de ruído. `soReacao` = a fala inteira é uma reação dessas.
 */
export function pedidoDeSaidaSemNome(texto, { falado = '', soReacao = false } = {}) {
    if (aceitouSair(texto, falado)) return true;
    if (soReacao && !despediuSe(falado)) return false;
    return pedidoDeSaida(texto, { sozinho: true, comNome: false, falado });
}

const NAO_SAIR = /\bnao (?:e para |e pra |precisa |quero que (?:voce|vc) |vai |pode )?(?:sai|saia|sair|deslig|encerr|desconect|finaliz|termin|vaz)/;
const FALOU_DE_SAIR = /\b(?:sai|saia|sair|saindo|vaza|(?:cai|caia|cair) fora|embora|pode(?:s|ria)? ir|se retir\w+|desconect\w*|deslig\w*|encerr\w*|finaliz\w*)\b/;
const FALOU_DE_IR = /\b(?:tchau\w*|ate (?:mais|logo|amanha|depois|a proxima|breve)|falou|boa noite|vou (?:dormir|nessa|indo|la|sair|desligar|embora|ter que)|tenho que ir|preciso ir|por hoje|fui)\b/;
// Dirigido a ela: "pode desligar", "quero que você saia". Falar de sair ("como aviso que vou sair mais cedo?") não é pedir.
const PEDIU_PARA_ELA = /\b(?:pode(?:s|ria|m)?|podia|da pra|tem como|(?:quero|queria|preciso) que)\b[^,]{0,25}\b(?:sai|saia|sair|ir|embora|fora|retir\w+|desconect\w*|deslig\w*|encerr\w*|finaliz\w*)\b|(?:^|, )(?:(?:entao|agora|ja|e|ai|ok) )*(?:sai|saia|desliga|desligue|encerra|encerre|desconecta|desconecte|vaza|cai fora)\b/;
/**
 * A pessoa falou de sair ou se despediu? Só com isto a marca [SAIR] da IA vale: ela não desliga por invenção do modelo. Pergunta ("como desligo o computador?") não conta.
 * `dirigido` = exige o pedido feito a ela (para quando a IA diz que está saindo, mas não marcou).
 */
export function provaDeSaida(texto, { sozinho = false, falado = '', dirigido = false } = {}) {
    if (aceitouSair(texto, falado, { naDuvida: !dirigido })) return true;
    return frasesDe(texto).some((f) => {
        const t = normalizar(f);
        if (!t || PERGUNTA.test(t) || NAO_SAIR.test(t)) return false;
        return dirigido ? PEDIU_PARA_ELA.test(t) : FALOU_DE_SAIR.test(t) || (sozinho && FALOU_DE_IR.test(t));
    });
}

const OUTRA_COISA = String.raw`(?! (?:[ao]s?|um|uma|d[ao]s?|n[ao]s?|seu|sua|meu|minha|esse|essa|este|esta|dess[ae])\b(?! (?:call|cal|chamada|ligacao|conversa|nossa|canal)))`;
// Só fecha a frase ou emenda a despedida: "hoje vou sair mais cedo" e "vou desligar, e dá Enter" são de outra conversa.
const FIM_DA_SAIDA = String.raw`(?= ?(?:$|[.!]|, ?(?:ta|ate|tchau|entao|qualquer|boa|bom|beijo|falou|valeu|se)\b| (?:por aqui|daqui|agora|entao|ja)\b| d?(?:[ao]|ess[ae]|est[ae]|nossa) (?:call|cal|chamada|ligacao|conversa|canal)\b))`;
const AFIRMA_SAIR = [
    new RegExp(String.raw`\b(?:encerrando|desligando|saindo|desconectando|finalizando)\b${OUTRA_COISA}[^.!?\n]{0,25}\b(?:call|cal|chamada|ligacao|conversa|aqui|agora)\b`, 'g'),
    new RegExp(String.raw`\b(?:vou|to|estou|ja vou)(?: (?:ja|entao|agora|me|so))* (?:sair|saindo|desligar|desligando|encerrar|encerrando|desconectar|desconectando|me retirar)\b${OUTRA_COISA}${FIM_DA_SAIDA}`, 'g'),
    new RegExp(String.raw`\b(?:sai|desliguei|encerrei|desconectei)\b d?(?:[ao]|ess[ae]|est[ae]) (?:call|cal|chamada|ligacao)\b`, 'g'),
];
const fraseAfirmaSair = (f) => {
    if (f.endsWith('?')) return false;
    // o que vem depois de ":" ou de "diz" é citação: "pode dizer assim: estou saindo agora"
    const t = f.replace(/(?::|\b(?:diz|dizer|diga|fala|falar|fale|escreve|escrever|responde|responder)\b).*$/, '').replace(/[^a-z0-9.!?, ]+/g, ' ').replace(/\s+/g, ' ');
    return AFIRMA_SAIR.some((re) => [...t.matchAll(re)].some((m) => !/\bnao (?:\w+ ){0,2}$/.test(t.slice(0, m.index))));
};
const SO_DESPEDIDA = /^(?:[a-z]+[ ,]+){0,2}(?:tchau\w*|ate (?:mais|logo|amanha|depois|a proxima|breve|ja)|boa (?:noite|tarde|sorte)|bo[am] (?:dia|descanso|sono)|descans\w+|dorm\w+|durma|se cuida|beij\w+|abrac\w+|foi (?:bom|otimo|um prazer)|qualquer coisa|e so (?:me )?chamar|ta bom|ta|certo|combinado|beleza|ok|okay|claro|valeu|falou|de nada|imagina)\b/;
/** A fala é só a despedida? Ninguém precisa dela por escrito. */
export const soDespedida = (fala) => frasesDe(fala).every((f) => f.length <= 90 && (SO_DESPEDIDA.test(f) || fraseAfirmaSair(f)));
/** Ela disse que está saindo ou encerrando a chamada? */
export const afirmaSaida = (fala) => frasesDe(fala).some(fraseAfirmaSair);
const DA_CHAMADA = /\b(?:(?:call|cal|chamada|ligacao)|(?:encerr\w+|deslig\w+|sair|saindo|fic\w+|parar) por aqui)\b/;
/** Disse que está saindo DA CHAMADA, com o nome da coisa ("vou encerrar por aqui", "saindo da call")? */
export const encerrouAChamada = (fala) => frasesDe(fala).some((f) => fraseAfirmaSair(f) && DA_CHAMADA.test(f));
/** Tira as frases em que ela diz que está saindo (ninguém pediu). Não sobrou nada: diz que continua. */
export function semAfirmarSaida(fala) {
    const fica = String(fala ?? '').split(/(?<=[.!?\n])/).filter((f) => !fraseAfirmaSair(dobrar(f).trim()));
    const t = arrumar(fica.join(''));
    return /[\p{L}\p{N}]/u.test(t) ? t : FALA_CONTINUO;
}

/**
 * Fala a despedida e SÓ ENTÃO sai. Uma vez só: pelo fim da fala (qualquer fim: interrompida também sai), pela recusa do TTS ou pelo prazo, se o fim não chegar.
 * @param {{ falar: (aoTerminar: (info: object) => void) => { ok: boolean }, sair: (ouviu: boolean) => any }} p  `ouviu` = a despedida tocou (não precisa escrever que saiu)
 */
export function sairDepoisDeFalar({ falar, sair, esperaMs = 12_000, setTimer = setTimeout, clearTimer = clearTimeout }) {
    return new Promise((resolve) => {
        let feito = false;
        let timer = null;
        const ir = (ouviu) => {
            if (feito) return;
            feito = true;
            if (timer !== null) clearTimer(timer);
            Promise.resolve().then(() => sair(ouviu)).then(resolve, () => resolve(false));
        };
        let r = null;
        // fora da pilha do TTS: sair destrói o player que acabou de avisar o fim
        try { r = falar((info) => setTimer(() => ir(Number(info?.sentencesPlayed) > 0 || info?.reason === 'barge-in'), 0)); } catch { r = null; }
        if (r?.ok !== true) ir(false);
        else if (!feito) timer = setTimer(() => ir(true), esperaMs);
    });
}
