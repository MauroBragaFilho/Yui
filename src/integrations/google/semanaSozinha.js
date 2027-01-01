// A SEMANA SEM ELE PEDIR (YUI_GOOGLE_SEMANA_SOZINHA, padrão off): no domingo à tarde a Yui monta a semana sozinha e manda na DM do dono; nada é marcado antes do "sim".
// Nos outros dias, no começo da noite, O QUE FICOU PARA TRÁS: a tarefa que tinha horário hoje, o horário passou e ela continua aberta ganha a proposta de outro. A mesma chave, a mesma resposta.
// Aqui ficam só o quando, a assinatura de cada horário, os textos e o ponto de encontro entre os dois lados:
//   - quem lê o Google, monta o plano e marca é o assistenteEscrita.js (as mesmas contas e autorizações do "organiza minha semana");
//   - quem manda a DM, conta os limites e guarda a proposta aberta em disco é o assunto na DM (src/cerebro/dmAssunto.js).
// A resposta pode vir horas depois, até com um reinício no meio. Por isso o disco guarda só as datas e a assinatura de cada horário (nunca um título), e o "sim" lê tudo de novo:
// se a agenda ou as tarefas mudaram, nada é marcado e sai um plano novo.
import crypto from 'node:crypto';
import { partesNoFuso, instanteNoFuso, somarDias, chaveDoDia } from '../../core/fuso.js';
import { seNaoEra } from '../../core/avisos/fazerSozinha.js';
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

/** O que ficou para trás: de segunda a sábado, das 19h às 21h (no domingo quem fala é a semana). */
export const PARA_TRAS = Object.freeze({ de: 19, ate: 21 });

/** É hora de olhar o que ficou para trás? null | { id, desde, de, ate, valeAte }: os horários que acabaram depois da última proposta (`ultima`, ms; no máximo desde anteontem), propostos de amanhã a 7 dias; a resposta vale até o fim de amanhã. */
export function horaDoQueFicou({ agora, fuso, ultima = 0 }) {
  const p = partesNoFuso(agora, fuso);
  if (p.semana === 0 || p.hora < PARA_TRAS.de || p.hora >= PARA_TRAS.ate) return null;
  const meiaNoite = (n) => { const d = somarDias(p, n); return instanteNoFuso(d.ano, d.mes, d.dia, 0, 0, fuso); };
  return { id: `atras:${chaveDoDia(meiaNoite(0), fuso)}`, desde: new Date(Math.max(meiaNoite(-2).getTime(), ultima)), de: meiaNoite(1), ate: meiaNoite(8), valeAte: meiaNoite(2).getTime() };
}

/** Os ids das duas propostas (a semana e o que ficou para trás). */
export const ehProposta = (id) => /^(?:semana|atras):/.test(String(id));
export const ehParaTras = (id) => String(id).startsWith('atras:');

/** Sem nada para propor (ou com o Google fora do ar), só olha de novo depois disto. */
export const ESPERA_MS = 60 * 60_000;

/** A fonte que o assunto na DM consulta: a proposta da semana, quando é hora e ela ainda não saiu; senão null. `montar` lê o Google e devolve { texto, itens } ou null. */
export function criarFonteDaSemana({ montar, env = process.env }) {
  let esperarAte = 0;
  return {
    /** `houve(prefixo)`: ela já mandou uma dessas antes? `aberta`: a semana ainda espera a resposta, e o que ficou para trás não a atropela. `ultima`: quando saiu a última proposta (ms). */
    async proxima({ agora, usado, houve = () => true, aberta = false, ultima = 0 }) {
      const fuso = fusoDoGoogle(env);
      const hora = horaDeMontar({ agora, fuso }) ?? (aberta ? null : horaDoQueFicou({ agora, fuso, ultima }));
      if (!hora || usado(hora.id) || agora < esperarAte) return null;
      let r = null;
      try { r = await montar({ hora, agora, primeira: !houve(hora.id.split(':')[0]) }); } catch { r = null; }
      if (!r) { esperarAte = agora + ESPERA_MS; return null; }
      return { id: hora.id, texto: r.texto, historico: ehParaTras(hora.id) ? NO_HISTORICO_PARA_TRAS : NO_HISTORICO, guardar: { id: hora.id, em: agora, ...(hora.desde ? { desde: hora.desde.toISOString() } : {}), de: hora.de.toISOString(), ate: hora.ate.toISOString(), valeAte: hora.valeAte, itens: r.itens, tarefas: r.tarefas } };
    },
  };
}

/** A tarefa sem o título legível: serve para achar de novo a que ele disser que já fez. `chave`: o título sem acento, caixa nem pontuação. */
export const assinaturaDaTarefa = (chave) => crypto.createHash('sha256').update(JSON.stringify(['tarefa', chave])).digest('hex').slice(0, 20);

/** O horário proposto sem o título legível: serve para saber, na hora do "sim", se o plano continua o mesmo. */
export const assinatura = (p) => crypto.createHash('sha256').update(JSON.stringify([p.titulo, p.inicio.getTime(), p.duracaoMin])).digest('hex').slice(0, 20);

