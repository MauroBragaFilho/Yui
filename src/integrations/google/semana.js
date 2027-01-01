// "ORGANIZA MINHA SEMANA": encaixa as tarefas abertas nos horários livres da agenda. Só contas e texto, por código: sem rede, sem env, sem log e sem IA.
// Quem lê o Google, pede o "sim" e cria os eventos é o assistenteEscrita.js. Os títulos ficam aqui e na resposta ao dono.
//   pedidoDeSemana(texto)                                       -> null | { periodo, faixas, duracaoMin, fimDeSemana }   (estrito: sobrou palavra = null)
//   janelaDaSemana(pedido, { agora, fuso })                     -> { de, ate, dias }
//   planejarSemana({ eventos, tarefas, janela, agora, fuso, pedido }) -> Plano
//   cabecalhoDaSemana / linhaDaProposta / rodapeDaSemana / semTarefas -> os textos
//   escolhaDaLista(norm, n)                                     -> null | { indices } | { invalido } | { ambiguo } | { duvida }
import { partesNoFuso, instanteNoFuso, somarDias, rotuloDoFuso } from '../../core/fuso.js';
import { formatarHora, formatarDia, dataDeHoje } from './fuso.js';
import { limparTexto } from './dados.js';
import { limparDeTerceiros } from '../../core/presencaViva/texto.js';
import { resolverPeriodo } from '../../core/inteligencia/periodo.js';
import { normChars } from '../../reminders/when.js';

export const MAX_PROPOSTAS = 7;
export const MAX_POR_DIA = 3;
export const MAX_NUM_DIA_SO = 5;
export const MARGEM_MIN = 15;
export const PASSO_MIN = 30;
export const FAIXAS_PADRAO = Object.freeze([Object.freeze([540, 720]), Object.freeze([840, 1080])]);
export const DURACAO_PADRAO = 60;
export const FOLGA_DO_PRAZO_DIAS = 7;

const MIN = 60_000;
const SOBREPOSICAO_MINIMA_MS = 5 * MIN; // as mesmas regras de conflito de choque.js
const BLOCO_DO_DIA_MS = 4 * 60 * MIN;

// ───────────────────────────── o pedido ─────────────────────────────
const MAX_FRASE = 200;
const SAUDACAO = /^(?:oi|ola|ei|opa|e ai|bom dia|boa tarde|boa noite)\b[ !.]*/;
const GENTILEZAS = /\b(?:por favor|por gentileza|pfv?|pra mim|para mim|ai|agora|(?:(?:voce|vc) )?(?:pode|consegue|poderia)|(?:quero|queria) que (?:voce|vc)|preciso que(?: (?:voce|vc))?|(?:eu )?(?:quero|queria|preciso|gostaria de)(?= (?:organizar|planejar|montar|arrumar|programar|encaixar|distribuir|dar)\b)|tem como|me ajud(?:a|e|ar) a|vamos|bora)\b/g;
const CONECTORES = new Set(['e', 'com', 'de', 'da', 'do', 'na', 'no', 'em', 'a', 'as', 'o', 'os', 'so', 'apenas', 'usando', 'tambem']);

const FDS = '(?:fim|final) de semana';
const INCLUI_FDS = new RegExp(`\\b(?:com|incluindo|inclusive|e|tambem(?: n[oa])?) (?:(?:o|no|na) )?(?:${FDS}|sabado(?: e (?:o )?domingo)?|domingo)\\b`, 'g');
const FAIXA_DITA = /\b(?:das?|entre(?: as?)?) (\d{1,2})(?:(?:h|:)(\d{2})?)?(?: horas?)? (?:as|a|e|ate(?: as?)?) (\d{1,2})(?:(?:h|:)(\d{2})?)?(?: horas?)?\b/g;
const PARTES_DO_DIA = [
  [/\b(?:de manha|pela manha|na parte da manha)\b/g, [480, 720]],
  [/\b(?:a tarde|de tarde|pela tarde|na parte da tarde)\b/g, [780, 1080]],
  [/\b(?:a noite|de noite|pela noite|na parte da noite)\b/g, [1140, 1320]],
];
// "às 8h" é horário, não duração: por isso o que vem logo depois de "as/a/das/ate" não conta
const DURACAO = /(?<!\b(?:as|a|das|ate) )\b(?:(?:de|em blocos de) )?(meia hora|(?:uma|duas|tres) horas?(?: e meia)?|\d{1,3} ?(?:minutos?|min)|\d{1,2} ?(?:horas?|hrs?|h)(?: ?(?:e )?(?:meia|\d{1,2}(?: ?(?:minutos?|min))?))?)(?![\w:/])(?: (?:(?:para|pra) cada(?: uma| tarefa)?|cada(?: uma(?: tarefa)?| tarefa)?|por tarefa))?/g;

const DIA_DA_SEMANA = '(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[ -]?feira)?';
const DET = '(?:(?:a|o|as|os) )?(?:(?:minha|meu|minhas|meus) )?';
// O objeto do pedido, logo depois do verbo. periodo: forte (dito) ou fraco ("meu dia" = hoje, se nada mais for dito).
const OBJETOS = [
  [`${DET}(?:proxima semana|semana que vem)`, () => ({ forte: 'semana que vem' })],
  [`(?:toda )?${DET}(?:(?:essa|esta) )?semana(?: (?:toda|inteira))?`, () => ({})],
  [`${DET}${FDS}`, () => ({ forte: 'fim de semana' })],
  [`${DET}agenda(?: do google)?`, () => ({})],
  [`${DET}tarefas(?: (?:abertas|pendentes))?`, () => ({})],
  [`${DET}dia de (amanha|hoje|${DIA_DA_SEMANA})`, (m) => ({ forte: m[2] ?? m[1] })],
  [`${DET}dia`, () => ({ fraco: 'hoje' })],
  [`(?:(?:a|o) )?(?:minha|meu) ${DIA_DA_SEMANA}`, (m) => ({ forte: m[1] })],
].map(([re, ler]) => [new RegExp(`^${re}(?![\\w-])`), ler]);

