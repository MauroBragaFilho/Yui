// O pedido de letra de ponta a ponta, sem Discord: reconhece a frase (pedido.js), busca no LRCLIB (lrclib.js) e monta o texto da resposta.
// Quem entrega é cada porta (o Discord em src/handlers/letrasHandler.js, o app em src/core/api/preRotas.js, o Desktop em core/desktop/rotas.js, pelo código,
// e em core/desktop/ferramentasServidor.js, a ferramenta que a IA do chat usa quando a frase não é reconhecida).
//
// YUI_LETRAS: `ativo` (padrão) liga; `off` desliga TUDO (a frase volta a seguir o caminho de antes e a ferramenta do Desktop some). Lida a cada pedido.
// YUI_LETRAS_SERVIDOR (12/12/2026, pedido do Braga): onde vai a letra pedida num canal de servidor. `canal` (padrão) = no próprio canal; `dm` = na DM de quem
// pediu, o jeito de 30/11. Lida a cada pedido.
// A auditoria leva só o resultado, o canal e o tamanho: NUNCA a letra, e o nome da música não entra.
//
// Seguimento (04/12/2026): cada conversa (a chave que a porta passa em `conversa`) guarda SÓ a hora do último pedido de letra, em memória. Até
// SEGUIMENTO_MS depois dele, "e a X?" e "Artista - Música" também são pedido de letra; qualquer outra fala direta encerra o seguimento.
// "Não achei" de "Música do Artista": uma 2ª busca com o artista na frente (pedido.js, `buscaAlternativa`).
//
// Genius e a pergunta "qual artista?" (04/12/2026, pedido do Braga):
//  - com o token do Genius (GENIUS_ACCESS_TOKEN, genius.js), o pedido vai antes ao Genius. Só o título ("True Faith"): um artista, ou um bem mais visto
//    que os outros, decide; sem vencedor, a Yui PERGUNTA qual artista (até 5 opções). Título e artista: o Genius corrige os nomes antes do LRCLIB;
//  - sem o token, a pergunta sai do próprio LRCLIB, mais contida (a lista dele é ruidosa): só artistas com OPCAO_MIN_VERSOES versões do título ou mais,
//    e só quando nenhum domina (DOMINIO_VEZES). Sem certeza nem dúvida clara, a busca é a de sempre;
//  - a resposta ("2", "a segunda", "New Order", ou um artista fora da lista, "a do Johnny Cash") vale por PERGUNTA_MS; outra fala direta encerra a pergunta.
//    A conversa guarda só a lista de artistas e o título da pergunta, em memória;
//  - a letra é SEMPRE do LRCLIB. Quando ele não tem e o Genius identificou a música com certeza, a resposta leva o link da página do Genius (nunca o
//    texto dela). Sem certeza, nada de link de palpite.
//  - no Yui Desktop o chat reconhece o pedido PELO CÓDIGO antes da IA (rotas.js, 04/12/2026), igual ao Discord: pergunta, escolha e seguimento, com o
//    texto em quebrasDoMarkdown. Frase que o código não reconhece vai para a IA, que tem a ferramenta yui_letra_buscar:
//  - na ferramenta (04/12/2026): o mesmo caminho, mas quem pergunta é a IA do chat. A ferramenta devolve as opções e
//    o que fazer com a resposta; a IA chama de novo com o artista escolhido. Aqui não fica nada guardado (o chat do Desktop já guarda a conversa).
//    O palpite de artista da IA (quando o dono não disse) só vale se o Genius não decidiu: sem ele, só o título no LRCLIB traz covers.
//
// Letra que virava MP3 (10/12/2026, pedido do Braga): no Discord, a frase que o código não reconhece vai para a IA, que só tem a ferramenta de baixar
// música. Quando ela escolhe essa ferramenta e a pessoa falou em letra (ou acabou de pedir uma que não veio, há até SEM_LETRA_MS, e não pediu o áudio),
// `letraNoLugarDaMusica` busca a LETRA da música que a ferramenta ia baixar. Aqui a busca é a da ferramenta, que já sairia para o catálogo de músicas.
import { clienteLrclibDoProcesso } from './lrclib.js';
import { clienteGeniusDoProcesso, geniusLigado, lerPedidoNoGenius, linkDoGenius, mesmoArtista, OPCOES_MAX } from './genius.js';
import {
  detectarPedidoDeLetra, detectarSeguimentoDeLetra, buscaAlternativa, escolherOpcao, respostaComoArtista, temArtistaNaBusca,
  contextoValido, querALetra, pedeOAudio, buscaSemALetra, detectarPedidoDaLetraInteira, BUSCA_MAX,
} from './pedido.js';
import { audit as auditoriaDoCore } from '../audit.js';

