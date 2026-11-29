/**
 * Painel v2, etapa 3: as 5 áreas (Central, Conversas, Conhecimento, Organização, Administração), o destino de cada tela antiga e o
 * endereço (`#/admin/logs`). Arquivo sem React, para testar em Node. docs/fases/PROPOSTA_PAINEL_V2.md e PAINEL_V2_INVENTARIO.md.
 *
 * Uma rota é { area, destino, param }: `destino` null = a lista da área (no celular, a lista de seções da Administração).
 * Nenhuma permissão muda: o que era só do dono continua só do dono (`dono: true`); quem não é dono cai em Conversas.
 */
import type { TabKey } from './tabs.ts';

export type AreaKey = 'central' | 'conversas' | 'conhecimento' | 'organizacao' | 'admin' | 'voce';

export type DestinoKey =
  | 'central' | 'diagnostico'
  | 'chat'
  | 'memoria' | 'arquivos' | 'continuidade' | 'listas'
  | 'lembretes' | 'tarefas' | 'planos'
  | 'geral' | 'servidores' | 'bans' | 'radio' | 'gta' | 'live' | 'monitores'
  | 'ia' | 'skills' | 'voz'
  | 'integracoes'
  | 'ferramentas' | 'auditoria' | 'logs' | 'memoria-outros'
  | 'config'
  | 'voce';

export type GrupoKey = 'operacao' | 'inteligencia' | 'integracoes' | 'seguranca' | 'configuracao' | 'voce';

export type Rota = { area: AreaKey; destino: DestinoKey | null; param?: string | null };

export type Destino = {
  key: DestinoKey;
  area: AreaKey;
  /** Só na Administração: o grupo da subnavegação. */
  grupo?: GrupoKey;
  label: string;
  /** Nome do id de teste que a tela antiga tinha e que esta entrada mantém (nada some: ver tests/painel-v2-etapa3.test.mjs). */
  testID: string;
  /** Só o dono vê (as mesmas regras de antes: Início, Lembretes, Arquivos e Admin). */
  dono: boolean;
  /** Fora das listas de navegação (se alcança por um botão dentro da tela). */
  oculto?: boolean;
};

export type Area = { key: AreaKey; label: string; icon: string; testID: string; dono: boolean; padrao: DestinoKey; subtitulo: string };

export const AREAS: Area[] = [
  { key: 'central', label: 'Central', icon: 'dashboard', testID: 'tab-home', dono: true, padrao: 'central', subtitulo: 'Estado da Yui' },
  { key: 'conversas', label: 'Conversas', icon: 'chat_bubble', testID: 'tab-chat', dono: false, padrao: 'chat', subtitulo: 'Fale com a Yui' },
  { key: 'conhecimento', label: 'Conhecimento', icon: 'psychology', testID: 'area-conhecimento', dono: false, padrao: 'memoria', subtitulo: 'O que a Yui sabe e guarda' },
  { key: 'organizacao', label: 'Organização', icon: 'alarm', testID: 'area-organizacao', dono: true, padrao: 'lembretes', subtitulo: 'Lembretes, tarefas e planos' },
  { key: 'admin', label: 'Administração', icon: 'admin_panel_settings', testID: 'tab-admin', dono: true, padrao: 'geral', subtitulo: 'Servidores, IA, segurança e configuração' },
  { key: 'voce', label: 'Você', icon: 'monitor_heart', testID: 'tab-status', dono: false, padrao: 'voce', subtitulo: 'Perfil, aparência e sair' },
];

export const GRUPOS_DA_ADMIN: { key: GrupoKey; label: string }[] = [
  { key: 'operacao', label: 'Operação' },
  { key: 'inteligencia', label: 'Inteligência' },
  { key: 'integracoes', label: 'Integrações' },
  { key: 'seguranca', label: 'Segurança' },
  { key: 'configuracao', label: 'Configuração' },
  { key: 'voce', label: 'Você' },
];

