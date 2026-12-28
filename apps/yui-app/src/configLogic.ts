// Grupos e busca da tela "Configuração". Sem React para poder ser testado em Node.
type Ajuste = { chave: string; rotulo: string; grupo: string; descricao: string; detalhe?: string };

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
  if (termo) return itens.filter((i) => normal(`${i.rotulo} ${i.descricao} ${i.detalhe ?? ''} ${i.grupo} ${i.chave}`).includes(termo));
  return grupo === null ? itens : itens.filter((i) => i.grupo === grupo);
}

// ───────────────────────── Configuração: tudo junto, com "Opções avançadas" no fim ─────────────────────────
// Pedido do Braga (12/12/2026): uma pessoa só mexe no painel, então os três níveis (do dia a dia, avançado e técnico) saíram. Cada grupo mostra
// os seus ajustes juntos; o que é avançado de verdade (modelos, vozes, prazos, limites, intervalos e recursos internos) vai para um grupo
// próprio da tela, "Opções avançadas", sempre o último. O servidor não classifica (a API não muda): a regra é daqui, com testes que impedem
// um ajuste novo de ficar sem lugar.

/** O grupo do fim. É um nome só da tela: nenhum ajuste do servidor tem esse grupo. */
export const GRUPO_AVANCADO = 'Opções avançadas';

/** Abre primeiro; "Chaves" (colar uma chave de serviço, coisa de uma vez só) fica logo antes das avançadas. */
const GRUPO_INICIAL = 'Geral';
const GRUPOS_NO_FIM = ['Chaves'];

type AjusteDaTela = { chave: string; rotulo: string; grupo: string; tipo: string };

/** Avançados apesar do tipo: nomes de modelo e de voz, o estilo da voz, endereço e ID técnicos e recursos internos por fase. */
const AVANCADOS = new Set([
  'GEMINI_MODEL', 'GEMINI_MODEL_FALLBACK', 'GROQ_MODEL', 'HF_MODEL', 'LOCAL_LLM_MODEL',
  'YUI_TTS_OMNIROUTE_MODELO', 'YUI_TTS_OMNIROUTE_VOZ', 'YUI_TTS_OMNIROUTE_ESTILO', 'YUI_TTS_AZURE_VOICE', 'YUI_TTS_EDGE_VOICE',
  'YUI_ALERTA_INTERNET_ALVO', 'YUI_LIVE_DONO_CANAL_ID', 'REDDIT_FETCH_MODE', 'YTDLP_AUTO_UPDATE',
  'YUI_GOOGLE_APP_PUBLICADO', 'YUI_GOOGLE_REAUTORIZAR_PAINEL', 'YUI_FASE_D', 'YUI_SYNC_OFFLINE', 'YUI_FACHADA',
]);

/** Números que a pessoa escolhe no uso normal (a hora do resumo, quanto guardar, tetos e limites que ela entende); os outros números vão para as avançadas. */
const NUMEROS_DO_DIA_A_DIA = new Set([
  'YUI_MORNING_REPORT_HOUR', 'YUI_CONTEXT_TTL_HOURS', 'YUI_HISTORICO_DIAS', 'YUI_ALERTA_DISCO_GB', 'YUI_ALERTA_RAM_MB', 'YUI_AVISOS_POR_DIA',
  'YUI_TTS_OMNIROUTE_TETO_DIA', 'YUI_DL_MAX_MINUTES', 'YUI_DL_MAX_FILESIZE_MB', 'YUI_UPLOAD_LIMIT_MB', 'YUI_IMAGE_PER_HOUR',
]);

/**
 * Avançado = número (limite, prazo, tentativa, intervalo, temperatura) ou um caso da lista. Liga/desliga, escolhas, textos do dia a dia e
 * chaves de serviço ficam no grupo deles.
 */
export function ehAvancado(item: AjusteDaTela): boolean {
  if (AVANCADOS.has(item.chave)) return true;
  if (NUMEROS_DO_DIA_A_DIA.has(item.chave)) return false;
  return item.tipo === 'int' || item.tipo === 'decimal';
}

/** O grupo em que o ajuste aparece na tela: o dele, ou "Opções avançadas". */
export const grupoNaTela = (item: AjusteDaTela): string => (ehAvancado(item) ? GRUPO_AVANCADO : item.grupo);

/** O nome do grupo na tela: o mesmo do servidor (o "Região e fontes" no lugar de "Geral" saiu com os níveis). */
export const rotuloDoGrupo = (g: string): string => g;

const peso = (g: string): number => (g === GRUPO_INICIAL ? -1 : GRUPOS_NO_FIM.includes(g) ? 1 : 0);

/** Os grupos da tela com a quantidade: "Geral" primeiro, os outros na ordem do catálogo, "Chaves" perto do fim e "Opções avançadas" por último. */
export function gruposDaTela<T extends AjusteDaTela>(itens: T[]): { grupo: string; total: number }[] {
  const mapa = new Map<string, number>();
  let avancados = 0;
  for (const i of itens) {
    if (ehAvancado(i)) avancados += 1;
    else mapa.set(i.grupo, (mapa.get(i.grupo) ?? 0) + 1);
  }
  const grupos = [...mapa].map(([grupo, total]) => ({ grupo, total })).sort((a, b) => peso(a.grupo) - peso(b.grupo)); // estável: o resto fica na ordem do catálogo
  return avancados ? [...grupos, { grupo: GRUPO_AVANCADO, total: avancados }] : grupos;
}

/**
 * Qual grupo abrir. `pedido` vem de um atalho (a IA abre "Inteligência", a Voz abre "Voz"). Um grupo que só tem ajuste avançado leva às
 * "Opções avançadas"; um grupo que não existe cai no primeiro. Sem ajustes, null.
 */