const ANTES = '(?:(?:para|pra|na|no|da|do|de|em|a|o) )?';
// A ordem importa: "semana que vem" e "fim de semana" antes de "semana", "depois de amanha" antes de "amanha".
const PERIODOS = [
  [`${ANTES}(?:proxima semana|semana que vem)`, 'semana que vem'],
  [`${ANTES}${FDS}`, 'fim de semana'],
  [`(?:(?:para|pra|na|da|de|nessa|nesta|dessa|desta) )?(?:(?:essa|esta) )?semana`, null],
  [`${ANTES}(?:dia de )?depois de amanha`, 'depois de amanha'],
  [`${ANTES}(?:dia de )?amanha`, 'amanha'],
  [`${ANTES}(?:dia de )?hoje`, 'hoje'],
  [`(?:para|pra|na|no|da|do|de|em) ${DIA_DA_SEMANA}`, undefined],
].map(([re, p]) => [new RegExp(`(?<![\\w-])${re}(?![\\w-])`, 'g'), p]);

const VERBOS_A = '(?:organiza|organize|organizar|planeja|planeje|planejar|monta|monte|montar|arruma|arrume|arrumar|programa|programe|programar)';
const VERBOS_C = '(?:encaixa|encaixe|encaixar|distribui|distribua|distribuir|espalha|espalhe|espalhar|coloca|coloque|colocar|poe|ponha|bota|bote|botar)';
// `objeto`: só estes objetos podem vir depois (null = o pedido já está inteiro; o resto é período)
const FORMAS = [
  [new RegExp(`^(?:acha|ache|achar|arruma|arrume|encontra|encontre) (?:um )?(?:horario|horarios|tempo) (?:para|pra|pras) (?:as )?(?:minhas )?tarefas\\b`), null],
  [new RegExp(`^${VERBOS_C} (?:as )?(?:minhas )?tarefas(?: (?:abertas|pendentes))? (?:na|no|nas|pela|durante a|nos horarios livres da) `), /\b(?:agenda|semana|dia)\b/],
  [new RegExp('^(?:da|dar|de) uma (?:organizada|arrumada|planejada) (?:na|no|nas) '), /./],
  [new RegExp(`^${VERBOS_A} `), /./],
];

function minutosDaDuracao(t) {
  if (t === 'meia hora') return 30;
  const porExtenso = /^(uma|duas|tres) horas?( e meia)?$/.exec(t);
  if (porExtenso) return { uma: 60, duas: 120, tres: 180 }[porExtenso[1]] + (porExtenso[2] ? 30 : 0);
  const m = /^(\d+) ?(min)?/.exec(t);
  if (m[2]) return Number(m[1]);
  const resto = /(meia|\d+)(?: ?(?:minutos?|min))?$/.exec(t.slice(m[0].length));
  return Number(m[1]) * 60 + (resto ? (resto[1] === 'meia' ? 30 : Number(resto[1])) : 0);
}
const limitarDuracao = (n) => Math.min(240, Math.max(15, n));

/** O pedido de organizar a semana, ou null. Reconhecedor estrito por resíduo: sobrou uma palavra que ele não conhece, não é daqui. */
export function pedidoDeSemana(texto) {
  const bruto = String(texto ?? '').trim();
  if (!bruto || bruto.length > MAX_FRASE || bruto.split(/\r?\n/).filter((l) => l.trim()).length > 1) return null;
  const arrumar = (s) => s.replace(/\s+/g, ' ').trim();
  let t = arrumar(normChars(bruto).replace(/[,;]/g, ' '));
  t = t.replace(SAUDACAO, '').replace(/^@?yui\b[ :!.-]*/, '').replace(SAUDACAO, '').replace(/ yui(?=[ .!?]*$)/, '').replace(/[ .!?]+$/, '');
  const tirar = (re, ao = () => {}) => { t = arrumar(t.replace(re, (...m) => { ao(m); return ' '; })); };

  tirar(GENTILEZAS);
  let incluiFds = false;
  tirar(INCLUI_FDS, () => { incluiFds = true; });
  const faixas = [];
  let faixaRuim = false;
  tirar(FAIXA_DITA, ([, h1, m1 = 0, h2, m2 = 0]) => {
    const de = Number(h1) * 60 + Number(m1); const ate = Number(h2) * 60 + Number(m2);
    if (Number(m1) > 59 || Number(m2) > 59 || ate > 1440 || ate - de < 30) faixaRuim = true;
    else faixas.push([de, ate]);
  });
  if (faixaRuim) return null;
  for (const [re, faixa] of PARTES_DO_DIA) tirar(re, () => faixas.push([...faixa]));
  let duracaoMin = null;
  tirar(DURACAO, (m) => { duracaoMin = limitarDuracao(minutosDaDuracao(m[1])); });

  let resto = null;
  let exige = null;
  for (const [re, objeto] of FORMAS) {
    const m = re.exec(t);
    if (m) { resto = t.slice(m[0].length).trim(); exige = objeto; break; }
  }
  if (resto === null) return null;
  const fortes = new Set();
  let fraco = null;
  if (exige) {
    let achou = null;
    for (const [re, ler] of OBJETOS) {
      const m = re.exec(resto);
      if (m && exige.test(m[0])) { achou = ler(m); resto = resto.slice(m[0].length).trim(); break; }
    }
    if (!achou) return null;
    if (achou.forte) fortes.add(achou.forte);
    fraco = achou.fraco ?? null;
  }
  t = resto;
  for (const [re, periodo] of PERIODOS) tirar(re, (m) => { if (periodo !== null) fortes.add(periodo ?? m[1]); });
  if (fortes.size > 1 || t.split(' ').some((p) => p && !CONECTORES.has(p))) return null;

  const periodo = [...fortes][0] ?? fraco;
  faixas.sort((a, b) => a[0] - b[0]);
  const juntas = [];
  for (const f of faixas) {
    const ultima = juntas[juntas.length - 1];
    if (ultima && f[0] <= ultima[1]) ultima[1] = Math.max(ultima[1], f[1]);
    else juntas.push(f);
  }
  return { periodo, faixas: juntas.length ? juntas : null, duracaoMin, fimDeSemana: incluiFds || periodo === 'fim de semana' };
}

/** A janela de dias do pedido (`de` = meia-noite do primeiro dia; `ate` exclusivo). */
export function janelaDaSemana(pedido, { agora, fuso }) {
  const j = resolverPeriodo({ periodo: pedido?.periodo ?? 'semana' }, { agora, fuso });
  return { de: j.de, ate: j.ate, dias: j.dias };
}

