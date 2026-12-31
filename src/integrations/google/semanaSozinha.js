// A SEMANA SEM ELE PEDIR (YUI_GOOGLE_SEMANA_SOZINHA, padrão off): no domingo à tarde a Yui monta a semana sozinha e manda na DM do dono; nada é marcado antes do "sim".
// Aqui ficam só o quando, a assinatura de cada horário, os textos e o ponto de encontro entre os dois lados:
//   - quem lê o Google, monta o plano e marca é o assistenteEscrita.js (as mesmas contas e autorizações do "organiza minha semana");
//   - quem manda a DM, conta os limites e guarda a proposta aberta em disco é o assunto na DM (src/cerebro/dmAssunto.js).
// A resposta pode vir horas depois, até com um reinício no meio. Por isso o disco guarda só as datas e a assinatura de cada horário (nunca um título), e o "sim" lê tudo de novo:
// se a agenda ou as tarefas mudaram, nada é marcado e sai um plano novo.
import crypto from 'node:crypto';
import { partesNoFuso, instanteNoFuso, somarDias, chaveDoDia } from '../../core/fuso.js';
import { fusoDoGoogle } from './config.js';

/** O dia e a hora do dono em que a proposta pode sair: domingo no fim da tarde; se não deu (PC desligado, conversa em andamento), segunda de manhã. */
export const JANELAS = Object.freeze([
  Object.freeze({ semana: 0, de: 17, ate: 21, segundaEm: 1 }),
  Object.freeze({ semana: 1, de: 8, ate: 12, segundaEm: 0 }),
]);

/** É hora de montar a semana? null | { id, de, ate, valeAte } (de segunda a domingo; `valeAte`: o fim da segunda, em ms). */
export function horaDeMontar({ agora, fuso }) {
  const p = partesNoFuso(agora, fuso);
  const j = JANELAS.find((x) => x.semana === p.semana && p.hora >= x.de && p.hora < x.ate);
  if (!j) return null;
  const meiaNoite = (n) => { const d = somarDias(p, j.segundaEm + n); return instanteNoFuso(d.ano, d.mes, d.dia, 0, 0, fuso); };
  const de = meiaNoite(0);
  return { id: `semana:${chaveDoDia(de, fuso)}`, de, ate: meiaNoite(7), valeAte: meiaNoite(1).getTime() };
}

/** Sem nada para propor (ou com o Google fora do ar), só olha de novo depois disto. */
export const ESPERA_MS = 60 * 60_000;

/** A fonte que o assunto na DM consulta: a proposta da semana, quando é hora e ela ainda não saiu; senão null. `montar` lê o Google e devolve { texto, itens } ou null. */
export function criarFonteDaSemana({ montar, env = process.env }) {
  let esperarAte = 0;
  return {
    async proxima({ agora, usado, primeira = false }) {
      const hora = horaDeMontar({ agora, fuso: fusoDoGoogle(env) });
      if (!hora || usado(hora.id) || agora < esperarAte) return null;
      let r = null;
      try { r = await montar({ hora, agora, primeira }); } catch { r = null; }
      if (!r) { esperarAte = agora + ESPERA_MS; return null; }
      return { id: hora.id, texto: r.texto, historico: NO_HISTORICO, guardar: { id: hora.id, em: agora, de: hora.de.toISOString(), ate: hora.ate.toISOString(), valeAte: hora.valeAte, itens: r.itens } };
    },
  };
}

/** O horário proposto sem o título legível: serve para saber, na hora do "sim", se o plano continua o mesmo. */
export const assinatura = (p) => crypto.createHash('sha256').update(JSON.stringify([p.titulo, p.inicio.getTime(), p.duracaoMin])).digest('hex').slice(0, 20);

export const ABERTURA = 'Montei a sua semana com horários livres para as suas tarefas. Ainda não marquei nada.';
export const COMO_PARAR = 'Faço isso todo domingo. Se não quiser mais, diga “para de organizar minha semana sozinha”.';
export const MUDOU = 'O plano mudou desde que eu montei a semana (a agenda, as tarefas ou a hora), então refiz e não marquei nada ainda.';
export const NADA_MAIS = 'O plano mudou desde que eu montei a semana, então não marquei nada.';
/** O que a conversa vai lembrar da proposta: que ela saiu, sem nenhum detalhe. */
export const NO_HISTORICO = 'Mandei ao dono uma proposta de horários para as tarefas da semana dele. Os detalhes ficaram só naquela mensagem e nada foi marcado ainda.';

/** O "sim" pode vir horas depois, e um "pode" ou "confirma" sozinho pode ser a resposta a outra pergunta: com esses ela confere de novo em vez de marcar. */
export const respostaVaga = (norm) => /^(?:(?:pode|confirm(?:a|o|ado)|fazer|criar|concluir|por favor|pfv?|yui)(?:[\s.,!]+|$))+$/.test(norm);

/** Como a proposta entra na conversa, se a resposta dele não for "sim" nem "não" ("a 2 pode ser à tarde?"). */
export const FALA_DA_PROPOSTA = '(ele não pediu: você montou a semana sozinha e mandou a proposta)';

export const perguntaDaSemana = (n) => (n === 1
  ? 'Responda **sim** para marcar ou **não** para deixar como está.'
  : `Responda **sim** para marcar todos, **${n > 2 ? 'só 1 e 3' : 'só a 1'}** para escolher, ou **não** para deixar como está.`)
  + ' Se preferir ver depois, é só dizer “organiza minha semana”.';

/** Quem guarda a proposta aberta (o assunto na DM instala; o assistente do Google consulta): { aberta(): null | { id, em, de, ate, valeAte, itens, texto? }, fechar() }. */
let guarda = null;
export const definirGuardaDaSemana = (g) => { guarda = g ?? null; };
export const guardaDaSemana = () => guarda;
