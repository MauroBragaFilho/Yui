// Laboratório da Yui, YuiLab Worker: o lado do YuiBot. Implementa as MESMAS funções do serviço local (listar, ler, buscar, editar, proposta, restaurarSeSuja, anotar, pendencias, propostas)
// que as ferramentas `yui_lab_*` e o ciclo usam, mas pela fila de arquivos (fila.js). Ligado por YUI_LAB_MODO=worker; sem isso (ou com `local`) tudo fica como antes.
//
// - A proposta continua sendo registrada pelo YuiBot (database, criarPropostas): o cliente chama `prepararProposta`, REGISTRA e só então chama `voltarABase`. Ela só é registrada com a
//   resposta completa e válida do worker. `anotar` (pendências) também fica aqui.
// - A ACL das pastas da fila é conferida antes de cada pedido (cache de 5 s): se divergir, o laboratório fica INDISPONÍVEL (log claro; ninguém corrige permissão sozinho).
//   O `icacls /save` dessa conferência grava na pasta temporária DO CLIENTE (a da conta que roda a Yui), nunca no `tmp` do config.json: aquele é do worker (só a YuiLab e
//   Administradores escrevem lá; no Neon a conta YuiServico nem cria arquivo nele, e a conferência falhava sempre) e um SDDL lido de onde o worker escreve poderia ser trocado por ele.
// - Worker fora (sem resposta no prazo): "O laboratório está indisponível no momento." (leitura). Operação de ESCRITA sem resposta é registrada como "interrompida" e NUNCA é repetida sozinha:
//   "Resultado incerto: ...".
// - O YuiBot apaga o PRÓPRIO pedido depois de receber a resposta, ou depois de vencida a validade mais 30 s; nunca um que o worker ainda possa ler dentro da validade.
// A configuração (pasta da fila, segredo, SIDs) vem do mesmo config.json do worker: YUI_LAB_WORKER_CONFIG.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ocultarSegredos } from '../desktop/segredos.js';
import { criarVerificadorDeAcl } from './acl.js';
import * as F from './fila.js';
import {
  conferirLimiteDePropostas, criarPendencias, criarPropostas, NOME_DE_PROJETO, registrarProposta, validarCamposDaProposta,
} from './servico.js';
import { modoDoLab } from './modo.js';
import { lerConfiguracao, pastasDaFila } from './workerConfig.js';

export const MENSAGEM_INDISPONIVEL = 'O laboratório está indisponível no momento.';
export const MENSAGEM_INCERTA = 'Resultado incerto: a operação não foi repetida automaticamente. Consulte o estado do laboratório.';
export const PRAZO_PADRAO_MS = 60_000;
const FOLGA_DE_LIMPEZA_MS = 30_000;
const falha = (m) => Object.assign(new Error(m), { expor: true });

/** YUI_LAB_MODO (definido em modo.js e reexportado aqui): `worker` liga o cliente. */
export { modoDoLab };

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {object} [o]
 * @param {object} [o.env]
 * @param {object} [o.config]  (testes) já normalizado; padrão: lerConfiguracao(env.YUI_LAB_WORKER_CONFIG)
 * @param {object} [o.propostas]  o armazenamento (padrão: criarPropostas)
 * @param {() => Date} [o.agora]
 * @param {(pasta: string) => Promise<string>} [o.lerSddl]  (testes) a leitura da ACL
 * @param {number} [o.prazoMs]  prazo de resposta (padrão 60 s)
 * @param {number} [o.intervaloMs]  de quanto em quanto tempo olha as respostas
 * @param {(nivel: string, evento: string, dados?: object) => void} [o.log]
 * @param {string} [o.tmpDoCliente]  onde o `icacls /save` da conferência da ACL grava (padrão: a pasta temporária da conta que roda a Yui; nunca o `tmp` do worker)
 */
