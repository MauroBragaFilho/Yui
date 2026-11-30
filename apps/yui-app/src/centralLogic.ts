/**
 * Painel v2, etapa 4: a lógica da Central (sem React e sem rede, testável em Node). Parte do resumo leve do servidor
 * (GET /v1/painel/resumo, ver ResumoDaYui) e responde, em primeira pessoa, "como estou", "o que preciso de você", "o que está
 * errado" e "o que fiz". Nada aqui inventa número: o que o servidor não leu continua "sem leitura".
 */
import type { ResumoDaYui } from './api/client.ts';
import { buildAlerts, nivelDoServidor, piorNivel, systemSummary, type AlertItem, type Level } from './overviewLogic.ts';
import { estadoDeLeitura, type Estado } from './estadoLogic.ts';
import type { Rota } from './nav.ts';

/** Os estados da presença da Yui (o círculo roxo): sem animação contínua, só muda de estado. */
export type EstadoDaPresenca = 'aguardando' | 'pensando' | 'executando' | 'autorizacao' | 'sem-leitura';

export const ROTULO_DA_PRESENCA: Record<EstadoDaPresenca, string> = {
  aguardando: 'Aguardando',
  pensando: 'Pensando',
  executando: 'Executando',
  autorizacao: 'Aguardando autorização',
  'sem-leitura': 'Sem leitura',
};

export type PendenciaDoDono = { id: string; titulo: string; voz: string; destino: Rota; nivel: 'decisao' | 'problema' | 'lembrete' };
export type AlertaDaCentral = AlertItem & { destino: Rota };

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** O nível do computador (RAM e disco) pela mesma regra do servidor. */
export function nivelDoComputador(r: ResumoDaYui): Level {
  const a = r.overview?.host?.alerta;
  return piorNivel(nivelDoServidor(a?.nivelRam), nivelDoServidor(a?.nivelDisco));
}

/** IA operacional: pelo menos um provedor com alvo disponível; sem leitura do gateway = null (não afirma). */
export function iaOperacional(r: ResumoDaYui): boolean | null {
  return r.ia ? r.ia.ativos > 0 : null;
}

/** "O que precisa de você": decisões e coisas paradas. A decisão em si fica na tela do assunto (Organização > Planos etc.): aqui só a contagem e o caminho. */
export function pendenciasDoDono(r: ResumoDaYui): PendenciaDoDono[] {
  const out: PendenciaDoDono[] = [];
  const planos = r.planos?.aguardando ?? 0;
  if (planos > 0) out.push({ id: 'planos', nivel: 'decisao', titulo: plural(planos, 'plano esperando sua decisão', 'planos esperando sua decisão'), voz: planos === 1 ? 'Preciso da sua autorização para executar um plano.' : `Preciso da sua autorização para executar ${planos} planos.`, destino: { area: 'organizacao', destino: 'planos' } });
  const aprov = r.tarefas?.aguardandoAprovacao ?? 0;
  if (aprov > 0) out.push({ id: 'tarefas-aprovacao', nivel: 'decisao', titulo: plural(aprov, 'tarefa esperando seu aval', 'tarefas esperando seu aval'), voz: aprov === 1 ? 'Tenho uma tarefa que só começo com o seu aval.' : `Tenho ${aprov} tarefas que só começo com o seu aval.`, destino: { area: 'organizacao', destino: 'tarefas' } });
  const paradas = r.tarefas?.paradas ?? 0;
  if (paradas > 0) out.push({ id: 'tarefas-paradas', nivel: 'problema', titulo: plural(paradas, 'tarefa parada com problema', 'tarefas paradas com problema'), voz: paradas === 1 ? 'Uma tarefa travou e eu não consigo seguir sozinha.' : `${paradas} tarefas travaram e eu não consigo seguir sozinha.`, destino: { area: 'organizacao', destino: 'tarefas' } });
  if (r.google?.precisaAutorizar) out.push({ id: 'google', nivel: 'decisao', titulo: 'O Google precisa ser autorizado de novo', voz: 'Preciso que você autorize o Google de novo para eu seguir com a agenda e as tarefas.', destino: { area: 'admin', destino: 'integracoes' } });
  const atrasados = r.lembretes?.atrasados ?? 0;
  if (atrasados > 0) out.push({ id: 'lembretes', nivel: 'lembrete', titulo: plural(atrasados, 'lembrete atrasado', 'lembretes atrasados'), voz: atrasados === 1 ? 'Um lembrete seu já passou do horário.' : `${atrasados} lembretes seus já passaram do horário.`, destino: { area: 'organizacao', destino: 'lembretes' } });
  return out;
}

