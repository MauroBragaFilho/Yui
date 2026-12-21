// Lógica da Central, dos Lembretes e da Memória do celular (M1), sem React. As respostas vêm do cliente copiado do Desktop.
import { apresentarEstado, type ApresentacaoDeEstado } from './api/gerado/estados.ts';
import type { YuiAprovacoes, YuiLembrete, YuiMemoria, YuiResumo } from './api/tiposCompartilhados.ts';

/** No celular só dá para RECUSAR: aprovar ação ou plano é só pela DM da Yui (o agente nunca aprova a si mesmo). */
export const AVISO_APROVAR_SO_PELA_DM = 'Para aprovar, responda "sim CÓDIGO" na DM da Yui no Discord. Aqui você só pode recusar.';

export type AcaoComConfirmacao = 'recusar-aprovacao' | 'apagar-lembrete' | 'apagar-memoria' | 'apagar-conversa' | 'desconectar';

const TEXTOS_LOCAIS = {
  'recusar-aprovacao': 'Recusar este pedido? A ação do agente não vai acontecer.',
  'apagar-lembrete': 'Apagar este lembrete?',
  'apagar-memoria': 'Apagar esta lembrança da memória da Yui?',
  'apagar-conversa': 'Apagar esta conversa? Ela some do servidor e dos outros aparelhos.',
  desconectar: 'Desconectar este aparelho da Yui? Para voltar, você pareia de novo.',
} as const;

export const textoDaConfirmacao = (acao: AcaoComConfirmacao): string => TEXTOS_LOCAIS[acao];

// ───────────────────────── central ─────────────────────────

export interface PendenciaVisivel {
  id: string;
  tipo: 'autorizacao' | 'plano';
  titulo: string;
  detalhe: string;
  rotuloRecusar: string;
}

export interface VisaoDaCentral {
  estado: ApresentacaoDeEstado;
  frase: string;
  versao: string;
  alertas: { nivel: 'aviso' | 'problema'; texto: string }[];
  precisaDeVoce: PendenciaVisivel[];
  proximosLembretes: YuiLembrete[];
  guarda: { decisoesHoje: number; negadasHoje: number };
  /** 'falhou' quando a leitura das aprovações não deu certo: a lista vazia então não quer dizer "nada pendente". */
  pedidos: 'lidos' | 'falhou';
  /** Quantos pedidos o resumo diz que existem (autorizações do Desktop + planos), para avisar mesmo sem a lista. */
  pedidosNoResumo: number;
}

const contagem = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

const linha = (v: unknown, max: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Junta o resumo e as aprovações pendentes na tela. Sem leitura das aprovações (null) mostra só o resumo. */
export function montarCentral(resumo: YuiResumo, aprovacoes: YuiAprovacoes | null): VisaoDaCentral {
  const pendencias: PendenciaVisivel[] = [];
  for (const a of aprovacoes?.autorizacoes ?? []) {
    pendencias.push({
      id: a.id,
      tipo: 'autorizacao',
      titulo: linha(a.ferramenta, 80) || 'Ação do agente',
      detalhe: [linha(a.alvo, 160), linha(a.consequencia, 200)].filter(Boolean).join(' · '),
      rotuloRecusar: `Recusar ${linha(a.ferramenta, 40) || 'ação'}`,
    });
  }
  for (const p of aprovacoes?.planos ?? []) {
    pendencias.push({
      id: p.id,
      tipo: 'plano',
      titulo: linha(p.titulo, 80) || 'Plano',
      detalhe: linha(p.resumo, 240),
      rotuloRecusar: `Recusar plano ${linha(p.titulo, 40)}`.trim(),
    });
  }
  return {
    estado: apresentarEstado(resumo.yui?.estado),
    frase: linha(resumo.yui?.frase, 200),
    versao: linha(resumo.yui?.versao, 40),
    alertas: (resumo.alertas ?? []).map((a) => ({ nivel: a.nivel === 'problema' ? 'problema' : 'aviso', texto: linha(a.texto, 240) })),
    precisaDeVoce: pendencias,
    proximosLembretes: resumo.proximosLembretes ?? [],
    guarda: { decisoesHoje: resumo.guarda?.decisoesHoje ?? 0, negadasHoje: resumo.guarda?.negadasHoje ?? 0 },
    pedidos: aprovacoes === null ? 'falhou' : 'lidos',
    pedidosNoResumo: contagem(resumo.pendencias?.autorizacoesDesktop) + contagem(resumo.pendencias?.planos),
  };
}

/** O que o cartão "Precisa de você" mostra: a lista, "nada pendente" (só se a leitura deu certo) ou o aviso de que não deu para ver. */
export function linhaDosPedidos(v: VisaoDaCentral): { tipo: 'lista' | 'vazio' | 'falhou'; texto: string } {
  if (v.precisaDeVoce.length > 0) return { tipo: 'lista', texto: '' };
  if (v.pedidos === 'falhou') {
    const n = v.pedidosNoResumo;
    const extra = n > 0 ? ` A Yui tem ${n} ${n === 1 ? 'pedido esperando' : 'pedidos esperando'}.` : '';
    return { tipo: 'falhou', texto: `Não consegui ver os pedidos agora.${extra}` };
  }
  return { tipo: 'vazio', texto: 'Nada esperando você agora.' };
}

/** Tira a aprovação recusada da lista já carregada. */
export const semPendencia = (v: VisaoDaCentral, id: string): VisaoDaCentral => ({ ...v, precisaDeVoce: v.precisaDeVoce.filter((p) => p.id !== id) });

// ───────────────────────── lembretes ─────────────────────────

export interface LembreteVisivel {
  id: number;
  texto: string;
  quandoTexto: string;
  repete: string | null;
  rotuloAcessivel: string;
}

/** O mais próximo primeiro; data inválida vai para o fim. */
export function montarLembretes(lista: readonly YuiLembrete[]): LembreteVisivel[] {
  const ordem = (l: YuiLembrete) => (Number.isFinite(Date.parse(l.quando)) ? Date.parse(l.quando) : Number.MAX_SAFE_INTEGER);
  return [...lista]
    .sort((a, b) => ordem(a) - ordem(b))
    .map((l) => ({
      id: l.id,
      texto: l.texto,
      quandoTexto: l.quandoTexto || l.quando,
      repete: l.repete ? l.repete : null,
      rotuloAcessivel: `${l.texto}. ${l.quandoTexto || l.quando}${l.repete ? `. Repete ${l.repete}` : ''}`,
    }));
}

/** Opções de "adiar" na tela (a Yui aceita minutos). */
export const OPCOES_DE_ADIAR: readonly { rotulo: string; minutos: number }[] = [
  { rotulo: '15 min', minutos: 15 },
  { rotulo: '1 hora', minutos: 60 },
  { rotulo: 'Amanhã', minutos: 24 * 60 },
];

// ───────────────────────── memória ─────────────────────────

export interface LembrancaVisivel {
  id: string;
  texto: string;
  criadaEm: string;
}

/** "29/11/2026" a partir do ISO; vazio se a data for inválida. */
export function dataCurta(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** A mais nova primeiro. O id vira texto para servir de chave de lista (o servidor manda número). */
export function montarMemoria(itens: readonly YuiMemoria[]): LembrancaVisivel[] {
  return [...itens]
    .sort((a, b) => (Date.parse(b.criadaEm) || 0) - (Date.parse(a.criadaEm) || 0))
    .map((m) => ({ id: String(m.id), texto: m.texto, criadaEm: dataCurta(m.criadaEm) }));
}
