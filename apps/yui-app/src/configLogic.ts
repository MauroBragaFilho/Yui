// Grupos e busca da tela "Configuração e chaves". Sem React para poder ser testado em Node.
type Ajuste = { chave: string; rotulo: string; grupo: string; descricao: string };

export const gruposDosAjustes = (itens: Ajuste[]): string[] => [...new Set(itens.map((i) => i.grupo))];

const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Como editar um ajuste: os que se digitam (número inteiro, número com casas decimais, texto e chave) ganham um campo; o texto de exemplo diz a faixa.
 * O decimal (a temperatura da IA, lacunas do painel item 6) aceita vírgula ou ponto; o servidor confere a faixa de novo.
 */
export function campoDoAjuste(item: { tipo: string; min?: number; max?: number }): { digitado: boolean; numerico: boolean; teclado: 'numeric' | 'decimal-pad' | 'default'; exemplo: string } {
  const numerico = item.tipo === 'int' || item.tipo === 'decimal';
  const digitado = numerico || item.tipo === 'texto' || item.tipo === 'segredo';
  const faixa = `Número de ${String(item.min ?? '').replace('.', ',')} a ${String(item.max ?? '').replace('.', ',')}`;
  const exemplo = item.tipo === 'segredo' ? 'Colar nova chave' : item.tipo === 'decimal' ? `${faixa} (por exemplo 0,7)` : numerico ? faixa : 'Novo valor';
  return { digitado, numerico, teclado: item.tipo === 'decimal' ? 'decimal-pad' : numerico ? 'numeric' : 'default', exemplo };
}

/** Com busca, procura em todos os grupos (nome, descrição, grupo e chave, sem acento); sem busca, mostra o grupo escolhido (null = todos). */
export function filtrarAjustes<T extends Ajuste>(itens: T[], grupo: string | null, busca: string): T[] {
  const termo = normal(busca.trim());
  if (termo) return itens.filter((i) => normal(`${i.rotulo} ${i.descricao} ${i.grupo} ${i.chave}`).includes(termo));
  return grupo === null ? itens : itens.filter((i) => i.grupo === grupo);
}

// ───────────────────────── Painel v2, etapa 5: configuração por níveis ─────────────────────────
// O servidor não classifica os ajustes por nível (e a API não muda): a classificação é daqui, pela regra do inventário
// (docs/fases/PAINEL_V2_INVENTARIO.md, seção 3), com a lista dos casos especiais e testes que impedem um ajuste novo de ficar sem nível.

export type NivelDoAjuste = 1 | 2 | 3;

export const NIVEIS: { nivel: NivelDoAjuste; rotulo: string; ajuda: string }[] = [
  { nivel: 1, rotulo: 'Do dia a dia', ajuda: 'Ligar e desligar funções e escolher como a Yui age, com texto simples.' },
  { nivel: 2, rotulo: 'Avançado', ajuda: 'Limites, prazos, tentativas e chaves de serviços.' },
  { nivel: 3, rotulo: 'Técnico', ajuda: 'Os nomes brutos das chaves (YUI_*), modelos, vozes e recursos internos. Mexa só se souber o que faz.' },
];

type AjusteDeNivel = { chave: string; rotulo: string; grupo: string; tipo: string };

/** Ajustes que a regra por tipo não acerta: do dia a dia (texto ou opção que a pessoa realmente escolhe). */
const NIVEL_1 = new Set([
  'YUI_FUSO', 'YUI_CLIMA_CIDADE_PADRAO', 'YUI_SILENCIO', 'YUI_AUTOMOD_AI_BAN', 'YUI_AUTOMOD_MODO_PADRAO', 'YUI_GOOGLE_ESCRITA', 'YUI_GOOGLE_ALTERAR', 'YUI_PESQUISA_POR_INTENCAO', 'YUI_LETRAS', 'YUI_LETRAS_SERVIDOR', 'YUI_PONTE_DE_CONVERSA', 'YUI_REDE_DE_CASA',
  // Voz: só os quatro liga/desliga (os demais são limites e ajustes finos)
  'YUI_TTS_OMNIROUTE', 'YUI_TTS_CLOUD', 'YUI_TTS_ENABLED', 'YUI_TTS_BARGE_IN', 'YUI_VOZ_REENTRAR',
]);