/** Para onde cada alerta leva (o alerta de DM do Google, o Discord caído...). Texto desconhecido cai no diagnóstico. */
export function destinoDoAlerta(texto: string): Rota {
  const t = texto.toLowerCase();
  if (t.includes('discord está desconectado')) return { area: 'admin', destino: 'geral' };
  if (t.includes('provedor de ia')) return { area: 'admin', destino: 'ia' };
  if (t.includes('google') || t.includes('autoriza')) return { area: 'admin', destino: 'integracoes' };
  if (t.includes('login') || t.includes('ferramenta') || t.includes('avisos ao dono')) return { area: 'admin', destino: 'auditoria' };
  return { area: 'central', destino: 'diagnostico' };
}

/** Os alertas do resumo (as mesmas regras do Início de antes) cada um com o caminho para resolver. */
export function alertasDaCentral(r: ResumoDaYui, agora: Date = new Date()): AlertaDaCentral[] {
  const ov = r.overview;
  if (!ov) return [];
  const itens = buildAlerts({
    discordOnline: ov.discord.online,
    aiOk: iaOperacional(r),
    hostLevel: nivelDoComputador(r),
    problems: ov.problems ?? null,
    diagnostico: r.diagnostico ? { motivos: r.diagnostico.motivos, bancosComAlerta: r.diagnostico.bancosComAlerta, reconexoesDoDiscord24h: r.diagnostico.reconexoesDoDiscord24h, reconexoesPicoUmaHora: r.diagnostico.reconexoesPicoUmaHora ?? null } : null,
    google: r.google,
    agora,
  });
  return itens.map((a) => ({ ...a, destino: destinoDoAlerta(a.text) }));
}

export type ResumoDoEstado = { estado: Estado; frase: string; presenca: EstadoDaPresenca; voz: string };

/** Eventos de auditoria que indicam que respondi há instantes (a presença "pensando" dura 45 s). */
const PRESENCA_PENSANDO_MS = 45_000;
const EVENTOS_DE_RESPOSTA = /^(api\.(agent|chat)|chat|agent|ia\.|interaction)/;

/**
 * O estado da Yui em uma frase, a cor (3 vias) e a presença. `frase` é a do topo (a mesma do Início de antes);
 * `voz` é a fala em primeira pessoa da presença ("Estou executando 2 tarefas", "Preciso da sua autorização").
 */
