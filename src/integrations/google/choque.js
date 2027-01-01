// DOIS COMPROMISSOS QUE SE CRUZAM: achar o par, procurar o horário livre mais perto para cada um que dá para mudar e escrever os textos. Só contas e texto, por código: sem rede,
// sem env, sem log e sem IA. Os títulos ficam aqui e na mensagem ao dono.
//   conflitosDaAgenda({ eventos, agora, fuso })        -> os avisos, do mais próximo ao mais distante (quem usa: src/cerebro/avisosPessoais.js)
//   opcoesDoChoque({ par, eventos, agora, fuso })      -> [{ titulo, inicio, fim, novo }]  (até duas: uma para cada compromisso que dá para mudar)
// Quem lê o Google, pede a autorização e muda o evento é o assistenteEscrita.js, e só depois da resposta do dono.
import crypto from 'node:crypto';
import { partesNoFuso, instanteNoFuso, inicioDoDia, somarDias, chaveDoDia } from '../../core/fuso.js';
import { limparDeTerceiros } from '../../core/presencaViva/texto.js';
import { limparFala, semEnfeites } from '../../core/avisos/resposta.js';
import { ANTECEDENCIA_SOZINHA_MS, assinaturaDoLugar, seNaoEra } from '../../core/avisos/fazerSozinha.js';
import { formatarDia, formatarHora } from './fuso.js';
import { lerEventos, ehFeriado, MARGEM_MIN, PASSO_MIN } from './semana.js';

const MIN = 60_000;
/** O conflito precisa estar a pelo menos isto de distância: mais perto, o aviso de 15 minutos do Google já resolve. */
export const ANTECEDENCIA_MS = 45 * MIN;
export const SOBREPOSICAO_MINIMA_MS = 5 * MIN;
/** Compromisso deste tamanho que contém o outro inteiro é um bloco do dia ("trabalho, 8h às 18h"), não um conflito. */
export const BLOCO_DO_DIA_MS = 4 * 60 * MIN;
const TITULO_MAX = 60;
const SEM_TITULO = '(sem título)'; // como a leitura da agenda mostra o evento sem nome

const resumo = (...partes) => crypto.createHash('sha256').update(JSON.stringify(partes)).digest('hex').slice(0, 20);
export const tituloLimpo = (t) => limparDeTerceiros(t, TITULO_MAX).replace(/[*_~]/g, ' ').replace(/\s+/g, ' ').trim();
export const entreAspas = (t, semNome) => { const x = tituloLimpo(t); return x ? `“${x}”` : semNome; };
const chave = (t) => tituloLimpo(t).toLowerCase();
/** `a` é um bloco do dia que já contém `b`. */
const bloco = (a, b) => a.fim - a.ini >= BLOCO_DO_DIA_MS && a.ini <= b.ini && a.fim >= b.fim;

/** Dois compromissos com hora marcada que se cruzam, hoje ou amanhã. Devolve os avisos, do mais próximo ao mais distante. `abertura`: a frase sem o conselho do fim; `par`: os dois, só em RAM. `antecedencia`: quanto falta, no mínimo, para o segundo começar. `dito`: o instante em que a frase sai, para o "hoje" e o "amanhã" dela. */
export function conflitosDaAgenda({ eventos = [], agora, fuso, antecedencia = ANTECEDENCIA_MS, dito = agora }) {
  const comHora = (Array.isArray(eventos) ? eventos : [])
    .filter((e) => e && !e.diaInteiro && e.fim && !e.livre && !e.semResposta)
    .map((e) => ({ id: e.id, titulo: e.titulo, serie: e.serie === true, fixo: e.fixo === true, ini: Date.parse(e.inicio), fim: Date.parse(e.fim) }))
    .filter((e) => Number.isFinite(e.ini) && Number.isFinite(e.fim) && e.fim > e.ini)
    .sort((a, b) => a.ini - b.ini || a.fim - b.fim);
  const viraODia = (n, t) => { const p = partesNoFuso(t, fuso); const d = somarDias({ ano: p.ano, mes: p.mes, dia: p.dia }, n); return inicioDoDia(d.ano, d.mes, d.dia, fuso).getTime(); };
  const amanhaDe = viraODia(1, dito);
  const amanhaAte = viraODia(2, agora);
  const saida = [];
  for (let i = 0; i < comHora.length; i += 1) {
    for (let j = i + 1; j < comHora.length; j += 1) {
      const a = comHora[i]; const b = comHora[j];
      if (b.ini >= a.fim) break; // em ordem de início: daqui para a frente ninguém mais cruza com `a`
      const cruza = Math.min(a.fim, b.fim) - b.ini;
      if (cruza < SOBREPOSICAO_MINIMA_MS || b.ini < agora + antecedencia || b.ini >= amanhaAte) continue;
      if (bloco(a, b) || bloco(b, a)) continue;
      if (a.ini === b.ini && chave(a.titulo) === chave(b.titulo)) continue; // o mesmo compromisso duas vezes na agenda
      const dia = b.ini >= amanhaDe ? 'amanhã' : 'hoje';
      const A = entreAspas(a.titulo, 'um compromisso'); const B = entreAspas(b.titulo, 'outro compromisso');
      const abertura = a.ini === b.ini
        ? `Olhei sua agenda e ${dia} tem dois compromissos às ${formatarHora(a.ini, fuso)}: ${A} e ${B}.`
        : `Olhei sua agenda e ${dia} dois compromissos se cruzam: ${A}, das ${formatarHora(a.ini, fuso)} às ${formatarHora(a.fim, fuso)}, e ${B}, que começa às ${formatarHora(b.ini, fuso)}.`;
      // dois compromissos que se repetem e sempre se cruzam: o dono já sabe, então a data fica fora do id e o aviso vem uma vez só
      const quando = a.serie && b.serie ? [a, b].flatMap((e) => [partesNoFuso(e.ini, fuso).semana, formatarHora(e.ini, fuso)]) : [a.ini, a.fim, b.ini, b.fim];
      saida.push({
        id: `p:conflito:${resumo(quando, chave(a.titulo), chave(b.titulo))}`, tipo: 'conflito', em: b.ini, texto: `${abertura} Se não der para fazer os dois, vale mudar um deles.`, abertura, par: [a, b],
        historico: `Avisei o dono de um choque de horários na agenda dele (${dia}). Os detalhes ficaram só naquela mensagem.`,
      });
    }
  }
  return saida.sort((x, y) => x.em - y.em);
}