export const SEGUIMENTO_MS = 10 * 60 * 1000;
export const SEGUIMENTO_MAX_CONVERSAS = 500;
export const PERGUNTA_MS = 10 * 60 * 1000;
export const SEM_LETRA_MS = 5 * 60 * 1000;
/**
 * Sem o Genius, a lista do LRCLIB é ruidosa (covers e o mesmo artista com nomes diferentes), então a regra é contida (medido em 04/12/2026):
 *  - o primeiro com OPCAO_MIN_VERSOES versões ou mais e DOMINIO_VEZES vezes as do segundo decide sozinho ("True Faith": New Order 9, George Michael 3);
 *  - a pergunta só sai com 2 ou mais artistas de OPCAO_MIN_VERSOES versões ou mais ("Tempo Perdido": Legião Urbana 4, Tiago Iorc 4, MC Hariel 3);
 *  - fora isso, a busca de sempre ("Bring Me to Life" tinha 3 covers com 2 versões cada, empatados com a Evanescence).
 */
export const OPCAO_MIN_VERSOES = 3;
export const DOMINIO_VEZES = 3;

const ultimoPedido = new Map(); // conversa -> hora (ms) do último pedido de letra
const perguntas = new Map(); // conversa -> { em, titulo, opcoes: [{ artista, titulo, url }] }
const semLetra = new Map(); // conversa -> hora (ms) do último pedido de letra que terminou SEM a letra
const ultimaMusica = new Map(); // conversa -> { em, busca }: a última música cuja letra foi entregue (21/12/2026), para "manda a letra toda" sem dizer qual

function guardar(mapa, chave, valor) {
  mapa.delete(chave);
  mapa.set(chave, valor);
  while (mapa.size > SEGUIMENTO_MAX_CONVERSAS) mapa.delete(mapa.keys().next().value);
}
const notarPedido = (conversa, agora) => guardar(ultimoPedido, conversa, agora);
function emSeguimento(conversa, agora) {
  const em = ultimoPedido.get(conversa);
  return typeof em === 'number' && agora - em >= 0 && agora - em <= SEGUIMENTO_MS;
}
function perguntaPendente(conversa, agora) {
  const p = perguntas.get(conversa);
  return p && agora - p.em >= 0 && agora - p.em <= PERGUNTA_MS ? p : null;
}
/**
 * Anota (21/12/2026) a música desta conversa: o que a pessoa quer dizer com "a letra toda", "a letra dela". Só em memória, com a mesma janela do seguimento.
 * Ignora busca vazia; corta em BUSCA_MAX.
 */
export function notarMusicaDaConversa(conversa, busca, agora = Date.now()) {
  const b = String(busca ?? '').replace(/\s+/g, ' ').trim().slice(0, BUSCA_MAX).trim();
  if (typeof conversa !== 'string' || !conversa || !b) return;
  guardar(ultimaMusica, conversa, { em: agora, busca: b });
}
function musicaAnotada(conversa, agora) {
  const m = ultimaMusica.get(conversa);
  return m && agora - m.em >= 0 && agora - m.em <= SEGUIMENTO_MS ? m.busca : null;
}
/** A música anotada desta conversa (dentro da janela do seguimento) ou null. */
export function musicaDaConversa(conversa, agora = Date.now()) {
  return typeof conversa === 'string' && conversa ? musicaAnotada(conversa, agora) : null;
}
/** "Artista - Música" do resultado do LRCLIB (se tiver os dois campos); senão a busca do pedido. */
const nomeDaMusica = (r, busca) => (r?.artista && r?.musica ? `${r.artista} - ${r.musica}` : busca);
/** Só para teste: esquece todos os seguimentos e as perguntas abertas. */
export const esquecerSeguimentos = () => { ultimoPedido.clear(); perguntas.clear(); semLetra.clear(); ultimaMusica.clear(); };

