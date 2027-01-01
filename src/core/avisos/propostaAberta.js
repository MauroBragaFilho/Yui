// A PROPOSTA QUE ELA MANDOU SEM ELE PEDIR e que ainda espera a resposta do dono na DM: a semana, o que ficou para trás e os avisos com ação. Uma só de cada vez.
// Aqui fica só o ponto de encontro entre os lados, sem importar nada deles:
//   - quem manda a DM e guarda a proposta em disco (só datas e assinaturas, nunca um título) é o assunto na DM (src/cerebro/dmAssunto.js);
//   - quem entende a resposta e faz é o assistente do Google (src/integrations/google/assistenteEscrita.js) ou o dos lembretes (src/reminders/lembreteAdiado.js).

const ativo = (v) => String(v ?? '').trim().toLowerCase() === 'ativo';

/**
 * AVISO COM AÇÃO (YUI_DM_ASSUNTO_AGIR = off (padrão) | ativo): o aviso pessoal na DM já traz o que ela pode fazer, e ela faz depois da resposta dele: mudar um dos compromissos
 * que se cruzam, marcar um horário para a tarefa que vence hoje, passar para outro dia (ou cancelar) o lembrete muito adiado. Só vale com o assunto na DM e os avisos pessoais
 * ligados (YUI_DM_ASSUNTO e YUI_DM_ASSUNTO_PESSOAL). Desligada, os avisos só avisam. Lida a cada uso.
 */
export const avisosComAcaoLigados = (env = process.env) => ativo(env?.YUI_DM_ASSUNTO) && ativo(env?.YUI_DM_ASSUNTO_PESSOAL) && ativo(env?.YUI_DM_ASSUNTO_AGIR);

/** Os ids dos avisos pessoais: p:conflito:..., p:tarefas:<dia>, p:lembrete:<número>:<vez>. */
export const ehAvisoPessoal = (id) => /^p:/.test(String(id));
export const ehAvisoDeTarefas = (id) => /^p:tarefas:/.test(String(id));
export const ehAvisoDeChoque = (id) => /^p:conflito:/.test(String(id));
export const ehAvisoDeLembrete = (id) => /^p:lembrete:/.test(String(id));

/** A pergunta "quer que eu passe a fazer isso sem perguntar?" (fazerSozinha.js) espera no mesmo lugar, com o id p:permissao:<tipo>. */
export const idDaPermissao = (tipo) => `p:permissao:${tipo}`;
export const tipoDaPermissao = (id) => /^p:permissao:([a-z]+)$/.exec(String(id))?.[1] ?? null;

/**
 * Quem guarda a proposta aberta: { aberta(): null | { id, em, desde?, de, ate, valeAte, itens, tarefas?, texto? }, falouHaPouco(), fechar(), reabrir(proposta), sozinha }.
 * `sozinha`: o que ele já liberou sem perguntar e a última coisa que ela fez assim (fazerSozinha.js).
 */
let guarda = null;
export const definirGuardaDaProposta = (g) => { guarda = g ?? null; };
export const guardaDaProposta = () => guarda;