export function escolherGrupo<T extends AjusteDaTela>(itens: T[], pedido: string | null = null): string | null {
  const grupos = gruposDaTela(itens);
  if (pedido && grupos.some((g) => g.grupo === pedido)) return pedido;
  if (pedido && itens.some((i) => i.grupo === pedido)) return GRUPO_AVANCADO;
  return grupos[0]?.grupo ?? null;
}

/** Só o grupo escolhido: é isso que a tela desenha (antes eram os 137 cartões de uma vez, uma página de 30 mil px). */
export function ajustesDoGrupo<T extends AjusteDaTela>(itens: T[], grupo: string | null): T[] {
  if (grupo === null) return [];
  if (grupo !== GRUPO_AVANCADO) return itens.filter((i) => i.grupo === grupo && !ehAvancado(i));
  const ordem = [...new Set(itens.map((i) => i.grupo))].sort((a, b) => peso(a) - peso(b)); // a mesma ordem dos botões de grupo
  return itens.filter(ehAvancado).sort((a, b) => ordem.indexOf(a.grupo) - ordem.indexOf(b.grupo)); // estável: dentro do grupo, a ordem do catálogo
}

/**
 * Subtítulos dentro de um grupo grande (revisão de UI da Asuna, 12/12/2026: acima de 10 a 12 cartões sem divisão, a pessoa para de ler).
 * A ordem aqui é a ordem na tela; um ajuste do grupo que não está em nenhuma parte cai em "Outros", no fim (nada some).
 */
const SUBGRUPOS: Record<string, { titulo: string; chaves: string[] }[]> = {
  Conversa: [
    { titulo: 'Conversa e memória', chaves: ['YUI_CONTEXT_ENABLED', 'YUI_CONTEXT_TTL_HOURS', 'YUI_HISTORICO_COMPARTILHADO', 'YUI_PONTE_DE_CONVERSA', 'YUI_MEMORY_ENABLED', 'YUI_MEMORIA_V2', 'YUI_APRENDIZADO', 'YUI_CONTINUIDADE', 'YUI_HISTORICO_DIAS', 'YUI_APP_COMANDOS'] },
    { titulo: 'Planos, tarefas e raciocínio', chaves: ['YUI_LACO_DM', 'YUI_INTERPRETADOR', 'YUI_PLANOS', 'YUI_PLANOS_AUTO', 'YUI_PLANOS_PAINEL', 'YUI_TAREFAS', 'YUI_TAREFAS_ENTREGA', 'YUI_AUTOMELHORIA'] },
    { titulo: 'Funções pela conversa', chaves: ['YUI_PESQUISA_POR_INTENCAO', 'YUI_RESEARCH_ENABLED', 'YUI_LISTS_ENABLED', 'YUI_REMINDERS_ENABLED', 'YUI_CLIMA', 'YUI_LETRAS', 'YUI_LETRAS_SERVIDOR'] },
    { titulo: 'Live', chaves: ['YUI_YOUTUBE_LIVE', 'YUI_YOUTUBE_LEITURA', 'YUI_LIVE_DONO_AUTO', 'YUI_LIVE_AMIGOS', 'YUI_LIVE_AMIGOS_LIVE', 'YUI_LIVE_ENTRADA_AUTO'] },
  ],
};
export const TITULO_OUTROS = 'Outros';

/** Junta itens seguidos com o mesmo título numa parte só (a lista já vem na ordem certa). */
function emPartes<T>(lista: T[], tituloDe: (i: T) => string): { titulo: string | null; itens: T[] }[] {
  const secoes: { titulo: string | null; itens: T[] }[] = [];
  for (const i of lista) {
    const t = tituloDe(i);
    const ultima = secoes[secoes.length - 1];
    if (ultima && ultima.titulo === t) ultima.itens.push(i);
    else secoes.push({ titulo: t, itens: [i] });
  }
  return secoes;
}

/**
 * O grupo escolhido em partes, cada uma com o seu subtítulo: nas "Opções avançadas", uma parte por grupo de origem; num grupo grande
 * (hoje, Conversa), as partes de SUBGRUPOS; nos outros, uma parte só, sem subtítulo.
 */
export function secoesDoGrupo<T extends AjusteDaTela>(itens: T[], grupo: string | null): { titulo: string | null; itens: T[] }[] {
  const lista = ajustesDoGrupo(itens, grupo);
  if (!lista.length) return [];
  if (grupo === GRUPO_AVANCADO) return emPartes(lista, (i) => i.grupo);
  const partes = grupo ? SUBGRUPOS[grupo] : undefined;
  if (!partes) return [{ titulo: null, itens: lista }];
  const parteDe = (i: T) => partes.findIndex((p) => p.chaves.includes(i.chave));
  const ordenada = [...lista].sort((a, b) => {
    const pa = parteDe(a), pb = parteDe(b);
    const ia = pa < 0 ? partes.length : pa, ib = pb < 0 ? partes.length : pb;
    if (ia !== ib) return ia - ib;
    return pa < 0 ? 0 : partes[pa].chaves.indexOf(a.chave) - partes[pb].chaves.indexOf(b.chave);
  });
  return emPartes(ordenada, (i) => { const p = parteDe(i); return p < 0 ? TITULO_OUTROS : partes[p].titulo; });
}

export const LIMITE_DA_BUSCA = 30;

/** Busca em todos os grupos, avançados também (nome, descrição, grupo e chave, sem acento). Devolve só os primeiros `limite` e quantos ficaram de fora. */
export function buscarAjustes<T extends Ajuste & AjusteDaTela>(itens: T[], busca: string, limite = LIMITE_DA_BUSCA): { itens: T[]; total: number; restantes: number } {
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