export const TEXTO_NAO_ACHEI = 'Não achei essa letra no LRCLIB. Tenta escrever "Artista - Música".';
export const TEXTO_INDISPONIVEL = 'O LRCLIB não respondeu agora. Tenta de novo daqui a pouco.';
export const TEXTO_QUAL_MUSICA = 'De qual música você quer a letra? Manda "Artista - Música".';
export const TEXTO_DM_ENVIADA = 'Te mandei a letra na DM.';
export const TEXTO_DM_FECHADA = 'Não consegui te mandar a letra na DM (parece que ela está fechada). Abra suas mensagens diretas e peça de novo.';
export const FONTE = 'Letra: LRCLIB';
export const TEXTO_INCOMPLETA = 'Essa letra é curta para a duração da música: pode estar incompleta.';

/** YUI_LETRAS (padrão ativo). Só "off" (e os sinônimos óbvios) desliga; valor desconhecido mantém o padrão. */
export function letrasLigado(env = process.env) {
  const v = String(env?.YUI_LETRAS ?? '').trim().toLowerCase();
  return !['off', 'false', '0', 'nao', 'não', 'no', 'desligado', 'desligada'].includes(v);
}

/** YUI_LETRAS_SERVIDOR (padrão `canal`): onde vai a letra pedida num canal de servidor. Só "dm" manda para a DM; valor desconhecido mantém o padrão. */
export function letrasNoServidor(env = process.env) {
  return String(env?.YUI_LETRAS_SERVIDOR ?? '').trim().toLowerCase() === 'dm' ? 'dm' : 'canal';
}

/** "Artista — Música (álbum)", a letra e a fonte. `markdown: false` para telas que mostram o texto cru. */
export function montarMensagemDaLetra(r, { markdown = true } = {}) {
  const negrito = (t) => (markdown ? `**${t}**` : t);
  const titulo = [r.artista, r.musica].filter(Boolean).join(' — ') || 'Letra';
  const cab = `${negrito(titulo)}${r.album ? ` (${r.album})` : ''}`;
  if (r.instrumental) return `${cab}\nEssa música é instrumental, não tem letra.\n\n${FONTE}`;
  return `${cab}\n\n${r.letra}\n\n${r.incompleta ? `${TEXTO_INCOMPLETA}\n` : ''}${FONTE}`;
}

/** A pergunta "qual artista?" com as opções numeradas. */
export function textoDaPergunta(titulo, opcoes) {
  const linhas = opcoes.map((o, i) => `${i + 1}. ${o.artista}`);
  return `Achei "${titulo}" de mais de um artista. Qual você quer?\n${linhas.join('\n')}\nMe responde com o número ou o nome do artista. Se não for nenhum desses, manda "Artista - Música".`;
}

/** O LRCLIB não tem a letra, mas o Genius sabe a música: o link da página (no Discord, entre < > para não abrir a prévia). */
export function textoDoLink(url, { markdown = true } = {}) {
  return `Não achei a letra no LRCLIB, mas ela está no Genius: ${markdown ? `<${url}>` : url}`;
}

// "True Faith (2011 Total Version)" -> "True Faith": a pergunta e a busca usam o título limpo
const semParenteses = (t) => String(t ?? '').replace(/\s*(?:\([^)]*\)|\[[^\]]*\])/g, ' ').replace(/\s+/g, ' ').trim() || String(t ?? '').trim();
const paraOpcao = (o) => ({ artista: o.artista, titulo: semParenteses(o.titulo), url: linkDoGenius(o.url) });
const achou = (r) => r?.ok === true || r?.motivo !== 'nao-achei'; // achou, ou o LRCLIB caiu: em nenhum dos dois casos há outra busca a fazer

