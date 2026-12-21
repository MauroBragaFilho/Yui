// Lógica do Chat do celular (M1), sem React: id de conversa nova, lista de conversas e o estado da conversa aberta.
// O texto de cada conversa é do SERVIDOR (docs/fases/CONVERSAS_E_MOVEL.md); aqui só se monta o que a tela mostra.
import type { ConversaAberta, ConversaResumo, OrigemDaConversa } from './api/conversasCliente.ts';
import { RE_ID_CONVERSA } from './api/conversasCliente.ts';
import { bytesParaHex } from './conexaoLogic.ts';
import type { AcaoDaYui } from './acoesLogic.ts';

/** Limite da fala no servidor (o servidor recusa acima disso). */
export const MAX_FALA = 4000;

/** Id de conversa nova: 24 hexadecimais aleatórios (12 bytes), o formato que o servidor aceita. */
export function novoIdDeConversa(aleatorio: (bytes: number) => Uint8Array): string {
  const id = bytesParaHex(aleatorio(12));
  if (!RE_ID_CONVERSA.test(id) || id.length !== 24) throw new Error('Id de conversa inválido');
  return id;
}

export const ehIdDeConversa = (id: unknown): id is string => typeof id === 'string' && RE_ID_CONVERSA.test(id);

export const ROTULO_ORIGEM: Readonly<Record<OrigemDaConversa, string>> = { desktop: 'Do computador', celular: 'Do celular' };

