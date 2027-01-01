// FASE 4: os pedidos de ESCRITA no Google por conversa (só o dono; YUI_GOOGLE_ESCRITA=ativo, padrão off). Reconhecimento POR CÓDIGO, sem IA:
//   "coloca na agenda ... às 18h", "marca na agenda ...", "cria um evento ...", "adiciona uma tarefa no Google ...", "conclui a tarefa ...".
// Vários compromissos na mesma frase ("... às 18h e pelas 22h ...") usam o MESMO interpretador dos lembretes (parseReminderRequest/parseConjuncao).
//
// Fluxo: proposta -> UMA autorização vinculada por item (fachada.pedirAutorizacao -> approvalManager: versão da ferramenta, hash dos parâmetros, uso único,
// TTL 10 min) -> a mensagem lista TODOS os itens finais (título, data e hora no fuso do dono, duração, agenda) e pede "sim" (lote) -> no "sim", cada item é
// aprovado e EXECUTADO PELA FACHADA (consume confere tudo de novo) -> o executor relê pela API -> só então "feito" com o link.
// Um pedido novo substitui a proposta pendente (os tickets antigos são recusados): mudou qualquer campo = nova confirmação.
//
// CRIAR DIRETO (YUI_SEM_CODIGO, só na conversa particular): a frase direta do dono ("cria uma tarefa: ...", "coloca na agenda ...", "conclui a tarefa ...") é feita na hora, com as
// mesmas autorizações e a mesma releitura, e a resposta diz tudo que ficou marcado. O anúncio colado, a semana, mudar, cancelar e apagar continuam mostrando antes e pedindo "sim".
//
// ALTERAR (YUI_GOOGLE_ALTERAR=ativo, também por código e só com a escrita ligada): "muda o evento X para 15h" (mantém a duração), "cancela o evento X (das 10h)", "cancela a live das 10h"
// e "apaga a tarefa X". Acha pelo título (sem caixa, acento nem [etiqueta]) e pelo dia e horário ditos; vários = lista numerada; remarcar pede "sim", cancelar e apagar pedem
// "sim CÓDIGO"; série que se repete nunca é mexida. O laço da DM usa `prepararMudanca` e `proporMudancas` (mudancasDoGoogle.js): a proposta é sempre esta, nunca texto da IA.
//
// ORGANIZAR A SEMANA (YUI_GOOGLE_SEMANA=ativo): "organiza minha semana" lê a agenda e as tarefas abertas, propõe um horário para cada (semana.js, puro) e só
// marca depois do "sim" (todos ou "só 1 e 3"). Só na conversa particular.
//
// O AVISO COM AÇÃO (YUI_DM_ASSUNTO_AGIR=ativo): dois compromissos que se cruzam (choque.js, puro) ou uma tarefa que vence hoje. Aqui se monta a proposta que o assunto na DM manda e se
// entende a resposta, que pode vir horas depois: lê tudo de novo e só faz o que continua igual.
//
// Com a chave off: `routeEscritaGoogle` devolve { handled: false } sem olhar o texto (o comportamento de hoje fica igual).
// Escrita ativa mas sem o escopo (ou o Google desligado): um pedido de AGENDA segue para os lembretes da Yui como hoje, com a `nota` de que a agenda do
// Google ainda não está liberada; um pedido de TAREFA responde que é preciso reconectar a conta pelo painel.
import { parseReminderRequest, lerDiaQueFaltava, perguntaDoDia } from '../../reminders/assistant.js';
import { normChars, parseWhen, describeRepeat } from '../../reminders/when.js';
import { lerPedidoDeAgenda, separarFaixa } from './pedidoDeAgenda.js';
import { lerPedidoDeTarefa, tirarSobrasDoTitulo } from './pedidoDeTarefa.js';
import { RE_UM, lerCor, lerPedidoDeCor, tirarCorDaCriacao, nomeDaCor, corPeloId, LISTA_DE_CORES } from './cor.js';
import { escritaLigada, alterarLigado, semanaLigada, semanaSozinhaLigada, googleLigado, fusoDoGoogle } from './config.js';
import { ABERTURA, COMO_PARAR, aberturaParaTras, COMO_PARAR_PARA_TRAS, MUDOU, NADA_MAIS, FALA_DA_PROPOSTA, FALA_PARA_TRAS, ehParaTras, posso, respostaVaga, assinatura, assinaturaDaTarefa, perguntaDaSemana, horaDasTarefasDeHoje, PEDIDO_DE_HOJE, aberturaDeHoje, NO_HISTORICO_DE_HOJE, FALA_DE_HOJE, tarefasMarcadas } from './semanaSozinha.js';
import { avisosComAcaoLigados, guardaDaProposta, ehAvisoPessoal, ehAvisoDeChoque, ehAvisoDeLembrete, ehAvisoDeTarefas, tipoDaPermissao } from '../../core/avisos/propostaAberta.js';
import { fazSozinhaLigada, depoisDaResposta, assinaturaDoLugar, NO_HISTORICO_DO_FEITO } from '../../core/avisos/fazerSozinha.js';
import { listarEventos } from './agenda.js';
import { listarTarefas } from './tarefas.js';
import { formatarDia, formatarHora } from './fuso.js';
import { temEscopoDeEscrita } from './endpoints.js';
import { DURACAO_PADRAO_MIN, AGENDA_PADRAO, LISTA_PADRAO, TEXTO_SEM_ESCOPO, executorDoGoogle, procurarTarefa, procurarTarefas, procurarEventos, regraDeRepeticao, semEtiquetas } from './escrita.js';
import { dataEHoraNoFuso, rotuloDoFuso, chaveDoDia, FUSO_PADRAO, partesNoFuso, instanteNoFuso, inicioDoDia, diasNoMes, somarDias } from '../../core/fuso.js';
import { randomInt } from 'node:crypto';
import { semCodigoLigado } from '../../core/orquestracao/semCodigo.js';
import { lacoDaDmLigado } from '../../core/orquestracao/lacoLigado.js';
import { leituraDuvidosa, soQuando, padronizar, horaDita } from './leituraLimpa.js';

const POLITE = '(?:(?:voce\\s+)?(?:poderia|podia|pode|consegue|conseguiria|daria)\\s+|da\\s+(?:pra|para)\\s+(?:voce\\s+)?|(?:queria|quero|gostaria|preciso)\\s+que\\s+(?:voce\\s+)?|por favor[, ]*)?';
const VERBO_AGENDA_EVENTO = '(?:adiciona|adicione|adicionar|coloca|coloque|colocar|poe|ponha|por|bota|bote|botar|cria|crie|criar|marca|marque|marcar|agenda|agende|agendar|salva|salve|salvar|insere|insira|inserir)';
const VERBO_AGENDA = '(?:coloca|coloque|colocar|poe|ponha|por|bota|bote|botar|marca|marque|marcar|adiciona|adicione|adicionar|salva|salve|salvar|anota|anote|anotar|agenda|agende|agendar)';
const RE = {
  agenda: new RegExp(`^${POLITE}${VERBO_AGENDA}\\s+(?:isso\\s+|isto\\s+)?(?:na|em|no)\\s+(?:minha\\s+)?agenda(?:\\s+do\\s+google)?\\b[:,]?(.*)$`),
  evento: new RegExp(`^${POLITE}(?:cria|crie|criar|marca|marque|marcar|adiciona|adicione|adicionar|agenda|agende|agendar)\\s+(?:um|o)\\s+(?:novo\\s+)?(?:evento|compromisso)(?:\\s+(?:na|no)\\s+(?:minha\\s+)?agenda(?:\\s+do\\s+google)?)?\\b[:,]?(.*)$`),
  tarefa: new RegExp(`^${POLITE}(?:adiciona|adicione|adicionar|cria|crie|criar|coloca|coloque|colocar|anota|anote|anotar|poe|ponha)\\s+(?:uma\\s+)?(?:nova\\s+)?tarefa\\s+(?:no|nas)\\s+(?:google|tarefas do google|google tarefas)\\b[:,]?(.*)$`),
  concluir: new RegExp(`^${POLITE}(?:conclui|conclua|concluir|finaliza|finalize|finalizar|completa|complete|completar|marca como (?:concluida|feita)|marque como (?:concluida|feita))\\s+(?:a\\s+)?tarefa\\b[:,]?(.*)$`),
};
// Só respostas inequívocas confirmam (revisão da Fase 4: "ok", "isso", "beleza", "pode", "s" respondiam a outro assunto e escreviam no Google).
const SIM_RE = /^(?:sim|confirma|confirmo|confirmado|sim,? pode|sim,? confirmo|pode criar|pode fazer|pode concluir)[\s.!]*$/;
/** Não houve "sim" nesta vez: o dono já tinha liberado este tipo de mudança (src/core/avisos/fazerSozinha.js). */
const CANAL_DA_PERMISSAO = 'permissao-do-dono';
/** Origem do aprovador (auditoria e ticket assinado) a partir do canal real da conversa. */
export function origemDoCanal(canal) {
  const c = String(canal ?? '');
  if (c.startsWith('discord-dm:')) return 'DISCORD_DM';
  if (c.startsWith('discord-guild:')) return 'DISCORD_GUILD';
  if (c === CANAL_DA_PERMISSAO) return 'PERMISSAO_DO_DONO';
  return 'REMOTE';
}
const NAO_RE = /^(?:nao|n|cancela|cancelar|deixa|deixa pra la|esquece|nao precisa)[\s.!]*$/;

export const TEXTO_SEM_LIBERACAO = 'A agenda do Google ainda não está liberada para a Yui escrever (é preciso reconectar a conta pelo painel com escrita), então criei os lembretes da Yui.';

const limparCabeca = (t) => String(t ?? '').normalize('NFC').split(/\r?\n/)[0].slice(0, 600).replace(/^\s*@?yui[\s,:;!-]+/i, '').trim();
const maiuscula = (t) => (t ? t[0].toLocaleUpperCase('pt-BR') + t.slice(1) : t);
// "reunião pfv obrigado", "reunião com o Pedro, tá bom?", "festa sábado à" (meia-noite), "vou gravar podcast": o que é do pedido, não do nome
const GENTILEZA_NO_FIM = /(?:[\s,.;]+(?:por favor|pfvr?|pf|obrigad[oa]|valeu|vlw|ok|okay|t[aá] bom|t[aá]|beleza|blz|viu|k{3,}|rs+|l[aá]|a[ií]|mano|sem falta|(?:pra|para) mim|[àáa]s?))+\s*[?!.,]*$/i;
const RESTO_ABERTO = /(?:^|\s)(?:de|d[aeo]s?|nas?|nos?|em|com|ao?|e|para|pra|pro|por|sem|sobre)$/i; // "salão de" beleza, "bloco" A: a palavra era do nome
const COMECO_DO_PEDIDO = /^(?:(?:(?:para|pra) )?mim(?=\s)|a[ií](?=\s+(?:o|a|os|as|uma?)\s)|vou(?=\s+\p{L}+r\b)|t[ií]tulo:|com (?:o )?(?:nome|t[ií]tulo)(?: de)?|(?:de|do|da|para|pra|que)(?=\s))\s+(?=\S)/iu;
const semGentileza = (s) => {
  const fim = GENTILEZA_NO_FIM.exec(s);
  if (!fim || (/\p{Ll}/u.test(s) && /(?:^|\s)(?:A|PF|OK)\s*[?!.,]*$/.test(s))) return s; // "reunião no bloco A", "declarar o imposto PF"
  const resto = s.slice(0, fim.index).trim();
  return resto && !RESTO_ABERTO.test(resto) ? resto : s;
};
const limparTitulo = (t) => {
  return maiuscula(semGentileza(tirarSobrasDoTitulo(String(t ?? '').replace(COMECO_DO_PEDIDO, '').replace(COMECO_DO_PEDIDO, '')).trim()).replace(/^[\s|]+|[\s|]+$/g, '')).slice(0, 300);
};

/**
 * Reconhece um pedido de escrita. null = não é. Pura (sem rede).
 * @returns {null | { tipo: 'agenda', itens: Array<{ titulo: string, inicio: Date, repete?: object, duracaoMin?: number }> } | { tipo: 'agenda-sem-horario', titulo?: string, aviso?: string } | { tipo: 'tarefa', titulo: string, prazo: string|null } | { tipo: 'concluir', titulo: string }}
 */