export const DESTINOS: Destino[] = [
  { key: 'central', area: 'central', label: 'Central', testID: 'central-inicio', dono: true },
  { key: 'diagnostico', area: 'central', label: 'Diagnóstico', testID: 'central-diagnostico', dono: true, oculto: true },

  { key: 'chat', area: 'conversas', label: 'Conversas', testID: 'conversas-chat', dono: false },

  { key: 'memoria', area: 'conhecimento', label: 'Minha memória', testID: 'tab-memory', dono: false },
  { key: 'arquivos', area: 'conhecimento', label: 'Arquivos', testID: 'tab-files', dono: true },
  { key: 'continuidade', area: 'conhecimento', label: 'Projetos e decisões', testID: 'admin-tab-continuidade', dono: true },
  { key: 'listas', area: 'conhecimento', label: 'Listas', testID: 'admin-tab-listas', dono: true },

  { key: 'lembretes', area: 'organizacao', label: 'Lembretes', testID: 'tab-reminders', dono: true },
  { key: 'tarefas', area: 'organizacao', label: 'Objetivos e tarefas', testID: 'admin-tab-tarefas', dono: true },
  { key: 'planos', area: 'organizacao', label: 'Planos e avisos', testID: 'admin-tab-planos', dono: true },

  { key: 'geral', area: 'admin', grupo: 'operacao', label: 'Discord e reinício', testID: 'admin-tab-geral', dono: true },
  { key: 'servidores', area: 'admin', grupo: 'operacao', label: 'Servidores', testID: 'admin-tab-servidores', dono: true },
  { key: 'bans', area: 'admin', grupo: 'operacao', label: 'Bloqueios', testID: 'admin-tab-bans', dono: true },
  { key: 'radio', area: 'admin', grupo: 'operacao', label: 'Rádio', testID: 'admin-tab-radio', dono: true },
  { key: 'gta', area: 'admin', grupo: 'operacao', label: 'GTA', testID: 'admin-tab-gta', dono: true },
  { key: 'live', area: 'admin', grupo: 'operacao', label: 'Yui na live', testID: 'admin-tab-live', dono: true },
  { key: 'monitores', area: 'admin', grupo: 'operacao', label: 'Monitores', testID: 'admin-tab-monitores', dono: true },

  { key: 'ia', area: 'admin', grupo: 'inteligencia', label: 'IA e modelos', testID: 'admin-tab-ia', dono: true },
  { key: 'skills', area: 'admin', grupo: 'inteligencia', label: 'Skills', testID: 'admin-tab-skills', dono: true },
  { key: 'voz', area: 'admin', grupo: 'inteligencia', label: 'Voz', testID: 'admin-tab-voz', dono: true },

  { key: 'integracoes', area: 'admin', grupo: 'integracoes', label: 'Google, YouTube e mais', testID: 'admin-tab-integracoes', dono: true },

  { key: 'ferramentas', area: 'admin', grupo: 'seguranca', label: 'Ferramentas do computador', testID: 'admin-tab-ferramentas', dono: true },
  { key: 'auditoria', area: 'admin', grupo: 'seguranca', label: 'Auditoria', testID: 'admin-tab-auditoria', dono: true },
  { key: 'logs', area: 'admin', grupo: 'seguranca', label: 'Logs', testID: 'admin-tab-logs', dono: true },
  // A memória das OUTRAS pessoas (privacidade e apagamento) mora na Segurança; a "Minha memória" é do Conhecimento.
  { key: 'memoria-outros', area: 'admin', grupo: 'seguranca', label: 'Memória de outras pessoas', testID: 'admin-tab-memoria', dono: true },

  { key: 'config', area: 'admin', grupo: 'configuracao', label: 'Configuração e chaves', testID: 'admin-tab-config', dono: true },

  { key: 'voce', area: 'voce', label: 'Você', testID: 'voce-perfil', dono: false },
];

const porChave = (k: DestinoKey) => DESTINOS.find((d) => d.key === k) as Destino;
export const areaDe = (k: AreaKey): Area => AREAS.find((a) => a.key === k) as Area;
export const destinoDe = (k: DestinoKey): Destino => porChave(k);

/** Áreas que aparecem na barra (a "Você" fica no perfil; o dono vê as 5, os demais só Conversas e Conhecimento). */
export function areasDaBarra(dono: boolean): Area[] {
  return AREAS.filter((a) => a.key !== 'voce' && (dono || !a.dono));
}

/** Destinos de uma área que entram na navegação (sem os ocultos), já filtrados pelo dono. */
export function destinosDaArea(area: AreaKey, dono: boolean): Destino[] {
  return DESTINOS.filter((d) => d.area === area && !d.oculto && (dono || !d.dono));
}