/**
 * A busca da letra com a ajuda do Genius (se houver token) e do próprio LRCLIB. `podePerguntar`: a conversa tem chave (a resposta tem para onde voltar).
 * `palpite` (só a ferramenta do Desktop): o artista que a IA do chat acha mais provável quando o dono não disse; vale só se o Genius não decidiu nem
 * identificou a música, e só se o LRCLIB tiver a música DESSE artista.
 * @returns {Promise<{ r: object, link?: string } | { pergunta: Array<{ artista: string, titulo: string, url: string }>, titulo: string }>}
 */
async function buscarComAjuda(busca, { env, deps, podePerguntar, palpite = '' }) {
  const cliente = clienteLrclibDoProcesso(deps);
  let link = '';
  let identificada = false;
  // 1. o Genius
  if (geniusLigado(env)) {
    const g = await clienteGeniusDoProcesso(deps).buscar(busca, { env });
    const leitura = g?.ok === true ? lerPedidoNoGenius(g.musicas, busca) : { tipo: 'nenhum' };
    if (leitura.tipo === 'titulo') {
      if (leitura.duvida && podePerguntar) return { pergunta: leitura.opcoes.map(paraOpcao), titulo: semParenteses(leitura.opcoes[0].titulo) };
      const alvo = paraOpcao(leitura.escolhida ?? leitura.opcoes[0]);
      const r = await cliente.buscar(`${alvo.artista} - ${alvo.titulo}`);
      if (achou(r)) return { r };
      // o LRCLIB não tem nesse nome: a busca com as palavras da pessoa só vale se for do MESMO artista (senão seria a letra de outra versão)
      const r2 = await cliente.buscar(busca);
      if (r2?.ok === true && mesmoArtista(r2.artista, alvo.artista)) return { r: r2 };
      return { r: { ok: false, motivo: 'nao-achei' }, link: alvo.url };
    }
    if (leitura.tipo === 'musica') {
      const alvo = paraOpcao(leitura.escolhida);
      const r = await cliente.buscar(`${alvo.artista} - ${alvo.titulo}`);
      if (achou(r)) return { r };
      link = alvo.url;
      identificada = true;
    }
  }
  // 1b. o palpite da IA do Desktop, quando o Genius não decidiu: sem o artista certo, a lista do LRCLIB traz covers ("Numb" sozinho vinha de outra banda)
  if (palpite && !identificada && !temArtistaNaBusca(busca)) {
    const r = await cliente.buscar(`${palpite} - ${busca}`);
    if (r?.ok === true && mesmoArtista(r.artista, palpite)) return { r };
  }
  // 2. sem o Genius (ou ele não reconheceu): o próprio LRCLIB diz se o título é de mais de um artista
  if (podePerguntar && !identificada && !temArtistaNaBusca(busca) && typeof cliente.opcoes === 'function') {
    const o = await cliente.opcoes(busca);
    const todas = o?.ok === true && Array.isArray(o.opcoes) ? o.opcoes : [];
    const [primeira, segunda] = todas;
    if (primeira && primeira.n >= OPCAO_MIN_VERSOES && (!segunda || primeira.n >= DOMINIO_VEZES * segunda.n)) {
      const alvo = paraOpcao(primeira);
      const r = await cliente.buscar(`${alvo.artista} - ${alvo.titulo}`);
      if (achou(r)) return { r };
    } else {
      const fortes = todas.filter((x) => x.n >= OPCAO_MIN_VERSOES);
      if (fortes.length >= 2) return { pergunta: fortes.slice(0, OPCOES_MAX).map(paraOpcao), titulo: semParenteses(fortes[0].titulo) };
    }
  }
  // 3. a busca de sempre, e a 2ª com o artista na frente
  let r = await cliente.buscar(busca);
  if (!achou(r)) {
    const outra = buscaAlternativa(busca);
    if (outra) r = await cliente.buscar(outra);
  }
  return { r, link: achou(r) ? '' : link };
}