/** Técnico: recursos internos por fase, modelos, vozes, prazos de voz e os intervalos de serviços externos. */
const NIVEL_3 = new Set([
  'REDDIT_FETCH_MODE', 'YUI_GOOGLE_APP_PUBLICADO', 'YUI_GOOGLE_REAUTORIZAR_PAINEL',
  'YUI_FASE_D', 'YUI_MEMORIA_V2', 'YUI_AUTOMELHORIA', 'YUI_AUTOMELHORIA_TEMPO_MAX_MIN', 'YUI_SYNC_OFFLINE', 'YUI_TAREFAS', 'YUI_TAREFAS_ENTREGA', 'YUI_YOUTUBE_LEITURA', 'YUI_INTERPRETADOR', 'YUI_AVISOS_FILTRO', 'YUI_AVISOS_AGRUPAR',
  'YUI_TTS_OMNIROUTE_KEEPALIVE_MINUTES', 'YUI_TTS_ESPERA_429_S', 'YUI_TTS_OMNIROUTE_TIMEOUT_MS', 'YUI_VOZ_PRAZO_S',
  'YOUTUBE_INTERVAL_MINUTES', 'TWITCH_INTERVAL_MINUTES', 'YTDLP_UPDATE_HOUR', 'YTDLP_AUTO_UPDATE', 'YUI_ALERTA_INTERNET_ALVO',
]);

/** Avançado, apesar do tipo texto: a região do Azure e o canal das apelações. */
const NIVEL_2 = new Set(['AZURE_SPEECH_REGION', 'YUI_CANAL_APELACOES']);

/**
 * O nível de um ajuste. Casos especiais primeiro; depois a regra por tipo: ligar/desligar = do dia a dia; número, decimal e chave de serviço
 * (segredo) = avançado; texto e opção sem lista própria = técnico (nomes de modelo, voz e recursos internos).
 */
export function nivelDoAjuste(item: AjusteDeNivel): NivelDoAjuste {
  if (NIVEL_3.has(item.chave)) return 3;
  if (NIVEL_2.has(item.chave)) return 2;
  if (NIVEL_1.has(item.chave)) return 1;
  switch (item.tipo) {
    case 'bool': return 1;
    case 'int':
    case 'decimal':
    case 'segredo': return 2;
    default: return 3;
  }
}

/** O nome do grupo na tela. "Geral" (que dava confusão com a seção Geral do Admin) aparece como "Região e fontes"; a chave interna não muda. */
const ROTULO_DO_GRUPO: Record<string, string> = { Geral: 'Região e fontes' };
export const rotuloDoGrupo = (g: string): string => ROTULO_DO_GRUPO[g] ?? g;

export const ajustesDoNivel = <T extends AjusteDeNivel>(itens: T[], nivel: NivelDoAjuste): T[] => itens.filter((i) => nivelDoAjuste(i) === nivel);

/** Os grupos que têm ajuste no nível, na ordem em que aparecem, com a quantidade. */
export function gruposDoNivel<T extends AjusteDeNivel>(itens: T[], nivel: NivelDoAjuste): { grupo: string; total: number }[] {
  const mapa = new Map<string, number>();
  for (const i of ajustesDoNivel(itens, nivel)) mapa.set(i.grupo, (mapa.get(i.grupo) ?? 0) + 1);
  return [...mapa].map(([grupo, total]) => ({ grupo, total }));
}

export type EscolhaDeConfig = { nivel: NivelDoAjuste; grupo: string | null };

/**
 * Qual nível e grupo abrir. `grupoPedido` vem de um atalho (a IA abre "Inteligência", a Voz abre "Voz"): vale o primeiro nível que tem ajuste desse grupo.
 * Sem pedido, abre o nível 1 no primeiro grupo. Um nível ou grupo que não existe cai no primeiro que existe.
 */
export function escolherConfig<T extends AjusteDeNivel>(itens: T[], pedido: { nivel?: NivelDoAjuste; grupo?: string | null } = {}): EscolhaDeConfig {
  let nivel: NivelDoAjuste = pedido.nivel ?? 1;
  if (pedido.grupo && !pedido.nivel) {
    const achado = ([1, 2, 3] as NivelDoAjuste[]).find((n) => gruposDoNivel(itens, n).some((g) => g.grupo === pedido.grupo));
    if (achado) nivel = achado;
  }
  const grupos = gruposDoNivel(itens, nivel);
  const grupo = pedido.grupo && grupos.some((g) => g.grupo === pedido.grupo) ? pedido.grupo : (grupos[0]?.grupo ?? null);
  return { nivel, grupo };
}

