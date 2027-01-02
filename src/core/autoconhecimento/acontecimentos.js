// AUTOCONHECIMENTO, parte 5: o que ACONTECEU com ela ("por que você demorou?", "o que deu errado hoje?"), lido na hora dos próprios registros. Só leitura, sem IA e sem rede.
//
// De onde sai: o registro do dia (logs/app-AAAA-MM-DD.log), o de quedas (foraDoAr) e as propostas da automelhoria. Do registro só passam linhas de formato conhecido, e delas só a hora, o nome do
// modelo, a duração, a contagem e o tipo da falha: o texto de uma linha nunca vai adiante, porque pode ter conversa de alguém.
import path from 'node:path';
import { arquivosDoRegistro, criarAutomelhoria, lerFinal } from '../automelhoria/servico.js';
import { foraDoArLigado, horaCurta, lerForaDoAr, nomeDoDia, porque, quandoFoi } from '../foraDoAr/servico.js';
import { chaveDoDia, inicioDoDia, partesNoFuso, somarDias } from '../fuso.js';
import { rotuloDoProvedor } from './ias.js';
import { ondeLiga } from './ligar.js';

const DIA = 24 * 60 * 60 * 1000;
const POR_ARQUIVO = 1024 * 1024;

const modeloCurto = (v) => { const s = String(v ?? '').split('/').pop(); return s.length <= 60 && /^[\w.:@+-]+$/.test(s) && !/^\d+(?:\.\d+){3}/.test(s) ? s : ''; };
/** "omniroute/agnes/agnes-2.5" -> "agnes-2.5 (OmniRoute)". */
function nomeDaIa(id) {
  const s = String(id ?? ''); const provedor = s.includes('/') ? rotuloDoProvedor(s.split('/')[0]) : ''; const modelo = s.endsWith('/n/d') ? '' : modeloCurto(s); // n/d = o registro não soube o nome
  return `${modelo || 'sem nome no registro'}${provedor && provedor !== 'outro provedor' ? ` (${provedor})` : ''}`;
}
/** O tipo da falha em palavras; null = nem tentou (estava descansando de uma falha anterior). */
function motivoDaFalha(texto) {
  if (/nenhum provedor dispon[ií]vel|em descanso/.test(texto)) return null;
  for (const [r, o] of [[/prazo curto|sem resposta|demorou demais|lento/, 'demorou demais'], [/limite de uso|rate/, 'passou do limite de uso'], [/chave recusada|auth/, 'teve a chave recusada'], [/sem cr[eé]dito|credit/, 'ficou sem crédito'],
    [/vazia|empty/, 'respondeu vazio'], [/inexistente|model\b/, 'não existe mais'], [/pedido recusado|client/, 'recusou o pedido']]) if (r.test(texto)) return o;
  return 'teve uma falha no serviço dela';
}