/** A opção escolhida na resposta à pergunta (ou o artista que a pessoa disse): "Artista - Música" no LRCLIB; sem a letra, o link do Genius se houver. */
async function buscarEscolhida(o, deps) {
  const r = await clienteLrclibDoProcesso(deps).buscar(`${o.artista} - ${o.titulo}`);
  return achou(r) ? { r } : { r, link: o.url };
}

/** O resultado da busca como resposta pronta: a letra, ou o link do Genius quando o LRCLIB não tem, ou o "não achei" de sempre. */
function respostaFinal({ r, link = '' }, { markdown }) {
  const url = !achou(r) ? linkDoGenius(link) : '';
  if (url) return { handled: true, tipo: 'link', texto: textoDoLink(url, { markdown }), chars: 0 };
  return respostaDoResultado(r, { markdown });
}

/** A resposta pronta; se for a letra, anota a música da conversa (o "Artista - Música" do LRCLIB, ou a busca). */
function respostaEAnotar(chave, achado, busca, agora, markdown) {
  const r = respostaFinal(achado, { markdown });
  if (chave && r.tipo === 'letra') notarMusicaDaConversa(chave, nomeDaMusica(achado.r, busca), agora);
  return r;
}

/**
 * Responde (ou não) a um pedido de letra.
 * @param {{ texto: string, contexto?: object, env?: object, markdown?: boolean, conversa?: string|null }} p  `texto`: SÓ a fala do próprio autor;
 *   `conversa`: a chave da conversa (porta + pessoa + lugar) para o seguimento e a pergunta; sem ela, só o pedido com a palavra "letra" vale e a Yui
 *   nunca pergunta (decide pelo mais visto)
 * @param {{ cliente?: object, fetchImpl?: Function, genius?: object, geniusFetch?: Function, agora?: () => number }} [deps]
 * @returns {Promise<{ handled: false, motivo: string } | { handled: true, tipo: 'letra'|'instrumental'|'nao-achei'|'link'|'pergunta'|'indisponivel', texto: string,
 *   chars: number, via: 'pedido'|'seguimento'|'escolha' }>}
 */
export async function resolverPedidoDeLetra(p = {}, deps = {}) {
  const r = await resolver(p, deps);
  anotarSemLetra(p?.conversa, r, deps);
  return r;
}

/** Guarda (ou esquece) que o último pedido de letra desta conversa terminou sem a letra. */
function anotarSemLetra(conversa, r, deps) {
  if (!r?.handled || typeof conversa !== 'string' || !conversa) return;
  if (r.tipo === 'letra' || r.tipo === 'instrumental') semLetra.delete(conversa);
  else guardar(semLetra, conversa, typeof deps?.agora === 'function' ? deps.agora() : Date.now());
}

/**
 * A IA escolheu BAIXAR a música, mas a pessoa quer a letra? Então busca a letra dessa música. `handled: false` = o download segue como sempre.
 * @param {{ texto: string, busca: string|(() => Promise<string>|string), contexto?: object, env?: object, markdown?: boolean, conversa?: string|null }} p
 *   `texto`: SÓ a fala do próprio autor (é ela que decide); `busca`: a música que a ferramenta ia baixar (a função só roda se for mesmo a letra)
 */
