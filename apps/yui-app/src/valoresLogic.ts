/**
 * Os valores internos dos ajustes em português (Fase 1 do painel, seção 8 da matriz). A tradução é SÓ VISUAL: o que fica gravado no cofre e o que o
 * servidor usa não mudam (o botão continua mandando "off", "observar"...). Valor sem tradução aparece como veio. Sem React (testável em Node).
 */

/** O modo do AutoMod: o mesmo nome no padrão de todos os servidores (cofre) e em cada servidor (Admin > Servidores). */
export const ROTULOS_DO_AUTOMOD: Readonly<Record<string, string>> = Object.freeze({
  off: 'Desligado',
  trigger: 'Só gatilhos',
  mcp: 'Só IA',
  both: 'Gatilhos e IA',
});

/** Ajuste do cofre -> valor interno -> como aparece na tela. */
export const ROTULOS_DE_VALORES: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  YUI_AVISOS_FILTRO: { off: 'Desligado', observar: 'Só observar', ligar: 'Ligado' },
  YUI_LIVE_AMIGOS_LIVE: { off: 'Desligado', observar: 'Só observar', ligado: 'Ligado' },
  YUI_LIVE_ENTRADA_AUTO: { off: 'Desligado', observar: 'Só observar', ligado: 'Ligado' },
  YUI_LIVE_DONO_AUTO: { off: 'Desligado', ligado: 'Ligado' },
  YUI_YOUTUBE_LEITURA: { fluxo: 'Em fluxo (quase tempo real)', consulta: 'Consulta periódica' },
  YUI_INTERPRETADOR: { off: 'Desligado', observar: 'Só observar', ativo: 'Responder as leituras' },
  YUI_VOZ_REENTRAR: { off: 'Desligado', ativo: 'Ativo' },
  YUI_TTS_GEMINI_MODELO: { 'gemini-3.8-flash-tts': 'Flash (a voz de sempre)', 'gemini-3.8-flash-lite-tts': 'Flash-Lite (mais rápido e mais barato)' },
  YUI_VOZ_DSP: { desligado: 'Desligado (áudio cru)', claro: 'Claro', suave: 'Suave' },
  YUI_FASE_D: { off: 'Desligado', ativo: 'Ativo' },
  YUI_TAREFAS: { off: 'Desligado', observar: 'Só observar', ativo: 'Ativo' },
  YUI_TAREFAS_ENTREGA: { off: 'Desligado', ativo: 'Ativo' },
  YUI_MEMORIA_V2: { off: 'Desligado', ativo: 'Ativo' },
  YUI_AVISOS_AGRUPAR: { off: 'Desligado', ativo: 'Ativo' },
  YUI_AUTOMELHORIA: { off: 'Desligado', propor: 'Só propor', ativo: 'Ativo' },
  YUI_SYNC_OFFLINE: { off: 'Desligado', ativo: 'Ativo' },
  YUI_GOOGLE_APP_PUBLICADO: { true: 'Publicado (não vence em 7 dias)', false: 'Testando (vence em 7 dias)' },
  YUI_GOOGLE_ESCRITA: { off: 'Desligada (só leitura)', ativo: 'Ativa (com confirmação)' },
  YUI_GOOGLE_ALTERAR: { off: 'Desligado (só criar)', ativo: 'Ativo (alterar, cancelar e apagar com confirmação)' },
  YUI_PONTE_DE_CONVERSA: { off: 'Desligada', ativo: 'Ativa' },
  YUI_REDE_DE_CASA: { off: 'Desligada', ativo: 'Ativa' },
  YUI_CELULAR_APPS: { off: 'Desligado', ativo: 'Ativo' },
  YUI_CELULAR_FERRAMENTAS: { off: 'Desligado', ativo: 'Ativo' },
  YUI_DESKTOP_ESTADO_VIVO: { off: 'Desligado', ativo: 'Ativo' },
  YUI_APRENDIZADO: { off: 'Desligado', ativo: 'Ativo' },
  YUI_LACO_DM: { off: 'Desligado', on: 'Ativo', ativo: 'Ativo' },
  YUI_FACHADA: { off: 'Desligado', sombra: 'Só observar', ativo: 'Ativo' },
  REDDIT_FETCH_MODE: { browser: 'Pelo navegador', cookies: 'Com cookies', off: 'Não consultar' },
  YUI_AUTOMOD_AI_BAN: { review: 'A IA sugere e você decide', auto: 'A IA bane sozinha' },
  YUI_AUTOMOD_MODO_PADRAO: ROTULOS_DO_AUTOMOD,
  YUI_PESQUISA_POR_INTENCAO: { off: 'Nunca', servidor: 'Só nos servidores', dono: 'Nos servidores e na sua DM' },
  YUI_LETRAS: { ativo: 'Ativo', off: 'Desligado' },
  YUI_LETRAS_SERVIDOR: { canal: 'No canal', dm: 'Na DM de quem pediu' },
});

/** Como um valor de um ajuste aparece: a tradução, se houver; senão o próprio valor. */
export function rotuloDoValor(chave: string, valor: string): string {
  const tabela = ROTULOS_DE_VALORES[chave];
  return tabela && Object.prototype.hasOwnProperty.call(tabela, valor) ? tabela[valor] : valor;
}