/** Os grupos da Administração com seus destinos (a subnavegação em coluna e a lista do celular). */
export function gruposDaAdmin(): { key: GrupoKey; label: string; destinos: Destino[] }[] {
  return GRUPOS_DA_ADMIN.map((g) => ({
    ...g,
    // "Você" é uma entrada que leva à tela Você (perfil, tema e Sair), disponível a todos pelo perfil.
    destinos: g.key === 'voce' ? [{ key: 'voce' as DestinoKey, area: 'voce' as AreaKey, grupo: 'voce' as GrupoKey, label: 'Perfil, aparência e Sair', testID: 'admin-tab-voce', dono: false }] : DESTINOS.filter((d) => d.area === 'admin' && d.grupo === g.key),
  }));
}

export function rotaPadrao(dono: boolean): Rota {
  return dono ? { area: 'central', destino: 'central' } : { area: 'conversas', destino: 'chat' };
}

/** Áreas de um só destino não repetem o destino no endereço (`#/central`, `#/conversas`, `#/voce`). */
const SIMPLES: AreaKey[] = ['central', 'conversas', 'voce'];

export function toHash(r: Rota): string {
  const partes: string[] = [r.area];
  const padrao = areaDe(r.area).padrao;
  if (r.destino && !(SIMPLES.includes(r.area) && r.destino === padrao)) partes.push(r.destino);
  if (r.destino && r.param) partes.push(encodeURIComponent(r.param));
  return `#/${partes.join('/')}`;
}

export function parseHash(hash: string | null | undefined): Rota | null {
  const partes = String(hash ?? '').replace(/^#\/?/, '').split('/').filter(Boolean);
  if (partes.length === 0) return null;
  const area = AREAS.find((a) => a.key === partes[0]);
  if (!area) return null;
  const d = partes[1] ? DESTINOS.find((x) => x.area === area.key && x.key === partes[1]) : undefined;
  let param: string | null = null;
  if (d && partes[2]) { try { param = decodeURIComponent(partes[2]); } catch { param = null; } }
  return { area: area.key, destino: d ? d.key : null, param };
}

/**
 * Deixa a rota válida: área ou destino que o usuário não pode ver cai na tela de entrada dele; sem destino, o padrão da área
 * (exceto a Administração no celular, onde "sem destino" é a lista de seções: `listaNoCelular`).
 */
export function normalizarRota(r: Rota | null, { dono, listaNoCelular = false }: { dono: boolean; listaNoCelular?: boolean }): Rota {
  if (!r) return rotaPadrao(dono);
  const area = areaDe(r.area);
  if (area.dono && !dono) return rotaPadrao(dono);
  if (r.area === 'admin' && !r.destino && listaNoCelular) return { area: 'admin', destino: null };
  const ds = r.area === 'voce' ? [porChave('voce')] : DESTINOS.filter((d) => d.area === r.area && (dono || !d.dono));
  const alvo = ds.find((d) => d.key === r.destino);
  if (alvo) return { area: r.area, destino: alvo.key, param: r.param ?? null };
  const padrao = ds.find((d) => d.key === area.padrao) ?? ds[0];
  return padrao ? { area: r.area, destino: padrao.key } : rotaPadrao(dono);
}

/** Rotas equivalentes às abas antigas (OverviewScreen e outros ainda falam em TabKey). */
export function rotaDaAba(tab: TabKey, dono: boolean): Rota {
  switch (tab) {
    case 'home': return { area: 'central', destino: 'central' };
    case 'chat': return { area: 'conversas', destino: 'chat' };
    case 'reminders': return { area: 'organizacao', destino: 'lembretes' };
    case 'files': return { area: 'conhecimento', destino: 'arquivos' };
    case 'memory': return { area: 'conhecimento', destino: 'memoria' };
    case 'admin': return { area: 'admin', destino: 'geral' };
    case 'status': return dono ? { area: 'central', destino: 'diagnostico' } : { area: 'voce', destino: 'voce' };
    default: return rotaPadrao(dono);
  }
}

/** Os caminhos do cabeçalho: "Administração › Segurança". */
export function trilha(r: Rota): string {
  const area = areaDe(r.area);
  const d = r.destino ? DESTINOS.find((x) => x.key === r.destino) : null;
  if (r.area === 'admin' && d?.grupo) return `${area.label} › ${GRUPOS_DA_ADMIN.find((g) => g.key === d.grupo)?.label ?? ''}`;
  return area.label;
}

/** Duas rotas são a mesma tela? */
export const mesmaRota = (a: Rota, b: Rota): boolean => a.area === b.area && (a.destino ?? null) === (b.destino ?? null) && (a.param ?? null) === (b.param ?? null);
