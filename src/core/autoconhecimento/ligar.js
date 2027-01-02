// AUTOCONHECIMENTO: COMO LIGAR o que está pronto, mas desligado. A ficha (ficha.js) diz o que cada capacidade faz; aqui está, chave por chave, o que ela abre e o valor que a liga.
// O lugar sai do código: chave do catálogo do painel muda nas Configurações da Yui; as outras, só no .env, com um reinício. Nada aqui liga nada: é só o que ela conta ao dono.
import { CATALOGO } from '../painelConfig.js';
import { ACAO_COMUM, palavrasDe } from './palavras.js';

const NAO = ['off', 'false', '0', 'no', 'nao', 'não', 'desligado', 'desligada'];
const SIM = ['true', '1', 'on', 'sim', 'yes'];
/** chave -> [o que ela abre, o valor que a liga, { vale: os outros valores que contam como ligada, padrao: ligada sem nada escrito, antes: as chaves sem as quais ela não faz nada, basta: o valor que já serve para quem depende dela }] */
export const OPCOES = Object.freeze({
  YUI_DESKTOP: ['o Yui Desktop e o app do celular', 'ativo'],
  YUI_LACO_DM: ['usar as ferramentas na conversa da DM', 'ativo', { vale: SIM }],
  YUI_PEDIDO_SOLTO: ['olhar a agenda e a memória nas perguntas soltas da DM', 'ativo', { vale: SIM, antes: ['YUI_LACO_DM'] }],
  YUI_HUMOR: ['o humor no tempo certo', 'ativo', { vale: SIM }],
  YUI_MEMORY_ENABLED: ['a memória', 'true'],
  YUI_ROTINA: ['perceber a rotina', 'ativo'],
  YUI_TTS_ENABLED: ['falar na call', 'true', { vale: [...SIM, 's'], padrao: true }],
  YUI_TTS_OMNIROUTE: ['a voz pelo OmniRoute', 'true', { vale: [...SIM, 's'] }],
  YUI_TTS_GEMINI: ['a voz pela chave paga', 'true', { vale: [...SIM, 's'], antes: ['YUI_GEMINI_PAGO'] }],
  YUI_VOZ_UNIFICADA: ['conversar na call sem repetir no chat', 'true', { vale: SIM }],
  YUI_REMINDERS_ENABLED: ['os lembretes', 'true', { padrao: true }],
  YUI_GOOGLE: ['ler a agenda e as tarefas do Google', 'true', { vale: SIM }],
  YUI_GOOGLE_ESCRITA: ['criar compromisso e tarefa', 'ativo', { antes: ['YUI_GOOGLE'] }],
  YUI_GOOGLE_ALTERAR: ['remarcar e cancelar compromisso', 'ativo', { antes: ['YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA'] }],
  YUI_GOOGLE_SEMANA: ['organizar a semana', 'ativo', { antes: ['YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA'] }],
  YUI_GOOGLE_SEMANA_SOZINHA: ['propor a semana sem ele pedir', 'ativo', { antes: ['YUI_GOOGLE_SEMANA', 'YUI_DM_ASSUNTO'] }],
  YUI_WHATSAPP: ['enviar mensagem pelo WhatsApp (zap), sempre depois do "sim" dele', 'ativo', { basta: 'leitura' }],
  YUI_WHATSAPP_AUDIO: ['passar para texto os áudios do WhatsApp', 'local', { antes: ['YUI_WHATSAPP'] }],
  YUI_PROGRAMAR_OBJETIVO: ['programar até o fim, no modo Objetivo', 'ativo', { antes: ['YUI_DESKTOP'] }],
  YUI_LAB: ['o laboratório', 'ativo'],
  YUI_AUTOMELHORIA: ['propor melhorias a partir dos erros', 'propor', { vale: ['ativo'], antes: ['YUI_TAREFAS'] }],
  YUI_DESKTOP_LOCAL: ['responder por um modelo de casa', 'ativo', { antes: ['YUI_DESKTOP'] }],
  YUI_CELULAR_FERRAMENTAS: ['criar lembrete e ver a agenda pelo celular', 'ativo', { antes: ['YUI_DESKTOP'] }],
  YUI_CELULAR_APPS: ['abrir música e rota no celular', 'ativo', { antes: ['YUI_DESKTOP', 'YUI_CELULAR_FERRAMENTAS'] }],
  YUI_VISION: ['ver imagens', 'true', { padrao: true }],
  YUI_LER_PDF: ['ler documento em PDF', 'dono', { vale: ['todos'] }],
  YUI_LER_OFFICE: ['ler documento do Word, planilha do Excel e apresentação (slides) do PowerPoint', 'dono', { vale: ['todos'] }],
  YUI_ARTES: ['o formato certo e os ajustes nas artes', 'true'],
  YUI_GEMINI_PAGO: ['a chave paga do Gemini de reserva', 'true'],
  YUI_DM_ASSUNTO: ['puxar assunto na DM', 'ativo'],
  YUI_DM_ASSUNTO_PESSOAL: ['avisar sobre a agenda e as tarefas dele', 'ativo', { antes: ['YUI_DM_ASSUNTO'] }],
  YUI_DM_ASSUNTO_AGIR: ['propor o que fazer em alguns avisos', 'ativo', { antes: ['YUI_DM_ASSUNTO', 'YUI_DM_ASSUNTO_PESSOAL'] }],
  YUI_DM_ASSUNTO_SOZINHA: ['fazer sem perguntar o que ele já liberou', 'ativo', { antes: ['YUI_DM_ASSUNTO', 'YUI_DM_ASSUNTO_AGIR'] }],
  YUI_TAREFAS: ['acompanhar um assunto em segundo plano', 'ativo'],
  YUI_PLANOS: ['montar planos de vários passos', 'true'],
  YUI_TAREFAS_ENTREGA: ['contar a novidade do que acompanho', 'ativo', { antes: ['YUI_TAREFAS'] }],
  YUI_MODOS_TRABALHO: ['os modos de trabalho', 'ativo'],
  YUI_LETRAS: ['as letras de música', 'ativo', { padrao: true }],
  YUI_YOUTUBE_LIVE: ['conversar no chat da live', 'true'],
  YUI_LIVE_DONO_AUTO: ['entrar sozinha na live dele', 'ligado', { antes: ['YUI_YOUTUBE_LIVE'] }],
  YUI_LIVE_ENTRADA_AUTO: ['entrar sozinha nas lives de amigos', 'ligado', { antes: ['YUI_YOUTUBE_LIVE'] }],
  YUI_FORA_DO_AR: ['perceber e contar as quedas', 'ativo'],
  YUI_SEM_CODIGO: ['trabalhar sem pedir código', 'ativo', { vale: ['total'] }],
});