export async function letraNoLugarDaMusica({ texto, busca, contexto = { direct: true }, env = process.env, markdown = true, conversa = null } = {}, deps = {}) {
  if (!letrasLigado(env) || !contextoValido(contexto) || typeof texto !== 'string') return { handled: false, motivo: 'contexto' };
  const agora = typeof deps.agora === 'function' ? deps.agora() : Date.now();
  const chave = typeof conversa === 'string' && conversa ? conversa : null;
  const em = chave ? semLetra.get(chave) : null;
  const recente = typeof em === 'number' && agora - em >= 0 && agora - em <= SEM_LETRA_MS;
  if (!querALetra(texto) && !(recente && !pedeOAudio(texto))) return { handled: false, motivo: 'nao-e-letra' };
  let r;
  try {
    const q = buscaSemALetra(typeof busca === 'function' ? await busca() : busca);
    if (chave) notarPedido(chave, agora);
    const achado = q ? await buscarComAjuda(q, { env, deps, podePerguntar: Boolean(chave) }) : null;
    if (!achado) r = { handled: true, tipo: 'qual-musica', texto: TEXTO_QUAL_MUSICA, chars: 0 };
    else if (achado.pergunta) {
      guardar(perguntas, chave, { em: agora, titulo: achado.titulo, opcoes: achado.pergunta });
      r = { handled: true, tipo: 'pergunta', texto: textoDaPergunta(achado.titulo, achado.pergunta), chars: 0 };
    } else {
      r = respostaFinal(achado, { markdown });
      if (r.tipo === 'letra') notarMusicaDaConversa(chave, nomeDaMusica(achado.r, q), agora);
    }
  } catch {
    r = { handled: true, tipo: 'indisponivel', texto: TEXTO_INDISPONIVEL, chars: 0 };
  }
  anotarSemLetra(chave, r, deps);
  return { ...r, via: 'musica' };
}

/**
 * A letra da música que o BOT já sabe do turno (a que está tocando ou foi citada, 21/12/2026), para "manda a letra toda" sem a pessoa dizer qual.
 * Mesma forma de `resolverPedidoDeLetra`, com via 'conversa'. Anota a música da conversa. Nunca lança.
 * @param {{ busca: string, env?: object, markdown?: boolean, conversa?: string|null }} p
 */
export async function letraDaMusicaDoTurno({ busca, env = process.env, markdown = true, conversa = null } = {}, deps = {}) {
  if (!letrasLigado(env)) return { handled: false, motivo: 'desligado' };
  const q = String(busca ?? '').replace(/\s+/g, ' ').trim().slice(0, BUSCA_MAX).trim();
  if (!q) return { handled: false, motivo: 'sem-musica' };
  const chave = typeof conversa === 'string' && conversa ? conversa : null;
  let r;
  try {
    const agora = typeof deps.agora === 'function' ? deps.agora() : Date.now();
    const achado = { r: await clienteLrclibDoProcesso(deps).buscar(q) };
    r = respostaFinal(achado, { markdown });
    if (chave) notarPedido(chave, agora);
    if (r.tipo === 'letra') notarMusicaDaConversa(chave, nomeDaMusica(achado.r, q), agora);
  } catch {
    r = { handled: true, tipo: 'indisponivel', texto: TEXTO_INDISPONIVEL, chars: 0 };
  }
  anotarSemLetra(chave, r, deps);
  return { ...r, via: 'conversa' };
}