/** Só o grupo escolhido no nível escolhido: é isso que a tela desenha (antes eram os 137 cartões de uma vez, uma página de 30 mil px). */
export function ajustesDoGrupo<T extends AjusteDeNivel>(itens: T[], nivel: NivelDoAjuste, grupo: string | null): T[] {
  return ajustesDoNivel(itens, nivel).filter((i) => grupo === null || i.grupo === grupo);
}

export const LIMITE_DA_BUSCA = 30;

/** Busca em todos os níveis (nome, descrição, grupo e chave, sem acento). Devolve só os primeiros `limite` e quantos ficaram de fora. */
export function buscarAjustes<T extends Ajuste & AjusteDeNivel>(itens: T[], busca: string, limite = LIMITE_DA_BUSCA): { itens: T[]; total: number; restantes: number } {
  const todos = filtrarAjustes(itens, null, busca);
  const lista = todos.slice(0, Math.max(0, limite));
  return { itens: lista, total: todos.length, restantes: todos.length - lista.length };
}

/** "Padrão: Ligado" (nunca de segredo). Sem padrão informado, diz isso em vez de inventar. */
export function textoDoPadrao(item: { tipo: string; secreto?: boolean; padrao?: string | null }, mostra: (v: string) => string): string | null {
  if (item.secreto || item.tipo === 'segredo') return null;
  if (item.padrao === undefined || item.padrao === null) return 'Sem valor padrão informado.';
  return `Padrão: ${item.padrao === '' ? '(vazio)' : mostra(String(item.padrao))}`;
}

/** O servidor guarda só a última alteração de cada ajuste (data e versão); o histórico completo ainda não existe e a tela diz isso. */
export const TEXTO_SEM_HISTORICO = 'Cada ajuste mostra a data da última alteração. O servidor ainda não guarda o histórico completo de mudanças: ele aparece aqui quando existir.';

/**
 * Painel v2, etapa 1: textos das confirmações do Admin (título com o verbo e o alvo; mensagem com a consequência).
 * `sim` é o verbo do botão de confirmar.
 */
export type Pergunta = { titulo: string; texto: string; sim: string };

const ALVO_DO_BLOQUEIO: Record<string, string> = { user: 'usuário', guild: 'servidor', channel: 'canal' };
// O que o bloqueio faz de verdade (banHandler.checkBan): usuário = ignorado em todo lugar; servidor/canal = a Yui não atende ninguém ali.
const EFEITO_DO_BLOQUEIO: Record<string, string> = {
  user: 'Ele perde o acesso às funções da Yui.',
  guild: 'A Yui deixa de atender comandos e conversas neste servidor.',
  channel: 'A Yui deixa de atender comandos e conversas neste canal.',
};

export function perguntaDoBloqueio(tipo: string, id: string): Pergunta {
  const alvo = ALVO_DO_BLOQUEIO[tipo] ?? 'alvo';
  return {
    titulo: `Bloquear o ${alvo} ${id}?`,
    texto: EFEITO_DO_BLOQUEIO[tipo] ?? 'A Yui deixa de atender este alvo.',
    sim: 'Bloquear',
  };
}

export function perguntaDeApagarLembranca(id: number | string, userId: string): Pergunta {
  return { titulo: 'Apagar esta lembrança?', texto: 'Esta ação não pode ser desfeita.', sim: 'Apagar' };
}

export function perguntaDeApagarTudo(userId: string, nome?: string | null, quantidade?: number): Pergunta {
  // A ação apaga só a memória da pessoa (memories e memory_users); por isso o texto diz "lembranças", não "dados".
  const quem = nome ? `${nome} (${userId})` : `o ID ${userId}`;
  const qtd = typeof quantidade === 'number' ? `Serão apagadas ${quantidade} ${quantidade === 1 ? 'lembrança' : 'lembranças'}.` : 'Serão apagadas todas as lembranças desta pessoa.';
  return { titulo: `Apagar todas as lembranças de ${quem}?`, texto: `${qtd} Esta ação não pode ser desfeita.`, sim: 'Apagar tudo' };
}