/** A chave está desligada agora? (o que não está na tabela nunca é oferecido) */
export function estaDesligada(env, chave) {
  const o = OPCOES[chave];
  if (!o) return false;
  const v = String(env?.[chave] ?? '').trim().toLowerCase();
  const { vale = [], padrao = false } = o[2] ?? {};
  return padrao ? NAO.includes(v) : v !== o[1] && !vale.includes(v);
}

/** As chaves que precisam ser ligadas antes desta para ela fazer alguma coisa. */
export const faltaAntes = (env, chave) => (OPCOES[chave]?.[2]?.antes ?? []).filter((k) => estaDesligada(env, k) && String(env?.[k] ?? '').trim().toLowerCase() !== OPCOES[k][2]?.basta);

/** Onde se liga, em palavras: a tela do aplicativo para o que está no catálogo; para o resto, a linha do .env. */
export function ondeLiga(chave, catalogo = CATALOGO, { soPara = false } = {}) {
  const item = catalogo.find((i) => i.chave === chave);
  return item ? `nas Configurações da Yui, no Desktop, em ${item.grupo}: "${item.rotulo}"` : `escrevendo ${chave}=${(soPara && OPCOES[chave][2]?.basta) || OPCOES[chave][1]} no meu .env e me reiniciando`;
}

const OLHAR_JANELA = '- Olhar uma janela só dá pelo Yui Desktop, e liga em cada computador: Configurações do Yui Desktop, página Chat e voz, "Ver a janela da frente quando eu pedir". Se veio uma imagem com esta mensagem, está ligada: olhe e responda. '
  + 'Se não veio, você não sabe se está ligada aqui: diga onde liga e para pedir de novo ("olha a janela do Chrome").';
export const DE_JANELA = /\b(?:tela|telas|janela|janelas|aba|abas)\b/;

/**
 * As linhas "para ligar" das capacidades de que ele perguntou (no máximo `max` chaves), ou nenhuma. Só entra a chave que fala do assunto ("pdf" não puxa a do Word);
 * de uma capacidade que não está inteira no ar, entra também a primeira chave desligada dela.
 */
export function comoLigar(capacidades, assunto, env, { max = 3 } = {}) {
  const palavras = [...palavrasDe(assunto)].filter((p) => !ACAO_COMUM.has(p));
  const chaves = [...new Set(capacidades.flatMap((c) => {
    const off = c.chaves.filter((k) => estaDesligada(env, k));
    const doAssunto = off.filter((k) => { const dela = palavrasDe(OPCOES[k][0]); return palavras.some((p) => dela.has(p)); });
    return doAssunto.length || c.estado === 'ligado' ? doAssunto : off.slice(0, 1);
  }))].slice(0, max);
  return [...(DE_JANELA.test(String(assunto ?? '')) && capacidades.some((c) => c.id === 'desktop' && c.estado === 'ligado') ? [OLHAR_JANELA] : []),
    ...(chaves.length ? ['Pronto, mas desligado, e onde ele liga:', ...chaves.map((k) => `- ${OPCOES[k][0]}: ${ondeLiga(k)}${faltaAntes(env, k).map((a) => `; precisa também desta: ${ondeLiga(a, CATALOGO, { soPara: true })}`).join('')}.`)] : [])];
}