// ───────────────────────────── o horário livre mais perto ─────────────────────────────
/** As horas em que ela propõe um compromisso; se ele já era mais cedo ou mais tarde que isso, a hora dele também vale. */
const DIA_DE = 8 * 60;
const DIA_ATE = 21 * 60;
/** Sem vaga no próprio dia, procura nos dias seguintes até este. */
export const DIAS_ADIANTE = 3;
/** O compromisso (o antigo e o novo) precisa começar depois disto: ninguém muda o que já está em cima da hora. */
const FOLGA_MS = 30 * MIN;

const diaDe = (k) => { const [ano, mes, dia] = k.split('-').map(Number); return { ano, mes, dia }; };
const maisDias = (k, n, fuso) => { const d = somarDias(diaDe(k), n); return chaveDoDia(instanteNoFuso(d.ano, d.mes, d.dia, 12, 0, fuso), fuso); };
const fimDeSemana = (k) => [0, 6].includes(new Date(`${k}T12:00:00Z`).getUTCDay());

/**
 * Os horários livres de um compromisso, do dia dele para a frente: [{ ini, longe }] do primeiro dia que tiver algum (`todos`: de todos os dias), sem ordem de preferência.
 * `folga`: quanto falta, no mínimo, para o novo horário começar.
 */
function horariosLivres(e, { comHora, diaInteiro, agora, fuso, folga = FOLGA_MS, todos = false }) {
  let tirei = false; // o próprio compromisso não ocupa o lugar dele (uma vez só: outro igualzinho continua contando)
  const tomados = comHora.filter((x) => !x.livre || x.bloqueia).filter((x) => {
    if (tirei || x.ini !== e.ini || x.fim !== e.fim || x.titulo !== e.titulo) return true;
    tirei = true; return false;
  });
  // o "trabalho, 8h às 18h" que já o continha não impede um horário inteiro dentro dele; um voo, um convite ou o tempo de foco impedem
  const cabeDentro = (x, ini, fim) => bloco(x, e) && !x.fixo && !x.bloqueia && !x.semResposta && ini >= x.ini && fim <= x.fim;
  const folgaEntre = MARGEM_MIN * MIN;
  const dia = chaveDoDia(e.ini, fuso);
  const p = partesNoFuso(e.ini, fuso);
  const original = p.hora * 60 + p.minuto;
  const duracao = Math.round((e.fim - e.ini) / MIN);
  const de = Math.min(DIA_DE, Math.floor(original / PASSO_MIN) * PASSO_MIN);
  const ate = Math.min(Math.max(DIA_ATE, original + duracao), 24 * 60);
  const saida = [];
  for (let n = 0; n <= DIAS_ADIANTE && (todos || !saida.length); n += 1) {
    const k = n ? maisDias(dia, n, fuso) : dia;
    if (n && ((fimDeSemana(k) && !fimDeSemana(dia)) || ehFeriado(k) || diaInteiro.some((x) => (!x.livre || x.bloqueia) && x.de <= k && k < x.ate))) continue;
    const d = diaDe(k);
    for (let m = de; m + duracao <= ate; m += PASSO_MIN) {
      const ini = instanteNoFuso(d.ano, d.mes, d.dia, Math.floor(m / 60), m % 60, fuso).getTime();
      const fim = ini + duracao * MIN;
      if (ini < agora + folga || ini === e.ini || tomados.some((x) => ini < x.fim + folgaEntre && fim + folgaEntre > x.ini && !cabeDentro(x, ini, fim))) continue;
      saida.push({ ini, longe: Math.abs(m - original) });
    }
  }
  return saida;
}
/** O mais perto da hora original; no empate, o mais tarde. null = não há. */
const maisPerto = (horarios) => horarios.reduce((a, b) => (!a || b.longe <= a.longe ? b : a), null)?.ini ?? null;
/** Dá para mudar: é só dele, tem nome e não se repete. Ficam de fora a série, o convite, o que tem convidados e o que o Gmail pôs na agenda (voo, reserva). */
const daParaMudar = (e) => !e.fixo && !e.serie && Boolean(e.titulo) && e.titulo !== SEM_TITULO;
const opcao = (e, novo) => ({ id: e.id, titulo: e.titulo, inicio: e.ini, fim: e.fim, novo });