async function resolver({ texto, contexto = { direct: true }, env = process.env, markdown = true, conversa = null } = {}, deps = {}) {
  try {
    if (!letrasLigado(env)) return { handled: false, motivo: 'desligado' };
    const agora = typeof deps.agora === 'function' ? deps.agora() : Date.now();
    const chave = typeof conversa === 'string' && conversa ? conversa : null;
    // a pergunta aberta vale para ESTA fala e acaba aqui, respondida ou não
    const pendente = chave ? perguntaPendente(chave, agora) : null;
    if (chave) perguntas.delete(chave);
    let pedido = detectarPedidoDeLetra(texto, contexto);
    let via = 'pedido';
    if (pendente && !pedido.letra) {
      const escolha = escolherOpcao(texto, pendente.opcoes, contexto);
      if (escolha) {
        notarPedido(chave, agora);
        return { ...respostaEAnotar(chave, await buscarEscolhida(escolha, deps), `${escolha.artista} - ${escolha.titulo}`, agora, markdown), via: 'escolha' };
      }
    }
    if (!pedido.letra && chave && emSeguimento(chave, agora)) {
      const seguimento = detectarSeguimentoDeLetra(texto, contexto);
      if (seguimento.letra) { pedido = seguimento; via = 'seguimento'; }
    }
    if (pendente && !pedido.letra) {
      // um artista fora da lista ("a do Johnny Cash"): "Artista - Música" com o título da pergunta
      const artista = respostaComoArtista(texto, contexto);
      if (artista) {
        notarPedido(chave, agora);
        return { ...respostaEAnotar(chave, await buscarEscolhida({ artista, titulo: pendente.titulo, url: '' }, deps), `${artista} - ${pendente.titulo}`, agora, markdown), via: 'escolha' };
      }
    }
    const inteira = pedido.letra ? null : detectarPedidoDaLetraInteira(texto, contexto);
    // "dessa música" costuma ser a que está tocando: quem decide é o bot, depois de ver o status e a música citada (letraInteiraDoTurno), com a anotada de reserva
    if (inteira?.letra && inteira.demonstrativo) return { handled: false, motivo: 'letra-inteira-do-turno' };
    if (inteira?.letra) {
      // "manda a letra toda", "e a letra?" (21/12/2026): a música é a da última letra entregue nesta conversa, dentro da janela do seguimento
      const anotada = chave ? musicaAnotada(chave, agora) : null;
      if (!anotada) return { handled: false, motivo: 'letra-inteira-sem-musica' };
      notarPedido(chave, agora);
      const r = await clienteLrclibDoProcesso(deps).buscar(anotada);
      return { ...respostaEAnotar(chave, { r }, anotada, agora, markdown), via: 'seguimento' };
    }
    if (!pedido.letra) {
      if (chave) ultimoPedido.delete(chave);
      return { handled: false, motivo: pedido.motivo };
    }
    if (chave) notarPedido(chave, agora);
    const achado = await buscarComAjuda(pedido.busca, { env, deps, podePerguntar: Boolean(chave) });
    if (achado.pergunta) {
      guardar(perguntas, chave, { em: agora, titulo: achado.titulo, opcoes: achado.pergunta });
      return { handled: true, tipo: 'pergunta', texto: textoDaPergunta(achado.titulo, achado.pergunta), chars: 0, via };
    }
    return { ...respostaEAnotar(chave, achado, pedido.busca, agora, markdown), via };
  } catch {
    return { handled: true, tipo: 'indisponivel', texto: TEXTO_INDISPONIVEL, chars: 0 };
  }
}

