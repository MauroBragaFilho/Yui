// As TAREFAS de texto da Yui que não são conversa: a análise e a tradução do semanal do GTA, os comentários do /sauce e as frases do status.
// UMA fonte só para o texto do pedido, nos dois modos (o mesmo molde do promptComentario.js):
//  - processo único (sem YUI_CEREBRO_EXTERNO): o bot monta o pedido aqui e chama o generateResponse dele, como sempre (texto idêntico ao de antes);
//  - cérebro separado: o bot manda só o TIPO e os DADOS (chat.tarefa), e o cérebro monta o pedido aqui, só para os tipos conhecidos e com os dados
//    conferidos. O bot nunca manda texto livre para a IA por este método.
// Nada aqui lê rede, Discord ou banco; tudo é puro e testável.
import { buildWeeklyAnalysisPrompt, buildTranslatePrompt, PARTES_DA_ANALISE } from './promptSemanal.js';
import { pedidoDoAcontecimento, pedidoDoDiscord, pedidoDasPensadas, rotuloValido } from '../presencaViva/texto.js';

/**
 * Os tipos de tarefa que existem (o cérebro recusa qualquer outro). `pessoa`: nasce de um comando de alguém (exige os fatos da interação).
 * `saida`: o mínimo de tokens que a resposta pode ter (limitesTokens.js: ainda cortado pela capacidade do provedor e pelo teto global). O semanal é um
 * JSON grande e não cabe nos 1024 de uma conversa (16/12/2026: saiu sem a análise). 3000 porque o pedido tem de 3 a 5 mil tokens e a Groq gratuita recusa
 * quando pedido mais resposta passam de 8000 por minuto.
 */
export const TAREFAS = Object.freeze({
  'semanal-analise': Object.freeze({ pessoa: false, prazoMs: 120_000, continuar: true, saida: 3000 }),
  'semanal-traducao': Object.freeze({ pessoa: false, prazoMs: 120_000, continuar: true, saida: 3000 }),
  'sauce-duvida': Object.freeze({ pessoa: true, prazoMs: 60_000, continuar: false }),
  'sauce-comentario': Object.freeze({ pessoa: true, prazoMs: 60_000, continuar: false }),
  presenca: Object.freeze({ pessoa: false, prazoMs: 60_000, continuar: false }),
});
export const TIPOS_DE_TAREFA = Object.freeze(Object.keys(TAREFAS));
const PRAZO_MAX_MS = Math.max(...Object.values(TAREFAS).map((t) => t.prazoMs));
/** Quanto a tarefa pode demorar (o cérebro corta aqui; o bot espera um pouco mais). Sem tipo: o maior prazo. */
export const prazoDaTarefaMs = (tipo) => (Object.hasOwn(TAREFAS, tipo) ? TAREFAS[tipo].prazoMs : PRAZO_MAX_MS);

const ruim = (m) => Object.assign(new Error(m), { code: 'BAD_PARAMS' });

const promptDaDuvidaDoSauce = (dados) => `
[CONTEXTO]
O usuário mandou um screenshot de anime, mas a busca retornou baixa precisão (< 85%).
Possíveis candidatos: ${dados.candidatos.join(', ')}.
[SUA MISSÃO]
Aja como a Yui (Otaku/Gamer).
- Diga que está difícil de ver ("tá meio pixelado", "não tenho certeza").
- Cite que pode ser um dos animes da lista retornado pela API.
- Escolha um deles (aleatoriamente ou o que você "preferir") e faça um comentário pessoal/engraçado sobre ele ("torça para ser X porque Y").
- Não dê notas, apenas comente a dúvida.
- Resposta curta e direta.
`;

const promptDoComentarioDoSauce = (dados) => `
[CONTEXTO]
O usuário enviou um screenshot e é do anime: "${dados.nome}".
Episódio: ${dados.episodio}.
Gêneros: ${dados.generos}.
Estúdio: ${dados.estudio}.
Nota Anilist: ${dados.nota}.
Sinopse: ${dados.sinopse}.
Classificação +18: ${dados.adulto ? 'SIM' : 'NÃO'}.
[SUA MISSÃO]
Aja como a Yui (Analista de Animes).
Faça um comentário TÉCNICO e DIRETO sobre a obra.
- Evite gírias excessivas ou "papo fofo". Vá direto ao ponto.
- Avalie se vale a pena assistir baseando-se no estúdio e nota.
- Dê uma opinião curta e honesta.
- Finalize com uma "Nota Pessoal" (0/10).
MÁXIMO 2 LINHAS + A NOTA.
`;

const PEDIDOS_DA_PRESENCA = Object.freeze({
  acontecimento: pedidoDoAcontecimento,
  discord: pedidoDoDiscord,
  pensadas: (d) => pedidoDasPensadas(d.linhas),
});