/** "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias" ou a data curta. Data inválida vira texto vazio. */
export function tempoRelativo(iso: string, agora: number = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const seg = Math.max(0, Math.floor((agora - t) / 1000));
  if (seg < 60) return 'agora';
  const min = Math.floor(seg / 60);
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const dias = Math.floor(h / 24);
  if (dias === 1) return 'ontem';
  if (dias < 7) return `há ${dias} dias`;
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

export interface ItemDaLista {
  id: string;
  titulo: string;
  origem: OrigemDaConversa;
  /** "Do computador" / "Do celular": as conversas que vieram do Desktop ficam marcadas. */
  origemRotulo: string;
  doDesktop: boolean;
  quando: string;
  mensagensTexto: string;
  compactada: boolean;
  /** Frase única para o leitor de tela. */
  rotuloAcessivel: string;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Lista da tela: a mais recente primeiro (o servidor já manda assim, mas a ordem não depende dele) e sem id repetido. */
export function montarLista(conversas: readonly ConversaResumo[], agora: number = Date.now()): ItemDaLista[] {
  const vistos = new Set<string>();
  const unicas = conversas.filter((c) => (vistos.has(c.id) ? false : (vistos.add(c.id), true)));
  const ordenadas = [...unicas].sort((a, b) => (Date.parse(b.atualizadaEm) || 0) - (Date.parse(a.atualizadaEm) || 0));
  return ordenadas.map((c) => {
    const quando = tempoRelativo(c.atualizadaEm, agora);
    const mensagensTexto = plural(c.mensagens, 'mensagem', 'mensagens');
    const origemRotulo = ROTULO_ORIGEM[c.origem];
    return {
      id: c.id,
      titulo: c.titulo,
      origem: c.origem,
      origemRotulo,
      doDesktop: c.origem === 'desktop',
      quando,
      mensagensTexto,
      compactada: c.compactada,
      rotuloAcessivel: `${c.titulo}. ${origemRotulo}. ${mensagensTexto}${quando ? `, ${quando}` : ''}`,
    };
  });
}

/** Tira a conversa apagada da lista já carregada (a tela some com ela sem esperar a rede). */
export const semConversa = (conversas: readonly ConversaResumo[], id: string): ConversaResumo[] => conversas.filter((c) => c.id !== id);

// ───────────────────────── a conversa aberta ─────────────────────────

export interface BolhaDoChat {
  chave: string;
  role: 'user' | 'assistant';
  texto: string;
  em: string;
  /** A fala ainda não chegou ao servidor (enviando ou falhou). */
  situacao: 'ok' | 'enviando' | 'falhou';
  /** Ação pedida pela Yui nesta resposta (botão para abrir de novo). Não vem do histórico: ao reabrir a conversa some. */
  acao?: AcaoDaYui | null;
}

export interface EstadoDoChat {
  id: string;
  titulo: string;
  /** Resumo da parte antiga (compactação do servidor): vira o aviso "parte antiga resumida". */
  resumo: string | null;
  bolhas: BolhaDoChat[];
  /** A Yui está pensando (uma troca em andamento). */
  pensando: boolean;
}

export const AVISO_PARTE_ANTIGA = 'Parte antiga da conversa resumida';

export function chatVazio(id: string): EstadoDoChat {
  return { id, titulo: 'Nova conversa', resumo: null, bolhas: [], pensando: false };
}

export function chatDaConversa(c: ConversaAberta): EstadoDoChat {
  return {
    id: c.id,
    titulo: c.titulo,
    resumo: c.resumo,
    bolhas: c.mensagens.map((m, i) => ({ chave: `${c.id}:${i}`, role: m.role, texto: m.texto, em: m.em, situacao: 'ok' as const })),
    pensando: false,
  };
}

export type ValidacaoDaFala = { ok: true; texto: string } | { ok: false; motivo: string };

export function validarFala(bruta: string): ValidacaoDaFala {
  const texto = bruta.trim();
  if (!texto) return { ok: false, motivo: 'Escreva uma mensagem' };
  if (texto.length > MAX_FALA) return { ok: false, motivo: `Mensagem grande demais (até ${MAX_FALA} caracteres)` };
  return { ok: true, texto };
}

/** O usuário enviou: a fala entra na tela já, marcada "enviando", e a Yui passa a pensar. */
export function aoEnviar(e: EstadoDoChat, texto: string, agora: number = Date.now()): EstadoDoChat {
  const bolha: BolhaDoChat = { chave: `${e.id}:l${agora}:${e.bolhas.length}`, role: 'user', texto, em: new Date(agora).toISOString(), situacao: 'enviando' };
  return { ...e, titulo: e.bolhas.length === 0 && e.titulo === 'Nova conversa' ? tituloDa(texto) : e.titulo, bolhas: [...e.bolhas, bolha], pensando: true };
}

/** A Yui respondeu: a fala vira "ok" e a resposta entra (com a ação, se o servidor pediu uma). */
export function aoResponder(e: EstadoDoChat, resposta: string, agora: number = Date.now(), acao: AcaoDaYui | null = null): EstadoDoChat {
  const bolhas = e.bolhas.map((b) => (b.situacao === 'enviando' ? { ...b, situacao: 'ok' as const } : b));
  bolhas.push({ chave: `${e.id}:r${agora}:${bolhas.length}`, role: 'assistant', texto: resposta, em: new Date(agora).toISOString(), situacao: 'ok', ...(acao ? { acao } : {}) });
  return { ...e, bolhas, pensando: false };
}

/** Deu erro: a fala fica na tela marcada "falhou" (dá para mandar de novo), sem resposta inventada. */
export function aoFalhar(e: EstadoDoChat): EstadoDoChat {
  return { ...e, bolhas: e.bolhas.map((b) => (b.situacao === 'enviando' ? { ...b, situacao: 'falhou' as const } : b)), pensando: false };
}

/** Tirar a fala que falhou (para reenviar o mesmo texto sem duplicar na tela). */
export function semFalhas(e: EstadoDoChat): EstadoDoChat {
  return { ...e, bolhas: e.bolhas.filter((b) => b.situacao !== 'falhou') };
}

/** Título provisório de uma conversa nova: a primeira fala, numa linha, até 60 caracteres (como o servidor faz). */
export function tituloDa(texto: string): string {
  const linha = texto.replace(/\s+/g, ' ').trim();
  return linha.length > 60 ? linha.slice(0, 60).trimEnd() : linha || 'Nova conversa';
}
