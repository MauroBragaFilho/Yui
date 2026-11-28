// B2.2: REGISTRO CENTRAL DE FERRAMENTAS (só metadados, versionado, validado). Ele EXISTE, VALIDA e é TESTADO; nada em produção o consulta
// para decidir (a fachada da B2.3 é quem vai usá-lo). Não importa nenhum executor (llmHandler, tools.js, planos, rádio): só declarações.
// Fonte: docs/inteligencia/B2_1_Auditoria_e_Contratos.md §C.4 e docs/inteligencia/B2_2_Inventario_Ferramentas.md.
import { validarDefinicao } from './toolDefinition.js';
import { FERRAMENTAS_DO_AGENT } from './ferramentas/agent.js';
import { FERRAMENTAS_DOS_PLANOS } from './ferramentas/planos.js';
import { FERRAMENTAS_DO_MODELO } from './ferramentas/mcp.js';
import { FERRAMENTAS_DO_RADIO } from './ferramentas/radio.js';
import { PRE_ROTAS, COMANDOS_DE_BARRA, EXECUTORES_DO_DISCORD } from './ferramentas/discord.js';
import { ROTAS_DA_API, TAREFAS_AUTOMATICAS } from './ferramentas/api.js';
import { FERRAMENTAS_DO_GOOGLE } from './ferramentas/google.js';
import { FERRAMENTAS_DO_DESKTOP } from './ferramentas/desktop.js';

export class ErroDeRegistro extends Error {
  constructor(mensagem, { codigo = 'DEFINICAO_INVALIDA', erros = [] } = {}) {
    super(mensagem);
    this.name = 'ErroDeRegistro';
    this.code = codigo;
    this.erros = erros;
  }
}

/** Copia profunda e congelada: quem consulta nunca altera o registro. */
function congelar(valor) {
  if (valor && typeof valor === 'object' && !Object.isFrozen(valor)) {
    for (const v of Object.values(valor)) congelar(v);
    Object.freeze(valor);
  }
  return valor;
}

/**
 * Cria um registro vazio. `registrar` valida a definição (rejeita a inválida e o id duplicado) e a guarda congelada.
 */
export function criarRegistro() {
  const porId = new Map();
  const apelidos = new Map(); // apelido -> id

  function registrar(definicao) {
    const v = validarDefinicao(definicao);
    if (!v.ok) throw new ErroDeRegistro(`Definição inválida${definicao?.id ? ` (${String(definicao.id)})` : ''}: ${v.erros.join('; ')}`, { erros: v.erros });
    const nomes = [definicao.id, ...(definicao.aliases ?? [])];
    for (const n of nomes) if (porId.has(n) || apelidos.has(n)) throw new ErroDeRegistro(`Ferramenta duplicada: ${n}`, { codigo: 'ID_DUPLICADO', erros: ['id duplicado'] });
    if (new Set(nomes).size !== nomes.length) throw new ErroDeRegistro(`Apelido repete o id: ${definicao.id}`, { codigo: 'ID_DUPLICADO', erros: ['id duplicado'] });
    porId.set(definicao.id, congelar(structuredClone(definicao)));
    for (const a of definicao.aliases ?? []) apelidos.set(a, definicao.id);
    return porId.get(definicao.id);
  }

  /** A definição pelo id (ou por um apelido que o código aceita, como get_help), ou null (ferramenta fora do registro NÃO executa: default-deny). Com `versao`, só se for essa. */
  function consultar(id, versao) {
    const d = porId.get(String(id)) ?? porId.get(apelidos.get(String(id))) ?? null;
    if (d && versao !== undefined && d.version !== versao) return null;
    return d;
  }

  /**
   * Lista as definições. Filtro (todos opcionais, combinam com E): origem, riskClass (número ou lista), classeMinima, classeMaxima, papel, canal,
   * somenteLeitura, ligadas, fluxoCentral, ownerOnly.
   */
  function listar(filtro = {}) {
    const { origem, riskClass, classeMinima, classeMaxima, papel, canal, ligadas, fluxoCentral, ownerOnly } = filtro;
    const classes = riskClass === undefined ? null : [].concat(riskClass);
    return [...porId.values()].filter((d) => (origem === undefined || d.origin === origem)
      && (classes === null || classes.includes(d.riskClass))
      && (classeMinima === undefined || d.riskClass >= classeMinima)
      && (classeMaxima === undefined || d.riskClass <= classeMaxima)
      && (papel === undefined || d.roles.includes(papel))
      && (canal === undefined || d.allowedChannels.includes(canal))
      && (ligadas === undefined || d.enabled === ligadas)
      && (fluxoCentral === undefined || d.fluxoCentral === fluxoCentral)
      && (ownerOnly === undefined || d.scope.ownerOnly === ownerOnly));
  }

  /**
   * O relatório das ferramentas que HOJE executam fora do fluxo central (sem passar por policyEngine.gate/evaluate), sem matriz.
   * Ferramentas sem efeito (só resposta de texto ou chave de funcionalidade) não entram.
   * @returns {Array<{ id: string, origem: string, riskClass: number, motivo: string, semAcaoNaMatriz: boolean }>}
   */
  function lacunas() {
    return [...porId.values()]
      .filter((d) => d.fluxoCentral === false && d.semEfeito !== true)
      .map((d) => ({ id: d.id, origem: d.origin, riskClass: d.riskClass, motivo: d.lacuna ?? 'executa fora do fluxo central (sem passar pela matriz de políticas)', semAcaoNaMatriz: d.acaoMatriz === null }))
      .sort((a, b) => b.riskClass - a.riskClass || a.id.localeCompare(b.id));
  }

  return {
    registrar,
    consultar,
    listar,
    lacunas,
    ids: () => [...porId.keys()],
    tamanho: () => porId.size,
  };
}

/** Todas as declarações do catálogo (inventário B2.2), na ordem das seções. */
export const CATALOGO = Object.freeze([
  ...FERRAMENTAS_DO_AGENT, ...FERRAMENTAS_DOS_PLANOS, ...FERRAMENTAS_DO_MODELO, ...FERRAMENTAS_DO_RADIO,
  ...PRE_ROTAS, ...COMANDOS_DE_BARRA, ...EXECUTORES_DO_DISCORD, ...ROTAS_DA_API, ...TAREFAS_AUTOMATICAS, ...FERRAMENTAS_DO_GOOGLE, ...FERRAMENTAS_DO_DESKTOP,
]);

/** Um registro novo já populado com o catálogo (valida tudo: uma declaração errada lança aqui). */
export function criarRegistroPadrao() {
  const r = criarRegistro();
  for (const d of CATALOGO) r.registrar(d);
  return r;
}

let padrao = null;
/** O registro do processo, populado uma vez (preguiçoso). Ninguém em produção o chama ainda. */
export function registroPadrao() {
  padrao ??= criarRegistroPadrao();
  return padrao;
}
export const consultar = (id, versao) => registroPadrao().consultar(id, versao);
export const listar = (filtro) => registroPadrao().listar(filtro);
export const lacunas = () => registroPadrao().lacunas();