// um começo de linha que o markdown transformaria em lista, título, citação, código ou linha horizontal
const VIRA_LISTA_NUMERADA = /^(\d{1,9})([.)])(?=\s|$)/;
const VIRA_BLOCO = /^(?:[-+*](?=\s|$)|#{1,6}(?=\s|$)|>|`{3}|~{3}|([-*_=])(?:\s*\1){2,}\s*$)/;
/**
 * O texto pronto para o chat do Yui Desktop (o markdown de lá não quebra linha sozinho): cada linha continua uma linha (dois espaços no fim, como a IA
 * fazia com a letra) e nenhum começo de linha vira lista, título, citação ou código ("1. Banda" fica "1\. Banda"; "- verso" fica "\- verso").
 * O negrito do cabeçalho ("**Artista — Música**") e o link entre < > continuam valendo.
 */
export function quebrasDoMarkdown(texto) {
  const linhas = String(texto ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => {
    const s = l.replace(/^\s+/, '');
    if (VIRA_LISTA_NUMERADA.test(s)) return s.replace(VIRA_LISTA_NUMERADA, '$1\\$2');
    return VIRA_BLOCO.test(s) ? `\\${s}` : s;
  });
  return linhas.map((s, i) => (s.trim() && linhas[i + 1]?.trim() ? `${s}  ` : s)).join('\n');
}

/** A pergunta "qual artista?" para a IA do chat do Desktop: as opções numeradas e o que fazer com a resposta do dono. */
export function textoDaPerguntaParaFerramenta(titulo, opcoes) {
  const linhas = opcoes.map((o, i) => `${i + 1}. ${o.artista}`);
  return `Achei "${titulo}" de mais de um artista:\n${linhas.join('\n')}\nPergunte ao dono qual ele quer, mostrando essa lista numerada, e não mostre letra nenhuma agora. Quando ele responder (o número, o nome ou outro artista), chame esta ferramenta de novo com "artista" e "musica" preenchidos.`;
}

/**
 * A busca da ferramenta yui_letra_buscar do Yui Desktop: o mesmo caminho do Discord e do app (o Genius, as opções do LRCLIB e a busca de sempre), sem
 * guardar nada. Na dúvida de artista, o resultado é a pergunta para a IA do chat fazer ao dono.
 * @param {string} busca  o que a IA mandou ("Artista - Música", só o título ou a frase inteira "letra de X")
 * @param {{ env?: object, deps?: { cliente?: object, fetchImpl?: Function, genius?: object, geniusFetch?: Function, agora?: () => number }, palpite?: string }} [o]
 *   `palpite`: o artista que a IA acha mais provável quando o dono não disse (só vale se o Genius não decidir)
 * @returns {Promise<{ handled: true, tipo: 'letra'|'instrumental'|'nao-achei'|'link'|'pergunta'|'indisponivel', texto: string, chars: number }>}  nunca lança
 */
export async function buscarLetraParaFerramenta(busca, { env = process.env, deps = {}, palpite = '' } = {}) {
  try {
    // a IA às vezes manda a frase inteira ("letra de X"): fica só a música, como no pedido por conversa
    const pedido = detectarPedidoDeLetra(String(busca ?? ''), { direct: true });
    const q = pedido.letra && pedido.busca ? pedido.busca : String(busca ?? '').trim();
    const achado = await buscarComAjuda(q, { env, deps: deps ?? {}, podePerguntar: true, palpite: String(palpite ?? '').trim() });
    if (achado.pergunta) return { handled: true, tipo: 'pergunta', texto: textoDaPerguntaParaFerramenta(achado.titulo, achado.pergunta), chars: 0 };
    return respostaFinal(achado, { markdown: false });
  } catch {
    return { handled: true, tipo: 'indisponivel', texto: TEXTO_INDISPONIVEL, chars: 0 };
  }
}

/** O resultado do cliente do LRCLIB como resposta pronta. */
export function respostaDoResultado(r, { markdown = true } = {}) {
  if (r?.ok === true) {
    return { handled: true, tipo: r.instrumental ? 'instrumental' : 'letra', texto: montarMensagemDaLetra(r, { markdown }), chars: String(r.letra ?? '').length };
  }
  if (r?.motivo === 'nao-achei') return { handled: true, tipo: 'nao-achei', texto: TEXTO_NAO_ACHEI, chars: 0 };
  return { handled: true, tipo: 'indisponivel', texto: TEXTO_INDISPONIVEL, chars: 0 };
}

/**
 * Registra o pedido na auditoria: só o resultado, o canal ('dm' | 'servidor' | 'app' | 'desktop'), a entrega e o tamanho. Nunca a letra nem o nome da música
 * (nem os artistas da pergunta). Nunca lança.
 * @param {object} ctx  o contexto da pessoa (userId, role, platform...)
 * @param {{ resultado: string, canal: string, entrega?: string, chars?: number, via?: string }} dados  `via`: só "seguimento", "escolha", "musica" e "conversa" entram (o pedido
 *   comum não muda o registro)
 */
export function auditarPedidoDeLetra(ctx, { resultado, canal, entrega = null, chars = 0, via = null }, auditar = auditoriaDoCore) {
  try {
    auditar('letra.pedido', ctx, { resultado, canal, ...(entrega ? { entrega } : {}), ...(['seguimento', 'escolha', 'musica', 'conversa'].includes(via) ? { via } : {}), chars: Number(chars) || 0 });
  } catch { /* a auditoria nunca derruba a resposta */ }
}

/** A chave da conversa para o seguimento: porta, pessoa e lugar (o servidor, ou "dm"). null sem pessoa. */
export function chaveDaConversa(porta, userId, lugar = 'dm') {
  return userId ? `${porta}:${userId}:${lugar || 'dm'}` : null;
}