export function estadoDaCentral(r: ResumoDaYui, agora: Date = new Date()): ResumoDoEstado {
  const ov = r.overview;
  if (!ov) {
    return { estado: 'sem-leitura', frase: 'Ainda não consegui ler o meu próprio estado. Tente atualizar em instantes.', presenca: 'sem-leitura', voz: 'Não consegui ler o meu estado agora.' };
  }
  const alertas = alertasDaCentral(r, agora);
  const resumo = systemSummary({ discordOnline: ov.discord.online, aiOk: iaOperacional(r), hostLevel: nivelDoComputador(r), alertas });
  const pend = pendenciasDoDono(r).filter((p) => p.nivel !== 'lembrete');
  const tarefasAtivas = r.tarefas?.ativas ?? 0;
  const naLive = r.live?.ativo === true;
  const tocando = (r.radio?.sessoes ?? []).some((s) => s.connected && s.current);
  const recente = ov.activity?.find((e) => e.ts && EVENTOS_DE_RESPOSTA.test(e.event));
  const respondendo = recente?.ts ? agora.getTime() - Date.parse(recente.ts) < PRESENCA_PENSANDO_MS : false;

  let presenca: EstadoDaPresenca;
  let voz: string;
  if (!ov.discord.online) { presenca = 'aguardando'; voz = 'Estou verificando a conexão com o Discord.'; }
  else if (pend.length > 0) { presenca = 'autorizacao'; voz = pend[0].voz; }
  else if (tarefasAtivas > 0) { presenca = 'executando'; voz = `Estou executando ${plural(tarefasAtivas, 'tarefa', 'tarefas')}.`; }
  else if (naLive) { presenca = 'executando'; voz = 'Estou acompanhando uma live.'; }
  else if (tocando) { presenca = 'executando'; voz = 'Estou tocando música numa chamada de voz.'; }
  else if (respondendo) { presenca = 'pensando'; voz = 'Acabei de responder uma conversa.'; }
  else { presenca = 'aguardando'; voz = 'Estou aguardando um pedido seu.'; }
  return { estado: resumo.estado, frase: resumo.text, presenca, voz };
}

export type Numero = { id: string; valor: string; rotulo: string };

/** Os números do dia: só o que foi medido ("—" quando o servidor não informou). */
export function numerosDoDia(r: ResumoDaYui, formatUptime: (s: number) => string): Numero[] {
  const ov = r.overview;
  if (!ov) return [];
  return [
    { id: 'kpi-servers', valor: String(ov.discord.guilds), rotulo: 'Servidores ativos' },
    { id: 'kpi-memory-users', valor: ov.memoryUsers === null ? '—' : String(ov.memoryUsers), rotulo: 'Outras pessoas com memória' },
    { id: 'kpi-interactions', valor: ov.interactions ? String(ov.interactions.total) : '—', rotulo: 'Respostas da IA (24 h)' },
    { id: 'kpi-uptime', valor: formatUptime(ov.uptimeSeconds), rotulo: 'Tempo de atividade' },
    { id: 'kpi-ram', valor: `${ov.memoryMB} MB`, rotulo: ov.cerebro ? 'RAM do cérebro' : 'RAM da Yui' },
  ];
}

/** O bot ligado ao cérebro e o Discord online: estado de 3 vias (sem leitura nunca é verde). */
export function estadoDoBot(r: ResumoDaYui): Estado {
  const ov = r.overview;
  if (!ov) return 'sem-leitura';
  return estadoDeLeitura(ov.discord.online && ov.cerebro?.botConectado !== false, { quandoRuim: 'problema' });
}

/** "Quantas fontes responderam": a Central avisa quando a leitura foi parcial. */
export function leituraParcial(r: ResumoDaYui): string | null {
  const faltam = Object.entries(r.fontes ?? {}).filter(([, ok]) => !ok).map(([k]) => k);
  if (faltam.length === 0) return null;
  const nomes: Record<string, string> = { overview: 'o estado geral', gateway: 'a IA', diagnostico: 'o diagnóstico', planos: 'os planos', google: 'o Google', live: 'a live', radio: 'a voz', lembretes: 'os lembretes', tarefas: 'as tarefas' };
  return `Leitura parcial: não consegui ler ${faltam.map((k) => nomes[k] ?? k).join(', ')}. O que está "sem leitura" não quer dizer que está bem.`;
}

/** O resumo dos lembretes para o cartão (a lista completa fica em Organização > Lembretes). */
export function resumoDosLembretes(l: ResumoDaYui['lembretes']): string {
  if (!l) return 'sem dado';
  if (l.total === 0) return 'Nenhum';
  const base = plural(l.total, 'lembrete', 'lembretes');
  return l.atrasados > 0 ? `${base} (${l.atrasados} atrasado${l.atrasados === 1 ? '' : 's'})` : base;
}
