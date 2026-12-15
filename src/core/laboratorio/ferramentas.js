// Laboratório da Yui: as ferramentas `yui_lab_*` do chat do Desktop (modo agente), SÓ DO DONO e só com YUI_LAB=ativo (e a pasta do laboratório presente).
// Entram no catálogo de src/core/desktop/ferramentasServidor.js na MESMA forma das outras yui_*: { id, descricao, props, required, acao, legado, disponivel, executar }.
// Política: leitura = lab.leitura; editar = lab.editar; proposta = lab.proposta (todas AUTO para o dono, porque só mexem na CÓPIA). Desde 01/12/2026 (decisão do Braga)
// editar e propor são ESCRITA ISOLADA (permissionMatrix.js: `modifies` com a marca `escritaIsolada`, válida só para ações `lab.*`): o modo somente leitura (YUI_READ_ONLY) não as nega, porque elas só tocam as cópias isoladas do laboratório, nunca o computador.
// Antes de qualquer pedido ao serviço ou à fila, o SERVIDOR confere projeto e caminho (caminhoSeguro.js, só sintaxe; o worker confere de novo, com realpath): a recusa volta ao modelo e NÃO cria pedido.
// Cada uso de editar e de proposta fica na auditoria (projeto e caminho; nunca o conteúdo).
import { audit } from '../audit.js';
import { logger } from '../../utils/logger.js';
import { ocultarSegredos } from '../desktop/segredos.js';
import { criarLaboratorio, labDisponivel, chaveDoLab, pastaDasPropostas } from './servico.js';
import { criarClienteWorker, MENSAGEM_INDISPONIVEL, modoDoLab } from './clienteWorker.js';
import { conferirCaminho, conferirPadrao, conferirProjeto } from './caminhoSeguro.js';
import { criarCopiasLocais } from './copiaNaHora.js';

const DESC_LAB = 'Roda na Yui (no servidor), na CÓPIA dos projetos do dono (o laboratório): editar aqui NUNCA muda o projeto real. ';
const falha = (m) => Object.assign(new Error(m), { expor: true });

/** A instrução que acompanha toda falha, negação ou indisponibilidade de uma yui_lab_* (ferramentasServidor.js a junta à mensagem que volta ao modelo). */
export const AVISO_LAB_SEM_FERRAMENTAS_DO_PC = 'Não use as ferramentas do computador (Read, Edit, Write, Glob, Grep, Bash e as outras do app) para chegar ao projeto: diga ao dono o que falhou e pare. Editar e propor nas cópias do laboratório não precisam de autorização do dono.';

/**
 * A linha de log de um evento do cliente do worker ("[Laboratório] evento (chave: valor; ...)"). Só o nome do evento e o que o próprio código monta: os motivos da
 * conferência da fila (pasta e regra da ACL), o código do erro, a operação e o id do pedido. Nunca o pedido, a resposta, o conteúdo de arquivo nem o segredo da fila
 * (e ainda passa por ocultarSegredos). Sem controle, no máximo 600 caracteres de detalhe.
 */