const RE_LINHA = /^\[(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\] \[(\w+)\] (.*)$/;
/** Uma linha do registro vira [{ em, tipo, ... }] (vazio = formato que não interessa). O registro é escrito na hora do computador. */
export function lerLinha(linha) {
  const m = RE_LINHA.exec(linha);
  if (!m) return [];
  const em = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime(); const t = m[8];
  let x = /^\[Desktop\] agente: modelo (\S+) falhou em (\d+) ms \(([^)]*(?:\([^)]*\)[^)]*)*)\)/.exec(t);
  if (x) { const motivo = motivoDaFalha(x[3]); return [{ em, tipo: motivo ? 'ia' : 'pulou', modelo: nomeDaIa(x[1]), ms: Number(x[2]), motivo }]; }
  // nenhuma IA respondeu: o aviso fixo do agente, a rota que devolveu 503/504 e a conversa do Discord (a tentativa "com a letra no prompt" ainda tem outra depois dela)
  if (/^\[Desktop\] (?:agente: a IA falhou \(|[a-z]{2,20}: respondeu 50[34] \()/.test(t)) return [{ em, tipo: 'semResposta', onde: 'desktop' }];
  if (/^\[IA\] Falha no Gateway\b/.test(t) || /^\[Conversa\] a IA falhou (?:depois de o laço desistir, )?no passo \d+ \(/.test(t)) return [{ em, tipo: 'semResposta', onde: 'dm', dono: / dono=sim$/.test(t) }];
  x = /^\[AI\] backend=\S+ .*? (\d+)ms(?: |$)/.exec(t);
  if (x) {
    const falhas = / falhas=(\S+)/.exec(t)?.[1]?.split(',') ?? [];
    return [{ em, tipo: 'escreveu', ms: Number(x[1]) }, ...falhas.map((f) => /^(.+):(?:\d{3}|-):([\w/-]+)$/.exec(f)).filter(Boolean).map((f) => ({ em, tipo: 'ia', modelo: nomeDaIa(f[1]), ms: null, motivo: motivoDaFalha(f[2]) })).filter((f) => f.motivo)];
  }
  x = /^\[Resposta\] entrega (ok|FALHOU) .*?\bmodo=(\S+) canal=(\S+) duracao=(\d+)ms/.exec(t);
  if (x) return [x[1] === 'ok' ? { em, tipo: 'entregou', dono: x[3] === 'DM' && x[2] !== 'voz' && / dono=sim$/.test(t), ms: Number(x[4]) } : { em, tipo: 'naoEntregou' }];
  x = /^\[VOZ-LAT\] .*\btotal=(\d+)/.exec(t);
  if (x) return [{ em, tipo: 'falou', ms: Number(x[1]) }];
  if (/^\[(?:Bot|Cérebro)\] Desligando \(/.test(t)) return [{ em, tipo: 'desligou' }];
  if (m[7] === 'error') return [{ em, tipo: 'erro', area: /^\[([\p{L}][\p{L}-]{1,23})\]/u.exec(t)?.[1] ?? 'parte sem nome' }];
  return [];
}

/** Os acontecimentos entre dois instantes, do mais antigo ao mais novo. */
export function lerRegistro({ raiz = process.cwd(), de, ate }) {
  const arquivos = arquivosDoRegistro(path.resolve(raiz, 'logs'), { tipo: 'app', agora: ate, dias: Math.ceil((ate - de) / DIA) + 1 });
  const eventos = arquivos.flatMap((a) => lerFinal(a, POR_ARQUIVO).split(/\r?\n/).flatMap(lerLinha)).filter((e) => e.em >= de && e.em <= ate);
  // o erro de quem está sendo desligada (uma consulta cortada no meio) não é um problema dela
  const paradas = eventos.filter((e) => e.tipo === 'desligou').map((e) => e.em);
  return eventos.filter((e) => e.tipo !== 'erro' || !paradas.some((p) => e.em >= p - 1000 && e.em <= p + 10_000));
}

const tempo = (ms) => (ms < 950 ? 'menos de 1 s' : ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);
const vezes = (n) => `${n} vez${n > 1 ? 'es' : ''}`;
const lista = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l.at(-1)}` : l[0] ?? '');
const agrupar = (l, por) => { const g = new Map(); for (const x of l) g.set(por(x), [...(g.get(por(x)) ?? []), x]); return [...g].sort((a, b) => b[1].length - a[1].length); };

/** "agnes-2.5-flash (OmniRoute) falhou 11 vezes (demorou demais), a última hoje às 23:41": uma linha por IA. */
function linhasDasFalhas(eventos, quando, max) {
  return agrupar(eventos.filter((e) => e.tipo === 'ia'), (e) => e.modelo).slice(0, max).map(([modelo, l]) => {
    const perdido = l.reduce((n, e) => n + (e.ms ?? 0), 0);
    return `- A IA ${modelo} falhou ${vezes(l.length)} (${lista(agrupar(l, (e) => e.motivo).slice(0, 2).map(([m]) => m))}), a última ${quando(l.at(-1).em)}${perdido >= 1000 ? `; você perdeu ${tempo(perdido)} esperando por ela` : ''}.`;
  });
}
/** As vezes em que nenhuma IA respondeu num lugar. O aplicativo tenta de novo sozinho: o que veio em menos de 1 minuto é a mesma vez. */
function semResposta(eventos, onde) {
  return eventos.filter((e) => e.tipo === 'semResposta' && e.onde === onde).reduce((l, e) => { if (!l.length || e.em - l.at(-1).em > 60_000) l.push({ em: e.em }); else l.at(-1).em = e.em; return l; }, []);
}

/** O período pedido, como [começo, fim, nome]. */
function janela(periodo, agora, fuso) {
  const p = partesNoFuso(new Date(agora), fuso); const hoje = inicioDoDia(p.ano, p.mes, p.dia, fuso).getTime();
  if (periodo === 'semana') return [agora - 7 * DIA, agora, 'nos últimos 7 dias'];
  const o = somarDias(p, -1);
  return periodo === 'ontem' ? [inicioDoDia(o.ano, o.mes, o.dia, fuso).getTime(), hoje - 1, 'ontem'] : [hoje, agora, 'hoje'];
}

const linhaDaQueda = (p, agora, fuso) => `- Você ficou fora do ar ${quandoFoi(p, agora, fuso)}: ${porque(p.motivo).replace(/\bme\b/, 'te').replace('o meu programa', 'o seu programa')}.`;

/** Tudo o que deu errado entre dois instantes: [{ em, linha }], uma linha por tipo de coisa. */
function problemas(eventos, quedas, { quando, agora, fuso, max }) {
  const doTipo = (tipo) => eventos.filter((e) => e.tipo === tipo);
  const conta = (l, texto) => { return l.length ? [{ em: l.at(-1).em, linha: `- ${texto(l.length)}, a última ${quando(l.at(-1).em)}.` }] : []; };
  return [
    ...quedas.slice(-max).map((p) => ({ em: p.ate, linha: linhaDaQueda(p, agora, fuso) })),
    ...conta(semResposta(eventos, 'desktop'), (n) => `${vezes(n)} nenhuma IA respondeu no Desktop, e ele ficou sem a resposta`),
    ...conta(semResposta(eventos, 'dm'), (n) => `${vezes(n)} nenhuma IA respondeu no Discord, e saiu só um aviso`),
    ...conta(doTipo('naoEntregou'), (n) => `${vezes(n)} a resposta ficou pronta e não conseguiu ser entregue no Discord`),
    ...agrupar(doTipo('erro'), (e) => e.area).slice(0, max).map(([area, l]) => ({ em: l.at(-1).em, linha: `- Erro na área ${area}, ${vezes(l.length)}, o último ${quando(l.at(-1).em)}.` })),
    ...linhasDasFalhas(eventos, quando, max).map((linha) => ({ em: doTipo('ia').filter((e) => linha.startsWith(`- A IA ${e.modelo} falhou`)).at(-1)?.em ?? 0, linha })),
  ];
}

/** "Você errou": nada do registro interessa; o erro está na conversa. */
export const VOCE_ERROU = '[ELE DIZ QUE VOCÊ ERROU]: releia as últimas mensagens. Se errou, diga em poucas palavras o que foi e já corrija. Se não achar o erro, pergunte qual parte está errada. Não culpe a IA nem o sistema e não invente desculpa técnica.';

const NAO_INVENTE = 'Conte com palavras simples, sem ler a lista. Não invente outra causa: se ele fala de algo que não está aqui, diga que não achou no seu registro e pergunte o que ele viu.';

/** Por que a última resposta demorou. Na DM só vale o que foi para ELE (`dono=sim` no registro): a DM é aberta a outras pessoas. */
function daDemora(eventos, { porta, ultima, agora, fuso, quando, max }) {
  const naDm = porta === 'dm' ? eventos.filter((e) => e.tipo === 'entregou' && e.dono).at(-1) : null; const falhou = semResposta(porta === 'dm' ? eventos.filter((e) => e.dono) : eventos, porta === 'dm' ? 'dm' : 'desktop').at(-1);
  const fim = naDm?.em ?? ultima?.quando ?? null; const ms = naDm?.ms ?? ultima?.ms ?? null;
  const linhas = [];
  // depois da última resposta houve uma vez sem resposta nenhuma: foi essa a espera que ele sentiu
  if (falhou && falhou.em > (fim ?? 0) + 1500) linhas.push(`- A última vez em que você tentou responder por aqui foi ${quando(falhou.em)}, e nenhuma IA respondeu.`);
  else if (fim && Number.isFinite(ms) && agora - fim <= DIA) {
    const dentro = eventos.filter((e) => e.em >= fim - ms - 1500 && e.em <= fim + 1500); const falhas = dentro.filter((e) => e.tipo === 'ia'); const daIa = dentro.filter((e) => e.tipo === 'escreveu').reduce((n, e) => n + e.ms, 0);
    linhas.push(`- A sua última resposta por aqui ficou pronta ${quando(fim)} e levou ${tempo(ms)} desde a mensagem dele.`);
    if (falhas.length) linhas.push(...falhas.slice(0, max).map((f) => `- No meio disso, a IA ${f.modelo} ${f.motivo}${f.ms ? ` e gastou ${tempo(f.ms)}` : ''}; a resposta só veio depois.`));
    if (falhou && falhou.em >= fim - ms - 1500) linhas.push('- No fim, nenhuma IA respondeu, e ele recebeu só um aviso.');
    else if (!falhas.length) linhas.push(`- Nenhuma IA falhou nesse meio tempo${daIa ? `: a IA levou ${tempo(Math.min(daIa, ms))} para escrever, e o resto foi a sua parte (memória, ferramentas e envio)` : ': foi o tempo de pensar, das ferramentas que você usou e, se você pediu uma confirmação, da resposta dele'}.`);
  } else linhas.push('- Você não tem o tempo da sua última resposta por aqui (ela pode ter saído sem passar por uma IA, ou você reiniciou depois dela).');
  const faladas = eventos.filter((e) => e.tipo === 'falou' && agora - e.em <= DIA).map((e) => e.ms).sort((a, b) => a - b);
  if (faladas.length) linhas.push(`- Na chamada de voz, nas últimas 24 horas: ${faladas.length} resposta${faladas.length > 1 ? 's' : ''}, em geral ${tempo(faladas[Math.floor(faladas.length / 2)])} cada uma.`);
  const hoje = linhasDasFalhas(eventos.filter((e) => chaveDoDia(new Date(e.em), fuso) === chaveDoDia(new Date(agora), fuso)), quando, 2);
  return [...linhas, ...(hoje.length ? ['As IAs que falharam hoje:', ...hoje] : [])];
}

/** As últimas vezes em que ela ficou fora do ar (o registro guarda 30 dias). */
function dasQuedas(env, quedas, { agora, fuso, max }) {
  if (!foraDoArLigado(env)) return [`As suas quedas você não registra: essa parte está desligada. Liga ${ondeLiga('YUI_FORA_DO_AR')}.`];
  let l = []; try { l = quedas(); } catch { /* sem registro */ }
  if (!l.length) return ['Você não registrou nenhuma queda de mais de 2 minutos nos últimos 30 dias (ou desde que passou a anotar isso). Um reinício rápido, como o de uma atualização, não entra.'];
  return [`As últimas vezes em que você ficou fora do ar (${l.length} nos últimos 30 dias):`, ...l.slice(-max).map((p) => linhaDaQueda(p, agora, fuso)), 'Um reinício de menos de 2 minutos, como o de uma atualização, não entra.', NAO_INVENTE];
}

/** O que ela quer melhorar: as propostas que já fez ao dono e onde a própria nota é mais baixa. */
function daMelhoria(env, comparacao, desligadas) {
  let propostas = []; try { propostas = criarAutomelhoria({ env })?.listar() ?? []; } catch { /* sem propostas */ }
  const baixas = [...comparacao].sort((a, b) => a[1] - b[1]).slice(0, 4);
  return [propostas.length ? `Propostas suas esperando por ele: ${propostas.slice(-3).map((p) => `#${p.id} ${String(p.problema).slice(0, 140)}`).join('; ')}.` : 'Você não tem nenhuma proposta de melhoria aberta agora: nenhum erro se repetiu o bastante.',
    'Onde você está mais longe do que quer ser (nota de 0 a 5, estimada):', ...baixas.map((l) => `- ${l[0]}: ${l[1]}. Falta: ${l.at(-1)}.`),
    ...(desligadas.length ? [`Pronto, mas desligado: ${desligadas.join(', ')}.`] : []), 'Escolha UMA coisa daqui e diga por que ela vem primeiro para você. Nada muda sem ele mandar.'];
}

/**
 * As linhas do retrato para uma pergunta do tipo "aconteceu". Nunca lança; sem registro, diz que não tem.
 * @param {{ assunto: string, periodo?: string, detalhar?: boolean }} pergunta
 */
export function linhasDoQueAconteceu({ assunto, periodo = 'hoje', detalhar = false }, { env = process.env, raiz = process.cwd(), agora = Date.now(), fuso, porta = 'dm', ultima = null, curto = false, comparacao = [], desligadas = [], registro = lerRegistro, quedas = () => lerForaDoAr(env).periodos } = {}) {
  if (assunto === 'melhorar') return daMelhoria(env, comparacao, desligadas);
  if (assunto === 'queda') return dasQuedas(env, quedas, { agora, fuso, max: curto ? 2 : 5 });
  const quando = (t) => `${nomeDoDia(t, agora, fuso)} às ${horaCurta(t, fuso)}`; const max = curto ? 2 : detalhar ? 8 : 4;
  try {
    if (assunto === 'demora') return ['O que os seus registros dizem da demora:', ...daDemora(registro({ raiz, de: agora - DIA, ate: agora }), { porta, ultima, agora, fuso, quando, max }), NAO_INVENTE];
    const [de, ate, nome] = assunto === 'ultimo' ? [agora - 7 * DIA, agora, 'nos últimos 7 dias'] : assunto === 'falha' && periodo === 'hoje' ? [agora - DIA, agora, 'nas últimas 24 horas'] : janela(periodo, agora, fuso);
    const achados = problemas(registro({ raiz, de, ate }), quedas().filter((p) => p.ate >= de && p.de <= ate), { quando, agora, fuso, max });
    const semQuedas = foraDoArLigado(env) ? [] : ['As suas quedas você não registra: essa parte está desligada.'];
    if (!achados.length) return [`Nada de errado ficou registrado ${nome}.`, ...semQuedas, NAO_INVENTE];
    if (assunto === 'ultimo') return ['O último problema que você registrou, e o anterior de outro tipo:', ...achados.sort((a, b) => b.em - a.em).slice(0, 2).map((x) => x.linha), NAO_INVENTE];
    return [`O que deu errado com você ${nome}, pelos seus registros:`, ...achados.map((x) => x.linha), ...semQuedas, NAO_INVENTE];
  } catch { return ['Você não conseguiu ler os seus registros agora: diga isso, sem chutar a causa.']; }
}