/** O que dá para propor: um horário livre para cada compromisso do par que é só dele e que não está em cima da hora. O mais curto vem primeiro: é o mais fácil de mudar. */
export function opcoesDoChoque({ par, eventos, agora, fuso }) {
  const { comHora, diaInteiro } = lerEventos(eventos);
  return par
    .filter((e) => daParaMudar(e) && e.ini >= agora + FOLGA_MS)
    .map((e) => opcao(e, maisPerto(horariosLivres(e, { comHora, diaInteiro, agora, fuso }))))
    .filter((o) => o.novo !== null)
    .sort((a, b) => (a.fim - a.inicio) - (b.fim - b.inicio) || b.inicio - a.inicio);
}

/** A mudança proposta sem o título legível: serve para saber, na hora da resposta, se ela continua a mesma. */
export const assinaturaDaOpcao = (o) => resumo('choque', o.titulo, o.inicio, o.fim, o.novo);

/** A opção que o dono aprovou, achada pela assinatura: só se o compromisso ainda não começou e o horário proposto continua livre (mesmo que tenha aberto outro mais perto). null = já não serve. */
export function opcaoAssinada({ par, eventos, agora, fuso, assinatura }) {
  const { comHora, diaInteiro } = lerEventos(eventos);
  for (const e of par.filter((x) => daParaMudar(x) && x.ini > agora)) {
    const h = horariosLivres(e, { comHora, diaInteiro, agora, fuso, folga: MIN, todos: true }).find(({ ini }) => assinaturaDaOpcao(opcao(e, ini)) === assinatura);
    if (h) return opcao(e, h.ini);
  }
  return null;
}

// ───────────────────────────── os textos ─────────────────────────────
const nomeDaOpcao = (o) => tituloLimpo(o.titulo) || 'compromisso sem nome';
function linhaDaOpcao(o, fuso) {
  const faixa = (ini) => `${formatarHora(ini, fuso)}–${formatarHora(ini + (o.fim - o.inicio), fuso)}`;
  const outroDia = chaveDoDia(o.inicio, fuso) !== chaveDoDia(o.novo, fuso);
  return `**${nomeDaOpcao(o)}** — ${formatarDia(o.inicio, fuso)}, ${faixa(o.inicio)} → ${outroDia ? `${formatarDia(o.novo, fuso)}, ` : ''}${faixa(o.novo)}`;
}

export const perguntaDoChoque = (n) => (n === 1
  ? 'Responda **sim** para eu mudar na sua agenda do Google ou **não** para deixar como está.'
  : 'Responda **1** ou **2** para eu mudar na sua agenda do Google, ou **não** para deixar como está.');

export function textoDoChoque({ abertura, opcoes, fuso }) {
  const n = opcoes.length;
  return [...(abertura ? [abertura] : []), n === 1 ? 'Posso passar este para um horário livre:' : 'Posso passar um dos dois para um horário livre:', ...opcoes.map((o, i) => `${n > 1 ? `${i + 1}. ` : ''}${linhaDaOpcao(o, fuso)}`), perguntaDoChoque(n)].join('\n');
}