export function linhaDoLogDoLab(evento, dados = {}) {
  const partes = Object.entries(dados && typeof dados === 'object' ? dados : {}).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' | ') : String(v ?? '')}`);
  const detalhe = ocultarSegredos(partes.join('; ')).texto.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 600);
  return `[Laboratório] ${String(evento ?? '').replace(/[^a-z0-9-]/gi, '').slice(0, 60)}${detalhe ? ` (${detalhe})` : ''}`;
}
/** O log do cliente do worker: até 12/12/2026 ninguém o passava, e o laboratório ficava "indisponível" sem dizer por quê. 'erro' vai para o log de erros; o resto, aviso. */
function logDoClienteDoLab(nivel, evento, dados) {
  try { const linha = linhaDoLogDoLab(evento, dados); if (nivel === 'erro') logger.error(linha); else logger.warn(linha); } catch { /* o log nunca muda a resposta */ }
}

/** Um serviço por processo e por pasta (a fila que serializa editar e proposta precisa ser a mesma entre os pedidos). */
const servicos = new Map();
export function laboratorioDoProcesso(env = process.env) {
  // fail-closed: `worker` (o padrão, sem YUI_LAB_MODO) = tudo pela fila do worker (conta YuiLab); `local` SÓ com YUI_LAB_MODO=local explícito (testes e PC); valor desconhecido = indisponível
  const modo = modoDoLab(env);
  const chave = `${chaveDoLab(env)}|${pastaDasPropostas(env)}`;
  if (!servicos.has(chave)) servicos.set(chave, modo === 'worker' ? criarClienteWorker({ env, log: logDoClienteDoLab }) : modo === 'local' ? { ...criarLaboratorio({ env }), ...criarCopiasLocais({ env }) } : laboratorioIndisponivel());
  return servicos.get(chave);
}

/** O "laboratório" de uma configuração inválida: toda operação recusa com a mensagem de indisponível (nunca cai para o modo local). */
export function laboratorioIndisponivel() {
  const recusa = async () => { throw Object.assign(new Error(MENSAGEM_INDISPONIVEL), { expor: true, indisponivel: true }); };
  return {
    listar: recusa, ler: recusa, buscar: recusa, editar: recusa, proposta: recusa, prepararProposta: recusa, voltarABase: recusa, restaurarSeSuja: recusa, anotar: recusa,
    projetos: recusa, copias: recusa, receberCopia: recusa, removerCopia: recusa, estado: recusa, pendencias: { paraOPrompt: () => [], anotar: recusa }, propostas: { abertas: () => [], listar: () => [], obter: () => null }, modo: 'indisponivel',
  };
}
/** Só para teste. */
export const esquecerLaboratoriosDoProcesso = () => servicos.clear();

/**
 * O modelo costuma passar o TÍTULO do projeto ("Braga Boost"), não o nome da pasta ("braga-boost"): sem acentos, minúsculas, espaço e "_" viram "-". Só normaliza; quem valida o nome
 * (servico.js / worker) continua o mesmo, depois disso.
 */
export function normalizarNomeDoProjeto(v) {
  if (typeof v !== 'string') return v;
  return v.trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s_]+/g, '-');
}

const NOME = { type: 'string', maxLength: 41, description: 'nome do projeto no laboratório (a listagem sem argumentos mostra)' };

/**
 * @param {object} p
 * @param {object} p.env
 * @param {object} [p.deps]  (testes) laboratorio, auditar
 * @param {(texto: string) => Promise<boolean|void>} p.avisarDono  a DM curta ao dono
 */
export function definicoesDoLaboratorio({ env, deps = {}, avisarDono }) {
  const lab = () => deps.laboratorio ?? laboratorioDoProcesso(env);
  const auditar = (evento, ctx, dados) => { try { (deps.auditar ?? audit)(evento, ctx, dados); } catch { /* a auditoria nunca muda a resposta */ } };
  const disponivel = (ctx) => ctx?.role === 'OWNER' && labDisponivel(env);
  const limpo = (v, n = 200) => String(v ?? '').replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, n);
  const base = { legado: 'allow', disponivel };
  // normaliza o nome do projeto e CONFERE projeto e caminho no servidor antes de chamar o serviço ou o cliente: recusado = erro claro ao modelo, nenhum pedido na fila
  const normalizando = (def) => ({
    ...def,
    executar: async (args, ctx, ...resto) => {
      const a = args && typeof args === 'object' && 'projeto' in args ? { ...args, projeto: normalizarNomeDoProjeto(args.projeto) } : args;
      const erro = def.conferir ? def.conferir(a ?? {}) : null;
      if (erro) {
        auditar('lab.recusado', ctx, { ferramenta: def.id, projeto: limpo(a?.projeto, 41), motivo: limpo(erro, 100) });
        throw falha(erro);
      }
      return def.executar(a, ctx, ...resto);
    },
  });
  /** O primeiro erro de uma lista de conferências (ou null). */
  const primeiroErro = (...rs) => rs.find((r) => r && r.ok === false)?.erro ?? null;
  const projetoOpcional = (p) => (p === undefined || p === null || p === '' ? null : conferirProjeto(p));
  return [
    {
      ...base, id: 'lab_listar', acao: 'lab.leitura', required: [], conferir: (a) => primeiroErro(projetoOpcional(a.projeto), conferirCaminho(a.caminho, { obrigatorio: false })),
      descricao: `${DESC_LAB}Lista os projetos do laboratório (sem argumentos) ou o conteúdo de uma pasta de um projeto ("projeto" e, se quiser, "caminho" relativo). Somente leitura.`,
      props: { projeto: NOME, caminho: { type: 'string', maxLength: 300, description: 'pasta relativa dentro do projeto (vazio = a raiz)' } },
      async executar({ projeto, caminho }, ctx) {
        auditar('lab.listar', ctx, { projeto: projeto ? limpo(projeto, 41) : null });
        return lab().listar(projeto, caminho ?? '');
      },
    },
    {
      ...base, id: 'lab_ler', acao: 'lab.leitura', required: ['projeto', 'caminho'], conferir: (a) => primeiroErro(conferirProjeto(a.projeto), conferirCaminho(a.caminho)),
      descricao: `${DESC_LAB}Lê um arquivo de texto da cópia de um projeto, com número de linha (o número e o TAB não fazem parte do arquivo). "offset" = primeira linha (padrão 1) e "limite" = quantas linhas (padrão 400, máximo 2000). Segredos aparecem ocultos. Somente leitura. Nunca descreva um arquivo que você não leu aqui.`,
      props: { projeto: NOME, caminho: { type: 'string', maxLength: 300, description: 'arquivo relativo dentro do projeto' }, offset: { type: 'integer', minimum: 1, maximum: 10_000_000 }, limite: { type: 'integer', minimum: 1, maximum: 2000 } },
      async executar({ projeto, caminho, offset, limite }, ctx) {
        auditar('lab.ler', ctx, { projeto: limpo(projeto, 41), caminho: limpo(caminho, 200) });
        return lab().ler(projeto, caminho, { offset, limite });
      },
    },
    {
      ...base, id: 'lab_buscar', acao: 'lab.leitura', required: ['projeto', 'padrao'], conferir: (a) => primeiroErro(conferirProjeto(a.projeto), conferirPadrao(a.padrao), conferirCaminho(a.incluir, { obrigatorio: false, curingas: true, campo: 'filtro "incluir"' })),
      descricao: `${DESC_LAB}Procura um TEXTO (sem diferenciar maiúsculas; não é expressão regular) nos arquivos da cópia de um projeto. "incluir" é opcional: um curinga no nome do arquivo ("*.js") ou um pedaço do caminho ("src/core"). Devolve arquivo:linha: trecho. Somente leitura.`,
      props: { projeto: NOME, padrao: { type: 'string', maxLength: 200, description: 'texto a procurar' }, incluir: { type: 'string', maxLength: 80, description: 'filtro de arquivos, ex.: "*.js"' } },
      async executar({ projeto, padrao, incluir }, ctx) {
        auditar('lab.buscar', ctx, { projeto: limpo(projeto, 41), tamanho: String(padrao).length });
        return lab().buscar(projeto, padrao, { incluir });
      },
    },
    {
      ...base, id: 'lab_editar', acao: 'lab.editar', required: ['projeto', 'caminho'], conferir: (a) => primeiroErro(conferirProjeto(a.projeto), conferirCaminho(a.caminho)),
      descricao: `${DESC_LAB}Altera um arquivo SÓ na cópia (nunca no projeto real; nunca apaga). Dois modos: (1) "old_string" (trecho EXATO, que apareça uma vez só) com "new_string" (o novo texto; pode ser vazio); (2) "conteudo" com o arquivo inteiro (também cria arquivo novo). Depois de editar, junte as mudanças numa proposta com a yui_lab_proposta: o dono decide se aplica.`,
      props: {
        projeto: NOME, caminho: { type: 'string', maxLength: 300, description: 'arquivo relativo dentro do projeto' },
        old_string: { type: 'string', maxLength: 40_000, raw: true, description: 'trecho exato a trocar' }, new_string: { type: 'string', maxLength: 40_000, raw: true, permitirVazio: true, description: 'texto novo' },
        conteudo: { type: 'string', maxLength: 120_000, raw: true, permitirVazio: true, description: 'arquivo inteiro (cria ou reescreve)' },
      },
      async executar({ projeto, caminho, old_string: velho, new_string: novo, conteudo }, ctx) {
        let r;
        try { r = await lab().editar(projeto, caminho, { old_string: velho, new_string: novo, conteudo }); } catch (err) {
          auditar('lab.editar', ctx, { projeto: limpo(projeto, 41), caminho: limpo(caminho, 200), resultado: 'recusado' });
          throw err;
        }
        auditar('lab.editar', ctx, { projeto: limpo(projeto, 41), caminho: limpo(r.rel, 200), resultado: r.criou ? 'criado' : 'editado' });
        return r.texto;
      },
    },
    {
      ...base, id: 'lab_proposta', acao: 'lab.proposta', required: ['projeto', 'titulo', 'problema', 'motivo'], conferir: (a) => primeiroErro(conferirProjeto(a.projeto)),
      descricao: `${DESC_LAB}Junta TUDO o que você mudou na cópia do projeto numa PROPOSTA para o dono (o diff contra a base, com título, motivo, riscos e como testar). O dono lê no app e decide se aplica no projeto real (no PC, com os testes); na DM chega só um aviso curto. Depois de registrar, a cópia volta ao estado da base. Nunca tente aplicar a mudança no projeto real por conta própria.`,
      props: {
        projeto: NOME, titulo: { type: 'string', maxLength: 120, description: 'título curto da proposta' }, problema: { type: 'string', maxLength: 2000, description: 'o que a mudança resolve' },
        motivo: { type: 'string', maxLength: 2000, description: 'justificativa técnica: por que esta mudança resolve o problema' },
        riscos: { type: 'string', maxLength: 2000, description: 'o que pode dar errado' }, comoTestar: { type: 'string', maxLength: 2000, description: 'como o dono confere que funciona' },
      },
      async executar({ projeto, titulo, problema, motivo, riscos, comoTestar }, ctx) {
        let r;
        try { r = await lab().proposta(projeto, { titulo, problema, motivo, riscos, comoTestar }, { avisar: avisarDono, ...(deps.opcoesDaProposta ?? {}) }); } catch (err) {
          auditar('lab.proposta', ctx, { projeto: limpo(projeto, 41), resultado: 'recusada' });
          throw err instanceof Error && err.expor ? err : falha('Não consegui registrar a proposta agora.');
        }
        auditar('lab.proposta', ctx, { projeto: limpo(projeto, 41), id: r.id, arquivos: r.arquivos.length, restaurada: r.restaurada, avisado: r.avisado, sensivel: r.sensivel === true, resultado: 'registrada' });
        return r.sensivel ? `${r.texto} Esta proposta mexe em segurança: precisa de revisão específica do dono.` : r.texto;
      },
    },
    {
      ...base, id: 'lab_anotar', acao: 'lab.proposta', required: ['projeto', 'titulo'], conferir: (a) => primeiroErro(conferirProjeto(a.projeto)),
      descricao: `${DESC_LAB}Anota uma PENDÊNCIA: um achado que valeria uma proposta mas não coube agora (limite da noite, mudança grande demais, falta de certeza). Fica guardada e as próximas análises recebem a lista. Não muda nenhum arquivo.`,
      props: { projeto: NOME, titulo: { type: 'string', maxLength: 120, description: 'título curto do achado' }, detalhe: { type: 'string', maxLength: 1000, description: 'onde está (arquivo e linha) e o que fazer' } },
      async executar({ projeto, titulo, detalhe }, ctx) {
        let r;
        try { r = await lab().anotar(projeto, { titulo, detalhe }); } catch (err) {
          auditar('lab.anotar', ctx, { projeto: limpo(projeto, 41), resultado: 'recusada' });
          throw err instanceof Error && err.expor ? err : falha('Não consegui anotar a pendência agora.');
        }
        auditar('lab.anotar', ctx, { projeto: limpo(projeto, 41), id: r.id, resultado: r.repetida ? 'repetida' : 'anotada' });
        return r.repetida ? 'Essa pendência já estava anotada (atualizei o detalhe).' : `Pendência anotada (id ${r.id}); as próximas análises vão receber.`;
      },
    },
  ].map(normalizando);
}