export const ABERTURA = 'Montei a sua semana com horários livres para as suas tarefas. Ainda não marquei nada.';
export const COMO_PARAR = 'Faço isso todo domingo. Se não quiser mais, diga “para de organizar minha semana sozinha”.';
export const aberturaParaTras = (n) => `O horário ${n === 1 ? 'desta tarefa passou e ela continua aberta' : 'destas tarefas passou e elas continuam abertas'} no Google Tarefas. Ainda não marquei nada.`;
export const COMO_PARAR_PARA_TRAS = 'Se não quiser estes avisos, diga “para de organizar minha semana sozinha”.';
export const posso = (n, { novo = true } = {}) => `Posso marcar ${n === 1 ? `este${novo ? ' novo' : ''} horário` : `estes${novo ? ' novos' : ''} horários`} na sua agenda do Google:`;
export const MUDOU = 'O plano mudou desde que eu mandei a proposta (a agenda, as tarefas ou a hora), então refiz e não marquei nada ainda.';
export const NADA_MAIS = 'O plano mudou desde que eu mandei a proposta, então não marquei nada.';
/** O que a conversa vai lembrar da proposta: que ela saiu, sem nenhum detalhe. */
export const NO_HISTORICO = 'Mandei ao dono uma proposta de horários para as tarefas da semana dele. Os detalhes ficaram só naquela mensagem e nada foi marcado ainda.';
export const NO_HISTORICO_PARA_TRAS = 'Avisei o dono de tarefas cujo horário passou e propus outro horário. Os detalhes ficaram só naquela mensagem e nada foi marcado ainda.';

/** O "sim" pode vir horas depois, e um "pode" ou "confirma" sozinho pode ser a resposta a outra pergunta: com esses ela confere de novo em vez de marcar. */
export const respostaVaga = (norm) => /^(?:(?:pode|confirm(?:a|o|ado)|fazer|criar|concluir|por favor|pfv?|yui)(?:[\s.,!]+|$))+$/.test(norm);

/** Como a proposta entra na conversa, se a resposta dele não for "sim" nem "não" ("a 2 pode ser à tarde?"). */
export const FALA_DA_PROPOSTA = '(ele não pediu: você montou a semana sozinha e mandou a proposta)';
export const FALA_PARA_TRAS = '(ele não pediu: você avisou que o horário destas tarefas passou e propôs outro)';

/** `feitas`: o aviso é do que ficou para trás e ela pode concluir tarefas, então "já fiz" também é resposta. */
export const perguntaDaSemana = (n, { feitas = false, convite = true } = {}) => (n === 1
  ? 'Responda **sim** para marcar ou **não** para deixar como está.'
  : `Responda **sim** para marcar todos, **${n > 2 ? 'só 1 e 3' : 'só a 1'}** para escolher, ou **não** para deixar como está.`)
  + (feitas ? `\nSe já fez, diga **${n === 1 ? 'já fiz' : 'já fiz a 1'}**${n === 1 ? '' : ' ou **já fiz todas**'} que eu concluo no Google Tarefas.` : convite ? ' Se preferir ver depois, é só dizer “organiza minha semana”.' : '');

// ── as tarefas que vencem hoje (o aviso com ação, YUI_DM_ASSUNTO_AGIR): a mesma proposta, só com elas, de agora até o fim de amanhã ──
/** A janela da proposta: o id é o do aviso ("p:tarefas:<dia>"); a resposta vale até o fim de hoje. */
export function horaDasTarefasDeHoje({ id, agora, fuso }) {
  const p = partesNoFuso(agora, fuso);
  const meiaNoite = (n) => { const d = somarDias(p, n); return instanteNoFuso(d.ano, d.mes, d.dia, 0, 0, fuso); };
  return { id, de: meiaNoite(0), ate: meiaNoite(2), valeAte: meiaNoite(1).getTime() };
}
/** O que vence hoje cabe também à noite e no fim de semana: as horas do "organiza minha semana" e, depois delas, das 19h às 21h. */
export const PEDIDO_DE_HOJE = Object.freeze({ faixas: [[540, 720], [840, 1080], [1140, 1260]], fimDeSemana: true });
export const aberturaDeHoje = (n) => `${n === 1 ? 'Esta tarefa vence hoje e continua aberta' : 'Estas tarefas vencem hoje e continuam abertas'} no Google Tarefas. Ainda não marquei nada.`;
/** O aviso do que ela já marcou sem perguntar (YUI_DM_ASSUNTO_SOZINHA). `r`: por linha, 'feito' | 'nao' | 'incerto'. */
export function tarefasMarcadas({ lista, r }) {
  const linhas = (qual) => lista.filter((_, i) => r[i] === qual).map((l) => `- ${l.replace(/^\d+\. /, '')}`);
  const [feitas, nao, duvida] = [linhas('feito'), linhas('nao'), linhas('incerto')];
  return [
    `${lista.length === 1 ? 'Esta tarefa vence hoje e continuava aberta' : 'Estas tarefas vencem hoje e continuavam abertas'} no Google Tarefas.`,
    ...(feitas.length ? [`Como você me liberou, já marquei ${feitas.length === 1 ? 'este horário' : 'estes horários'} na sua agenda do Google:`, ...feitas] : []),
    ...(duvida.length ? [`${feitas.length ? 'Tentei marcar também' : 'Como você me liberou, tentei marcar na sua agenda'}, mas o Google não confirmou. Confira lá:`, ...duvida] : []),
    ...(nao.length ? ['Não consegui marcar:', ...nao] : []),
    seNaoEra('marcar'),
  ].join('\n');
}
export const NO_HISTORICO_DE_HOJE = 'Avisei o dono de tarefas que vencem hoje e continuam abertas, e propus um horário para elas. Os detalhes ficaram só naquela mensagem e nada foi marcado ainda.';
export const FALA_DE_HOJE = '(ele não pediu: você avisou que estas tarefas vencem hoje e propôs um horário)';