export function criarClienteWorker({ env = process.env, config = null, propostas = null, agora = () => new Date(), lerSddl = null, prazoMs = PRAZO_PADRAO_MS, intervaloMs = 40, log = null, tmpDoCliente = os.tmpdir() } = {}) {
  const lojaDePropostas = propostas ?? criarPropostas({ env, agora });
  const pendencias = criarPendencias({ env, agora });
  const arquivoDeInterrompidas = path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'lab-interrompidas.json');
  let cfg = config;
  let segredo = null;
  let verificador = null;
  let ultimoMotivoLogado = '';
  let fila = Promise.resolve();
  const serializar = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };

  function registrar(nivel, evento, dados = {}) {
    try { log?.(nivel, evento, dados); } catch { /* o log nunca muda a resposta */ }
  }

  /** A configuração e o segredo, lidos uma vez; erro = laboratório indisponível. */
  function preparar() {
    if (!cfg) {
      try { cfg = lerConfiguracao(env?.YUI_LAB_WORKER_CONFIG); } catch (err) {
        registrar('erro', 'worker-sem-configuracao', { erro: String(err?.message ?? err).slice(0, 200) });
        throw falha(MENSAGEM_INDISPONIVEL);
      }
    }
    if (!segredo) {
      try { segredo = F.lerSegredo(cfg.segredo); } catch (err) {
        registrar('erro', 'worker-sem-segredo', { erro: String(err?.message ?? err).slice(0, 200) });
        throw falha(MENSAGEM_INDISPONIVEL);
      }
    }
    if (!verificador) {
      const p = pastasDaFila(cfg);
      verificador = criarVerificadorDeAcl({ pastas: { pedidos: p.pedidos, respostas: p.respostas }, sids: cfg.sids, lerSddl, agora: () => agora().getTime(), tmp: tmpDoCliente });
    }
    return pastasDaFila(cfg);
  }

  /** Links e ACL das pastas da fila. Divergência = indisponível, com log claro. */
  async function conferirFila(pastas) {
    for (const p of [pastas.fila, pastas.pedidos, pastas.respostas]) {
      const m = F.conferirPastaDaFila(p);
      if (m) { logarIndisponivel([m]); throw falha(MENSAGEM_INDISPONIVEL); }
    }
    const r = await verificador.verificar();
    if (!r.ok) { logarIndisponivel(r.motivos); throw falha(MENSAGEM_INDISPONIVEL); }
    ultimoMotivoLogado = '';
  }
  function logarIndisponivel(motivos) {
    const chave = motivos.join('|');
    if (chave !== ultimoMotivoLogado) { ultimoMotivoLogado = chave; registrar('erro', 'laboratorio-indisponivel', { motivos }); }
  }

  function anotarInterrompida(item) {
    try {
      let l = [];
      try { const j = JSON.parse(fs.readFileSync(arquivoDeInterrompidas, 'utf8')); if (Array.isArray(j)) l = j; } catch { l = []; }
      l.push(item);
      while (l.length > 50) l.shift();
      fs.mkdirSync(path.dirname(arquivoDeInterrompidas), { recursive: true });
      const tmp = `${arquivoDeInterrompidas}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(l, null, 2));
      fs.renameSync(tmp, arquivoDeInterrompidas);
    } catch { /* o registro nunca muda a resposta */ }
  }
  /** As operações de escrita que ficaram sem resposta válida (para consulta). */
  function interrompidas() {
    try { const j = JSON.parse(fs.readFileSync(arquivoDeInterrompidas, 'utf8')); return Array.isArray(j) ? j : []; } catch { return []; }
  }

  /** Apaga os pedidos antigos do YuiBot (sem resposta): só depois de vencida a validade mais 30 s. */
  function limparVencidos(pastas) {
    F.apagarAntigos(pastas.pedidos, { idadeMs: F.JANELA_DO_TS_MS + FOLGA_DE_LIMPEZA_MS, casa: (n) => n.endsWith('.json') || n.endsWith('.tmp'), agora: () => agora().getTime() });
  }

  /**
   * Um pedido pela fila. `projeto` só serve para o registro das interrompidas.
   * @returns {Promise<object>} o `resultado` já validado
   */
  async function chamar(op, args = {}, { projeto = null } = {}) {
    const pastas = preparar();
    const escrita = F.OPERACOES_DE_ESCRITA.includes(op);
    const e = F.conferirArgumentos(op, JSON.parse(JSON.stringify(args)));
    if (e) throw falha(`Pedido inválido para o laboratório (${e}).`);
    await conferirFila(pastas);
    try { limparVencidos(pastas); } catch { /* inofensivo */ }
    const pedido = F.montarPedido({ op, args, segredo, agora });
    const corpo = JSON.stringify(pedido);
    if (Buffer.byteLength(corpo) > F.MAX_PEDIDO_BYTES) throw falha('Pedido grande demais para o laboratório.');
    const nome = `${pedido.id}.json`;
    try { F.publicarArquivo(pastas.pedidos, nome, corpo); } catch (err) {
      registrar('erro', 'pedido-nao-gravado', { codigo: String(err?.code ?? '').slice(0, 20) });
      throw falha(MENSAGEM_INDISPONIVEL);
    }
    const limite = Date.now() + prazoMs;
    let resposta = null;
    let invalida = false;
    for (;;) {
      const lido = F.lerArquivoDaFila(pastas.respostas, nome, F.MAX_RESPOSTA_BYTES);
      if (lido.ok) {
        const v = F.validarResposta(lido.buf, { segredo, agora, esperado: { id: pedido.id, nonce: pedido.nonce, op } });
        if (v.ok) resposta = v.resposta; else { invalida = true; registrar('erro', 'resposta-invalida', { id: pedido.id, op, motivo: v.motivo }); }
        break;
      }
      if (lido.motivo !== 'ausente') { invalida = true; registrar('erro', 'resposta-invalida', { id: pedido.id, op, motivo: lido.motivo }); break; }
      if (Date.now() >= limite) break;
      await dormir(intervaloMs);
    }
    if (resposta || invalida) {
      // o YuiBot apaga o PRÓPRIO pedido depois de receber a resposta (válida ou não)
      try { fs.unlinkSync(path.join(pastas.pedidos, nome)); } catch { /* inofensivo */ }
    } else {
      // sem resposta no prazo: o pedido fica até vencer a validade (+30 s); quem limpa é o próximo uso (limparVencidos)
      registrar('erro', 'sem-resposta', { id: pedido.id, op });
    }
    if (resposta) {
      if (!resposta.ok) throw (resposta.erro.expor ? falha(resposta.erro.mensagem) : falha('Não consegui executar essa operação no laboratório agora.'));
      return resposta.resultado;
    }
    if (escrita) {
      anotarInterrompida({ op, projeto: projeto ?? '', id: pedido.id, quando: agora().toISOString(), motivo: invalida ? 'resposta inválida' : 'sem resposta no prazo' });
      throw falha(MENSAGEM_INCERTA);
    }
    throw falha(invalida ? 'O laboratório devolveu uma resposta inválida.' : MENSAGEM_INDISPONIVEL);
  }

  const semUndefined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
  const oculto = (t) => ocultarSegredos(t).texto;

  async function listar(projeto, caminho = '') {
    const r = await chamar('listar', semUndefined({ projeto: projeto === null || projeto === '' ? undefined : projeto, caminho: projeto ? String(caminho ?? '') : undefined }));
    return oculto(r.texto);
  }
  async function ler(projeto, caminho, { offset, limite } = {}) {
    return oculto((await chamar('ler', semUndefined({ projeto, caminho, offset, limite }))).texto);
  }
  async function buscar(projeto, padrao, { incluir } = {}) {
    return oculto((await chamar('buscar', semUndefined({ projeto, padrao, incluir }))).texto);
  }
  function editar(projeto, caminho, { old_string: velho, new_string: novo, conteudo } = {}) {
    return serializar(async () => {
      const r = await chamar('editar', semUndefined({ projeto, caminho, old_string: velho, new_string: novo, conteudo }), { projeto });
      return { texto: r.texto, rel: r.rel, criou: r.criou };
    });
  }
  function proposta(projeto, campos = {}, { avisar = null, maxDiffBytes = undefined } = {}) {
    return serializar(async () => {
      validarCamposDaProposta(campos);
      conferirLimiteDePropostas(lojaDePropostas);
      const limite = Number.isInteger(maxDiffBytes) && maxDiffBytes >= 1024 ? Math.min(maxDiffBytes, 300 * 1024) : undefined;
      // 1) o worker prepara o diff (a resposta só vale COMPLETA e VÁLIDA; senão nada é registrado)
      const preparo = await chamar('prepararProposta', semUndefined({ projeto, maxDiffBytes: limite }), { projeto });
      // 2) o YuiBot registra; 3) só então a cópia volta à base
      return registrarProposta({
        loja: lojaDePropostas, projeto, campos, preparo, avisar,
        voltarABase: async () => { try { return await chamar('voltarABase', { projeto }, { projeto }); } catch { return { restaurada: false }; } },
      });
    });
  }
  function restaurarSeSuja(projeto) {
    return serializar(async () => {
      const r = await chamar('voltarABase', { projeto }, { projeto });
      return { suja: r.suja, restaurada: r.restaurada };
    });
  }
  /** Anota uma pendência (fica no YuiBot). O projeto tem de ser um dos cadastrados no worker. */
  async function anotar(projeto, { titulo, detalhe = '' } = {}) {
    if (typeof projeto !== 'string' || !NOME_DE_PROJETO.test(projeto)) throw falha('Projeto inválido. Chame a listagem sem argumentos para ver os projetos do laboratório.');
    const r = await chamar('projetos', {});
    if (!r.nomes.includes(projeto)) throw falha('Projeto não encontrado no laboratório.');
    return pendencias.anotar({ projeto, titulo, detalhe });
  }
  /** Esse projeto tem proposta aberta? Na dúvida (erro ao ler) diz que sim: a cópia nunca é trocada nem removida por engano. */
  const temPropostaAberta = (projeto) => { try { return lojaDePropostas.abertas().some((p) => p.projeto === projeto); } catch { return true; } };
  /**
   * Cópia na hora (copiaNaHora.js, PR A): UM passo do envio ({ fase: 'abrir' | 'parte' | 'fechar', projeto, ... }). Abrir um envio para um projeto com proposta aberta é recusado aqui,
   * antes de pôr o pedido na fila. Uma operação de escrita sem resposta nunca é repetida sozinha (as partes são idempotentes: o Desktop pode mandar de novo a mesma).
   */
  function receberCopia(args = {}) {
    return serializar(async () => {
      if (args.fase === 'abrir' && typeof args.projeto === 'string' && temPropostaAberta(args.projeto)) throw falha('Esse projeto tem proposta aberta: decida a proposta antes de trocar a cópia.');
      return chamar('receberCopia', semUndefined(args), { projeto: typeof args.projeto === 'string' ? args.projeto : '' });
    });
  }
  /** Remove a cópia inteira de um projeto do laboratório (nunca com proposta aberta). */
  function removerCopia(projeto) {
    return serializar(async () => {
      if (typeof projeto !== 'string' || !NOME_DE_PROJETO.test(projeto)) throw falha('Projeto inválido.');
      if (temPropostaAberta(projeto)) throw falha('Essa cópia tem proposta aberta: decida a proposta antes de remover a cópia.');
      return chamar('removerCopia', { projeto }, { projeto });
    });
  }
  /** Os nomes dos projetos do laboratório, lidos PELO WORKER (o YuiBot não lê a raiz). */
  async function projetos() { return (await chamar('projetos', {})).nomes; }
  /** As cópias (nome, hash da lista, data, arquivos copiados e o que ficou de fora), lidas pelo worker. */
  async function copias() { return (await chamar('projetos', {})).copias; }
  /** O estado do worker (interrompidas, git e ACL) mais o que o YuiBot registrou como interrompido. */
  async function estado() {
    const r = await chamar('estado', {});
    return { ...r, interrompidasNoYuiBot: interrompidas() };
  }

  return { listar, ler, buscar, editar, proposta, restaurarSeSuja, anotar, projetos, copias, receberCopia, removerCopia, estado, interrompidas, pendencias, propostas: lojaDePropostas, modo: 'worker' };
}

/** Só para o teste: um segredo de 32 bytes em hexadecimal. */
export const novoSegredo = () => crypto.randomBytes(32).toString('hex');