// ───────────────────────────── o plano ─────────────────────────────
const lista = (x) => (Array.isArray(x) ? x : []);
const chaveDe = ({ ano, mes, dia }) => `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
const partesDaChave = (k) => { const [ano, mes, dia] = k.split('-').map(Number); return { ano, mes, dia }; };
const maisDias = (k, n) => chaveDe(somarDias(partesDaChave(k), n));
const semanaDe = (k) => new Date(`${k}T12:00:00Z`).getUTCDay();
const ehDia = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`));

// Feriado nacional sai do plano da semana, como o fim de semana. Pedindo o dia ("organiza minha sexta"), vale.
const FERIADOS = new Set(['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']);
/** A Sexta-feira Santa do ano: dois dias antes da Páscoa (algoritmo gregoriano de Meeus). */
function sextaSanta(ano) {
  const a = ano % 19; const b = Math.floor(ano / 100); const c = ano % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return maisDias(chaveDe({ ano, mes: Math.floor(n / 31), dia: (n % 31) + 1 }), -2);
}
export const ehFeriado = (k) => FERIADOS.has(k.slice(5)) || k === sextaSanta(Number(k.slice(0, 4)));

const limparTitulo = (t) => (typeof t === 'string' ? limparTexto(t.replace(/[*_~`]/g, ' '), 100) : '');
/** O título para comparar; sem letra nem número ("🛒"), o próprio título. */
export const chaveDoTitulo = (t) => { const limpo = limparTitulo(t); return normChars(limpo).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || limpo; };

/** Os eventos em dado conferido: os com hora (em ms) e os de dia inteiro (dias [de, ate)). O que vier estranho fica de fora. */
export function lerEventos(eventos) {
  const comHora = []; const diaInteiro = [];
  for (const e of lista(eventos)) {
    if (!e || typeof e !== 'object') continue;
    const titulo = typeof e.titulo === 'string' ? e.titulo : '';
    const marcas = { titulo, livre: e.livre === true, bloqueia: e.bloqueia === true, semResposta: e.semResposta === true, ...(e.fixo === true ? { fixo: true } : {}) };
    if (e.diaInteiro) {
      if (!ehDia(e.inicio)) continue;
      diaInteiro.push({ ...marcas, de: e.inicio, ate: ehDia(e.ateDia) && e.ateDia > e.inicio ? e.ateDia : maisDias(e.inicio, 1) });
      continue;
    }
    const ini = Date.parse(e.inicio);
    if (!Number.isFinite(ini)) continue;
    const fimDito = Date.parse(e.fim);
    const temFim = Number.isFinite(fimDito) && fimDito > ini;
    comHora.push({ ...marcas, ini, fim: temFim ? fimDito : ini + 30 * MIN, temFim });
  }
  return { comHora, diaInteiro };
}

function conflitosDe(comHora, janela, agora) {
  const validos = comHora.filter((e) => e.temFim && !e.livre && !e.semResposta).sort((a, b) => a.ini - b.ini || a.fim - b.fim);
  const bloco = (a, b) => a.fim - a.ini >= BLOCO_DO_DIA_MS && a.ini <= b.ini && a.fim >= b.fim;
  const nome = (t) => limparDeTerceiros(t, 60).replace(/[*_~]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const saida = [];
  for (let i = 0; i < validos.length; i += 1) {
    for (let j = i + 1; j < validos.length; j += 1) {
      const a = validos[i]; const b = validos[j];
      if (b.ini >= a.fim) break;
      const fimDoCruzamento = Math.min(a.fim, b.fim);
      if (fimDoCruzamento - b.ini < SOBREPOSICAO_MINIMA_MS || b.ini >= janela.ate.getTime() || fimDoCruzamento <= Math.max(agora, janela.de.getTime())) continue;
      if (bloco(a, b) || bloco(b, a) || (a.ini === b.ini && nome(a.titulo) === nome(b.titulo))) continue;
      const so = (e) => ({ titulo: e.titulo, inicio: e.ini, fim: e.fim });
      saida.push({ a: so(a), b: so(b) });
    }
  }
  return saida;
}

/** A duração que o título diz: "30 min", "45 minutos" ou, só entre parênteses, "(1h)", "(1h30)", "(2 horas)". */
function duracaoDoTitulo(titulo) {
  const t = normChars(titulo);
  const horas = /\((\d{1,2}) ?(?:h|horas?)(?: ?(?:e )?(\d{1,2})(?: ?(?:minutos?|min))?)?\)/.exec(t);
  if (horas) return limitarDuracao(Number(horas[1]) * 60 + Number(horas[2] ?? 0));
  const min = /(?<![\d.,:h])\b(\d{1,3}) ?(?:minutos?|min)\b/.exec(t);
  return min ? limitarDuracao(Number(min[1])) : null;
}

/** As tarefas abertas que tinham hora marcada na agenda, a hora acabou depois de `desde` e elas continuam abertas. */
export function ficaramParaTras({ eventos, tarefas, desde, agora }) {
  const passaram = new Set(lerEventos(eventos).comHora.filter((e) => e.fim > desde && e.fim <= agora).map((e) => chaveDoTitulo(e.titulo)).filter(Boolean));
  return lista(tarefas).filter((t) => passaram.has(chaveDoTitulo(t?.titulo)));
}

export function planejarSemana({ eventos, tarefas, janela, agora, fuso, pedido }) {
  const faixas = pedido?.faixas ?? FAIXAS_PADRAO;
  const fimDeSemana = pedido?.fimDeSemana === true;
  const umDiaSo = janela.dias === 1;
  const hoje = dataDeHoje(agora, fuso);
  const ultimoDia = dataDeHoje(janela.ate.getTime() - 1, fuso);
  const { comHora, diaInteiro } = lerEventos(eventos);
  const ocupados = comHora.filter((e) => !e.livre || e.bloqueia);
  const instante = (k, minutos) => { const d = partesDaChave(k); return instanteNoFuso(d.ano, d.mes, d.dia, Math.floor(minutos / 60), minutos % 60, fuso).getTime(); };
  const minimo = agora + 30 * MIN;

  const dias = []; const diasFora = []; const livres = [];
  for (let k = dataDeHoje(janela.de, fuso); k <= ultimoDia; k = maisDias(k, 1)) {
    if (!umDiaSo && !fimDeSemana && [0, 6].includes(semanaDe(k))) continue;
    const toma = diaInteiro.find((e) => (!e.livre || e.bloqueia) && e.de <= k && k < e.ate);
    if (toma) { diasFora.push({ dia: k, titulo: toma.titulo }); continue; }
    if (!umDiaSo && ehFeriado(k)) { diasFora.push({ dia: k, feriado: true }); continue; }
    dias.push({ dia: k, quantas: 0 });
    const restam = faixas.map(([de, ate]) => [Math.max(instante(k, de), agora), instante(k, ate)]).filter(([, ate]) => ate > minimo);
    if (!restam.length) continue; // o dia já passou: nem aparece nos livres
    const vagos = [];
    for (const [de, ate] of restam) {
      let cursor = de;
      for (const o of [...ocupados].sort((a, b) => a.ini - b.ini)) {
        if (o.fim <= cursor || o.ini >= ate) continue;
        if (o.ini > cursor) vagos.push({ de: cursor, ate: o.ini });
        cursor = o.fim;
      }
      if (cursor < ate) vagos.push({ de: cursor, ate });
    }
    livres.push({ dia: k, faixas: vagos.filter((v) => v.ate - v.de >= 30 * MIN) });
  }

  const tomados = ocupados.map((o) => [o.ini, o.fim]);
  const vaga = (d, duracaoMin) => {
    if (d.quantas >= (umDiaSo ? MAX_NUM_DIA_SO : MAX_POR_DIA)) return null;
    for (const [de, ate] of faixas) {
      for (let m = Math.ceil(de / PASSO_MIN) * PASSO_MIN; m + duracaoMin <= ate; m += PASSO_MIN) {
        const ini = instante(d.dia, m); const fim = ini + duracaoMin * MIN;
        if (ini >= minimo && !tomados.some(([a, b]) => ini < b + MARGEM_MIN * MIN && fim + MARGEM_MIN * MIN > a)) return ini;
      }
    }
    return null;
  };

  const futuros = [
    ...comHora.filter((e) => e.fim > agora),
    ...diaInteiro.filter((e) => e.ate > hoje),
  ].map((e) => chaveDoTitulo(e.titulo));
  const limiteDoPrazo = maisDias(ultimoDia, FOLGA_DO_PRAZO_DIAS);
  const jaMarcadas = []; const semVaga = []; const abertas = [];
  let paraDepois = 0; let sobraram = 0;
  const validas = lista(tarefas)
    .map((t) => ({ titulo: limparTitulo(t?.titulo), vence: ehDia(t?.vence) ? t.vence : null }))
    .filter((t) => t.titulo);
  const emOrdem = [...validas.filter((t) => t.vence).sort((a, b) => a.vence.localeCompare(b.vence)), ...validas.filter((t) => !t.vence)];
  for (const t of emOrdem) {
    const chave = chaveDoTitulo(t.titulo);
    const i = chave ? futuros.indexOf(chave) : -1;
    if (i >= 0) { futuros.splice(i, 1); jaMarcadas.push(t.titulo); } else if (t.vence && t.vence > limiteDoPrazo) paraDepois += 1;
    else abertas.push(t);
  }

  const propostas = [];
  for (const t of abertas) {
    if (propostas.length >= MAX_PROPOSTAS) { sobraram += 1; continue; }
    const duracaoMin = pedido?.duracaoMin ?? duracaoDoTitulo(t.titulo) ?? DURACAO_PADRAO;
    const comVaga = dias.map((d) => ({ d, ini: vaga(d, duracaoMin) })).filter((x) => x.ini !== null);
    const menosCheio = (xs) => xs.reduce((melhor, x) => (!melhor || x.d.quantas < melhor.d.quantas ? x : melhor), null);
    let escolhido;
    if (t.vence && t.vence <= hoje) escolhido = comVaga[0];
    else if (t.vence && t.vence <= ultimoDia) escolhido = menosCheio(comVaga.filter((x) => x.d.dia <= t.vence)) ?? comVaga[0];
    else escolhido = menosCheio(comVaga);
    if (!escolhido) { semVaga.push(t.titulo); continue; }
    const { d, ini } = escolhido;
    d.quantas += 1;
    tomados.push([ini, ini + duracaoMin * MIN]);
    const situacao = !t.vence ? 'sem-prazo' : t.vence < hoje ? 'atrasada' : d.dia <= t.vence ? 'no-prazo' : dias.some((x) => x.dia <= t.vence) ? 'depois-do-prazo' : 'prazo-antes';
    propostas.push({ titulo: t.titulo, inicio: new Date(ini), duracaoMin, vence: t.vence, situacao });
  }
  propostas.sort((a, b) => a.inicio - b.inicio);

  return {
    propostas, conflitos: conflitosDe(comHora, janela, agora), jaMarcadas, semVaga, sobraram, paraDepois, diasFora, livres,
    faixas, duracaoMin: pedido?.duracaoMin ?? DURACAO_PADRAO, fimDeSemana,
  };
}

// ───────────────────────────── os textos ─────────────────────────────
const TETO_DA_MENSAGEM = 1900;
const FOLGA_DO_RESTO = 330; // o título, a frase "Vou marcar" e a pergunta, que não encolhem
// quanto encolher o que não é proposta nem pergunta, do mais completo ao mais curto (nomes: 0 = só a contagem)
const NIVEIS = [{ titulo: 60, nomes: 3, conflitos: 3 }, { titulo: 25, nomes: 3, conflitos: 3 }, { titulo: 25, nomes: 0, conflitos: 1 }, { titulo: 0, nomes: 0, conflitos: 0 }];

const diaEMes = (k) => `${k.slice(8, 10)}/${k.slice(5, 7)}`;
const nomeDeTerceiro = (t, max) => { const x = limparDeTerceiros(t, max).replace(/[*_~]/g, ' ').replace(/\s+/g, ' ').trim(); return x ? `“${x}”` : 'um compromisso'; };
const tarefasN = (n) => `${n} ${n === 1 ? 'tarefa' : 'tarefas'}`;

/** `solta`: a lista vai sem o título com os dias ("de seg. a dom."), então nada fala "destes dias". */
export function linhaDaProposta(p, { fuso, agora, solta = false } = {}) {
  const ini = p.inicio.getTime();
  const linha = `**${p.titulo}** — ${formatarDia(ini, fuso)}, ${formatarHora(ini, fuso)}–${formatarHora(ini + p.duracaoMin * MIN, fuso)}`;
  if (!p.vence) return linha;
  const quando = agora !== undefined && p.vence === dataDeHoje(agora, fuso) ? 'vence hoje' : `${p.situacao === 'atrasada' ? 'venceu' : 'vence'} em ${diaEMes(p.vence)}`;
  return `${linha} (${quando}${{ 'depois-do-prazo': ', não achei vaga antes', 'prazo-antes': solta ? '' : ', antes destes dias' }[p.situacao] ?? ''})`;
}

function linhasDosConflitos(plano, fuso, nivel) {
  const total = plano.conflitos.length;
  if (!total) return [];
  if (!nivel.conflitos) return [`Há ${total === 1 ? 'um cruzamento' : `${total} cruzamentos`} de compromissos nesses dias. Não mexi em nada.`];
  const um = (e) => `${nomeDeTerceiro(e.titulo, nivel.titulo)} (${formatarHora(e.inicio, fuso)}–${formatarHora(e.fim, fuso)})`;
  const linhas = plano.conflitos.slice(0, nivel.conflitos).map(({ a, b }) => `Dois compromissos se cruzam: ${formatarDia(b.inicio, fuso)}, ${um(a)} e ${um(b)}.`);
  if (total > linhas.length) linhas.push(`E mais ${total - linhas.length}.`);
  linhas[linhas.length - 1] += ' Não mexi em nenhum.';
  return linhas;
}

/** O que não virou proposta: já na agenda, sem vaga, para outra vez e dias fora. */
function linhasDasSobras(plano, fuso, nivel) {
  const linhas = [];
  const nomes = (rotulo, xs) => {
    if (!xs.length) return;
    if (!nivel.nomes) { linhas.push(`${rotulo}: ${tarefasN(xs.length)}.`); return; }
    const vistos = xs.slice(0, nivel.nomes).map((x) => limparTexto(x, nivel.titulo));
    linhas.push(`${rotulo}: ${vistos.join(', ')}${xs.length > vistos.length ? ` e mais ${xs.length - vistos.length}` : ''}.`);
  };
  nomes('Já na agenda', plano.jaMarcadas);
  nomes('Não coube', plano.semVaga);
  const outras = plano.sobraram + plano.paraDepois;
  if (outras) linhas.push(`Ficou para outra vez: mais ${tarefasN(outras)}.`);
  const fora = plano.diasFora;
  if (fora.length && !nivel.nomes) linhas.push(`Fora do plano: ${fora.length === 1 ? 'um dia, ocupado' : `${fora.length} dias, ocupados`} o dia todo ou feriado.`);
  else if (fora.length) {
    const vistos = fora.slice(0, nivel.nomes).map((d) => `${formatarDia(d.dia, fuso)} (${d.feriado ? 'feriado' : `${nomeDeTerceiro(d.titulo, nivel.titulo)} ocupa o dia todo`})`);
    linhas.push(`Fora do plano: ${vistos.join('; ')}${fora.length > vistos.length ? ` e mais ${fora.length - vistos.length}` : ''}.`);
  }
  return linhas;
}

const horaCurta = (min) => `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
const duracaoEscrita = (min) => (min < 60 ? `${min} minutos` : min % 60 ? horaCurta(min) : `${min / 60} ${min === 60 ? 'hora' : 'horas'}`);

function linhaDoUsado(plano, nivel) {
  const dias = [...plano.livres, ...plano.diasFora].map((d) => semanaDe(d.dia));
  const soFds = dias.every((d) => d === 0 || d === 6);
  const quais = dias.length < 2 ? '' : !plano.fimDeSemana ? 'dias úteis, ' : soFds ? 'o fim de semana, ' : 'todos os dias, ';
  const faixas = plano.faixas.map(([de, ate]) => `${de >= 60 && de < 120 ? 'da' : 'das'} ${horaCurta(de)} ${ate >= 60 && ate < 120 ? 'à' : 'às'} ${horaCurta(ate)}`).join(' e ');
  const peloTitulo = plano.propostas.some((p) => p.duracaoMin !== plano.duracaoMin) ? ', salvo as que dizem o tempo no nome' : '';
  const usado = `Usei ${quais}${faixas}, ${duracaoEscrita(plano.duracaoMin)} por tarefa${peloTitulo}.`;
  return nivel.titulo ? `${usado} Dá para pedir diferente: “organiza minha semana à noite, 30 minutos cada”.` : usado;
}

const FOLGA_DA_SOZINHA = 330; // o que a proposta que ela mandou sem ele pedir diz a mais (semanaSozinha.js)

/** O primeiro nível em que a mensagem inteira cabe: as propostas e a pergunta nunca são cortadas. */
function nivelQueCabe(plano, fuso, sozinha) {
  const propostas = plano.propostas.reduce((n, p) => n + linhaDaProposta(p, { fuso }).length + 4, 0);
  const tamanho = (nivel) => FOLGA_DO_RESTO + (sozinha ? FOLGA_DA_SOZINHA : 0) + propostas + [...linhasDosConflitos(plano, fuso, nivel), ...linhasDasSobras(plano, fuso, nivel), linhaDoUsado(plano, nivel)].join('\n').length;
  return NIVEIS.find((n) => tamanho(n) <= TETO_DA_MENSAGEM) ?? NIVEIS[NIVEIS.length - 1];
}

function linhaDoTitulo(plano, janela, fuso) {
  const de = janela.de.getTime();
  const periodo = janela.dias === 1 ? formatarDia(de, fuso) : `${formatarDia(de, fuso)} a ${formatarDia(janela.ate.getTime() - 1, fuso)}`;
  const nome = janela.dias === 1 ? 'Seu dia' : janela.dias === 2 && plano.fimDeSemana ? 'Seu fim de semana' : 'Sua semana';
  return `**${nome}** (${periodo}, ${rotuloDoFuso(fuso)})`;
}

/** `sozinha`: a proposta que ela mandou sem ele pedir. */
export function cabecalhoDaSemana(plano, { janela, fuso, sozinha = false }) {
  const n = plano.propostas.length;
  return [
    linhaDoTitulo(plano, janela, fuso), ...linhasDosConflitos(plano, fuso, nivelQueCabe(plano, fuso, sozinha)), '',
    `${sozinha ? 'Posso' : 'Vou'} marcar ${n === 1 ? 'este horário' : `estes ${n} horários`} na sua agenda do Google:`,
  ].join('\n');
}

/** `soSobras`: sem a linha de quais horas ela usou (as tarefas de hoje não são um "organiza minha semana"). */
export function rodapeDaSemana(plano, { fuso, sozinha = false, soSobras = false }) {
  const nivel = nivelQueCabe(plano, fuso, sozinha);
  return [...linhasDasSobras(plano, fuso, nivel), ...(soSobras ? [] : [linhaDoUsado(plano, nivel)])].join('\n');
}

const MOTIVOS = {
  'sem-tarefas': 'Não achei tarefa aberta no Google Tarefas para encaixar.',
  'ja-na-agenda': 'As tarefas abertas já estão na agenda.',
  'prazo-longe': 'As tarefas que faltam marcar só vencem bem mais para a frente, então ficaram para outra vez.',
  'sem-vaga': 'Não achei vaga para as tarefas nesses dias.',
};

/** A resposta quando não há proposta: o motivo e os horários livres. */
export function semTarefas(plano, { janela, fuso, motivo }) {
  const nivel = NIVEIS[0];
  const livres = plano.livres.map((d) => {
    const faixas = d.faixas.map((f) => `${formatarHora(f.de, fuso)}–${formatarHora(f.ate, fuso)}`).join(' e ');
    return `- ${formatarDia(d.dia, fuso)}: ${faixas || 'sem horário livre'}`;
  });
  return [
    linhaDoTitulo(plano, janela, fuso), ...linhasDosConflitos(plano, fuso, nivel), '',
    MOTIVOS[motivo] ?? MOTIVOS['sem-tarefas'], ...linhasDasSobras(plano, fuso, nivel),
    ...(livres.length ? ['Horários livres:', ...livres] : ['Não sobrou horário nesse período.']),
  ].join('\n');
}

// ───────────────────────────── a escolha na lista ─────────────────────────────
const ORDINAIS = ['primeir', 'segund', 'terceir', 'quart', 'quint', 'sext', 'setim'];
// ordinal só com artigo: "quinta" sozinho é o dia da semana
const ITEM = `(?:(?:(?:a|o) )?(?:numero )?\\d{1,2}|(?:a|o) (?:(?:${ORDINAIS.join('|')}|ultim)[ao]))`;
const ITENS = `(${ITEM}(?:(?: ?, ?(?:e )?| e | (?=\\d))${ITEM})*)`;
const FORA = new RegExp(`^(?:(?:todos|todas|tudo),? )?(?:menos|sem|exceto|tira|tire|nao (?:quero|marca|marque)) ${ITENS}$`);
const DENTRO = new RegExp(`^(?:(?:marca|marque) )?(?:(?:so|apenas|somente) )?${ITENS}$`);
// tudo: só palavras de "sim" e de "todos" ("os 3" só quando são 3). "ok" sozinho não marca: na dúvida, pergunta de novo
const PALAVRA_DE_TUDO = '(?:sim|pode|marca|marque|marcar|confirma|confirmo|todos|todas|tudo|(?:os|as) \\d+|por favor|pfv?|yui)';
const TUDO = new RegExp(`^${PALAVRA_DE_TUDO}(?: ${PALAVRA_DE_TUDO})*$`);
const QUASE_SIM = /^(?:sim(?: .{1,80})?|(?:ok|okay|isso|isso mesmo|beleza|blz|claro|certo|fechado|perfeito|pode ser|vai|manda ver|quero|quero sim|fechou|bora)(?: (?:por favor|yui))?|(?:pode |confirma |confirmo )+\d{1,2})$/;
const MEXER_NO_ITEM = new RegExp(`^(?:muda|mude|mudar|troca|troque|trocar|passa|passe|adia|adie|coloca|coloque|poe|bota|cancela|apaga|deixa) (?:(?:a|o) (?:numero )?\\d{1,2}|numero \\d{1,2}|\\d{1,2}$|(?:a|o) (?:${ORDINAIS.join('|')}|ultim)[ao])(?![\\w:/])(?! ?(?:h|horas?|min|minutos?)\\b)`);

// "já fiz", "terminei a 1", "sim, já concluí todas". "feito" sozinho pode ser "combinado", e "não fiz" não é "não, já fiz"
const COMECO_DO_FIZ = '(?:(?:sim|ah|opa|na verdade|yui|entao)[ ,.!]+|nao[ ,.!]+(?=(?:eu )?(?:so )?ja ))*(?:(?:eu|so|somente|apenas) )*';
const FEITO = '(?:(?:foi|foram|(?:es)?ta|(?:es)?tao) (?:feit|concluid|terminad)[oa]s?|foi|foram|feit[oa]s?)';
const JA_FEZ = new RegExp(`^${COMECO_DO_FIZ}(?:ja (fiz|terminei|conclui|acabei|finalizei|resolvi|${FEITO})|(fiz|terminei|conclui|acabei|finalizei|(?:es)?ta feit[oa]))(?![\\p{L}\\p{N}])[ ,]*(?:de (?:fazer|terminar|concluir|acabar)(?: |$))?(.*)$`, 'u');
/** "a 1 eu já fiz", "essa já foi", "a primeira eu fiz", "o relatório tá feito" */
const FEZ_NO_FIM = new RegExp(`^${COMECO_DO_FIZ}(.+?)[ ,]+(?:(?:eu )?ja (?:fiz|terminei|conclui|acabei|finalizei|resolvi|${FEITO})|eu (?:fiz|terminei|conclui|finalizei)|(?:foi|foram|(?:es)?ta|(?:es)?tao) (?:feit|concluid|terminad)[oa]s?)$`, 'u');
/** "marca a 1 como feita" */
const MARCA_COMO_FEITA = /^(?:pode )?(?:marca|marque|marcar|coloca|coloque|poe) (.+) como (?:feit|concluid|terminad)[oa]s?$/;
/** "já paguei o contador" é a tarefa "Pagar o contador": o verbo do título, no passado. */
const FEZ_COM_O_VERBO = new RegExp(`^${COMECO_DO_FIZ}(ja )?(?!(?:vai|foi|sei|aqui|ali|dali|daqui|lei|rei|pai|sai|cai|oi|ei|ai|yui)(?: |$))(\\p{L}+i|pus|trouxe)(?: (.+))?$`, 'u');
const NEGA = /(?:^| )(?:nao|nem|ainda|quase|sem|se|quando|que|quem|como|onde|porque|nunca)(?= |$)/;
const ENFEITE = /[ ,.!]+(?:(?:na|nesta|no|neste) (?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:[- ]feira)?|semana passada|(?:muito )?obrigad[oa]|obg|valeu|vlw|sim|viu|ta(?: bom)?|ok|k{2,}|(?:rs)+|(?:ha){2,}|por favor|pfv?|yui|(?<! d[eao] )(?:hoje|agora(?: ha pouco| mesmo)?|ontem)|mesmo|(?:mais )?cedo|(?:de|a) (?:manha|tarde|noite)|tambem|ne)$/;
const DEPOIS = /(?:^| )(?:mais (?:tarde|cedo)|depois|amanha|(?:de|a) (?:manha|tarde|noite)|(?:as|pelas) \d.*)$/;
const SEM_DIZER_QUAL = /^(?:(?:a|o|as|os|ess[ae]s?|est[ae]s?|isso|ela|ele|elas|eles|tarefas?|atividades?|ja|ai|yui)(?: |$))*$/;
const QUANTAS = { um: 1, duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7 };
const TIRA_DO_NOME = /^(?:(?:so|somente|apenas|a|o|as|os|de|do|da|no|na|com|pro|pra|para|ao|ess[ae]|tarefa) )+/;

/** O verbo do título no passado, do jeito que ele fala: "Pagar o contador" -> ["paguei"]. */
function noPassado(titulo) {
  const v = /^(\p{L}+?)(ar|er|ir|or)(?= |$)/u.exec(titulo);
  if (!v) return [];
  const [, raiz, fim] = v;
  const fora = { faz: 'fiz', traz: 'trouxe', p: 'pus', '': 'fui' }[raiz];
  if (fora) return [fora];
  return fim === 'ar' ? [`${raiz}ei`, raiz.replace(/g$/, 'gu').replace(/c$/, 'qu') + 'ei'] : [`${raiz}i`];
}

/**
 * "já fiz a 1", "terminei todas", "o relatório eu já fiz", "já paguei o contador" contra uma lista de `n` tarefas: { indices }, { nome } (falta achar: `qualFeita`), { invalido } ou { duvida }. null = não disse que fez.
 * `pergunta`: ele perguntou ("já fiz o relatório?"), não afirmou. `perguntou`: ela acabou de perguntar qual ele já fez, então "a 1" sozinho também é resposta (`talvez`: ou é outro assunto).
 */
export function feitasDaLista(norm, n, { perguntou = false } = {}) {
  const dito = String(norm ?? '').replace(/[^\p{L}\p{N}ªº%/:+\-,.!?()" ]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/[ ,]+(?:ta(?: bom)?|viu|ok)[ ?!.]*$/, '');
  const pergunta = dito.includes('?');
  const limpo = dito.replace(/\?+/g, ' ').replace(/\s+/g, ' ').trim();
  const r = lerFeitas(limpo, n);
  if (r) return pergunta ? { ...r, pergunta } : r;
  if (!perguntou || pergunta || /^(?:(?:sim|pode)[ ,]+)*(?:marca|marque|marcar)\b/.test(limpo)) return null;
  if (/^(?:sim|pode|ok|isso)(?: |$)/.test(limpo) || DEPOIS.test(limpo)) return { duvida: true }; // "a 1 mais tarde": não fez
  const t = semEnfeite(limpo) ? lerFeitas(`ja fiz ${limpo}`, n, true) : null;
  return t && { ...t, talvez: true };
}

/** Tira o que não muda o sentido do fim: "obrigado", "viu", "hoje cedo", "kkk". */
function semEnfeite(x) {
  let s = ` ${x}`.replace(/[ ,.!]+$/, '');
  for (let antes = ''; antes !== s;) { antes = s; s = s.replace(ENFEITE, '').replace(/[ ,.!]+$/, ''); }
  return s.trim();
}

const DO_DIA = / d[eao] (?:hoje|ontem|agora)$/; // "o relatório de ontem" pode ser outro
function lerFeitas(dito, n, sozinho = false) {
  const frase = semEnfeite(dito).replace(/(^| )(a|o) (um|dois|tres|quatro|cinco|seis|sete)(?= |$)/g, (_, a, b, c) => `${a}${b} ${QUANTAS[c]}`);
  if (/^(?:(?:ja )?(?:es)?ta )?(?:tudo|todas?) (?:ja )?(?:(?:es)?tao |(?:es)?ta )?feit[oa]s?$/.test(frase)) return { indices: Array.from({ length: n }, (_, i) => i) };
  const m = JA_FEZ.exec(frase);
  const inverso = m ? null : FEZ_NO_FIM.exec(frase) ?? MARCA_COMO_FEITA.exec(frase);
  if (inverso && NEGA.test(inverso[1])) return null;
  if (!m && !inverso) {
    if (/^(?:a|o|as|os|numero) \d.* ja (?:fiz|terminei|conclui)(?![\p{L}\p{N}])/u.test(frase)) return { duvida: true }; // "a 1 já fiz, marca a 2"
    const v = FEZ_COM_O_VERBO.exec(frase);
    if (!v || (!v[1] && !v[3])) return null;
    const inteiro = (v[3] ?? '').replace(TIRA_DO_NOME, ''); const nome = inteiro.replace(DO_DIA, '');
    return NEGA.test(` ${nome}`) ? null : { nome, verbo: v[2], ...(v[1] ? { ja: true } : {}), ...(nome !== inteiro ? { duvida: true } : {}) };
  }
  const resto = (m ? m[3] : inverso[1]).trim().replace(/^(?:(?:isso|hoje|ontem|agora)(?: cedo| mesmo)?[ ,]+)+(?=(?:a|o|as|os) )/, '');
  if (m?.[1] === 'resolvi' && /^\p{L}+[aeio]r(?: |$)/u.test(resto)) return null; // "já resolvi ligar para o dentista": decidiu, não fez
  const todas = Array.from({ length: n }, (_, i) => i);
  if (SEM_DIZER_QUAL.test(resto)) return n === 1 ? { indices: todas } : { duvida: true };
  if (/^(?:todas(?: elas)?|todos(?: eles)?|(?:isso )?tudo(?: isso)?(?: ai)?|ambas|ambos)$/.test(resto)) return { indices: todas };
  const q = /^(?:todas )?(?:as|os) (\d|duas|dois|tres|quatro|cinco|seis|sete)( primeir[ao]s| ultim[ao]s)?(?: tarefas)?$/.exec(resto);
  if (q) { const k = QUANTAS[q[1]] ?? Number(q[1]); return k === n ? { indices: todas } : q[2] && k >= 1 && k < n ? { indices: q[2].includes('p') ? todas.slice(0, k) : todas.slice(-k) } : { duvida: true }; }
  if (n > 1 && !sozinho && /^\d$/.test(resto)) return { duvida: true }; // "fiz 2": a número 2 ou duas delas?
  if (/^(?:quase (?:tudo|todas)|metade|(?:uma|duas|algumas)(?: delas)?)$/.test(resto)) return { duvida: true };
  const e = FORA.test(resto) || DENTRO.test(resto) ? escolhaDaLista(resto, n) : null;
  if (e?.indices?.length && !/^marc|^marque/.test(resto)) return { indices: e.indices };
  if (e?.invalido !== undefined) return { invalido: e.invalido };
  if (e || /(?:^| )(?:a|o|numero) \d{1,2}(?!\d| ?(?:h|horas?|min|minutos?)(?![a-z]))/.test(resto)) return { duvida: true };
  const nome = resto.replace(TIRA_DO_NOME, '').replace(DO_DIA, '');
  if (nome.length < 3 || /^nao(?: |$)/.test(nome) || m?.[1] === 'foi') return null; // "já foi ao mercado" pode ser outra pessoa
  if (DO_DIA.test(resto) || (inverso && / ja (?:foi|foram)$/.test(frase))) return { nome, duvida: true }; // "a mãe já foi": foi embora?
  return m && /^de /.test(resto) ? { nome, inicio: true } : { nome }; // "acabei de jantar" não é a tarefa "Comprar o jantar"
}

/**
 * Quais dos títulos (null = já não está aberta) são o que ele disse que fez, por palavras inteiras: { indices, duvida? }. "o relatório e o contador" são duas;
 * `duvida`: o nome serve para mais de uma, só parte do que ele disse está na lista, ou o verbo é outro ("já mandei o relatório" e a tarefa é "Enviar relatório").
 */
export function qualFeita(f, titulos) {
  const inteiro = casarFeita(f, titulos);
  if (inteiro.length) return inteiro.length > 1 ? { indices: inteiro, duvida: true } : { indices: inteiro };
  const partes = f.nome.split(/ e |, /).filter(Boolean);
  if (partes.length > 1) {
    const achadas = partes.map((p, i) => {
      const v = i ? FEZ_COM_O_VERBO.exec(p) : null;
      const dela = v?.[3] ? { nome: v[3], verbo: v[2] } : { ...f, nome: p.replace(/^(?:ja )?(?:fiz|terminei|conclui|acabei|finalizei) /, '') };
      return casarFeita({ ...dela, nome: dela.nome.replace(TIRA_DO_NOME, '') }, titulos);
    });
    const indices = [...new Set(achadas.flat())].sort((a, b) => a - b);
    if (indices.length) return achadas.every((a) => a.length === 1) ? { indices } : { indices, duvida: true };
  }
  const outroVerbo = f.verbo && f.ja && f.nome.length >= 3 ? casarFeita({ nome: f.nome }, titulos) : [];
  return outroVerbo.length ? { indices: outroVerbo, duvida: true } : { indices: [] };
}

function casarFeita({ nome, inicio, verbo }, titulos) {
  const palavras = (t) => chaveDoTitulo(t.replace(/\[[^\]]*\]/g, ' ')) || chaveDoTitulo(t);
  const alvo = nome.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!alvo && !verbo) return [];
  const casam = titulos.map((t, i) => ({ i, t: t ? palavras(t) : '' })).filter(({ t }) => t && (!alvo || ` ${t} `.includes(` ${alvo} `)) && (!inicio || t.startsWith(alvo)) && (!verbo || noPassado(t).includes(verbo)));
  const iguais = casam.filter(({ t }) => t === alvo);
  return (iguais.length ? iguais : casam).map(({ i }) => i);
}

/** "só 1 e 3", "menos a 2"... contra uma lista de `n` itens. Índices a partir de 0. Sobrou palavra desconhecida = null; "a quinta" pode ser o dia = { ambiguo }; parece resposta, mas não dá para marcar com certeza = { duvida }. */
export function escolhaDaLista(norm, n) {
  const t = String(norm ?? '').replace(/\s+/g, ' ').replace(/[ .!]+$/, '').replace(/,? (?:por favor|pf|pfv)$/, '').trim().replace(/^sim[ ,]+/, '');
  const todos = Array.from({ length: n }, (_, i) => i);
  const fora = FORA.exec(t);
  const m = fora ?? DENTRO.exec(t);
  if (!m) {
    const s = String(norm ?? '').replace(/[ ,.!]+/g, ' ').trim();
    if (TUDO.test(s) && /\b(?:sim|pode|marca|marque|marcar|confirma|confirmo|todos|todas|tudo)\b/.test(s)) return (s.match(/\d/g) ?? []).every((d) => Number(d) === n) ? { indices: todos } : { duvida: 'qual' };
    return MEXER_NO_ITEM.test(s) ? { duvida: 'mudar' } : QUASE_SIM.test(s) ? { duvida: 'qual' } : null;
  }
  const numeros = m[1].match(new RegExp(ITEM, 'g')).map((item) => {
    const d = /\d+/.exec(item);
    if (d) return Number(d[0]);
    const palavra = item.split(' ').pop().slice(0, -1);
    return palavra === 'ultim' ? n : ORDINAIS.indexOf(palavra) + 1;
  });
  const ambiguo = m[1].match(/(?<![\w])a (?:segunda|quarta|quinta|sexta)(?!\w)/);
  if (ambiguo) return { ambiguo: ambiguo[0] }; // o item 5 ou a quinta-feira? Quem chama pergunta o número
  const invalido = numeros.find((x) => x < 1 || x > n);
  if (invalido !== undefined) return { invalido };
  const ditos = new Set(numeros.map((x) => x - 1));
  return { indices: todos.filter((i) => ditos.has(i) !== Boolean(fora)) };
}