/** O pedido à IA de uma tarefa. Os valores entram como vieram; quem recebe do bot confere antes (dadosDaTarefa). */
export function promptDaTarefa(tipo, dados = {}) {
  if (tipo === 'semanal-analise') return buildWeeklyAnalysisPrompt(dados.weekly, dados.daily, dados.faltam);
  if (tipo === 'semanal-traducao') return buildTranslatePrompt(dados.weekly, dados.nomesProtegidos);
  if (tipo === 'sauce-duvida') return promptDaDuvidaDoSauce(dados);
  if (tipo === 'sauce-comentario') return promptDoComentarioDoSauce(dados);
  if (tipo === 'presenca' && Object.hasOwn(PEDIDOS_DA_PRESENCA, dados.pedido)) return PEDIDOS_DA_PRESENCA[dados.pedido](dados);
  throw ruim('Tipo de tarefa desconhecido.');
}

// ── os dados, só com os campos de cada tipo e com tamanho limitado (o bot manda assim; o cérebro confere de novo) ──
const linha = (v, max) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
const longo = (v, max) => String(v ?? '').slice(0, max);
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const lista = (v, max = 200) => (Array.isArray(v) ? v.slice(0, max) : []);
const linhas = (v, tamanho = 400, max = 200) => lista(v, max).map((x) => linha(x, tamanho)).filter(Boolean);
const numeroOuTexto = (v, max) => (typeof v === 'number' && Number.isFinite(v) ? v : linha(v, max));
const lugar = (v) => (objeto(v) ? { locationName: linha(v.locationName, 120) } : null);

function dadosDoDia(raw) {
  const d = objeto(raw);
  if (!d) return null;
  const tt = objeto(d.timeTrials);
  const dealers = lista(d.streetDealers?.dealers, 10).filter(objeto).map((x) => ({ locationName: linha(x.locationName, 120), premiumProduct: linha(x.premiumProduct, 80) }));
  return {
    gunVan: lugar(d.gunVan),
    streetDealers: { dealers },
    timeTrials: tt ? { rcBandito: lugar(tt.rcBandito), junkEnergyBike: lugar(tt.junkEnergyBike) } : null,
  };
}

/** Os dados de uma tarefa, conferidos. Lança { code: 'BAD_PARAMS' } se o tipo ou os dados não servem. Aplicar duas vezes dá o mesmo resultado. */
export function dadosDaTarefa(tipo, raw) {
  if (!TIPOS_DE_TAREFA.includes(tipo)) throw ruim('Tipo de tarefa desconhecido.');
  const x = objeto(raw);
  if (!x) throw ruim('Dados da tarefa ausentes.');
  if (tipo === 'semanal-analise') {
    const w = objeto(x.weekly);
    const fullText = longo(w?.fullText || w?.summary, 100_000);
    if (!fullText.trim()) throw ruim('O artigo da semana veio vazio.');
    const faltam = PARTES_DA_ANALISE.filter((chave) => lista(x.faltam, 20).includes(chave));
    return { weekly: { title: linha(w.title, 300), fullText }, daily: dadosDoDia(x.daily), ...(faltam.length ? { faltam } : {}) };
  }
  if (tipo === 'semanal-traducao') {
    const w = objeto(x.weekly);
    if (!w) throw ruim('Dados da semana ausentes.');
    return {
      weekly: {
        title: linha(w.title, 300),
        bonus: lista(w.bonus, 50).filter(objeto).map((b) => ({ multiplicador: numeroOuTexto(b.multiplicador, 20), atividades: linhas(b.atividades) })),
        descontos: linhas(w.descontos), gunVan: linhas(w.gunVan), gtaPlus: { items: linhas(w.gtaPlus?.items) }, desafios: linhas(w.desafios),
      },
      nomesProtegidos: linhas(x.nomesProtegidos, 120),
    };
  }
  if (tipo === 'sauce-duvida') {
    const candidatos = linhas(x.candidatos, 200, 10);
    if (!candidatos.length) throw ruim('Nenhum candidato.');
    return { candidatos };
  }
  if (tipo === 'sauce-comentario') {
    const nome = linha(x.nome, 200);
    if (!nome) throw ruim('Anime sem nome.');
    return { nome, episodio: linha(x.episodio, 60), generos: linha(x.generos, 300), estudio: linha(x.estudio, 120), nota: linha(x.nota, 30), sinopse: longo(x.sinopse, 400), adulto: x.adulto === true };
  }
  // presenca: o rótulo e o título são de terceiros; o texto.js os limpa e os cerca
  if (x.pedido === 'pensadas') return { pedido: 'pensadas', linhas: linhas(x.linhas, 200, 20) };
  const rotulo = rotuloValido(linha(x.rotulo, 60));
  if (!rotulo || !Object.hasOwn(PEDIDOS_DA_PRESENCA, x.pedido)) throw ruim('Pedido do status inválido.');
  const base = { pedido: x.pedido, tipo: linha(x.tipo, 30), rotulo };
  return x.pedido === 'acontecimento' ? { ...base, titulo: linha(x.titulo, 200) } : { ...base, fato: linha(x.fato, 200) };
}