export function reconhecerPedido(dito, now = new Date(), fuso = FUSO_PADRAO) {
  const texto = padronizar(dito);
  const original = limparCabeca(texto);
  const head = normChars(original).trim();
  if (!head) return null;
  const corpo = (m) => original.slice(head.length - m[1].length).trim();
  let m;
  if ((m = RE.agenda.exec(head)) || (m = RE.evento.exec(head))) {
    const body = corpo(m);
    // a lista nas linhas de baixo ("coloca na agenda amanhã:" + "09:00 dentista" + "12:00 almoço") vale como o resto do pedido
    const linhas = String(texto ?? '').normalize('NFC').split(/\r?\n/).slice(1).map((l) => l.trim()).filter(Boolean).slice(0, 12);
    let r = null; let duracaoMin = null;
    for (const tentativa of linhas.length ? [`${body}\n${linhas.join('\n')}`, body] : [body]) {
      const faixa = separarFaixa(tentativa.trim());
      if (!faixa.texto) continue;
      r = parseReminderRequest(`lembrete: ${faixa.texto}`, now); duracaoMin = faixa.duracaoMin;
      const itens = r?.target ? null : r?.action === 'add' ? [{ ...r, duracaoMin: faixa.duracaoMin }] : r?.action === 'add-multiple' ? r.items : null;
      if (!itens || itens.some((i) => !(i.at instanceof Date))) continue;
      if (itens.length === 1 && !itens[0].repeat) { // só o dia, sem hora dita: não vira 9h calado, pergunta o horário
        const w = parseWhen(faixa.texto, now);
        if (w.ok && w.hasDay && !w.hasTime && limparTitulo(itens[0].text)) return { tipo: 'agenda-sem-horario', titulo: limparTitulo(itens[0].text), dia: w.at };
      }
      return { tipo: 'agenda', itens: itens.map(itemDaAgenda).filter((i) => i.titulo) };
    }
    if (r?.action === 'ask-day') return faltaODia(r.falta, r.text, { duracaoMin, maisDeUm: r.maisDeUm || r.varios });
    if (r?.action === 'ask-when') return { tipo: 'agenda-sem-horario', titulo: limparTitulo(r.text) }; // só falta dizer quando
    return { tipo: 'agenda-sem-horario', ...(r?.message ? { aviso: String(r.message) } : {}) }; // "esse horário já passou", duas datas diferentes...
  }
  if ((m = RE.tarefa.exec(head))) {
    const body = corpo(m);
    if (!body) return null;
    const w = parseWhen(body, now);
    if (w.ok && w.at instanceof Date && !w.repeat && limparTitulo(w.text)) return { tipo: 'tarefa', titulo: limparTitulo(w.text), prazo: chaveDoDia(w.at, fuso) };
    return { tipo: 'tarefa', titulo: limparTitulo(body), prazo: null };
  }
  if ((m = RE.concluir.exec(head))) {
    const titulo = limparTitulo(corpo(m).replace(/^["“']|["”']$/g, ''));
    return titulo ? { tipo: 'concluir', titulo } : null;
  }
  // A tarefa dita do jeito que a pessoa fala ("cria uma tarefa: pagar a luz", "coloca comprar pão nas minhas tarefas").
  const tarefa = lerPedidoDeTarefa(texto, now, fuso);
  if (tarefa) return tarefa;
  // O pedido dito de outro jeito ("adiciona dentista dia 15 às 14h no calendário"). O do anúncio colado ("adiciona esse evento no meu calendário") tem fluxo próprio.
  if (pedidoDeEventoColado(texto)) return null;
  const livre = lerPedidoDeAgenda(texto, now);
  if (livre?.itens) return { tipo: 'agenda', itens: livre.itens.map(itemDaAgenda).filter((i) => i.titulo) };
  if (livre?.faltaDia) return faltaODia(livre.faltaDia, livre.titulo, livre);
  if (livre?.semHorario) return { tipo: 'agenda-sem-horario', titulo: limparTitulo(livre.titulo), ...(livre.dia ? { dia: livre.dia } : {}) };
  return null;
}

/** "coloca na agenda dentista semana que vem às 10h": na DM a conversa resolve; sem ela, a pergunta sai daqui, e a resposta pode ser só o dia ("terça"). */
const faltaODia = (falta, texto, { duracaoMin = null, maisDeUm = false } = {}) => {
  const titulo = limparTitulo(texto ?? ''); const curta = Boolean(titulo) && !falta.repete && !maisDeUm; // o que se repete, não tem nome ou são dois precisa da frase inteira
  return { tipo: 'agenda-sem-horario', faltaDia: falta, ...(curta ? { tituloSemDia: titulo, ...(duracaoMin ? { duracaoMin } : {}) } : {}), aviso: `Ainda não coloquei na agenda: falta o dia. ${curta ? perguntaDoDia(falta) : `${falta.pergunta} Manda o pedido inteiro de novo com o dia, por exemplo “${falta.completo}”.`}` };
};
const itemDaAgenda = (i) => ({ titulo: limparTitulo(i.text), inicio: i.at, ...(i.repeat ? { repete: i.repeat } : {}), ...(i.duracaoMin ? { duracaoMin: i.duracaoMin } : {}), ...(i.palpite ? { palpite: true } : {}) });

/** A frase é um pedido de pôr algo na AGENDA (por qualquer dos caminhos)? Só leitura do texto. Quem usa: a Fase D, para não tomar o pedido como lembrete. */
export function ehPedidoDeAgenda(texto, now = new Date()) {
  const p = reconhecerPedido(texto, now);
  return p ? p.tipo === 'agenda' || p.tipo === 'agenda-sem-horario' : pedidoDeEventoColado(texto) !== null;
}

// ── Evento a partir do TEXTO COLADO de um anúncio ("adiciona esse evento no meu calendário" + o texto do post) ──
// A Yui não abre links (Instagram etc.): com o pedido sem texto, ela pede que o dono cole o anúncio e guarda a pendência por 10 min. Do texto tira título, data,
// horário de início e fim e local; o que faltar vira UMA pergunta; com tudo, segue o fluxo de sempre (proposta + autorização vinculada + "sim" + releitura).
export const TEXTO_COLE_O_ANUNCIO = 'Não consigo abrir o post; cole aqui o texto do anúncio (data, horário e local) que eu monto o evento.';
export const TEXTO_ESCRITA_NAO_LIBERADA = 'A escrita na agenda do Google ainda não está liberada (é preciso reconectar a conta pelo painel com permissão de escrita), então não consigo criar o evento agora.';
const JANELA_MS = 10 * 60_000;
const OBJETO = '(?:isso|isto|esse|essa|este|esta|aquele|aquela|o|um|mais um)';
const RE_PEDIDO_EVENTO = new RegExp(`^${POLITE}${VERBO_AGENDA_EVENTO}\\s+${OBJETO}\\s*(?:evento|compromisso|encontro|show|festa|feira|post|anuncio|programacao)?\\s*(?:(?:no|na|em|ao|para o|pra)\\s+)?(?:meu\\s+|minha\\s+|o\\s+|a\\s+)?(?:google\\s+)?(?:calendario|agenda)(?:\\s+do\\s+google)?\\b[\\s?!.,:;-]*(.*)$`);
const MESES = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6, julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
const RE_URL = /(?:https?:\/\/|www\.)\S+/gi;
const RE_EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u200d\ufe0f\u20e3]/gu;
const RE_DATA_NUM = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?!\d)/;
const RE_DATA_EXT = new RegExp(`\\b(\\d{1,2})\\s*(?:de\\s+)?(${Object.keys(MESES).join('|')})(?:\\s+de\\s+(\\d{4}))?\\b`);
const RE_FAIXA = /\b(\d{1,2})(?::(\d{2})|h(\d{2})?)\s*(?:as|a|ate|-|–|—)\s*(\d{1,2})(?::(\d{2})|h(\d{2})?)?(?![\d/])/;
const RE_HORA = /\b(\d{1,2})(?::(\d{2})|h(\d{2})?)(?![\d/])/;
const RE_HORA_AS = /\bas\s+(\d{1,2})(?![\d/:h])/;
const EVENTO_PALAVRAS = /\b(?:feira|show|festa|encontro|edicao|workshop|palestra|evento|live|torneio|campeonato|convencao|expo|festival|meetup|aula|curso|lancamento|casamento|formatura|bazar|exposicao|stand|noite|dia)\b/;
const LINHA_META = /^(?:data|hora|horario|local|onde|quando|endereco|ingresso|entrada|valor|preco|vagas|informacoes|mais info|garanta|siga|link|contato|duvidas|apoio|patrocinio|realizacao)\b/;
const LINHA_RUIDO = /^(?:pode|poderia|por favor|pf|yui|pega|pegue|ai|entao|obrigad|valeu|olha|segue|aqui|oi|ola|esse|essa|isso|vc|voce)\b/;

const semUrl = (t) => String(t ?? '').replace(RE_URL, ' ');
const tiraEnfeite = (t) => String(t ?? '').replace(RE_EMOJI, ' ').replace(/(?:^|\s)[#@][\p{L}\p{N}_.]+/gu, ' ').replace(/[*_~`]+/g, '').replace(/\s+/g, ' ').trim();
const dois = (n) => String(n).padStart(2, '0');

/** Acha a primeira data do texto. @returns {null | { ano, mes, dia, passada: boolean }} */
function acharData(n, now, fuso) {
  const hoje = partesNoFuso(now, fuso);
  const mn = RE_DATA_NUM.exec(n); const me = RE_DATA_EXT.exec(n);
  const numerica = Boolean(mn) && (!me || mn.index <= me.index);
  const m = numerica ? mn : me;
  if (!m) return null;
  const dia = Number(m[1]); const mes = numerica ? Number(m[2]) : MESES[m[2]];
  let ano = m[3] ? Number(m[3]) : hoje.ano; if (ano < 100) ano += 2000;
  if (mes < 1 || mes > 12 || dia < 1 || dia > diasNoMes(ano, mes)) return null;
  const antes = (a) => a < hoje.ano || (a === hoje.ano && (mes < hoje.mes || (mes === hoje.mes && dia < hoje.dia)));
  if (!m[3] && antes(ano)) ano += 1;
  return { ano, mes, dia, passada: Boolean(m[3]) && antes(ano) };
}

/** Acha o horário de início (e o de fim, se for uma faixa "14h às 19h"). @returns {null | { ini: { h, m }, fim: { h, m } | null }} */
function acharHora(n) {
  const hm = (h, mi) => ({ h: Number(h), m: mi ? Number(mi) : 0 });
  const valido = (x) => x.h >= 0 && x.h <= 23 && x.m >= 0 && x.m <= 59;
  const f = RE_FAIXA.exec(n); const s = RE_HORA.exec(n);
  if (f && (!s || f.index <= s.index)) {
    const ini = hm(f[1], f[2] ?? f[3]); const fim = hm(f[4], f[5] ?? f[6]);
    if (valido(ini) && valido(fim)) return { ini, fim };
  }
  if (s) { const ini = hm(s[1], s[2] ?? s[3]); if (valido(ini)) return { ini, fim: null }; }
  const a = RE_HORA_AS.exec(n);
  if (a) { const ini = hm(a[1]); if (valido(ini)) return { ini, fim: null }; }
  return null;
}

/**
 * Tira do texto colado: título, data, horário (início e fim) e local. Só leitura do texto (nunca abre link). Pura.
 * @returns {{ titulo: string|null, data: object|null, hora: object|null, local: string|null }}
 */
export function extrairEvento(texto, now = new Date(), fuso = FUSO_PADRAO) {
  const limpo = semUrl(texto).normalize('NFC');
  const linhas = limpo.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const n = normChars(limpo);
  const data = acharData(n, now, fuso);
  const hora = acharHora(n);
  let local = null;
  for (const l of linhas) {
    const ln = normChars(l);
    if (l.includes('📍')) { local = tiraEnfeite(l.slice(l.indexOf('📍') + 2)); if (local) break; }
    const m = /^[^\p{L}\p{N}]*(?:local|onde|endereco)\s*[:\-–]\s*(.+)$/u.exec(ln);
    if (m) { local = tiraEnfeite(l.slice(l.length - m[1].length)); if (local) break; }
  }
  const candidatas = [];
  linhas.forEach((l, i) => {
    if (/[📅⏰🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛🗓⌚📍]/u.test(l)) return;
    const t = tiraEnfeite(l);
    const tn = normChars(t).trim();
    if (!t || (t.match(/\p{L}/gu) ?? []).length < 3 || LINHA_META.test(tn) || LINHA_RUIDO.test(tn) || /\?\s*$/.test(t)) return;
    let titulo = t.replace(/^(?:evento|titulo|nome)\s*[:\-–]\s*/i, '');
    titulo = titulo.replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ').replace(/\b\d{1,2}(?::\d{2}|h\d{0,2})(?:\s*(?:às|as|a|-|–|—)\s*\d{1,2}(?::\d{2}|h\d{0,2})?)?/gi, ' ').replace(/\b(?:dia|às|as)\s*$/i, ' ');
    titulo = titulo.replace(/\s+/g, ' ').replace(/^[\s\-–—,:|·•.]+|[\s\-–—,:|·•.]+$/g, '').trim();
    if ((titulo.match(/\p{L}/gu) ?? []).length < 3) return;
    const pontos = (EVENTO_PALAVRAS.test(normChars(titulo)) ? 2 : 0) + (titulo.length <= 90 ? 1 : 0) - i * 0.01;
    candidatas.push({ titulo, pontos });
  });
  candidatas.sort((a, b) => b.pontos - a.pontos);
  return { titulo: candidatas[0] ? limparTitulo(candidatas[0].titulo) : null, data, hora, local: local ? local.slice(0, 300) : null };
}

/** Acha o pedido "adiciona esse evento no meu calendário" em qualquer linha. @returns {null | { conteudo: string }} (conteudo = o resto do texto, sem links) */
export function pedidoDeEventoColado(texto) {
  const linhas = String(texto ?? '').normalize('NFC').split(/\r?\n/);
  for (let i = 0; i < linhas.length; i++) {
    const original = linhas[i].replace(/^\s*@?yui[\s,:;!-]+/i, '').trim();
    const head = normChars(original).trim();
    const m = RE_PEDIDO_EVENTO.exec(head);
    if (!m) continue;
    const resto = original.slice(head.length - m[1].length).trim();
    const conteudo = [resto, ...linhas.filter((_, j) => j !== i)].join('\n').trim();
    return { conteudo: semUrl(conteudo).trim() };
  }
  return null;
}

/** "sábado, 28 de novembro de 2026 às 18:00" no fuso do dono. */
export function quandoNoFuso(instante, fuso) {
  const { day, time } = dataEHoraNoFuso(instante, fuso);
  return `${day} às ${time}`;
}
const duracaoTexto = (min) => (min % 60 === 0 ? `${min / 60} h` : `${min} min`);

const PERGUNTA_FIM = 'Até que horas vai o evento? (ex.: até 19h, ou 2 horas)';
const PERGUNTA_1H = 'Sem horário de término, posso marcar como evento de 1 hora? Responda **sim** para eu montar a proposta, ou diga até que horas vai (ex.: até 19h, ou 2 horas).';
const SEM_FIM_RE = /^(?:nao sei|nao sei nao|sei la|sem horario|sem horario de termino|nao tem horario|nao tem|nao informaram|nao informado|sem fim|sem previsao)[\s.!]*$/;
const HORA_FIM_RE = /^(?:(?:vai\s+)?ate\s+(?:as\s+)?|as\s+|termina\s+(?:as\s+)?)?(\d{1,2})(?::(\d{2})|h(\d{2})?)[\s.!]*$/;
const HORA_FIM_NUM_RE = /^(?:(?:vai\s+)?ate|as|termina(?:\s+as)?)\s+(\d{1,2})[\s.!]*$/;
const DUR_HORAS_RE = /^(?:dura\w*\s+)?(\d{1,2})\s*(?:horas?|hrs?)(?:\s*e\s*(?:(\d{1,2})\s*(?:min\w*)?|(meia)))?[\s.!]*$/;
const DUR_MEIA_RE = /^(?:dura\w*\s+)?(?:uma\s+)?hora\s+e\s+meia[\s.!]*$/;
const DUR_MIN_RE = /^(?:dura\w*\s+)?(\d{1,4})\s*(?:min\w*)[\s.!]*$/;

/**
 * Lê a resposta a "até que horas vai?": horário de término ("até 19h", "19:30", "às 19h") ou duração ("2 horas", "1h30", "90 minutos").
 * @returns {{ tipo: 'fim', fim: {h,m} } | { tipo: 'duracao', min: number } | { tipo: 'invalido' } | { tipo: 'nao-sei' } | null} null = não é resposta
 */
export function lerFimOuDuracao(norm, ini) {
  const t = String(norm ?? '').trim();
  if (SEM_FIM_RE.test(t)) return { tipo: 'nao-sei' };
  const dur = (min) => (min >= 1 && min < 1440 ? { tipo: 'duracao', min } : { tipo: 'invalido' });
  let m;
  if (DUR_MEIA_RE.test(t)) return dur(90);
  if ((m = DUR_HORAS_RE.exec(t))) return dur(Number(m[1]) * 60 + (m[3] ? 30 : m[2] ? Number(m[2]) : 0));
  if ((m = DUR_MIN_RE.exec(t))) return dur(Number(m[1]));
  const hora = (h, mi) => {
    const fim = { h: Number(h), m: mi ? Number(mi) : 0 };
    if (fim.h > 23 || fim.m > 59) return { tipo: 'invalido' };
    return fim.h * 60 + fim.m > ini.h * 60 + ini.m ? { tipo: 'fim', fim } : { tipo: 'invalido' };
  };
  if ((m = /^(\d{1,2})h(\d{2})[\s.!]*$/.exec(t)) && Number(m[1]) * 60 + Number(m[2]) <= ini.h * 60 + ini.m && Number(m[1]) < 12) return dur(Number(m[1]) * 60 + Number(m[2])); // "1h30" depois do início = duração
  if ((m = HORA_FIM_RE.exec(t))) return hora(m[1], m[2] ?? m[3]);
  if ((m = HORA_FIM_NUM_RE.exec(t))) return hora(m[1], null);
  return null;
}

// ── ALTERAR e CANCELAR evento, APAGAR tarefa (YUI_GOOGLE_ALTERAR=ativo, padrão off; só com YUI_GOOGLE_ESCRITA=ativo também) ──
// Reconhecido POR CÓDIGO (sem IA), só do dono. Achar o alvo: pelo título (sem caixa, acento nem etiqueta [..]; basta um pedaço), no dia dito ou nos próximos 30 dias
// (tarefa: pendentes da lista principal). Um só = proposta; vários = lista numerada ("responda o número"); nenhum = diz que não achou. Remarcar pede "sim";
// cancelar e apagar pedem "sim CÓDIGO". Série que se repete nunca é mexida. Depois de agir, a Yui relê no Google e só então diz "Feito".
const ALFABETO_DO_CODIGO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sem 0/O, 1/I/L (o mesmo do "sim CÓDIGO" do Desktop)
const novoCodigo = () => Array.from({ length: 4 }, () => ALFABETO_DO_CODIGO[randomInt(ALFABETO_DO_CODIGO.length)]).join('');
const SIM_CODIGO_RE = /^(?:sim|confirmo|confirma)[\s,:-]+([a-z0-9]{4})[\s.!]*$/;
const RE_TODOS = /^(?:(?:em |quero |pode ser |pinta )?(?:tod[oa]s(?: el[ea]s)?|tudo|amb[oa]s|(?:os|as) (?:dois|duas|tres|quatro|cinco|seis|sete|oito)))[\s.!]*$/;
const NUMERO_RE = /^(?:(?:o|a)\s+)?(?:(?:numero|n)\s*)?(\d{1,2})[\s.!]*$/;
const JANELA_BUSCA_DIAS = 30;
const MAX_NA_LISTA = 8;

const VERBO_MUDAR = '(?:muda|mude|mudar|altera|altere|alterar|remarca|remarque|remarcar|reagenda|reagende|reagendar|adia|adie|adiar|antecipa|antecipe|antecipar|move|mova|mover|transfere|transfira|transferir)';
const VERBO_MUDAR_EVENTO = '(?:muda|mude|mudar|altera|altere|alterar|remarca|remarque|remarcar|reagenda|reagende|reagendar|adia|adie|adiar|antecipa|antecipe|antecipar|move|mova|mover|transfere|transfira|transferir|passa|passe|passar)';
const VERBO_APAGAR = '(?:cancela|cancele|cancelar|apaga|apague|apagar|exclui|exclua|excluir|remove|remova|remover|deleta|delete|deletar|desmarca|desmarque|desmarcar|tira|tire|tirar)';
const RE_ALTERAR = {
  remarcar: new RegExp(`^${POLITE}${VERBO_MUDAR_EVENTO}\\s+(?:o\\s+|um\\s+)?(?:evento|compromisso)\\b[:,]?\\s*(.*)$`),
  remarcarLivre: new RegExp(`^${POLITE}(?:${VERBO_MUDAR}|(?:passa|passe|passar|joga|jogue|jogar)(?=\\s+(?:o|a|meu|minha)\\s))\\s+(?:o\\s+|a\\s+)?(.+)$`),
  cancelarLivre: new RegExp(`^${POLITE}(${VERBO_APAGAR})\\s+(?:(?:o|a|os|as|meu|minha|esse|essa|aquele|aquela)\\s+)?(.+)$`),
  cancelarEvento: new RegExp(`^${POLITE}${VERBO_APAGAR}\\s+(?:o\\s+|um\\s+)?(?:evento|compromisso)\\b[:,]?\\s*(.*)$`),
  apagarTarefa: new RegExp(`^${POLITE}${VERBO_APAGAR}\\s+(?:a\\s+|uma\\s+)?tarefa\\b[:,]?\\s*(.*)$`),
};
// o que parece "muda X para 15h" mas é de outro assunto
const OBJETO_DE_OUTRO_ASSUNTO = /^(?:(?:o|a|os|as)\s+)?(?:lembretes?|alarmes?|avisos?|despertador|timer|tarefas?|listas?|musicas?|volume|voz|idioma|modo|nome|apelido|persona|senha|canal|servidor|config\w*|chave|tema|foto|imagem|video|audio|arquivos?|pasta|texto|resposta|prompt|radio|som|brilho|data|hora|horario)\b/;
// "cancela X das 10h" sem a palavra "evento": o que é claramente de outro assunto (o resto só vira proposta se existir na agenda um evento com esse nome, nesse dia ou horário)
const CANCELAR_OUTRO_ASSUNTO = /^(?:downloads?|monitor\w*|objetivos?|acompanhamentos?|assinaturas?|pedidos?|envios?|mensagen?s?|posts?|postagen?s?|notificac\w*|lembrancas?|memorias?|notas?|contexto|historico|conversas?|chat|usuarios?|cargos?|bot|tudo|isso|isto|aquilo|todos?|todas?|d[aeo]s?|as)\b/;
// um segundo comando na mesma frase ("... e cancela a das 10h", "... e muda a reunião para 15h"): sem isto, "Cancela" viraria o nome de um evento
const SEGUNDO_COMANDO = /(?:[,;.]\s*|\be\s+)(?:(?:depois|tambem|ja|ai)\s+)*(?:cancela|cancele|desmarca|desmarque|apaga|apague|exclui|exclua|remove|remova|muda|mude|altera|altere|remarca|remarque|reagenda|reagende|adia|adie|antecipa|antecipe|tira|tire|pinta|pinte|(?:passa|passe)(?=\s+[oa]s?\s.*\b(?:para|pra)\b))\s+(?:[oa]s?|meu|minha|ess[ea]|aquel[ea])\b|(?:[,;.]\s*|\be\s+)(?:(?:depois|tambem|ja|ai)\s+)*(?:cancela|cancele|desmarca|desmarque|conclui|conclua|finaliza|(?:cria|crie|coloca|coloque|marca|marque|adiciona|adicione|bota|bote|poe|ponha|anota|anote)\s+(?:[a-z]+\s+){0,4}?(?:agenda|calendario|tarefas?|lembretes?|eventos?|compromissos?))\b|(?:[,;.]\s*|\be\s+)(?:me\s+)?(?:lembra|lembre|avisa|avise)\b|\bpode (?:apagar|cancelar|desmarcar|tirar|remover)\b/;
// "joga o treino de hoje mais pra noite, 19h", "coloca a aula às 18h no lugar do treino": tem verbo de criar, mas fala de um evento que já existe
const MUDANCA_DISFARCADA = /\bmais (?:cedo|tarde|(?:para|pra|pro) (?:[ao] )?(?:noite|tarde|frente|fim|final|cedo))\b|\b(?:no lugar|em vez|ao inves) d[aeo]s?\b/;
const CRIAR_DEPOIS = /(?:[,;.]\s*|\be\s+)(?:(?:depois|tambem|ja|ai)\s+)*(?:cria|crie|coloca|coloque|marca|marque|adiciona|adicione|agenda|agende|bota|bote|poe|ponha)\b/;
const DOIS_DESTINOS = /\b(?:para|pra)\b.*\be\b.*\b(?:para|pra)\b/;
const TAREFA_DE_OUTRO_ASSUNTO = /^(?:(?:agendada|automatica|recorrente|de fundo)\b|(?:no|do|na|da)\s+(?:windows|agendador|pc|computador|notebook|servidor|sistema|yui)\b|#?\d+\s*[.!?]*$)/;
const COMECO_RE = /\b(?:comecar|comecando|comeca|iniciar|iniciando|inicia|ficar|fique|ser|seja)\b/g;
const SEM_DESTINO = 'Para quando devo mudar? Diga o dia e/ou o horário (ex.: "muda o evento X para 15h" ou "remarca o evento X para sexta às 10h").';
// "... de amanhã", "... da sexta", "... dia 15", "... 15/12" no fim do título: o dia em que o evento está
const DIA_NO_FIM_RE = /\s+(?:(?:de|do|da|para|pra|no|na|em)\s+)?(hoje|amanha|depois de amanha|(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:\s*-?\s*feira)?(?:\s+(?:que vem|proxima|passada))?|dia\s+\d{1,2}(?:\s+de\s+[a-z]+)?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)[\s.!?]*$/;
// "... das 10h", "... às 14:30", "... das 7 da noite" no fim do título: a hora em que o evento começa
const HORA_NO_FIM_RE = /\s+(?:(?:d[ae]s?|as|a|pelas)\s+(\d{1,2})(?::(\d{2})|\s*h(\d{2})?|\s+horas?)|(?:das|as|pelas)\s+(\d{1,2}))(?:\s+da\s+(manha|tarde|noite))?[\s.!?]*$/;
const SOBRA_DO_TITULO = /\s+(?:(?:da|na|no|do|em)\s+(?:minha\s+)?(?:agenda|calendario)(?:\s+do\s+google)?|do\s+google)[\s.!?]*$/;

/** O dia ("amanhã", "sexta", "dia 15", "15/12") em AAAA-MM-DD no fuso do dono; { erro: 'passado' } se já passou; null se não for um dia. */
export function lerDia(fragmento, now, fuso) {
  const w = parseWhen(`${fragmento} as 23:59`, now, { fuso });
  if (!w.ok) return w.reason === 'passado' ? { erro: 'passado' } : null;
  return w.hasDay && !w.repeat ? { dia: chaveDoDia(w.at, fuso) } : null;
}

/** O destino do "para ...": só o horário ("15h"), o dia e o horário ("sexta às 10h") ou só o dia ("amanhã"). null = não é um destino. */
function lerDestino(tail, now, fuso) {
  const t = tail.replace(COMECO_RE, ' ').replace(/\s+/g, ' ').replace(/^[\s,.:;!?-]+|[\s,.:;!?-]+$/g, '');
  if (!t) return null;
  let w = parseWhen(t, now, { fuso });
  let semHora = false;
  if (!w.ok && w.reason === 'sem-horario' && /\bhoje\b/.test(t)) { w = parseWhen(`${t} as 23:59`, now, { fuso }); semHora = true; }
  if (!w.ok) return w.reason === 'passado' ? { erro: 'passado' } : null;
  if (w.repeat || !/^[\s,.;:!?-]*(?:e|o|a|as|pelas)?[\s,.;:!?-]*$/.test(normChars(w.text))) return null;
  const p = partesNoFuso(w.at, fuso);
  const dia = w.hasDay ? chaveDoDia(w.at, fuso) : null;
  const hora = w.hasTime && !semHora ? { h: p.hora, m: p.minuto } : null;
  return dia || hora ? { dia, hora } : null;
}

/** A hora no fim do título. @returns {null | { index: number, hora: { h: number, m: number } }} */
function lerHoraNoFim(n) {
  const m = HORA_NO_FIM_RE.exec(n);
  if (!m) return null;
  let h = Number(m[1] ?? m[4]);
  const min = Number(m[2] ?? m[3] ?? 0);
  if ((m[5] === 'tarde' || m[5] === 'noite') && h >= 1 && h < 12) h += 12;
  return h <= 23 && min <= 59 ? { index: m.index, hora: { h, m: min } } : null;
}

/** "Revisão da Yui de amanhã às 10h" -> { titulo: "Revisão da Yui", dia: "2026-11-29", hora: { h: 10, m: 0 }, tituloInteiro } (sem dia dito: dia null; sem hora: sem o campo). */
function separarTituloEDia(texto, now, fuso) {
  const o = String(texto ?? '').replace(/^["“'‘]+|["”'’]+$/g, '').trim();
  const n = normChars(o);
  const sobra = SOBRA_DO_TITULO.exec(n);
  const semSobra = sobra ? o.slice(0, sobra.index).trim() : o;
  const limpo = (t) => t.replace(/^(?:o|a|um|uma)\s+/i, '').replace(/[\s,;:.!?-]+$/, '').replace(/^["“'‘]+|["”'’]+$/g, '').trim().slice(0, 300);
  let corpo = semSobra; let dia = null; let hora = null;
  for (let i = 0; i < 3; i += 1) { // o dia e a hora vêm em qualquer ordem: "de amanhã às 10h", "das 10h de amanhã"
    const nc = normChars(corpo);
    const m = dia ? null : DIA_NO_FIM_RE.exec(nc);
    const d = m ? lerDia(m[1], now, fuso) : null;
    if (d?.erro) return { erro: d.erro };
    if (d?.dia && limpo(corpo.slice(0, m.index))) { dia = d.dia; corpo = corpo.slice(0, m.index); continue; }
    const f = hora ? null : lerHoraNoFim(nc);
    if (f && limpo(corpo.slice(0, f.index))) { hora = f.hora; corpo = corpo.slice(0, f.index); continue; }
    break;
  }
  return { titulo: limpo(corpo), dia, ...(hora ? { hora } : {}), ...(dia || hora ? { tituloInteiro: limpo(semSobra) } : {}) };
}
/** O que `separarTituloEDia` achou além do título, para o pedido. */
const alvoLido = (r) => ({ titulo: r.titulo, dia: r.dia, ...(r.hora ? { hora: r.hora } : {}), ...(r.tituloInteiro ? { tituloInteiro: r.tituloInteiro } : {}) });
/** "cancela o evento das 10h (de amanhã)", "pinta o de amanhã": sem nome, só com o dia ou a hora. @returns {null | { dia: string|null, hora?: object }} */
function semNomeDito(texto, now, fuso) {
  const r = separarTituloEDia(`x ${String(texto ?? '')}`, now, fuso);
  return !r.erro && r.titulo === 'x' && (r.hora || r.dia) ? { dia: r.dia, ...(r.hora ? { hora: r.hora } : {}) } : null;
}

/** "muda a cor da live de amanhã para vermelho", "pinta o evento X de verde". null = não é um pedido de cor. */
function reconhecerCor(original, now, fuso) {
  const p = lerPedidoDeCor(original);
  if (!p) return null;
  const { cor, certo, exato } = p;
  if (exato && RE_UM.test(normChars(p.alvo))) return null;
  const pedido = { tipo: 'cor', cor, livre: !certo };
  if (!p.alvo) return { ...pedido, titulo: '', dia: null, semAlvo: true };
  const semNome = certo || /^d[aeo]s? /.test(normChars(p.alvo)) ? semNomeDito(p.alvo, now, fuso) : null;
  if (semNome) return { ...pedido, titulo: '', semTitulo: true, ...semNome, dia: semNome.dia ?? chaveDoDia(now, fuso) }; // "o das 10h" é o de hoje: a série toda, não
  const r = separarTituloEDia(p.alvo, now, fuso);
  if (r.erro) return certo ? { tipo: 'aviso', texto: 'Essa data já passou; só mexo em eventos de hoje em diante.' } : null;
  if (!r.titulo) return null;
  const lido = alvoLido(r);
  // "pinta a live de amanhã de verde": com o dia dito, parte do nome basta; "marca dentista amanhã às 10h em vermelho" pode ser um evento novo
  const comDia = Boolean(lido.dia || lido.hora);
  const dePintar = /^\W*(?:\w+\W+){0,3}?(?:pint|color|deix|destac|troc|troq|mud|alter)/.test(normChars(original));
  return { ...pedido, ...lido, ...(p.comCor ? { comCor: p.comCor } : {}), ...(p.solto ? { solto: true } : {}), ...(exato && !(comDia && dePintar) ? { exato } : {}), ...(p.solto || (comDia && !dePintar) ? { soInteiro: true } : {}) };
}

/**
 * Reconhece "muda o evento X para 15h", "cancela o evento X (de amanhã)", "apaga a tarefa X". Pura (sem rede). null = não é.
 * @returns {null
 *   | { tipo: 'remarcar', titulo: string, dia: string|null, hora?: { h: number, m: number }, destino: { dia: string|null, hora: { h: number, m: number }|null }, semTitulo?: boolean, livre: boolean }
 *   | { tipo: 'cancelar-evento', titulo: string, dia: string|null, hora?: { h: number, m: number }, semTitulo?: boolean, livre?: boolean }
 *   | { tipo: 'cor', cor: object|null, titulo: string, dia: string|null, hora?: { h: number, m: number }, semTitulo?: boolean, semAlvo?: boolean, exato?: boolean, soInteiro?: boolean, solto?: boolean, comCor?: string, livre: boolean }
 *   | { tipo: 'apagar-tarefa', titulo: string }
 *   | { tipo: 'aviso', texto: string }}
 * `dia` e `hora`: onde o evento está HOJE na agenda. `livre`: dito sem a palavra "evento" (ou com dois pedidos juntos): sem achar o item, a conversa segue.
 */
export function reconhecerAlteracao(texto, now = new Date(), fuso = FUSO_PADRAO) {
  const original = limparCabeca(texto).replace(/[()]/g, ' ');
  const head = normChars(original).trim();
  if (!head) return null;
  const corpo = (m) => original.slice(head.length - m[1].length).trim();
  const cor = reconhecerCor(original, now, fuso);
  if (cor) return cor;
  let m;
  if ((m = RE_ALTERAR.apagarTarefa.exec(head))) {
    const titulo = corpo(m).replace(/^["“'‘]+|["”'’]+$/g, '').replace(/\s+(?:(?:da|das|na|nas|do|dos)\s+(?:minhas?\s+)?(?:lista\s+de\s+)?tarefas?|do\s+google|da\s+lista)[\s.!?]*$/i, '').replace(/[\s,;:.!?-]+$/, '').trim().slice(0, 300);
    if (!titulo || TAREFA_DE_OUTRO_ASSUNTO.test(normChars(titulo))) return null;
    return { tipo: 'apagar-tarefa', titulo };
  }
  if ((m = RE_ALTERAR.cancelarEvento.exec(head))) {
    const semNome = semNomeDito(corpo(m), now, fuso);
    if (semNome) return { tipo: 'cancelar-evento', titulo: '', semTitulo: true, ...semNome };
    const r = separarTituloEDia(corpo(m), now, fuso);
    if (r.erro) return { tipo: 'aviso', texto: 'Essa data já passou; só mexo em eventos de hoje em diante.' };
    if (r.titulo && (SEGUNDO_COMANDO.test(m[1]) || CRIAR_DEPOIS.test(m[1]))) return { tipo: 'cancelar-evento', ...alvoLido(r), livre: true };
    return r.titulo ? { tipo: 'cancelar-evento', ...alvoLido(r) } : { tipo: 'aviso', texto: 'Qual evento devo cancelar? Diga o título (ex.: "cancela o evento Revisão da Yui").' };
  }
  if ((m = RE_ALTERAR.cancelarLivre.exec(head))) {
    // "cancela a live das 10h", "desmarca a reunião": só com o dia ou a hora (ou "desmarca", que é sempre de agenda), e só vale se o evento existir
    const resto = original.slice(head.length - m[2].length).trim();
    const nr = normChars(resto);
    if (OBJETO_DE_OUTRO_ASSUNTO.test(nr) || CANCELAR_OUTRO_ASSUNTO.test(nr)) return null;
    const r = separarTituloEDia(resto, now, fuso);
    if (r.erro || !r.titulo || (r.titulo.match(/\p{L}/gu) ?? []).length < 2 || (!r.dia && !r.hora && !m[1].startsWith('desmar'))) return null;
    return { tipo: 'cancelar-evento', ...alvoLido(r), livre: true };
  }
  let livre = false;
  m = RE_ALTERAR.remarcar.exec(head);
  if (!m && (m = RE_ALTERAR.remarcarLivre.exec(head))) {
    // sem a palavra "evento": só com um horário dito ("... para começar às 15h") e se o assunto não for outra coisa
    const resto = normChars(corpo(m));
    if (OBJETO_DE_OUTRO_ASSUNTO.test(resto) || !/\bpara\b|\bpra\b/.test(resto) || !/\d\s*h\b|\d:\d\d|\bas\s+\d|\d\s*horas?\b/.test(resto)) return null;
    livre = true;
  }
  if (!m) return null;
  const rest = corpo(m);
  const nr = normChars(rest);
  const paras = [...nr.matchAll(/\b(?:para|pra|pro)\b/g)];
  for (const p of paras.reverse()) {
    const destino = lerDestino(nr.slice(p.index + p[0].length), now, fuso);
    if (!destino) continue;
    if (destino.erro) return { tipo: 'aviso', texto: 'Esse horário já passou; escolha um horário de agora em diante.' };
    const semNome = semNomeDito(rest.slice(0, p.index), now, fuso); // "muda o compromisso das 10h para as 15h"
    if (semNome) return { tipo: 'remarcar', titulo: '', semTitulo: true, ...semNome, destino, livre };
    const r = separarTituloEDia(rest.slice(0, p.index), now, fuso);
    if (r.erro) return { tipo: 'aviso', texto: 'Essa data já passou; só mexo em eventos de hoje em diante.' };
    if (!r.titulo) return livre ? null : { tipo: 'aviso', texto: 'Qual evento devo mudar? Diga o título (ex.: "muda o evento Revisão da Yui para 15h").' };
    return { tipo: 'remarcar', ...alvoLido(r), destino, livre: livre || DOIS_DESTINOS.test(nr) || SEGUNDO_COMANDO.test(nr) || CRIAR_DEPOIS.test(nr) };
  }
  return livre || SEGUNDO_COMANDO.test(nr) || CRIAR_DEPOIS.test(nr) ? null : { tipo: 'aviso', texto: SEM_DESTINO }; // "muda X para 19h e cancela Y": é com a conversa
}

/** A frase é um pedido de alterar/cancelar evento ou apagar tarefa? Só leitura do texto (a Fase D usa para não tomar o pedido). */
export function ehPedidoDeAlteracao(texto, now = new Date()) {
  const a = reconhecerAlteracao(texto, now);
  return a !== null && !(a.tipo === 'cancelar-evento' && a.livre) && !(a.tipo === 'cor' && (a.exato || a.semAlvo)); // "cancela X das 10h" e "pinta X de azul" só são da agenda se o evento existir, e isso só a leitura diz
}

/** Um pedido de criar que traz junto uma mudança ("coloca a live às 19h e cancela a das 10h"): quem separa as partes é a conversa, com as ferramentas. */
export const trazOutroComando = (texto, { tarefa = false } = {}) => { const n = normChars(limparCabeca(String(texto ?? '').replace(/\s*\n\s*/g, ' ; '))); return SEGUNDO_COMANDO.test(n) || (!tarefa && MUDANCA_DISFARCADA.test(n)); };

const FALHAS = Object.freeze({
  'sem-escopo-escrita': TEXTO_SEM_ESCOPO,
  'nao-verificado': 'o Google não confirmou na releitura, então não considero feito',
  'criado-nao-conferido': 'o Google aceitou criar, mas não consegui conferir; olhe na agenda antes de pedir de novo (se pedir de novo, não crio outro)',
  'escrita-desligada': 'a escrita no Google está desligada',
  rede: 'o Google não respondeu',
  cota: 'o Google limitou os pedidos agora',
  'nao-encontrado': 'não achei o item no Google',
  'precisa-autorizar': 'a autorização do Google precisa ser refeita pelo painel',
  recorrente: 'o evento se repete (é uma série) e eu não mexo em série; mude pelo Google Agenda',
  'dia-inteiro': 'o evento é de dia inteiro, sem horário para remarcar; mude pelo Google Agenda',
});
const textoDaFalha = (motivo) => FALHAS[motivo] ?? 'deu um erro ao falar com o Google';

// ── organizar a semana ──
const TEXTO_SEMANA_SO_PRIVADO = 'Isso eu só faço na conversa particular. Me chama na DM.';
const TEXTO_SEMANA_SEM_ESCOPO = 'A agenda do Google ainda não está liberada para eu escrever: é preciso reconectar a conta pelo painel.';
const TEXTO_SEMANA_CHEIA = 'Sua agenda tem compromissos demais nesse período para eu planejar com segurança. Peça um dia só, como “organiza minha quinta”.';
const TEXTO_SEMANA_INCERTA = 'Não sei se todos os horários foram marcados. Confira na agenda antes de pedir de novo.';
// a ligação do bot com o cérebro espera 30 s, e um item pode levar 20 s (criar e conferir, 10 s cada): depois deste tempo nenhum começa. O pedido novo não repete o que já está na agenda
const PRAZO_DO_LOTE_MS = 8_000;
const TEXTO_INCERTO = 'Não sei se isso ficou gravado no Google. Confira antes de pedir de novo.';
/** Por quanto tempo uma resposta daqui ainda é o assunto da conversa (o laço da DM usa para entender "isso", "e a outra?"). Só em RAM. */
const TROCA_VALE_MS = 10 * 60_000;

/**
 * Cria o assistente (um por processo; tudo injetável para teste).
 * @param {{ env?: object, agora?: () => number, fachada: { pedirAutorizacao: Function, conduzir: Function }, aprovacoes: object, autenticador?: object,
 *           contexto: (userId: string) => object, fetchImpl?: Function, hosts?: () => object }} deps
 */
export function criarAssistenteDeEscrita(deps) {
  const env = deps.env ?? process.env;
  const agora = deps.agora ?? Date.now;
  const pendentes = new Map(); // userId -> { itens: [{ ticketId, toolId, params, linha }], expiraEm }
  const esperando = new Map(); // userId -> { tipo: 'texto' | 'complemento', dados?, canal, expiraEm }: pendência do evento a partir do texto colado
  const escolhendo = new Map(); // userId -> { alt, candidatos, canal, expiraEm }: a lista numerada de "qual deles?" (alterar/cancelar/apagar)
  const gerarCodigo = deps.gerarCodigo ?? novoCodigo;
  /** Cancelar e apagar confirmam com "sim CÓDIGO"; com YUI_SEM_CODIGO, com um "sim" (a Yui acha o item pelo título, então ainda mostra qual é). */
  const comCodigo = (verbo) => (semCodigoLigado(env) ? {} : { codigo: gerarCodigo(), verbo });

  const sessao = (userId) => `google-escrita:${userId}`;
  const descartar = (userId) => { pendentes.delete(userId); try { deps.aprovacoes.cancelPending?.(sessao(userId)); } catch { /* */ } };

  function escoposDeEscrita() {
    if (!googleLigado(env) || !deps.autenticador) return null;
    let est = null;
    try { est = deps.autenticador.estado?.() ?? null; } catch { est = null; }
    if (!est || est.arquivo !== 'ok') return null;
    return est.escopos ?? null;
  }

  // O que o dono pediu aqui e o que a Yui respondeu (as respostas do código não entram no histórico da conversa): as 3 últimas por pessoa, só do mesmo canal.
  const trocasDe = new Map(); // userId -> [{ em, canal, fala, resposta, feito }]
  function anotarTroca(uid, canal, fala, r) {
    if (r?.handled !== true || typeof r.text !== 'string') return;
    trocasDe.set(uid, [...(trocasDe.get(uid) ?? []), { em: agora(), canal: String(canal), fala: String(fala ?? '').slice(0, 500), resposta: r.text.slice(0, 1500), feito: r.feito === true }].slice(-3));
    while (trocasDe.size > 20) trocasDe.delete(trocasDe.keys().next().value);
  }

  // O evento que acabou de ser criado ou mudado aqui: "pinta de verde", dito logo em seguida, é ele. Só vale para a PRÓXIMA mensagem, no mesmo canal.
  const ultimoDe = new Map(); // userId -> { evento, canal, em }
  let perguntouQual = null; // o id da proposta que ela mandou sozinha e sobre a qual acabou de perguntar "qual delas você já fez?"
  let ditasDaProposta = null; // { id, indices }: as que ele disse que já fez dessa proposta e ela não conseguiu concluir
  function anotarUltimo(uid, p, it, r) {
    if (p.itens.length !== 1 || !it.toolId.startsWith('google.agenda.') || it.toolId === 'google.agenda.cancelar') return;
    const { titulo, inicio, repete, cor } = it.params;
    ultimoDe.set(uid, { evento: it.evento ?? { id: r.id, titulo, inicio, fim: null, dia: null, recorrente: Boolean(repete), serie: r.id, cor: cor ?? null }, canal: p.canal, em: agora() });
    while (ultimoDe.size > 20) ultimoDe.delete(ultimoDe.keys().next().value);
  }

  /** Criar e concluir sem perguntar: com YUI_SEM_CODIGO e só na conversa particular (no servidor continua a proposta com "sim"). */
  const criaDireto = (privado) => privado === true && semCodigoLigado(env);
  /** Na DM do dono com o laço ligado (YUI_LACO_DM), a conversa tem as ferramentas de criar e mudar: é ela que resolve a frase que o código não leu por inteiro. */
  const conversaResolve = (conversa) => conversa === true && lacoDaDmLigado(env); // `conversa`: a DM comum; o /yui, o app e o servidor não têm as ferramentas

  const recusar = (userId, tickets, canal) => { for (const a of tickets) try { deps.aprovacoes.decide(a.ticketId, { approve: false, approverId: userId, approverRole: 'OWNER', approverOrigin: origemDoCanal(canal) }); } catch { /* */ } };

  /** Uma autorização vinculada por item (a fachada e a política decidem). O que estava pendente cai. */
  function abrirAutorizacoes(userId, itens, canal) {
    descartar(userId);
    escolhendo.delete(userId);
    const ctx = deps.contexto(userId);
    const abertos = [];
    for (const it of itens) {
      const r = deps.fachada.pedirAutorizacao(ctx, { toolId: it.toolId, params: it.params, resumo: it.linha.slice(0, 300), previa: it.linha, sessionId: sessao(userId) });
      if (!r.ok) { recusar(userId, abertos, canal); return { recusa: { handled: true, text: `Não posso fazer isso agora (${r.motivo}).` } }; }
      abertos.push({ ...it, ticketId: r.ticket.id, expiraEm: r.ticket.expiresAt });
    }
    return { abertos };
  }

  /** O pedido direto do dono já é a autorização: abre, aprova, executa pela fachada e relê no Google, tudo agora. A resposta diz tudo que ficou marcado. */
  async function fazerAgora(userId, itens, canal) {
    const { abertos, recusa } = abrirAutorizacoes(userId, itens, canal);
    if (recusa) return recusa;
    // um erro aqui não pode virar conversa comum, que não sabe o que foi gravado
    try { return await executarLote(userId, { itens: abertos, canal: String(canal ?? 'desconhecido'), direto: true }); } catch { return { handled: true, text: TEXTO_INCERTO }; }
  }

  /**
   * `codigo`: a confirmação exige "sim CÓDIGO" (cancelar e apagar); `verbo`: o que a pergunta diz ("cancelar", "apagar").
   * Organizar a semana: `rodape` entre a lista e a pergunta; `escolher` aceita "só 1 e 3"; `resumido` encurta a resposta do "sim".
   */
  function propor(userId, itens, cabecalho, canal, { codigo = null, verbo = null, rodape = '', escolher = false, resumido = false } = {}) {
    const { abertos, recusa } = abrirAutorizacoes(userId, itens, canal);
    if (recusa) return recusa;
    pendentes.set(userId, { itens: abertos, canal: String(canal ?? 'desconhecido'), expiraEm: Math.min(...abertos.map((a) => a.expiraEm)), ...(codigo ? { codigo, verbo, tentativas: 0 } : {}), ...(escolher ? { escolher } : {}), ...(resumido ? { resumido } : {}) });
    const lista = abertos.map((a, i) => (abertos.length > 1 ? `${i + 1}. ${a.linha}` : a.linha)).join('\n');
    let pergunta = abertos.length > 1 ? `Confirma os ${abertos.length}? Responda **sim** para fazer todos ou **não** para cancelar (vale por 10 minutos).` : 'Confirma? Responda **sim** para fazer ou **não** para cancelar (vale por 10 minutos).';
    if (escolher && abertos.length > 1) pergunta = `Confirma os ${abertos.length}? Responda **sim** para marcar todos, **${abertos.length > 2 ? 'só 1 e 3' : 'só a 1'}** para escolher, ou **não** para cancelar (vale por 10 minutos).`;
    if (codigo) pergunta = `Para ${verbo}, responda: sim ${codigo} (vale por 10 minutos, uma vez só; sem o código não vale). Para desistir, responda não.`;
    return { handled: true, text: `${cabecalho}\n${lista}\n${rodape ? `\n${rodape}\n` : ''}${pergunta}`, proposta: abertos.map((a) => ({ toolId: a.toolId, params: a.params })) };
  }

  async function confirmar(userId, p) {
    pendentes.delete(userId);
    if (!p.resumido) return executarLote(userId, p);
    // depois do "sim" o erro não pode virar conversa comum, que não sabe o que foi marcado
    try { return await executarLote(userId, p); } catch { return { handled: true, text: TEXTO_SEMANA_INCERTA }; }
  }

  /** Aprova e executa um item já autorizado, e relê no Google. { expirou: true } ou { out, r, ok }. */
  async function executarItem(userId, it, canal) {
    try {
      deps.aprovacoes.decide(it.ticketId, { approve: true, approverId: userId, approverRole: 'OWNER', approverOrigin: origemDoCanal(canal) });
    } catch { return { expirou: true, ok: false }; }
    const out = await deps.fachada.conduzir(deps.contexto(userId), { ponto: 'google.escrita', intencao: { id: it.toolId, fonte: 'rule' }, params: it.params, aprovacaoId: it.ticketId, idempotencyKey: `google-escrita:${it.ticketId}` }, { modo: 'ativo' });
    const r = out?.resultado;
    return { out, r, ok: Boolean(out?.executou && r?.ok === true && r.verificado === true) };
  }

  async function executarLote(userId, p) {
    const linhas = [];
    const marcados = []; // só no resumido
    let feitos = 0;
    const comeco = p.comeco ?? agora();
    for (const [i, it] of p.itens.entries()) {
      if ((p.resumido || p.direto) && agora() - comeco >= (deps.prazoDoLoteMs ?? PRAZO_DO_LOTE_MS)) {
        const faltam = p.itens.slice(i);
        recusar(userId, faltam, p.canal);
        const nomes = faltam.map((f) => f.nome ?? f.params.titulo).join(', ');
        linhas.push(p.direto ? `Não deu tempo de fazer: ${nomes}. Peça de novo só ${faltam.length > 1 ? 'esses' : 'esse'}.` : `Não deu tempo de marcar: ${nomes}. Peça de novo que eu continuo.`);
        break;
      }
      const { expirou, out, r, ok } = await executarItem(userId, it, p.canal);
      if (expirou) {
        linhas.push(`Não fiz "${it.params.titulo}": a confirmação expirou ou já foi usada. Peça de novo.`);
        continue;
      }
      if (ok) {
        feitos += 1;
        anotarUltimo(userId, p, it, r);
        if (p.resumido) marcados.push(`- ${it.curto}`);
        else linhas.push(`Feito: ${(p.direto && it.feitoDireto) || it.feito}${r.link ? ` — ${r.link}` : ''}`);
      }
      else if (r?.motivo === 'criado-nao-conferido') linhas.push(`Criei, mas não consegui conferir: ${it.feito.replace(/^criei /, '')}. Olhe na agenda; se pedir de novo, não crio outro.`);
      else linhas.push(`Não ${it.naoFeito}: ${r?.motivo ? textoDaFalha(r.motivo) : out?.autorizacao && out.autorizacao !== 'consumida' ? out.autorizacao : 'a execução foi recusada'}.`);
    }
    if (marcados.length) linhas.unshift(`Pronto, marquei ${marcados.length} na sua agenda:`, ...marcados);
    return { handled: true, text: linhas.join('\n'), ...(feitos ? { feito: true, feitos } : {}) };
  }

  /** Junta o que foi lido; o que faltar vira UMA pergunta; com tudo, abre a proposta de sempre (autorização vinculada). */
  function completarEvento(uid, dados, canal, fuso, agoraD) {
    const faltas = [];
    if (!dados.titulo) faltas.push('o título');
    if (!dados.data || dados.data.passada) faltas.push('o dia');
    if (!dados.hora) faltas.push('o horário de início');
    if (faltas.length) {
      esperando.set(uid, { tipo: 'complemento', dados, canal: String(canal), expiraEm: agora() + JANELA_MS });
      const lido = [dados.titulo ? `"${dados.titulo}"` : null, dados.data && !dados.data.passada ? `${dois(dados.data.dia)}/${dois(dados.data.mes)}/${dados.data.ano}` : null].filter(Boolean).join(', ');
      const aviso = dados.data?.passada ? `A data que li (${dois(dados.data.dia)}/${dois(dados.data.mes)}/${dados.data.ano}) já passou. ` : '';
      return { handled: true, text: `${aviso}${lido ? `Li ${lido}. ` : ''}Falta ${faltas.length > 1 ? `${faltas.slice(0, -1).join(', ')} e ${faltas.at(-1)}` : faltas[0]}: pode me dizer?`, pergunta: true };
    }
    esperando.delete(uid);
    const { ini } = dados.hora;
    let fim = dados.hora.fim;
    const dur = fim ? (((fim.h * 60 + fim.m) - (ini.h * 60 + ini.m)) + 1440) % 1440 : 0;
    if (dur <= 0 && !dados.padrao1h) {
      // sem horário de término (ou faixa sem sentido): não invento; pergunto
      esperando.set(uid, { tipo: 'fim', dados: { ...dados, hora: { ini, fim: null } }, canal: String(canal), expiraEm: agora() + JANELA_MS });
      const lido = [`"${dados.titulo}"`, `${dois(dados.data.dia)}/${dois(dados.data.mes)}/${dados.data.ano}`, `início às ${dois(ini.h)}:${dois(ini.m)}`].join(', ');
      return { handled: true, text: `Li ${lido}. ${PERGUNTA_FIM}`, pergunta: true };
    }
    const inicio = instanteNoFuso(dados.data.ano, dados.data.mes, dados.data.dia, ini.h, ini.m, fuso);
    const duracaoMin = dur > 0 ? dur : DURACAO_PADRAO_MIN;
    const fimInstante = new Date(inicio.getTime() + duracaoMin * 60_000);
    const quando = quandoNoFuso(inicio, fuso);
    const mesmoDia = chaveDoDia(inicio, fuso) === chaveDoDia(fimInstante, fuso);
    const faixa = fim ? `${quando}–${mesmoDia ? dataEHoraNoFuso(fimInstante, fuso).time : quandoNoFuso(fimInstante, fuso)}` : quando;
    const params = { titulo: dados.titulo, inicio: inicio.toISOString(), duracaoMin, agenda: AGENDA_PADRAO, fuso, ...(dados.local ? { local: dados.local } : {}) };
    const item = {
      toolId: 'google.agenda.criar', params,
      linha: `**${dados.titulo}** — ${faixa} (${rotuloDoFuso(fuso)}), ${dados.local ? `local: ${dados.local}, ` : ''}${fim ? '' : `duração ${duracaoTexto(duracaoMin)} (sem horário de término: marquei como evento de 1 hora, como você aceitou), `}agenda principal`,
      feito: `criei "${dados.titulo}" na agenda (${quando})`, naoFeito: `criei "${dados.titulo}"`,
    };
    return propor(uid, [item], 'Vou criar este evento na sua agenda do Google:', canal);
  }

  /** "marca dentista amanhã às 10h": verbo de comando + assunto que não é só data/hora = pedido novo, não a resposta ao "qual dia e horário?". */
  function ehPedidoNovo(norm) {
    const m = /^(?:yui[\s,:;!-]+)?(?:por favor[\s,]+)?(?:cria|crie|marca|marque|agenda|agende|adiciona|adicione|coloca|coloque|bota|bote|poe|ponha|anota|anote|lembra|lembre|me lembra|me avisa|manda|mande|abre|abra|apaga|apague|cancela|cancele|mostra|mostre|toca|toque|pesquisa|busca|procura|baixa|baixe|faz|faca|diz|fala)\b(.*)$/.exec(norm);
    if (!m) return false;
    const sobra = m[1].replace(/\b(?:dia|de|do|da|pra|para|as|a|o|hoje|amanha|depois|semana|proxima|proximo|que|vem|mes|ano|hora|horas|h|min|minutos|manha|tarde|noite|segunda|terca|quarta|quinta|sexta|sabado|domingo|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|na|no|em|um|uma|e)\b|\d+(?:h\d*|:\d+)?|[:/.,;!?-]+/g, ' ');
    return /[a-z]{3,}/.test(sobra);
  }

  /** Os eventos do pedido (um ticket por evento): criados na hora no pedido direto (`criaDireto`), ou a proposta que espera o "sim". */
  function proporEventos(uid, lista, canal, fuso, direto, now) {
    esperando.delete(uid);
    const itens = lista.map((i) => {
      const regra = i.repete ? regraDeRepeticao(i.repete, fuso) : null;
      const duracaoMin = i.duracaoMin ?? DURACAO_PADRAO_MIN;
      const params = { titulo: i.titulo, inicio: i.inicio.toISOString(), duracaoMin, agenda: AGENDA_PADRAO, fuso, ...(regra ? { repete: regra } : {}), ...(i.cor ? { cor: i.cor.id } : {}) };
      const cor = i.cor ? `, cor ${nomeDaCor(i.cor)}` : '';
      const quando = regra ? `${describeRepeat(i.repete)}, a partir de ${quandoNoFuso(i.inicio, fuso)}` : quandoNoFuso(i.inicio, fuso);
      return {
        toolId: 'google.agenda.criar', params,
        linha: `**${i.titulo}** — ${quando} (${rotuloDoFuso(fuso)}), duração ${duracaoTexto(duracaoMin)}${cor}, agenda principal`,
        feito: `criei "${i.titulo}" na agenda (${quando}${cor})`, naoFeito: `criei "${i.titulo}"`,
        feitoDireto: `criei "${i.titulo}" na agenda: ${quando}, duração ${duracaoTexto(duracaoMin)}${cor}`,
      };
    });
    if (direto) return criarSemRepetir(uid, itens, lista, canal, fuso, now);
    return propor(uid, itens, itens.length > 1 ? `Vou criar ${itens.length} eventos na sua agenda do Google:` : 'Vou criar este evento na sua agenda do Google:', canal);
  }

  /** Cria na hora, menos o que já está lá com o mesmo nome, no mesmo dia e horário (pedir de novo não vira um segundo evento). */
  async function criarSemRepetir(uid, itens, lista, canal, fuso, now) {
    const igual = (s) => normChars(s).replace(/\s+/g, ' ').trim();
    const jaTem = await Promise.all(lista.map(async (i) => {
      if (i.repete) return null;
      const eventos = await eventosDoNomeNoDia(i.titulo, chaveDoDia(i.inicio, fuso), now).catch(() => []);
      return eventos.find((e) => e.hora === dataEHoraNoFuso(i.inicio, fuso).time && igual(e.titulo) === igual(i.titulo))?.evento ?? null;
    }));
    const repetidos = lista.filter((_, n) => jaTem[n]).map((i) => `"${i.titulo}" já está na sua agenda (${quandoNoFuso(i.inicio, fuso)}). Não criei outro.`);
    if (repetidos.length === itens.length) {
      const [cor] = lista.map((i) => i.cor);
      if (!cor || !alterarLigado(env)) return { handled: true, text: `${repetidos.join('\n')}${cor ? ' A cor dele ficou como estava.' : ''}` };
      const r = await colorir(uid, { tipo: 'cor', cor, dia: chaveDoDia(lista[0].inicio, fuso) }, jaTem, canal, fuso, now, true); // o evento é o que ele descreveu: só falta a cor
      return { ...r, text: `${repetidos.join('\n')}\n${r.text}` };
    }
    const r = await fazerAgora(uid, itens.filter((_, n) => !jaTem[n]), canal);
    return repetidos.length ? { ...r, text: [r.text, ...repetidos.map((t) => (lista[0].cor ? `${t} A cor dele ficou como estava.` : t))].join('\n') } : r;
  }

  /** Pedido de evento com o texto do anúncio (na mesma mensagem ou na seguinte) e as respostas às perguntas do que faltou. null = não é com este fluxo. */
  function tratarEventoColado(uid, text, canal, fuso, agoraD, norm, privado, conversa) {
    const esp = esperando.get(uid);
    const vivo = esp && agora() < esp.expiraEm && esp.canal === String(canal);
    if (esp && !vivo) esperando.delete(uid);
    const pedido = pedidoDeEventoColado(text);
    if (pedido) {
      if (!temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return { handled: true, text: TEXTO_ESCRITA_NAO_LIBERADA };
      const lido = extrairEvento(pedido.conteudo, agoraD, fuso);
      if (!lido.data && !lido.hora && !lido.titulo) {
        esperando.set(uid, { tipo: 'texto', canal: String(canal), expiraEm: agora() + JANELA_MS });
        return { handled: true, text: TEXTO_COLE_O_ANUNCIO, pergunta: true };
      }
      return completarEvento(uid, lido, canal, fuso, agoraD);
    }
    if (!vivo) return null;
    esperando.delete(uid);
    if (NAO_RE.test(norm)) return { handled: true, text: 'Tudo bem, não mexi no Google.' };
    if (esp.tipo === 'fim' || esp.tipo === 'fim-1h') {
      const { ini } = esp.dados.hora;
      const r = lerFimOuDuracao(norm, ini);
      const reperguntar = (msg) => { esperando.set(uid, { ...esp, expiraEm: agora() + JANELA_MS }); return { handled: true, text: msg, pergunta: true }; };
      if (!r) {
        if (esp.tipo === 'fim-1h' && SIM_RE.test(norm)) return completarEvento(uid, { ...esp.dados, padrao1h: true }, canal, fuso, agoraD);
        return null; // não era resposta: segue a conversa normal
      }
      if (r.tipo === 'nao-sei') { esperando.set(uid, { ...esp, tipo: 'fim-1h', expiraEm: agora() + JANELA_MS }); return { handled: true, text: PERGUNTA_1H, pergunta: true }; }
      if (r.tipo === 'invalido') return reperguntar(`Não consegui usar esse horário (o término tem de ser depois do início, ${dois(ini.h)}:${dois(ini.m)}). ${PERGUNTA_FIM}`);
      const fim = r.tipo === 'fim' ? r.fim : { h: Math.floor(((ini.h * 60 + ini.m + r.min) % 1440) / 60), m: (ini.h * 60 + ini.m + r.min) % 60 };
      return completarEvento(uid, { ...esp.dados, hora: { ini, fim } }, canal, fuso, agoraD);
    }
    if (esp.tipo === 'quando') { // a resposta ao "qual é o dia e o horário?"
      if (ehPedidoNovo(norm)) return null; // outro comando com outro assunto: a pergunta cai e o pedido segue
      const resposta = String(text).trim();
      const dito = esp.falta ? lerDiaQueFaltava(resposta, esp.falta, agoraD) : null; // "terça", depois de "em que dia da semana que vem?"
      if (dito?.falta) { esperando.set(uid, { ...esp, falta: dito.falta }); return { handled: true, text: dito.text, pergunta: true }; }
      if (esp.falta && !dito) return null; // outro assunto: nunca lida solta, que daria a terça desta semana
      if (dito) return proporEventos(uid, [{ titulo: esp.titulo, inicio: dito.at, ...(esp.duracaoMin ? { duracaoMin: esp.duracaoMin } : {}), ...(esp.cor ? { cor: esp.cor } : {}) }], canal, fuso, criaDireto(privado), agoraD);
      let w = resposta.length <= 80 ? parseWhen(resposta, agoraD) : null;
      if (esp.dia && resposta.length <= 80 && !w?.hasDay) { // o dia já foi dito no pedido ("reunião dia 12"): a resposta "às 14h" é a hora daquele dia
        const dmy = esp.dia.split('-').reverse().join('/');
        w = [`${dmy} às ${resposta.replace(/^(?:às|as|ás)\s+/i, '')}`, `${dmy} ${resposta}`].map((t) => parseWhen(t, agoraD)).find((x) => x?.ok && x.hasTime && !x.text) ?? null;
      }
      if (!(w?.ok && w.at instanceof Date)) return null;
      // "sexta às 15h não dá", "daqui 5 minutos eu te falo": cita uma hora, mas não é (só) a resposta
      const itens = [{ titulo: esp.titulo, inicio: w.at, ...(w.repeat ? { repete: w.repeat } : {}), ...(esp.cor ? { cor: esp.cor } : {}) }];
      const so = soQuando(w.text) && !resposta.includes('?');
      if (so && w.hasDay && !w.hasTime && !w.repeat) { // "sexta": falta a hora, que não vira 9h calada
        esperando.set(uid, { ...esp, dia: chaveDoDia(w.at, fuso), expiraEm: agora() + JANELA_MS });
        return { handled: true, text: `Que horas é "${esp.titulo}", dia ${chaveDoDia(w.at, fuso).split('-').reverse().join('/')}?`, pergunta: true };
      }
      const duvida = so ? leituraDuvidosa({ texto: resposta, itens, agora: agoraD, fuso, resposta: true, diaSabido: Boolean(esp.dia) }) : 'conversa';
      const limpa = duvida === null;
      if (duvida === 'conversa' && conversaResolve(conversa)) return { handled: false, paraConversa: true };
      return proporEventos(uid, itens, canal, fuso, limpa && criaDireto(privado), agoraD);
    }
    const lido = extrairEvento(text, agoraD, fuso);
    if (esp.tipo === 'texto') {
      if (!lido.data && !lido.hora) return null; // não era o anúncio: segue a conversa
      return completarEvento(uid, lido, canal, fuso, agoraD);
    }
    // resposta ao que faltava: junta com o que já se tinha
    const d = esp.dados;
    let titulo = d.titulo;
    if (!titulo) titulo = lido.titulo ?? (!lido.data && !lido.hora && String(text).trim().length <= 120 ? limparTitulo(tiraEnfeite(semUrl(text))) : null);
    const novo = { titulo: titulo || null, data: lido.data ?? (d.data && !d.data.passada ? d.data : null), hora: lido.hora ?? d.hora, local: d.local ?? lido.local };
    if (novo.titulo === d.titulo && novo.data === d.data && novo.hora === d.hora && !lido.data && !lido.hora) return null; // nada novo: não era resposta
    return completarEvento(uid, novo, canal, fuso, agoraD);
  }

  // ── alterar e cancelar evento, apagar tarefa ──
  const dmy = (aaaammdd) => String(aaaammdd).split('-').reverse().join('/');
  /** "sábado, 28 de novembro de 2026 às 14:00–16:00" (o fim só com a hora, se for no mesmo dia). */
  function faixaTxt(inicio, fim, fuso) {
    const quando = quandoNoFuso(inicio, fuso);
    if (!fim) return quando;
    return `${quando}–${chaveDoDia(inicio, fuso) === chaveDoDia(fim, fuso) ? dataEHoraNoFuso(fim, fuso).time : quandoNoFuso(fim, fuso)}`;
  }
  /** O início e o fim do dia (AAAA-MM-DD) no fuso do dono, ou de agora a 30 dias. */
  function janelaDeBusca(dia, now, fuso) {
    if (dia) {
      const [a, m, d] = dia.split('-').map(Number);
      const prox = somarDias({ ano: a, mes: m, dia: d }, 1);
      return [instanteNoFuso(a, m, d, 0, 0, fuso), instanteNoFuso(prox.ano, prox.mes, prox.dia, 0, 0, fuso)];
    }
    return [now, new Date(now.getTime() + JANELA_BUSCA_DIAS * 86_400_000)];
  }

  const horaTxt = (h) => `${dois(h.h)}:${dois(h.m)}`;
  const comecaAs = (e, hora, fuso) => { if (!e.inicio) return false; const p = partesNoFuso(new Date(e.inicio), fuso); return p.hora === hora.h && p.minuto === hora.m; };
  const quandoDoCandidato = (alt, c, fuso) => (alt.tipo === 'apagar-tarefa' ? (c.vence ? `prazo ${dmy(c.vence)}` : 'sem prazo') : `${c.inicio ? quandoNoFuso(new Date(c.inicio), fuso) : `dia inteiro, ${dmy(c.dia)}`}${c.recorrente ? ' (repete)' : ''}`);

  /**
   * Acha o evento (pelo título, no dia e na hora ditos) ou a tarefa pendente. Só leitura.
   * `outraHora`: os que têm o nome mas começam em outro horário (só quando nenhum começa no horário dito).
   * @returns {Promise<{ falha: string } | { candidatos: object[], outraHora: object[], naoAchei: string }>}
   */
  async function acharAlvo(alt, fuso, now) {
    if (alt.tipo === 'apagar-tarefa') {
      const r = await procurarTarefas({ autenticador: deps.autenticador, titulo: alt.titulo, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
      return r.ok ? { candidatos: r.tarefas, outraHora: [], naoAchei: `Não achei tarefa pendente com "${alt.titulo}" no Google.` } : { falha: r.motivo };
    }
    const hoje = chaveDoDia(now, fuso);
    const tentativas = [{ titulo: alt.titulo, dia: alt.dia ?? (alt.semTitulo ? hoje : null), hora: alt.hora ?? null }]; // só o horário ("cancela o evento das 10h") = hoje
    if (alt.tituloInteiro) tentativas.push({ titulo: alt.tituloInteiro, dia: null, hora: null }); // "Aula de sexta" pode ser o título inteiro
    const [pedida] = tentativas; // a leitura do pedido (com o dia dito) é a que a resposta "não achei" cita
    let candidatos = []; let outraHora = [];
    for (const t of tentativas) {
      const [de, ate] = janelaDeBusca(t.dia, now, fuso);
      const r = await procurarEventos({ autenticador: deps.autenticador, titulo: t.titulo, qualquer: alt.semTitulo === true, comSerie: alt.tipo === 'cor' && !alt.dia && alt.serie === undefined, de, ate, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
      if (!r.ok) return { falha: r.motivo };
      candidatos = t.hora ? r.eventos.filter((e) => comecaAs(e, t.hora, fuso)) : r.eventos;
      if (candidatos.length) break;
      if (t === pedida && !alt.semTitulo) outraHora = r.eventos;
    }
    const onde = pedida.dia ? `no dia ${dmy(pedida.dia)}` : `nos próximos ${JANELA_BUSCA_DIAS} dias`;
    return { candidatos, outraHora: candidatos.length ? [] : outraHora, naoAchei: `Não achei evento${pedida.titulo ? ` com "${pedida.titulo}"` : ''}${pedida.hora ? ` às ${horaTxt(pedida.hora)}` : ''} ${onde} na sua agenda do Google.` };
  }

  /** Acha o alvo e, com UM só, abre a proposta; com vários, a lista numerada; com nenhum, diz que não achou. null = deixa a conversa seguir (pedido "livre" sem alvo). */
  async function tratarAlteracao(uid, alt, canal, fuso, now, { direto = false, ultimo = null } = {}) {
    if (alt.tipo === 'aviso') return { handled: true, text: alt.texto };
    if (alt.semAlvo) return ultimo ? colorir(uid, alt, [ultimo], canal, fuso, now, direto) : null; // "pinta de verde" sem um evento logo antes: é com a conversa
    const precisa = alt.tipo === 'apagar-tarefa' ? 'tarefas' : 'agenda';
    if (!temEscopoDeEscrita(escoposDeEscrita(), precisa)) return alt.livre ? null : { handled: true, text: TEXTO_SEM_ESCOPO };
    descartar(uid); esperando.delete(uid); escolhendo.delete(uid); // pedido novo: o anterior cai
    const alvo = await acharAlvo(alt, fuso, now);
    if (alvo.falha) return alt.livre ? null : { handled: true, text: `Não consegui ler ${precisa === 'tarefas' ? 'as tarefas' : 'a agenda'} do Google: ${textoDaFalha(alvo.falha)}.` };
    const { naoAchei } = alvo;
    // com o horário dito e nenhum evento nele, os de mesmo nome em outro horário viram a lista (nunca se escolhe um deles sozinho)
    let candidatos = alvo.candidatos.length || alt.livre ? alvo.candidatos : alvo.outraHora;
    const deCor = alt.tipo === 'cor';
    const mesmoNome = (c) => [alt.titulo, alt.tituloInteiro].some((t) => t && semEtiquetas(c.titulo) === semEtiquetas(t));
    if (deCor && alt.comCor) {
      // "muda a cor da reunião Projeto Azul": existe um evento com esse nome, então o azul é do nome e a cor ainda não foi dita
      const inteiro = semEtiquetas(alt.comCor);
      const doNome = candidatos.filter((c) => (alt.exato ? semEtiquetas(c.titulo) === inteiro : semEtiquetas(c.titulo).includes(inteiro)));
      if (doNome.length) { if (alt.exato) return null; alt = { ...alt, cor: null, titulo: alt.comCor }; candidatos = doNome; }
    }
    if (alt.exato) {
      // "pinta o dentista de azul" pode não ser da agenda: o evento com esse nome muda; o que só tem a palavra no nome ("Consulta no dentista") aparece antes; sem nenhum, é conversa
      const palavras = (s) => ` ${semEtiquetas(s).replace(/[^a-z0-9]+/g, ' ').trim()} `;
      const inteiros = candidatos.filter(mesmoNome);
      candidatos = inteiros.length || alt.soInteiro ? inteiros : candidatos.filter((c) => palavras(c.titulo).includes(palavras(alt.titulo)));
      if (candidatos.length > MAX_NA_LISTA) return null;
    }
    if (!candidatos.length) return alt.livre ? null : { handled: true, text: naoAchei };
    if (alvo.candidatos.length && candidatos.length === 1) return deCor ? colorir(uid, alt, candidatos, canal, fuso, now, direto && !alt.solto && (!alt.livre || Boolean(alt.dia || alt.hora) || mesmoNome(candidatos[0]))) : proporAlteracao(uid, alt, candidatos[0], canal, fuso, now);
    const oQue = alt.tipo === 'apagar-tarefa' ? 'tarefas pendentes' : 'eventos';
    const comNome = alt.titulo ? ` com "${alt.titulo}"` : `${alt.hora ? ` às ${horaTxt(alt.hora)}` : ''}${alt.dia ? ` no dia ${dmy(alt.dia)}` : ''}`;
    if (candidatos.length > MAX_NA_LISTA) return { handled: true, text: `Achei ${candidatos.length} ${oQue}${comNome}; diga mais do nome${alt.tipo === 'apagar-tarefa' ? '' : ' ou o dia'} para eu achar só um.` };
    escolhendo.set(uid, { alt, candidatos, canal: String(canal), expiraEm: agora() + JANELA_MS });
    const linhas = candidatos.map((c, i) => `${i + 1}. **${c.titulo}** — ${quandoDoCandidato(alt, c, fuso)}`);
    const abre = alvo.candidatos.length ? `Achei ${candidatos.length} ${oQue}${comNome}. Qual ${alt.tipo === 'apagar-tarefa' ? 'delas' : 'deles'}?` : `${naoAchei} Com esse nome achei em outro horário. É ${candidatos.length > 1 ? 'algum destes' : 'este'}?`;
    return { handled: true, text: `${abre} Responda o número${deCor && candidatos.length > 1 ? ', **todos**' : ''} (ou não para desistir):\n${linhas.join('\n')}`, pergunta: true };
  }

  /** A proposta de UMA mudança, com o alvo já escolhido. */
  function proporAlteracao(uid, alt, c, canal, fuso, now) {
    const r = itemDaMudanca(alt, c, fuso, now);
    return r.erro ? { handled: true, text: r.erro } : proporMudancas(uid, [r], canal);
  }

  /**
   * Muda a cor dos eventos escolhidos. `direto`: na hora, sem o "sim" (a frase foi exata, a cor se desfaz com outra frase e nada mais do evento muda).
   * Sem a cor dita (ou com uma que o Google não tem), pergunta qual.
   */
  async function colorir(uid, alt, candidatos, canal, fuso, now, direto) {
    if (!alt.cor?.id) {
      esperando.set(uid, { tipo: 'cor', alt, candidatos, canal: String(canal), expiraEm: agora() + JANELA_MS });
      const onde = candidatos.length > 1 ? `nos ${candidatos.length} eventos` : `em "${candidatos[0].titulo}"`;
      return { handled: true, text: `${alt.cor?.naoTem ? `O Google Agenda não tem a cor ${alt.cor.naoTem}. ` : ''}Que cor coloco ${onde}? Tem ${LISTA_DE_CORES}.`, pergunta: true };
    }
    const lidas = candidatos.map((c) => itemDaMudanca(alt, c, fuso, now));
    const mudancas = lidas.filter((r) => !r.erro);
    const avisos = lidas.filter((r) => r.erro).map((r) => r.erro);
    if (!mudancas.length) return { handled: true, text: avisos.join('\n') };
    esperando.delete(uid);
    const r = direto ? await fazerAgora(uid, mudancas.map((m) => m.item), canal) : proporMudancas(uid, mudancas, canal);
    return avisos.length ? { ...r, text: `${avisos.join('\n')}\n${r.text}` } : r;
  }

  /** Abre UMA proposta com uma ou várias mudanças (de `itemDaMudanca`): remarcar confirma com "sim"; cancelar e apagar, com "sim CÓDIGO" (ou "sim", com YUI_SEM_CODIGO). */
  function proporMudancas(userId, mudancas, canal) {
    const uid = String(userId);
    esperando.delete(uid);
    const verbos = [...new Set(mudancas.map((m) => m.verbo).filter(Boolean))];
    const confirmacao = verbos.length ? comCodigo(mudancas.length === 1 ? verbos[0] : 'confirmar') : {};
    if (mudancas.length === 1) return propor(uid, [mudancas[0].item], mudancas[0].cabecalho, canal, confirmacao);
    return propor(uid, mudancas.map((m) => ({ ...m.item, linha: `${m.rotulo}: ${m.item.linha}` })), `Vou fazer estas ${mudancas.length} mudanças no seu Google:`, canal, confirmacao);
  }

  /**
   * O laço da DM (mudancasDoGoogle.js): acha o alvo do pedido e devolve a mudança pronta para `proporMudancas`. Nada é escrito nem proposto aqui.
   * @returns {Promise<{ ok: true, mudanca: object } | { ok: false, texto: string }>}
   */
  async function prepararMudanca(alt, now = new Date(agora())) {
    if (!escritaLigada(env) || !alterarLigado(env)) return { ok: false, texto: 'Mudar e cancelar no Google está desligado.' };
    if (!temEscopoDeEscrita(escoposDeEscrita(), alt.tipo === 'apagar-tarefa' ? 'tarefas' : 'agenda')) return { ok: false, texto: TEXTO_SEM_ESCOPO };
    const fuso = fusoDoGoogle(env);
    const alvo = await acharAlvo(alt, fuso, now);
    if (alvo.falha) return { ok: false, texto: `Não consegui ler o Google: ${textoDaFalha(alvo.falha)}.` };
    const lista = (l) => l.slice(0, MAX_NA_LISTA).map((c) => `- "${c.titulo}": ${quandoDoCandidato(alt, c, fuso)}`).join('\n');
    const { candidatos } = alvo;
    if (!candidatos.length) return { ok: false, texto: alvo.outraHora.length ? `${alvo.naoAchei} Com esse nome, em outro horário:\n${lista(alvo.outraHora)}` : alvo.naoAchei };
    // dois iguais de verdade (mesmo nome e mesmo horário) são a mesma escolha: vale o primeiro
    const iguais = candidatos.every((c) => c.titulo === candidatos[0].titulo && c.inicio === candidatos[0].inicio && c.fim === candidatos[0].fim && c.dia === candidatos[0].dia && c.vence === candidatos[0].vence);
    if (candidatos.length > 1 && !iguais) return { ok: false, texto: `Achei ${candidatos.length} com esse nome e não sei qual é:\n${lista(candidatos)}` };
    const r = itemDaMudanca(alt, candidatos[0], fuso, now);
    return r.erro ? { ok: false, texto: r.erro } : { ok: true, mudanca: r };
  }

  /** Os eventos com esse nome no mesmo dia (AAAA-MM-DD), para não criar um repetido sem perceber. Sem conseguir ler: lista vazia (não impede criar). */
  async function mesmoNomeNoDia(titulo, dia, now = new Date(agora())) {
    return (await eventosDoNomeNoDia(titulo, dia, now)).map(({ titulo: t, hora }) => ({ titulo: t, hora }));
  }
  async function eventosDoNomeNoDia(titulo, dia, now) {
    const fuso = fusoDoGoogle(env);
    const [de, ate] = janelaDeBusca(dia, now, fuso);
    const r = await procurarEventos({ autenticador: deps.autenticador, titulo, de, ate, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
    return r.ok ? r.eventos.map((e) => ({ titulo: e.titulo, hora: e.inicio ? dataEHoraNoFuso(new Date(e.inicio), fuso).time : null, evento: e })) : [];
  }

  /**
   * Com o alvo escolhido, a mudança pronta: remarcar (antes -> depois), mudar a cor, cancelar o evento ou apagar a tarefa.
   * @returns {{ erro: string } | { item: object, cabecalho: string, rotulo: string, verbo: 'cancelar'|'apagar'|null }}
   */
  function itemDaMudanca(alt, c, fuso, now) {
    const rotuloFuso = rotuloDoFuso(fuso);
    if (alt.tipo === 'apagar-tarefa') {
      const item = {
        toolId: 'google.tarefas.apagar', params: { tarefaId: c.id, titulo: c.titulo, lista: LISTA_PADRAO },
        linha: `**${c.titulo}** (lista principal)${c.vence ? `, prazo ${dmy(c.vence)}` : ''}`,
        feito: `apaguei a tarefa "${c.titulo}"`, naoFeito: `apaguei a tarefa "${c.titulo}"`,
      };
      return { item, cabecalho: 'Vou apagar esta tarefa do Google (ela some da lista):', rotulo: 'Apagar a tarefa', verbo: 'apagar' };
    }
    if (alt.tipo === 'cor') {
      // sem o dia dito, a cor vale para a série toda; com o dia, só para aquele. `alt.serie`: a conversa disse qual dos dois
      const serie = c.recorrente && !c.soEste && (alt.serie ?? (!alt.dia && !c.excecao));
      const quando = serie ? 'todas as repetições' : `${c.inicio ? quandoNoFuso(new Date(c.inicio), fuso) : `dia inteiro, ${dmy(c.dia)}`}${c.recorrente ? ', só este dia' : ''}`;
      const nova = alt.cor.id === 'padrao' ? 'a cor padrão da agenda' : nomeDaCor(alt.cor);
      if (!serie && (c.cor ?? 'padrao') === alt.cor.id) return { erro: `"${c.titulo}" (${quando}) já está com ${alt.cor.id === 'padrao' ? nova : `a cor ${nova}`}. Não mexi no Google.` };
      const mudanca = `${c.cor && !serie ? `de ${nomeDaCor(corPeloId(c.cor))} ` : ''}para ${nova}`;
      const item = {
        toolId: 'google.agenda.colorir', params: { eventoId: serie ? c.serie : c.id, cor: alt.cor.id, titulo: c.titulo, inicio: String(c.inicio ?? c.dia).slice(0, 40), agenda: AGENDA_PADRAO },
        linha: `**${c.titulo}** — ${quando}: ${mudanca}`,
        feito: `mudei a cor de "${c.titulo}" (${quando}) ${mudanca}`, naoFeito: `mudei a cor de "${c.titulo}" (${quando})`, nome: `"${c.titulo}" (${quando})`,
        evento: { ...c, cor: alt.cor.id === 'padrao' ? null : alt.cor.id, ...(c.recorrente && !serie ? { soEste: true } : {}) },
      };
      return { item, cabecalho: 'Vou mudar a cor deste evento na sua agenda do Google:', rotulo: 'Mudar a cor', verbo: null };
    }
    if (c.recorrente) return { erro: `"${c.titulo}" se repete (é uma série) e eu não mexo em série por aqui. Para mudar ou cancelar, use o Google Agenda.` };
    const inicio = c.inicio ? new Date(c.inicio) : null;
    const fim = c.fim ? new Date(c.fim) : null;
    if (alt.tipo === 'cancelar-evento') {
      const quando = inicio ? `${faixaTxt(inicio, fim, fuso)} (${rotuloFuso})` : `dia inteiro, ${dmy(c.dia)}`;
      const item = {
        toolId: 'google.agenda.cancelar', params: { eventoId: c.id, agenda: AGENDA_PADRAO, titulo: c.titulo, inicio: String(c.inicio ?? c.dia).slice(0, 40) },
        linha: `**${c.titulo}** — ${quando}, agenda principal`,
        feito: `cancelei "${c.titulo}" (${inicio ? quandoNoFuso(inicio, fuso) : dmy(c.dia)})`, naoFeito: `cancelei "${c.titulo}"`,
      };
      return { item, cabecalho: 'Vou cancelar este evento da sua agenda do Google:', rotulo: 'Cancelar', verbo: 'cancelar' };
    }
    // remarcar: mantém a duração, a não ser que o pedido traga outra
    if (!inicio) return { erro: `"${c.titulo}" é um evento de dia inteiro, sem horário para remarcar. Para mudar, use o Google Agenda.` };
    const duracaoMin = fim && fim > inicio ? Math.round((fim.getTime() - inicio.getTime()) / 60_000) : DURACAO_PADRAO_MIN;
    const fimAntes = new Date(inicio.getTime() + duracaoMin * 60_000);
    const novaDuracao = alt.duracaoMin ?? duracaoMin;
    const pa = partesNoFuso(inicio, fuso);
    const [ano, mes, dia] = alt.destino.dia ? alt.destino.dia.split('-').map(Number) : [pa.ano, pa.mes, pa.dia];
    const novo = instanteNoFuso(ano, mes, dia, alt.destino.hora?.h ?? pa.hora, alt.destino.hora?.m ?? pa.minuto, fuso);
    const mesmoInicio = novo.getTime() === inicio.getTime();
    if (mesmoInicio && novaDuracao === duracaoMin) return { erro: `"${c.titulo}" já está nesse horário. Não mexi no Google.` };
    const novoFim = new Date(novo.getTime() + novaDuracao * 60_000);
    if ((mesmoInicio ? novoFim : novo).getTime() <= now.getTime()) return { erro: 'Esse horário já passou; escolha um horário de agora em diante. Não mexi no Google.' };
    const horaDe = (d) => dataEHoraNoFuso(d, fuso).time;
    const mesmoDia = chaveDoDia(inicio, fuso) === chaveDoDia(novo, fuso) && chaveDoDia(inicio, fuso) === chaveDoDia(fimAntes, fuso) && chaveDoDia(novo, fuso) === chaveDoDia(novoFim, fuso);
    const mudanca = mesmoDia
      ? `${dataEHoraNoFuso(inicio, fuso).day}: ${horaDe(inicio)}–${horaDe(fimAntes)} → ${horaDe(novo)}–${horaDe(novoFim)}`
      : `${faixaTxt(inicio, fimAntes, fuso)} → ${faixaTxt(novo, novoFim, fuso)}`;
    const item = {
      toolId: 'google.agenda.alterar', params: { eventoId: c.id, titulo: c.titulo, inicio: novo.toISOString(), duracaoMin: novaDuracao, agenda: AGENDA_PADRAO, fuso },
      linha: `**${c.titulo}** — ${mudanca} (${rotuloFuso}), agenda principal`,
      feito: `remarquei "${c.titulo}" para ${faixaTxt(novo, novoFim, fuso)}`, naoFeito: `remarquei "${c.titulo}"`,
      evento: { ...c, inicio: novo.toISOString(), fim: novoFim.toISOString() },
    };
    return { item, cabecalho: 'Vou remarcar este evento na sua agenda do Google:', rotulo: 'Remarcar', verbo: null };
  }

  /** A resposta à lista que não dá para seguir com certeza: o que dizer. null = dá (ou nem era uma resposta). */
  function avisoDaEscolha(e, n) {
    const opcoes = `**sim**${n > 1 ? `, **${n > 2 ? 'só 1 e 3' : 'só a 1'}**` : ''} ou **não**`;
    if (e && e.invalido !== undefined) return `Não tem o número ${e.invalido} na lista. Responda ${opcoes}.`;
    if (e?.ambiguo) return `Não sei se “${e.ambiguo}” é um número da lista ou o dia da semana, então não marquei nada. Responda com os números, ou ${opcoes}.`;
    if (e?.duvida) return `Ainda não marquei nada${e.duvida === 'mudar' ? ', e não consigo mudar um item da lista' : ''}. Responda ${opcoes}.`;
    return null;
  }

  /** Das tarefas da lista (`titulos`), quais ele disse que já fez? { indices } | { aviso } | null (falava de outra coisa). Quem perguntou não disse que fez. */
  function quaisFeitas(S, f, titulos) {
    const so = titulos.length === 1;
    if (f.invalido !== undefined) return { aviso: `Não tem o número ${f.invalido} na lista. Diga qual você já fez, por exemplo **já fiz a 1**.` };
    const { indices, duvida = f.duvida } = f.nome === undefined ? f : S.qualFeita(f, titulos);
    if (indices && !indices.length) return null;
    if (f.duvida || f.pergunta || (so && duvida)) return { aviso: so ? 'Ainda não mexi no Google. Se você já fez, diga **já fiz**. Se quer o novo horário, diga **sim, marca**.' : `Ainda não mexi no Google. ${f.pergunta ? 'Se já fez alguma delas, diga' : 'Qual delas você já fez? Diga'} **já fiz a 1** ou **já fiz todas**.` };
    if (duvida) return { aviso: 'Ainda não mexi no Google. Não tenho certeza de qual você já fez: diga o número, por exemplo **já fiz a 1**.' };
    return { indices };
  }

  const itemDeConcluir = (t) => ({ toolId: 'google.tarefas.concluir', params: { tarefaId: t.id, titulo: t.titulo, lista: '@default' }, linha: `**${t.titulo}** (lista principal) → concluída`, feito: `concluí a tarefa "${t.titulo}"`, naoFeito: `concluí a tarefa "${t.titulo}"` });

  /** Conclui no Google Tarefas o que ele disse que já fez (o pedido é dele: na DM sai na hora). Título null = a tarefa não está mais aberta. */
  async function concluirFeitas(S, uid, titulos, canal, privado) {
    const linhas = []; const itens = [];
    for (const titulo of titulos) {
      if (!titulo) { linhas.push(titulos.length === 1 ? 'Essa tarefa já não está aberta no Google Tarefas, então não mexi em nada.' : 'Uma delas já não está aberta no Google Tarefas.'); continue; }
      const r = await procurarTarefas({ autenticador: deps.autenticador, titulo, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
      if (!r.ok) return { handled: true, text: `Não consegui ler as tarefas do Google: ${textoDaFalha(r.motivo)}. Não concluí nada.`, falhou: true };
      const exatas = r.tarefas.filter((t) => S.chaveDoTitulo(t.titulo) === S.chaveDoTitulo(titulo)); // "[Casa] Limpar filtro" não é "[Escritório] Limpar filtro"
      if ((exatas.length || r.tarefas.length) === 1) itens.push(itemDeConcluir(exatas[0] ?? r.tarefas[0]));
      else linhas.push(r.tarefas.length ? `Há mais de uma tarefa aberta com o nome "${titulo}", então não concluí nenhuma delas.` : `Não achei a tarefa "${titulo}" aberta no Google Tarefas.`);
    }
    if (!itens.length) return { handled: true, text: linhas.join('\n') };
    const r = criaDireto(privado) ? await fazerAgora(uid, itens, canal) : propor(uid, itens, 'Vou marcar como concluída no Google Tarefas:', canal);
    return { ...r, text: [...linhas, r.text].join('\n'), ...(r.feito || pendentes.has(uid) ? {} : { falhou: true }) };
  }

  /** Não concluiu o que ele disse que já fez: a proposta continua, com os mesmos números, e um "sim" não marca a que ele já fez. */
  const numerosDas = (indices) => `a ${indices.map((i) => i + 1).join(' e a ')}`;
  const deNovo = (indices, n) => (n === 1 ? '**já fiz**' : indices.length === n ? '**já fiz todas**' : `**já fiz ${numerosDas(indices)}**`);
  const semConcluir = (r, indices, n) => ({ ...r, text: [r.text, ...(r.falhou ? [`Quando quiser tentar de novo, diga ${deNovo(indices, n)}.`] : []), ...(indices.length < n ? [`O resto da proposta continua valendo: **menos ${numerosDas(indices)}** marca só o que falta.`] : [])].join('\n') });
  const jaDitas = (ditas, e, n) => (ditas?.some((i) => e?.indices?.includes(i)) ? `Ainda não mexi no Google. Você disse que já fez ${n === 1 ? 'essa' : numerosDas(ditas)}: para eu concluir, diga ${deNovo(ditas, n)}.${ditas.length < n ? ` Para marcar só o que falta, diga **menos ${numerosDas(ditas)}**.` : ''}` : null);

  /** A mensagem seguinte a uma proposta: confirma, escolhe ou recusa. null = era outro assunto (a proposta cai). */
  async function responderPendencia(uid, p, norm, canal, { privado = null } = {}) {
    // A proposta vale só para a PRÓXIMA mensagem do dono e só no MESMO canal: qualquer outra coisa (ou outro canal) a descarta.
    const mesmoCanal = p.canal === String(canal);
    const vivo = agora() < p.expiraEm && mesmoCanal;
    if (p.codigo) {
      // cancelar e apagar: só "sim CÓDIGO" confirma. "sim" sozinho pede o código; código errado não faz nada (3 erros cancelam o pedido).
      const c = SIM_CODIGO_RE.exec(norm);
      if (vivo && c) {
        if (c[1].toUpperCase() === p.codigo) return confirmar(uid, p);
        p.tentativas += 1;
        if (p.tentativas >= 3) { descartar(uid); return { handled: true, text: 'Esse código não é o do pedido. Cancelei o pedido: nada foi feito no Google.' }; }
        return { handled: true, text: `Esse código não é o do pedido, então não fiz nada. Para ${p.verbo}, responda: sim ${p.codigo}` };
      }
      if (vivo && SIM_RE.test(norm)) return { handled: true, text: `Para ${p.verbo} preciso do código: responda sim ${p.codigo} (ou não para desistir).` };
      if (!vivo && c && c[1].toUpperCase() === p.codigo) { descartar(uid); return { handled: true, text: 'Esse pedido já venceu (vale por 10 minutos) e nada foi feito no Google. Peça de novo.' }; }
    } else if (vivo && SIM_RE.test(norm) && !p.perguntouQual && !p.ditas) return confirmar(uid, p);
    let recusou = vivo && NAO_RE.test(norm);
    if (vivo && p.escolher) {
      const S = await import('./semana.js');
      const f = privado !== null && (semanaSozinhaLigada(env) || avisosComAcaoLigados(env)) ? S.feitasDaLista(norm, p.itens.length, { perguntou: p.perguntouQual }) : null;
      const dito = f && quaisFeitas(S, f, p.itens.map((x) => x.params.titulo));
      if (dito?.aviso) { p.perguntouQual = true; return { handled: true, text: dito.aviso }; }
      if (dito) {
        descartar(uid);
        const r = await concluirFeitas(S, uid, dito.indices.map((i) => p.itens[i].params.titulo), canal, privado);
        const resto = p.itens.filter((_, i) => !dito.indices.includes(i));
        if (r.feito && resto.length) return { ...propor(uid, resto, `${r.text}\n\nE o que sobrou, posso marcar na sua agenda do Google:`, canal, { escolher: true, resumido: true }), feito: true };
        if (r.feito || pendentes.has(uid) || (!r.falhou && !resto.length)) return r;
        propor(uid, p.itens, '', canal, { escolher: true, resumido: true });
        pendentes.get(uid).ditas = dito.indices;
        return semConcluir(r, dito.indices, p.itens.length);
      }
      const e = S.escolhaDaLista(norm, p.itens.length);
      const aviso = avisoDaEscolha(e, p.itens.length) ?? jaDitas(p.ditas, SIM_RE.test(norm) ? { indices: p.ditas } : e, p.itens.length);
      if (aviso) return { handled: true, text: aviso };
      if (e?.indices.length) {
        recusar(uid, p.itens.filter((_, i) => !e.indices.includes(i)), p.canal);
        return confirmar(uid, { ...p, itens: e.indices.map((i) => p.itens[i]) });
      }
      if (e) recusou = true;
    }
    descartar(uid);
    return recusou ? { handled: true, text: 'Tudo bem, não mexi no Google.' } : null;
  }

  /** Lê a agenda e as tarefas abertas e planeja a janela. { plano, motivo (o porquê de não haver proposta), calcular (o plano em outro instante, com a mesma leitura) } ou { falha } (o que dizer ao dono). `quais`: { desde } (ms) só o que tinha horário a partir dali e ficou para trás; { dia } só o que vence nesse dia. Nada é escrito aqui. */
  async function planejar(S, pedido, janela, fuso, quando, quais = null) {
    // lê de hoje até pelo menos 14 dias: o que já está marcado fora da janela também não se repete
    const hoje = partesNoFuso(quando, fuso);
    const longe = somarDias(hoje, 14);
    const de = new Date(Math.min(janela.de.getTime(), inicioDoDia(hoje.ano, hoje.mes, hoje.dia, fuso).getTime(), quais?.desde ?? Infinity));
    const ate = new Date(Math.max(janela.ate.getTime(), inicioDoDia(longe.ano, longe.mes, longe.dia, fuso).getTime()));
    const leitura = { autenticador: deps.autenticador, env, fetchImpl: deps.fetchImpl, hosts: deps.hosts, estadoDaRota: deps.estadoDaRota };
    const [agenda, tarefas] = await Promise.all([
      listarEventos({ ...leitura, fuso, comDisponibilidade: true, paraPlanejar: true, maxEventos: 250, janela: { de, ate, dias: janela.dias, rotulo: 'a semana' } }),
      listarTarefas({ ...leitura, maxTarefas: 200 }),
    ]);
    if (!agenda.ok || !tarefas.ok) {
      const { fraseDaFalha } = await import('./google.js');
      return { falha: agenda.ok ? fraseDaFalha(tarefas.motivo, 'tarefas') : fraseDaFalha(agenda.motivo, 'agenda') };
    }
    const ultimo = agenda.eventos.at(-1);
    if (agenda.truncado && (!ultimo || (ultimo.diaInteiro ? ultimo.inicio < chaveDoDia(janela.ate, fuso) : Date.parse(ultimo.inicio) < janela.ate.getTime()))) return { falha: TEXTO_SEMANA_CHEIA };
    const doPlano = (t) => (!quais ? tarefas.tarefas : quais.dia ? tarefas.tarefas.filter((x) => x.vence === quais.dia) : S.ficaramParaTras({ eventos: agenda.eventos, tarefas: tarefas.tarefas, desde: quais.desde, agora: t }));
    const calcular = (t) => S.planejarSemana({ eventos: agenda.eventos, tarefas: doPlano(t), janela, agora: t, fuso, pedido });
    const plano = calcular(quando);
    return { plano, calcular, motivo: !tarefas.tarefas.length ? 'sem-tarefas' : plano.semVaga.length ? 'sem-vaga' : plano.paraDepois ? 'prazo-longe' : plano.jaMarcadas.length ? 'ja-na-agenda' : 'sem-tarefas' };
  }

  /** Um evento por horário proposto. */
  const itensDaSemana = (S, propostas, fuso, quando, solta = false) => propostas.map((x) => {
    const inicio = `${formatarDia(x.inicio, fuso)}, ${formatarHora(x.inicio, fuso)}`;
    return {
      toolId: 'google.agenda.criar', params: { titulo: x.titulo, inicio: x.inicio.toISOString(), duracaoMin: x.duracaoMin, agenda: AGENDA_PADRAO, fuso },
      linha: S.linhaDaProposta(x, { fuso, agora: quando, solta }), curto: `${inicio}: ${x.titulo}`,
      feito: `criei "${x.titulo}" na agenda (${quandoNoFuso(x.inicio, fuso)})`, naoFeito: `criei "${x.titulo}"`,
    };
  });

  /** O jeito de cada proposta que ela manda sem ele pedir: quais tarefas entram, em que horas e com que palavras. `solta`: a lista vai sem o título com os dias. */
  const jeitoDa = (id, desde = null) => (ehParaTras(id) ? { solta: true, quais: { desde }, dias: 7, pedido: null, abertura: aberturaParaTras, posso: (n) => posso(n), comoParar: COMO_PARAR_PARA_TRAS, feitas: true, fala: FALA_PARA_TRAS }
    : ehAvisoDeTarefas(id) ? { solta: true, soSobras: true, quais: { dia: id.split(':')[2] }, dias: 2, pedido: PEDIDO_DE_HOJE, abertura: aberturaDeHoje, posso: (n) => posso(n, { novo: false }), feitas: true, fala: FALA_DE_HOJE }
      : { solta: false, quais: null, dias: 7, pedido: null, comoParar: COMO_PARAR, feitas: false, fala: FALA_DA_PROPOSTA });
  const jeitoDaAberta = (aberta) => jeitoDa(aberta.id, aberta.desde ? Date.parse(aberta.desde) : null);

  /** O plano vira a proposta com o "sim" (ou a explicação de não haver nada a marcar). */
  const proporSemana = (S, uid, { plano, motivo }, canal, { janela, fuso, quando, antes = '', semNada = antes, jeito = jeitoDa('semana') }) => (plano.propostas.length
    ? propor(uid, itensDaSemana(S, plano.propostas, fuso, quando, jeito.solta), `${antes}${jeito.solta ? jeito.posso(plano.propostas.length) : S.cabecalhoDaSemana(plano, { janela, fuso, agora: quando })}`, canal, { rodape: S.rodapeDaSemana(plano, { fuso, soSobras: jeito.soSobras }), escolher: true, resumido: true })
    : { handled: true, text: jeito.solta ? semNada.trim() : `${semNada}${S.semTarefas(plano, { janela, fuso, agora: quando, motivo })}` });

  /** "Organiza minha semana": lê a agenda e as tarefas abertas e propõe um horário para cada. Nada é escrito aqui. */
  async function tratarSemana(uid, pedido, canal, fuso, now, privado) {
    esperando.delete(uid); escolhendo.delete(uid); // pedido novo
    if (privado !== true) return { handled: true, text: TEXTO_SEMANA_SO_PRIVADO };
    if (!temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return { handled: true, text: TEXTO_SEMANA_SEM_ESCOPO };
    descartar(uid);
    const S = await import('./semana.js');
    const quando = now.getTime();
    const janela = S.janelaDaSemana(pedido, { agora: quando, fuso });
    const lido = await planejar(S, pedido, janela, fuso, quando);
    return lido.falha ? { handled: true, text: lido.falha } : proporSemana(S, uid, lido, canal, { janela, fuso, quando });
  }

  /** A semana que ela monta sem o dono pedir, ou o que ficou para trás hoje (YUI_GOOGLE_SEMANA_SOZINHA): só o texto e a assinatura de cada horário; null = nada a propor. Quem manda é o assunto na DM. */
  async function montarSemanaSozinha({ hora, agora: quando, primeira = false }) {
    return semanaSozinhaLigada(env) && temEscopoDeEscrita(escoposDeEscrita(), 'agenda') ? montarProposta({ hora, quando, primeira }) : null;
  }

  async function montarProposta({ hora, quando, primeira = false }) {
    const S = await import('./semana.js');
    const fuso = fusoDoGoogle(env);
    const jeito = jeitoDa(hora.id, hora.desde?.getTime());
    const janela = { de: hora.de, ate: hora.ate, dias: jeito.dias };
    const { plano } = await planejar(S, jeito.pedido, janela, fuso, quando, jeito.quais);
    if (!plano?.propostas.length) return null;
    const lista = plano.propostas.map((x, i, todas) => `${todas.length > 1 ? `${i + 1}. ` : ''}${S.linhaDaProposta(x, { fuso, agora: quando, solta: jeito.solta })}`);
    const comeco = jeito.solta ? [jeito.abertura(lista.length), '', jeito.posso(lista.length)] : [ABERTURA, '', S.cabecalhoDaSemana(plano, { janela, fuso, sozinha: true })];
    const rodape = S.rodapeDaSemana(plano, { fuso, sozinha: true, soSobras: jeito.soSobras });
    const texto = [...comeco, ...lista, '', ...(rodape ? [rodape] : []), perguntaDaSemana(lista.length, { feitas: jeito.feitas && temEscopoDeEscrita(escoposDeEscrita(), 'tarefas'), convite: !jeito.soSobras }), ...(primeira ? [jeito.comoParar] : [])].join('\n');
    return { texto, lista, propostas: plano.propostas, itens: plano.propostas.map(assinatura), tarefas: plano.propostas.map((x) => assinaturaDaTarefa(S.chaveDoTitulo(x.titulo))) };
  }

  // ── o aviso com ação (YUI_DM_ASSUNTO_AGIR) ──
  /** A agenda do dia de `quando` até o último dia em que ela procura vaga. { eventos, de, ate } ou { falha } (o que dizer ao dono). */
  async function lerParaChoque(C, fuso, quando) {
    const hoje = partesNoFuso(quando, fuso);
    const fim = somarDias(hoje, 2 + C.DIAS_ADIANTE);
    const de = inicioDoDia(hoje.ano, hoje.mes, hoje.dia, fuso); const ate = inicioDoDia(fim.ano, fim.mes, fim.dia, fuso);
    const r = await listarEventos({ autenticador: deps.autenticador, env, fetchImpl: deps.fetchImpl, hosts: deps.hosts, estadoDaRota: deps.estadoDaRota, fuso, comDisponibilidade: true, paraPlanejar: true, comId: true, maxEventos: 250, janela: { de, ate, dias: 2 + C.DIAS_ADIANTE, rotulo: 'os próximos dias' } });
    if (!r.ok) { const { fraseDaFalha } = await import('./google.js'); return { falha: fraseDaFalha(r.motivo, 'agenda') }; }
    return r.truncado ? { falha: 'Sua agenda tem compromissos demais nesses dias para eu achar um horário livre com segurança.' } : { eventos: r.eventos, de, ate };
  }

  /** O choque com este id e o que dá para propor, na agenda já lida, no instante `quando`; null = os dois já não se cruzam. */
  function verChoque(C, { id, eventos, quando, fuso }) {
    const choque = C.conflitosDaAgenda({ eventos, agora: quando, fuso }).find((x) => x.id === id);
    return choque ? { choque, opcoes: C.opcoesDoChoque({ par: choque.par, eventos, agora: quando, fuso }) } : null;
  }
  const propostaDoChoque = (C, { id, lido, visto, quando, fuso }) => ({
    texto: C.textoDoChoque({ abertura: visto.choque.abertura, opcoes: visto.opcoes, fuso }),
    guardar: { id, em: quando, de: lido.de.toISOString(), ate: lido.ate.toISOString(), valeAte: visto.choque.em, itens: visto.opcoes.map(C.assinaturaDaOpcao) },
  });

  /** O aviso pessoal (avisosPessoais.js) com o que ela pode fazer: { texto, historico, guardar }; null = nada a propor, e o aviso sai como sempre. Nada é escrito aqui. */
  async function montarAviso(aviso, { agora: quando, dono = null }) {
    if (!avisosComAcaoLigados(env) || !escritaLigada(env) || !temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return null;
    const fuso = fusoDoGoogle(env);
    const sozinha = Boolean(dono) && fazSozinhaLigada(env) && alterarLigado(env); // sem poder alterar, ela não teria como desfazer
    if (ehAvisoDeTarefas(aviso.id)) {
      const hora = horaDasTarefasDeHoje({ id: aviso.id, agora: quando, fuso });
      const r = await montarProposta({ hora, quando });
      return r && { ...(sozinha ? { sozinha: await tarefasSemPerguntar(String(dono), r, fuso, quando) } : {}), texto: r.texto, historico: NO_HISTORICO_DE_HOJE, guardar: { id: hora.id, em: quando, de: hora.de.toISOString(), ate: hora.ate.toISOString(), valeAte: hora.valeAte, itens: r.itens, tarefas: r.tarefas } };
    }
    if (!ehAvisoDeChoque(aviso.id) || !alterarLigado(env)) return null;
    const C = await import('./choque.js');
    const lido = await lerParaChoque(C, fuso, quando);
    const visto = lido.falha ? null : verChoque(C, { id: aviso.id, eventos: lido.eventos, quando, fuso });
    if (!visto?.opcoes.length) return null;
    const o = sozinha ? C.opcaoSemPerguntar(visto.opcoes, { agora: quando, fuso }) : null;
    return { ...propostaDoChoque(C, { id: aviso.id, lido, visto, quando, fuso }), historico: C.CHOQUE_NO_HISTORICO, ...(o ? { sozinha: choqueSemPerguntar(C, String(dono), o, visto.choque.abertura, fuso, quando) } : {}) };
  }

  // ── sem perguntar, quando ele já liberou (YUI_DM_ASSUNTO_SOZINHA) ──
  // `sozinha`: { tipo, itens (o que o disco guarda), fazer() -> por item: 'feito' | 'nao' | 'incerto', contar(resultados) -> { texto, historico } }. Quem decide se pode é o assunto na DM.
  const choqueSemPerguntar = (C, uid, o, abertura, fuso, quando) => {
    const itens = [C.lugarDaOpcao(o)];
    const { item } = mudancaParaHorario(o, o.novo, fuso, new Date(quando));
    return { tipo: 'choque', itens, fazer: () => fazerSemPerguntar(uid, item ? [item] : [], itens, fuso), contar: ([r]) => ({ texto: C.textoDoChoqueFeito({ abertura, opcao: o, fuso, incerto: r === 'incerto' }), historico: NO_HISTORICO_DO_FEITO }) };
  };
  async function tarefasSemPerguntar(uid, { propostas, lista }, fuso, quando) {
    const S = await import('./semana.js');
    const itens = propostas.map((x) => ({ s: assinaturaDoLugar(x.titulo, x.inicio.getTime(), x.duracaoMin), para: x.inicio.getTime(), min: x.duracaoMin }));
    return { tipo: 'tarefas', itens, fazer: () => fazerSemPerguntar(uid, itensDaSemana(S, propostas, fuso, quando, true), itens, fuso), contar: (r) => ({ texto: tarefasMarcadas({ lista, r }), historico: NO_HISTORICO_DO_FEITO }) };
  }

  /** O pedido de levar este evento para outro começo, com a mesma duração: { item } ou { erro }. */
  function mudancaParaHorario(e, novo, fuso, now) {
    const p = partesNoFuso(novo, fuso);
    return itemDaMudanca({ tipo: 'remarcar', destino: { dia: chaveDoDia(novo, fuso), hora: { h: p.hora, m: p.minuto } } }, { id: e.id, titulo: e.titulo, inicio: new Date(e.inicio).toISOString(), fim: new Date(e.fim).toISOString(), recorrente: false }, fuso, now);
  }

  /** Faz os itens um a um, e o que o Google não confirmou ela confere na agenda. Com uma resposta dele ainda esperada sobre outra coisa, não faz nada. */
  async function fazerSemPerguntar(uid, pedidos, itens, fuso) {
    const nada = itens.map(() => 'nao');
    if (pedidos.length !== itens.length || [pendentes, escolhendo, esperando].some((m) => agora() < (m.get(uid)?.expiraEm ?? 0))) return nada;
    const { abertos, recusa } = abrirAutorizacoes(uid, pedidos, CANAL_DA_PERMISSAO);
    if (recusa) return nada;
    const r = [];
    for (const it of abertos) r.push((await executarItem(uid, it, CANAL_DA_PERMISSAO).catch(() => null))?.ok ? 'feito' : 'incerto');
    if (!r.includes('incerto')) return r;
    const la = await estaNoLugar(itens, fuso).catch(() => null);
    return r.map((x, i) => (x === 'feito' || !la ? x : la[i] ? 'feito' : 'nao'));
  }

  /** Os eventos que ainda estão como ela deixou: um por item, ou null no lugar do que mudou. { eventos } ou { falha } (o que dizer ao dono). */
  async function acharNoLugar(itens, fuso) {
    const dia = (t, n) => { const d = somarDias(partesNoFuso(t, fuso), n); return inicioDoDia(d.ano, d.mes, d.dia, fuso); };
    const de = dia(Math.min(...itens.map((x) => x.para)), 0); const ate = dia(Math.max(...itens.map((x) => x.para)), 1);
    const r = await listarEventos({ autenticador: deps.autenticador, env, fetchImpl: deps.fetchImpl, hosts: deps.hosts, estadoDaRota: deps.estadoDaRota, fuso, comDisponibilidade: true, paraPlanejar: true, comId: true, maxEventos: 250, janela: { de, ate, dias: 2, rotulo: 'esses dias' } });
    if (!r.ok) { const { fraseDaFalha } = await import('./google.js'); return { falha: fraseDaFalha(r.motivo, 'agenda') }; }
    const min = (e) => Math.round((Date.parse(e.fim) - Date.parse(e.inicio)) / 60_000);
    const porLugar = new Map(r.eventos.filter((e) => !e.diaInteiro && e.fim && !e.serie && !e.fixo).map((e) => [assinaturaDoLugar(e.titulo, Date.parse(e.inicio), min(e)), e]));
    return { eventos: itens.map((x) => porLugar.get(x.s) ?? null) };
  }
  const estaNoLugar = async (itens, fuso) => (await acharNoLugar(itens, fuso)).eventos?.map(Boolean) ?? null;
  /** O que ela começou a fazer e foi interrompida: está na agenda? Uma resposta por item; null = não deu para ler. */
  const conferirFeito = ({ itens }) => estaNoLugar(itens, fusoDoGoogle(env));

  /** "Desfaz": o compromisso volta para o horário de antes, ou o que ela marcou sai da agenda. Só mexe no que continua como ela deixou. */
  async function desfazerFeito({ userId, feito, canal, now = new Date(agora()) }) {
    const uid = String(userId);
    if (!alterarLigado(env) || !temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return { texto: TEXTO_SEM_ESCOPO, resolvido: false };
    const fuso = fusoDoGoogle(env);
    const lido = await acharNoLugar(feito.itens, fuso);
    if (lido.falha) return { texto: `${lido.falha}\nAinda não desfiz nada: peça de novo daqui a pouco.`, resolvido: false };
    const achados = lido.eventos.filter(Boolean);
    const choque = feito.tipo === 'choque';
    if (!achados.length) return { texto: choque ? 'Esse compromisso já não está como eu deixei (mudou de hora ou de nome, ou saiu da agenda), então não mexi nele.' : 'O que eu marquei já não está na agenda como eu deixei, então não mexi em nada.', resolvido: true };
    const mudancas = achados.map((e) => (choque ? mudancaParaHorario(e, feito.itens[0].de, fuso, now) : itemDaMudanca({ tipo: 'cancelar-evento' }, { ...e, recorrente: false }, fuso, now)));
    if (mudancas.some((m) => m.erro)) return { texto: choque && feito.itens[0].de <= now.getTime() ? 'O horário de antes já passou, então deixei o compromisso onde está.' : mudancas.find((m) => m.erro).erro, resolvido: true };
    const r = await fazerAgora(uid, mudancas.map((m) => m.item), canal);
    const resto = feito.itens.length - achados.length;
    const mudou = resto ? `\n${resto === 1 ? 'Um horário que eu marquei já não estava como eu deixei, então não mexi nele.' : `${resto} horários que eu marquei já não estavam como eu deixei, então não mexi neles.`}` : '';
    const tudo = r.feitos === achados.length;
    const la = tudo ? null : await estaNoLugar(feito.itens, fuso).catch(() => null); // parte falhou: só o que continua na agenda ainda dá para desfazer
    const restam = feito.itens.filter((_, i) => !la || la[i]);
    const abre = !r.feito ? '' : tudo ? `Pronto, desfiz${resto ? ' o que dava' : ''}.\n` : 'Desfiz só uma parte.\n';
    return { texto: `${abre}${r.text}${mudou}`, resolvido: tudo || !restam.length, restam, mexeu: r.feito === true };
  }

  /** A resposta ao choque de horários: lê a agenda de novo e só muda o compromisso se o horário proposto continua livre. null = era outro assunto. */
  async function responderChoque(uid, aberta, norm, canal, fuso, now) {
    const [C, R] = await Promise.all([import('./choque.js'), import('../../core/avisos/resposta.js')]);
    if (guardaDaProposta()?.aberta()?.id !== aberta.id) return null; // outra mensagem respondeu enquanto isto carregava. Daqui até fechar() nada espera
    const n = aberta.itens.length;
    const fala = R.limparFala(norm);
    const r = R.lerResposta(fala, { n, verbo: C.VERBO_DO_CHOQUE });
    const pergunta = C.perguntaDoChoque(n);
    const deNovo = (comeco) => ({ handled: true, text: `${comeco} ${pergunta}` }); // a proposta continua aberta
    if (r?.invalido !== undefined) return deNovo(`Não tem o número ${r.invalido}.`);
    if (r?.dois && n > 1) return deNovo('Mudar um só já resolve.');
    const indice = r?.numero ? r.numero - 1 : n === 1 && (r?.sim || r?.verbo) ? 0 : r ? -1 : C.opcaoPeloNome(fala, aberta.texto);
    if (indice !== null && indice < 0 && !r?.nao) return deNovo(n > 1 ? 'Ainda não mexi em nada: qual dos dois eu mudo?' : 'Ainda não mexi em nada.');
    guardaDaProposta()?.fechar(); // vale uma vez só
    if (r?.nao) { depoisDaResposta('choque', false, env); return { handled: true, text: 'Tudo bem, deixei a agenda como está.' }; }
    if (indice === null) { if (aberta.texto) anotarTroca(uid, canal, C.FALA_DO_CHOQUE, { handled: true, text: C.propostaParaConversa(aberta.texto) }); return null; }
    if (!alterarLigado(env) || !temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return { handled: true, text: TEXTO_SEM_ESCOPO };
    const lido = await lerParaChoque(C, fuso, aberta.em);
    if (lido.falha) { guardaDaProposta()?.reabrir(aberta); return { handled: true, text: `${lido.falha}\nNão mexi em nada, e a proposta continua valendo: responda de novo daqui a pouco.` }; }
    const quando = now.getTime();
    const esperarDeNovo = (id, em, visto, comeco) => { // volta a esperar a resposta, com a proposta de agora
      const nova = propostaDoChoque(C, { id, lido, visto, quando: em, fuso });
      guardaDaProposta()?.reabrir({ ...nova.guardar, texto: nova.texto });
      return { handled: true, text: `${comeco}\n\n${nova.texto}` };
    };
    const choque = C.conflitosDaAgenda({ eventos: lido.eventos, agora: Math.min(aberta.em, quando), fuso, antecedencia: 0, dito: quando }).find((x) => x.id === aberta.id);
    if (!choque) {
      // um dos dois mudou de hora ou de nome: se ainda há um choque na agenda, mostra como ficou
      const agoraE = C.conflitosDaAgenda({ eventos: lido.eventos, agora: quando, fuso, antecedencia: 0 });
      const visto = agoraE.map((x) => ({ choque: x, opcoes: C.opcoesDoChoque({ par: x.par, eventos: lido.eventos, agora: quando, fuso }) })).find((x) => x.opcoes.length);
      return visto ? esperarDeNovo(visto.choque.id, quando, visto, C.CHOQUE_OUTRO) : { handled: true, text: agoraE.length ? C.CHOQUE_SEM_VAGA : C.CHOQUE_SUMIU };
    }
    const aindaVale = (assinatura) => C.opcaoAssinada({ par: choque.par, eventos: lido.eventos, agora: quando, fuso, assinatura });
    const o = aindaVale(aberta.itens[indice]);
    if (!o) {
      const opcoes = C.opcoesDoChoque({ par: choque.par, eventos: lido.eventos, agora: quando, fuso });
      if (opcoes.length) return esperarDeNovo(aberta.id, aberta.em, { choque, opcoes }, C.CHOQUE_MUDOU);
      const outra = aberta.itens.findIndex((a, i) => i !== indice && aindaVale(a)); // o primeiro já começou, mas dá para mudar o outro
      if (outra < 0) return { handled: true, text: C.CHOQUE_SEM_VAGA };
      guardaDaProposta()?.reabrir(aberta);
      return { handled: true, text: C.choqueSoAOutra(outra + 1) };
    }
    const m = mudancaParaHorario(o, o.novo, fuso, now);
    if (m.erro) return { handled: true, text: m.erro };
    const feito = await fazerAgora(uid, [m.item], canal);
    return feito.feito && n === 1 ? { ...feito, text: `${feito.text}${depoisDaResposta('choque', true, env)}` } : feito; // com duas opções quem escolhe é ele: não conta para ela fazer sozinha
  }

  /** O jeito mais solto de responder ao aviso com ação ("não, obrigado", "marca aí", "1 pfv"), no formato de `escolhaDaLista`. */
  async function escolhaDoAviso(norm, n) {
    const R = await import('../../core/avisos/resposta.js');
    const r = R.lerResposta(R.limparFala(norm), { n, verbo: 'marca|marque|marcar|agenda|agende|agendar|coloca|coloque|colocar|bota|botar|joga' });
    if (R.semEnfeites(R.limparFala(norm)) === 'agenda') return { duvida: 'qual' }; // "agenda": marca ou mostra a agenda?
    if (!r) return null;
    if (r.invalido !== undefined) return { invalido: r.invalido };
    return r.nao ? { indices: [] } : r.numero ? { indices: [r.numero - 1] } : r.sim || r.verbo || r.dois ? { indices: Array.from({ length: n }, (_, i) => i) } : { duvida: 'qual' };
  }

  /** A resposta à proposta de horários que ela mandou sozinha (a semana, o que ficou para trás ou o que vence hoje), que pode vir horas depois: lê tudo de novo e só marca o que continua igual. null = era outro assunto. */
  async function responderSemanaSozinha(uid, aberta, norm, canal, fuso, now, privado) {
    const S = await import('./semana.js');
    if (guardaDaProposta()?.aberta()?.id !== aberta.id) return null; // outra mensagem respondeu enquanto isto carregava. Daqui até fechar() nada espera: dois "sim" juntos não marcam duas vezes
    const n = aberta.itens.length;
    const f = aberta.tarefas ? S.feitasDaLista(norm, n, { perguntou: perguntouQual === aberta.id }) : null;
    if (f) {
      const r = await responderFeitas(S, uid, aberta, f, canal, fuso, now, privado);
      if (r || !f.talvez || guardaDaProposta()?.aberta()?.id !== aberta.id) return r;
    }
    const e = (respostaVaga(norm) ? { duvida: 'qual' } : SIM_RE.test(norm) ? { indices: aberta.itens.map((_, i) => i) } : NAO_RE.test(norm) ? { indices: [] } : S.escolhaDaLista(norm, n))
      ?? (ehAvisoPessoal(aberta.id) ? await escolhaDoAviso(norm, n) : null);
    if (guardaDaProposta()?.aberta()?.id !== aberta.id) return null;
    const aviso = avisoDaEscolha(e, n) ?? jaDitas(ditasDaProposta?.id === aberta.id ? ditasDaProposta.indices : null, e, n);
    if (aviso) return { handled: true, text: aviso };
    guardaDaProposta()?.fechar(); // vale uma vez só
    const jeito = jeitoDaAberta(aberta);
    if (!e) { if (aberta.texto) anotarTroca(uid, canal, jeito.fala, { handled: true, text: aberta.texto }); return null; }
    const deHoje = ehAvisoDeTarefas(aberta.id);
    if (deHoje && e.indices.length < n) depoisDaResposta('tarefas', false, env);
    if (!e.indices.length) return { handled: true, text: 'Tudo bem, não mexi no Google.' };
    if (!temEscopoDeEscrita(escoposDeEscrita(), 'agenda')) return { handled: true, text: TEXTO_SEMANA_SEM_ESCOPO };
    const comeco = agora();
    const quando = now.getTime();
    const janela = { de: new Date(aberta.de), ate: new Date(aberta.ate), dias: jeito.dias };
    const lido = await planejar(S, jeito.pedido, janela, fuso, quando, jeito.quais);
    if (lido.falha && ehAvisoPessoal(aberta.id)) { guardaDaProposta()?.reabrir(aberta); return { handled: true, text: `${lido.falha}\nNão marquei nada, e a proposta continua valendo: responda de novo daqui a pouco.` }; }
    if (lido.falha) return { handled: true, text: `${lido.falha}\nNão marquei nada. Quando quiser tentar de novo, diga “organiza minha semana”.` };
    // o mesmo plano daquela hora, com a agenda e as tarefas de agora: igual e ainda por vir = é o que ele aprovou
    const agoraE = new Map(lido.calcular(aberta.em).propostas.map((x) => [assinatura(x), x]));
    const escolhidas = e.indices.map((i) => agoraE.get(aberta.itens[i]));
    if (escolhidas.some((x) => !x || x.inicio.getTime() <= quando)) return proporSemana(S, uid, lido, canal, { janela, fuso, quando, antes: `${MUDOU}\n\n`, semNada: `${NADA_MAIS}\n\n`, jeito });
    const { abertos, recusa } = abrirAutorizacoes(uid, itensDaSemana(S, escolhidas, fuso, quando), canal);
    if (recusa) return recusa;
    const feito = await confirmar(uid, { itens: abertos, canal: String(canal), resumido: true, comeco });
    return deHoje && feito.feitos === n ? { ...feito, text: `${feito.text}${depoisDaResposta('tarefas', true, env)}` } : feito;
  }

  /** "Já fiz a 1", em resposta ao que ela mandou sozinha: conclui no Google Tarefas e propõe de novo o que sobrou. null = era outro assunto. */
  async function responderFeitas(S, uid, aberta, f, canal, fuso, now, privado) {
    const avisar = (aviso) => { perguntouQual = aberta.id; return { handled: true, text: aviso }; }; // a proposta continua aberta: a resposta vem na mensagem seguinte
    if ((f.duvida && f.nome === undefined) || f.invalido !== undefined) return avisar(quaisFeitas(S, f, aberta.itens).aviso);
    const t = await listarTarefas({ autenticador: deps.autenticador, env, fetchImpl: deps.fetchImpl, hosts: deps.hosts, estadoDaRota: deps.estadoDaRota, maxTarefas: 200 });
    if (!t.ok) return { handled: true, text: `Não consegui ler as tarefas do Google: ${textoDaFalha(t.motivo)}. Não concluí nada. Quando quiser tentar de novo, diga de novo o que já fez.` };
    const abertas = new Map(t.tarefas.map((x) => [assinaturaDaTarefa(S.chaveDoTitulo(x.titulo)), x.titulo]));
    const titulos = aberta.tarefas.map((a) => abertas.get(a) ?? null); const n = titulos.length;
    const dito = quaisFeitas(S, f, titulos);
    if (dito?.aviso) return avisar(dito.aviso);
    if (guardaDaProposta()?.aberta()?.id !== aberta.id || (!dito && f.talvez)) return null; // outra mensagem respondeu enquanto lia. Daqui até fechar() nada espera: dois "já fiz" juntos concluem uma vez só
    guardaDaProposta().fechar();
    const jeito = jeitoDaAberta(aberta);
    if (!dito) { if (aberta.texto) anotarTroca(uid, canal, jeito.fala, { handled: true, text: aberta.texto }); return null; }
    const r = await concluirFeitas(S, uid, dito.indices.map((i) => titulos[i]), canal, privado);
    if (!r.feito && !pendentes.has(uid) && (r.falhou || dito.indices.length < n)) {
      guardaDaProposta()?.reabrir(aberta);
      ditasDaProposta = { id: aberta.id, indices: dito.indices };
      return semConcluir(r, dito.indices, n);
    }
    if (!r.feito || dito.indices.length === n) return r;
    const janela = { de: new Date(aberta.de), ate: new Date(aberta.ate), dias: jeito.dias };
    const lido = await planejar(S, jeito.pedido, janela, fuso, now.getTime(), jeito.quais).catch(() => ({ falha: true }));
    if (lido.falha || !lido.plano.propostas.length) return r;
    return { ...proporSemana(S, uid, lido, canal, { janela, fuso, quando: now.getTime(), antes: `${r.text}\n\n`, jeito }), feito: true };
  }

  /** A proposta que ela mandou sozinha na DM e ainda espera a resposta, se a chave dela continua ligada. A do lembrete e a pergunta da permissão não são daqui (src/reminders/lembreteAdiado.js, src/core/avisos/fazerSozinha.js). */
  function abertaNaDm() {
    const a = guardaDaProposta()?.aberta();
    if (!a || ehAvisoDeLembrete(a.id) || tipoDaPermissao(a.id)) return null;
    return (ehAvisoPessoal(a.id) ? avisosComAcaoLigados(env) : semanaSozinhaLigada(env)) ? a : null;
  }

  /** O "organiza minha semana" do chat do Yui Desktop, que não passa pelo `rotear`: só a proposta da semana deste canal e o pedido novo. */
  async function rotearSemana({ text, userId, isOwner, canal = 'desconhecido', privado = false, now = new Date(agora()) }) {
    if (!semanaLigada(env) || !isOwner) return { handled: false };
    const uid = String(userId);
    const p = pendentes.get(uid);
    if (p?.escolher && p.canal === String(canal)) {
      const r = await responderPendencia(uid, p, normChars(String(text ?? '').trim()).trim(), canal);
      if (r) return r;
    }
    const { pedidoDeSemana } = await import('./semana.js');
    const s = pedidoDeSemana(text);
    return s ? tratarSemana(uid, s, canal, fusoDoGoogle(env), now, privado) : { handled: false };
  }

  /**
   * @param {{ text: string, userId: string, isOwner: boolean, now?: Date }} p
   * @returns {Promise<{ handled: boolean, text?: string, nota?: string, feito?: boolean, paraConversa?: boolean }>}
   *   `feito`: algo foi gravado e relido no Google; `paraConversa`: a frase traz dois pedidos e quem os separa é a conversa (nem lembrete ela vira)
   */
  async function rotear(p) {
    const r = await rotearPedido(p);
    if (p.isOwner) anotarTroca(String(p.userId), p.canal ?? 'desconhecido', p.text, r);
    return r;
  }

  async function rotearPedido({ text, userId, isOwner, canal = 'desconhecido', privado = false, conversa = false, now = new Date(agora()) }) {
    if (!escritaLigada(env) || !isOwner) return { handled: false };
    const uid = String(userId);
    const norm = normChars(String(text ?? '').trim()).trim() || (/[👍👌✅]/u.test(String(text ?? '')) ? 'ok' : ''); // só o joinha: vale como "ok", que confere de novo
    const recente = ultimoDe.get(uid);
    ultimoDe.delete(uid);
    const ultimo = recente && recente.canal === String(canal) && agora() - recente.em <= TROCA_VALE_MS ? recente.evento : null;
    const p = pendentes.get(uid);
    if (p) {
      const r = await responderPendencia(uid, p, norm, canal, { privado });
      if (r) return r;
    }
    const aberta = privado && conversa ? abertaNaDm() : null;
    if (aberta) {
      const r = await (ehAvisoDeChoque(aberta.id) ? responderChoque : responderSemanaSozinha)(uid, aberta, norm, canal, fusoDoGoogle(env), now, privado);
      if (r) return r;
    }
    if (semanaLigada(env)) {
      const { pedidoDeSemana } = await import('./semana.js');
      const s = pedidoDeSemana(text);
      if (s) return tratarSemana(uid, s, canal, fusoDoGoogle(env), now, privado);
    }
    const fuso = fusoDoGoogle(env);
    const alterar = alterarLigado(env);
    if (alterar) {
      // "qual deles?": a resposta com o número escolhe da lista; qualquer outra coisa a descarta
      const esc = escolhendo.get(uid);
      if (esc) {
        escolhendo.delete(uid);
        if (agora() < esc.expiraEm && esc.canal === String(canal)) {
          const n = NUMERO_RE.exec(norm);
          if (n) {
            const c = esc.candidatos[Number(n[1]) - 1];
            if (c) return esc.alt.tipo === 'cor' ? colorir(uid, esc.alt, [c], canal, fuso, now, criaDireto(privado)) : proporAlteracao(uid, esc.alt, c, canal, fuso, now);
            escolhendo.set(uid, esc);
            return { handled: true, text: `Não tem o número ${n[1]}. Responda um número de 1 a ${esc.candidatos.length} (ou não para desistir).`, pergunta: true };
          }
          if (NAO_RE.test(norm)) return { handled: true, text: 'Tudo bem, não mexi no Google.' };
          if (esc.alt.tipo === 'cor' && RE_TODOS.test(norm)) return colorir(uid, esc.alt, esc.candidatos, canal, fuso, now, criaDireto(privado));
        }
      }
      // "que cor?": a resposta com a cor; qualquer outra coisa deixa a pergunta cair
      const quer = esperando.get(uid);
      if (quer?.tipo === 'cor') {
        esperando.delete(uid);
        if (agora() < quer.expiraEm && quer.canal === String(canal)) {
          const cor = lerCor(text);
          if (cor) return colorir(uid, { ...quer.alt, cor }, quer.candidatos, canal, fuso, now, criaDireto(privado));
          if (NAO_RE.test(norm)) return { handled: true, text: 'Tudo bem, não mexi no Google.' };
        }
      }
      const alt = reconhecerAlteracao(text, now, fuso);
      if (alt) {
        const r = await tratarAlteracao(uid, alt, canal, fuso, now, { direto: criaDireto(privado), ultimo });
        if (r) return r;
      }
    }
    // "coloca na agenda ensaio amanhã às 19h na cor verde": a cor sai da frase antes de ler o resto
    const semCor = tirarCorDaCriacao(text);
    const comCor = semCor.cor ? reconhecerPedido(semCor.texto, now, fuso) : null;
    const cor = comCor?.itens?.length && comCor.tipo === 'agenda' || (comCor?.tipo === 'agenda-sem-horario' && (comCor.titulo || comCor.tituloSemDia)) ? semCor.cor : null;
    const frase = cor ? semCor.texto : text;
    const pedido = cor ? { ...comCor, ...(comCor.itens ? { itens: comCor.itens.map((i) => ({ ...i, cor })) } : {}) } : reconhecerPedido(text, now, fuso);
    // Lida pela metade, a frase não vira evento: com o laço da DM, a conversa resolve; sem ele, sai a proposta de sempre, com o "sim".
    const eDeCriar = pedido?.itens?.length > 0 || pedido?.tipo === 'tarefa';
    const outroPedido = pedido !== null && alterar && trazOutroComando(text, { tarefa: !pedido.tipo.startsWith('agenda') });
    const duvida = outroPedido ? 'conversa' : eDeCriar && criaDireto(privado) ? leituraDuvidosa({ texto: frase, itens: pedido.itens ?? [pedido], agora: now, fuso }) : null;
    if (duvida === 'conversa' && conversaResolve(conversa)) return { handled: false, paraConversa: true };
    const direto = criaDireto(privado) && duvida === null;
    if (pedido?.faltaDia && conversaResolve(conversa)) return { handled: false, paraConversa: true };
    if (!pedido || pedido.tipo === 'agenda-sem-horario') {
      // Pedido de evento com o texto do anúncio (ou à espera dele): "adiciona esse evento no meu calendário" + o post colado.
      const colado = await tratarEventoColado(uid, String(text ?? ''), canal, fuso, now, norm, privado, conversa);
      if (colado) return colado;
    }
    if (!pedido) return { handled: false };
    const escopos = escoposDeEscrita();
    if (pedido.tipo === 'agenda' || pedido.tipo === 'agenda-sem-horario') {
      if (!temEscopoDeEscrita(escopos, 'agenda')) return { handled: false, nota: TEXTO_SEM_LIBERACAO };
      if (pedido.tituloSemDia) esperando.set(uid, { tipo: 'quando', titulo: pedido.tituloSemDia, falta: pedido.faltaDia, ...(pedido.duracaoMin ? { duracaoMin: pedido.duracaoMin } : {}), ...(cor ? { cor } : {}), canal: String(canal), expiraEm: agora() + JANELA_MS });
      if (pedido.aviso) return { handled: true, text: pedido.aviso, ...(pedido.tituloSemDia ? { pergunta: true } : {}) };
      if (pedido.tipo === 'agenda-sem-horario' && pedido.titulo) {
        if (criaDireto(privado) && conversaResolve(conversa) && leituraDuvidosa({ texto: frase, itens: [{ titulo: pedido.titulo }], agora: now, fuso }) === 'conversa') return { handled: false, paraConversa: true };
        esperando.set(uid, { tipo: 'quando', titulo: pedido.titulo, ...(cor ? { cor } : {}), ...(pedido.dia ? { dia: chaveDoDia(pedido.dia, fuso) } : {}), canal: String(canal), expiraEm: agora() + JANELA_MS });
        if (pedido.dia) return { handled: true, text: `Que horas é "${pedido.titulo}", dia ${chaveDoDia(pedido.dia, fuso).split('-').reverse().join('/')}?`, pergunta: true };
        return { handled: true, text: `Para colocar "${pedido.titulo}" na agenda do Google preciso do dia e do horário. Qual é?`, pergunta: true };
      }
      if (pedido.tipo === 'agenda-sem-horario' || !pedido.itens.length) return { handled: true, text: 'Para colocar na agenda do Google preciso do dia e do horário (ex.: "coloca na agenda amanhã às 18h reunião").' };
      return proporEventos(uid, pedido.itens, canal, fuso, direto, now);
    }
    if (!temEscopoDeEscrita(escopos, 'tarefas')) return { handled: true, text: TEXTO_SEM_ESCOPO };
    if (pedido.tipo === 'tarefa' || pedido.tipo === 'tarefas') {
      const itens = (pedido.itens ?? [pedido]).map(({ titulo, prazo }) => ({
        toolId: 'google.tarefas.criar', params: { titulo, lista: '@default', ...(prazo ? { prazo } : {}) },
        linha: `**${titulo}**${prazo ? ` — prazo ${prazo.split('-').reverse().join('/')}` : ' — sem prazo'}, lista principal`,
        feito: `criei a tarefa "${titulo}"`, naoFeito: `criei a tarefa "${titulo}"`,
        feitoDireto: `criei a tarefa "${titulo}", ${prazo ? `prazo ${dmy(prazo)}` : 'sem prazo'}`,
      }));
      const hora = direto ? horaDita(text, (pedido.itens ?? [pedido]).map((i) => i.titulo)) : null;
      if (direto) { const r = await fazerAgora(uid, itens, canal); return hora ? { ...r, text: `${r.text}\nA tarefa do Google guarda só o dia, não a hora. Se quiser um aviso às ${hora}, me peça um lembrete.` } : r; }
      return propor(uid, itens, itens.length > 1 ? `Vou criar ${itens.length} tarefas no Google:` : 'Vou criar esta tarefa no Google:', canal);
    }
    const achada = await procurarTarefa({ autenticador: deps.autenticador, titulo: pedido.titulo, fetchImpl: deps.fetchImpl, hosts: deps.hosts });
    if (!achada.ok) return { handled: true, text: `Não consegui ler as tarefas do Google: ${textoDaFalha(achada.motivo)}.` };
    if (!achada.tarefa) return { handled: true, text: achada.varias ? `Achei mais de uma tarefa pendente com "${pedido.titulo}"; diga o nome completo.` : `Não achei tarefa pendente com "${pedido.titulo}" no Google.` };
    const t = achada.tarefa;
    const concluir = itemDeConcluir(t);
    if (direto) return fazerAgora(uid, [concluir], canal);
    return propor(uid, [concluir], 'Vou marcar como concluída esta tarefa do Google:', canal);
  }

  /** As últimas trocas daqui com esta pessoa neste canal (até 10 min), da mais antiga para a mais nova. */
  const trocas = (userId, canal) => (trocasDe.get(String(userId)) ?? []).filter((t) => t.canal === String(canal) && agora() - t.em <= TROCA_VALE_MS);

  /** A conta está conectada e pode escrever na agenda (ou nas tarefas)? */
  const podeEscrever = (recurso) => temEscopoDeEscrita(escoposDeEscrita(), recurso) === true;

  return { rotear, rotearSemana, montarSemanaSozinha, montarAviso, conferirFeito, desfazerFeito, podeEscrever, prepararMudanca, proporMudancas, mesmoNomeNoDia, trocas, pendente: (userId) => pendentes.has(String(userId)) || esperando.has(String(userId)) || escolhendo.has(String(userId)), descartar: (userId) => { esperando.delete(String(userId)); escolhendo.delete(String(userId)); ultimoDe.delete(String(userId)); descartar(userId); } };
}

let doProcesso = null;
/** O assistente do processo (preguiçoso: só é montado com a chave ligada). Usa a fachada da B2 com o executor do Google e o approvalManager do processo. */
export async function assistenteDoProcesso(env = process.env) {
  if (doProcesso) return doProcesso;
  const [{ criarFachada }, { getApprovalManager }, { googleDoProcesso }, { requestContextDoCore }] = await Promise.all([
    import('../../core/orquestracao/fachada.js'), import('../../core/security/approvalManager.js'), import('./index.js'), import('../../core/orquestracao/adaptadores.js'),
  ]);
  const aprovacoes = getApprovalManager();
  const autenticador = googleLigado(env) ? googleDoProcesso(env).autenticador : null;
  const fachada = criarFachada({ env, aprovacoes, execucaoLiberada: true, executar: autenticador ? executorDoGoogle({ autenticador, env }) : null });
  doProcesso = criarAssistenteDeEscrita({
    env, fachada, aprovacoes, autenticador,
    contexto: (userId) => requestContextDoCore({ userId, role: 'OWNER', memoryScope: 'none' }, { canal: 'discord', authLevel: 'discord-session' }),
  });
  return doProcesso;
}
export function reiniciarAssistenteParaTeste() { doProcesso = null; }

/** Ponto de uso do routeReminders: com a chave off devolve { handled: false } NA HORA, sem carregar nada. */
export async function routeEscritaGoogle({ text, userId, isOwner, canal, privado, conversa, now }, { env = process.env, assistente = null } = {}) {
  if (!escritaLigada(env) || !isOwner) return { handled: false };
  try {
    const a = assistente ?? (await assistenteDoProcesso(env));
    return await a.rotear({ text, userId, isOwner, canal, privado, conversa: conversa === true, now });
  } catch {
    return { handled: false };
  }
}

/** Ponto de uso do chat do Yui Desktop (só a semana); com a chave off devolve { handled: false } na hora. O erro depois do "sim" é tratado no lote. */
export async function routeSemanaGoogle({ text, userId, isOwner, canal, privado, now }, { env = process.env, assistente = null } = {}) {
  if (!semanaLigada(env) || !isOwner) return { handled: false };
  try {
    const a = assistente ?? (await assistenteDoProcesso(env));
    return await a.rotearSemana({ text, userId, isOwner, canal, privado, now });
  } catch {
    return { handled: false };
  }
}