// ── sem perguntar, quando ele já liberou (YUI_DM_ASSUNTO_SOZINHA) ──
/** O que ela muda sozinha: a única opção que há (com duas, quem escolhe é ele), no mesmo dia e com tempo de ele ver o aviso. null = continua perguntando. */
export const opcaoSemPerguntar = (opcoes, { agora, fuso }) => {
  const [o] = opcoes;
  return opcoes.length === 1 && chaveDoDia(o.inicio, fuso) === chaveDoDia(o.novo, fuso) && Math.min(o.inicio, o.novo) >= agora + ANTECEDENCIA_SOZINHA_MS ? o : null;
};
/** De onde saiu e para onde foi, sem o nome: o que o disco guarda para contar e para desfazer. */
export const lugarDaOpcao = (o) => { const min = Math.round((o.fim - o.inicio) / MIN); return { s: assinaturaDoLugar(o.titulo, o.novo, min), de: o.inicio, para: o.novo, min }; };
export const textoDoChoqueFeito = ({ abertura, opcao: o, fuso, incerto }) => [
  abertura,
  incerto ? 'Como você me liberou, tentei mudar este para um horário livre, mas o Google não confirmou. Confira na sua agenda:' : 'Como você me liberou, já mudei este para um horário livre:',
  linhaDaOpcao(o, fuso), seNaoEra('mudar'),
].join('\n');

/** O que a conversa vai lembrar: que a proposta saiu, sem nenhum detalhe. */
export const CHOQUE_NO_HISTORICO = 'Avisei o dono de um choque de horários na agenda dele e propus mudar um compromisso. Os detalhes ficaram só naquela mensagem e nada foi mudado ainda.';
/** Como a proposta entra na conversa, se a resposta não for "sim" nem "não" ("não dá para ser às 18h?"). */
export const FALA_DO_CHOQUE = '(ele não pediu: você avisou que dois compromissos se cruzam e propôs mudar um deles)';
/** O que a conversa recebe da proposta: só as opções (compromissos dele). A abertura cita os dois títulos, e um pode ter sido escrito por quem mandou o convite. */
export const propostaParaConversa = (texto) => { const l = String(texto).split('\n'); const i = l.findIndex((x) => x.startsWith('Posso passar ')); return ['Dois compromissos da sua agenda se cruzam.', ...l.slice(Math.max(0, i))].join('\n'); };

/** O que a pergunta oferece fazer, para a resposta "pode mudar" ou "muda o 2". */
export const VERBO_DO_CHOQUE = 'muda|mude|mudar|passa|passe|passar|move|mova|mover|remarca|remarque|remarcar|troca|troque|trocar|adia|adie|adiar|joga';
const palavras = (t) => limparFala(t).replace(/[:/?]/g, ' ').replace(/\s+/g, ' ').trim();
const SEM_NOME = new Set('com|para|pra|pro|por|dos|das|nos|nas|num|uma|uns|umas|que|sem|sob|ate|entre|sobre|meu|minha|seu|sua|este|esta|esse|essa|isso|aquele|aquela'.split('|')); // sozinha, nenhuma delas é o nome de um compromisso
const ANTES_DO_NOME = new RegExp(`^(?:(?:sim|pode|ser|entao|quero|prefiro|${VERBO_DO_CHOQUE}|so|a|o|da|do|de) )+`);
/**
 * "O dentista", "muda a reunião": a opção citada pelo nome, lido da própria mensagem (ela reiniciou: não há mais o texto, e vale o número).
 * O índice dela; -1 = citou o compromisso que não dá para mudar, ou os dois; null = não citou nenhum.
 */
export function opcaoPeloNome(fala, texto) {
  const dito = fala.includes('?') ? '' : palavras(semEnfeites(fala)).replace(ANTES_DO_NOME, '');
  if (!texto || !dito.split(' ').some((p) => /\p{L}{3}/u.test(p) && !SEM_NOME.has(p))) return null;
  const nomes = [...String(texto).matchAll(/^(?:\d\. )?\*\*(.+?)\*\* — /gm)].map((m) => palavras(m[1]));
  const daAbertura = [...String(texto).split('\n')[0].matchAll(/“(.+?)”/g)].map((m) => palavras(m[1])).filter((t) => !nomes.includes(t));
  const casam = [...nomes, ...daAbertura].map((t, i) => ({ t, i })).filter(({ t }) => ` ${t} `.includes(` ${dito} `));
  const iguais = casam.filter(({ t }) => t === dito);
  const so = iguais.length ? iguais : casam;
  if (!so.length) return null;
  return so.length === 1 && so[0].i < nomes.length ? so[0].i : -1;
}

export const CHOQUE_OUTRO = 'A agenda mudou desde o meu aviso, então não mexi em nada. Agora está assim:';
export const CHOQUE_SUMIU = 'Esse choque de horários já não está na sua agenda, então não mexi em nada.';
export const CHOQUE_MUDOU = 'O horário que eu tinha proposto já não serve, então refiz a proposta e não mexi em nada ainda.';
export const choqueSoAOutra = (numero) => `O horário que eu tinha proposto para esse já não serve, e não mexi em nada. Ainda dá para mudar o outro: responda **${numero}**, ou **não** para deixar como está.`;
export const CHOQUE_SEM_VAGA = 'O horário que eu tinha proposto já não serve, e não achei outro que ainda dê tempo. Não mexi em nada.';
