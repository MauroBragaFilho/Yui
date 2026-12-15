// Laboratório da Yui, "cópia na hora" (plano: docs/fases/PLANO_LABORATORIO_NA_HORA_2026-12-14.md, PR A): o lado do LABORATÓRIO que RECEBE uma cópia filtrada, enviada em partes pelo Yui Desktop
// (receberCopia: abrir, parte em lotes, fechar) e que REMOVE uma cópia inteira (removerCopia). Usado pelo worker (conta YuiLab) e pelo serviço local (só testes e PC).
//
// Regras (os testes de tests/test-laboratorio-copia-na-hora.js seguram cada uma):
//  - NADA fora da raiz do laboratório: o envio chega numa pasta de ESTÁGIO dentro da raiz (`.yui-estagio-<projeto>`, nome que a listagem de projetos ignora) e só vira o projeto com um rename;
//  - o caminho de cada arquivo é estrito (a mesma conferência do servidor: sem "..", absoluto, ":", nome reservado do Windows, ".git" nem nome sensível) e vale só o que está na lista do `abrir`;
//  - cada parte leva o SHA-256 dela; o `fechar` confere o SHA-256 de cada arquivo contra a lista, e uma lista que não bate NÃO troca nada;
//  - o detector de segredos (detectorCopia.js) roda DE NOVO sobre o que chegou; na dúvida o arquivo fica fora da cópia;
//  - a troca é por rename, com um diário (estado\diario\<projeto>.json): se o processo cair no meio, a recuperação volta ao estado anterior (antes do ponto de confirmação) ou termina de
//    apagar o lixo (depois dele). O ponto de confirmação é o rename do estágio para o nome do projeto;
//  - um envio incompleto (sem parte nova por 2 horas) é apagado e a cópia antiga continua valendo;
//  - removerCopia só apaga a pasta de um projeto DIRETAMENTE na raiz, com manifesto válido, sem nenhum link ou junção dentro, e nunca uma cópia com proposta aberta (quem sabe das propostas é o
//    YuiBot; o serviço local recebe `temPropostaAberta`). A pasta primeiro é renomeada para o lixo interno e só depois apagada, sem seguir link.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { conferirCaminho } from './caminhoSeguro.js';
import { decidirSegredoParaCopia } from './detectorCopia.js';
import { ehNomeSensivel, LIMITE_ARQUIVO_BYTES, MB, motivoDeMidiaOuTamanho, motivoPorCaminho } from './exclusoes.js';
import { dentroDe } from './fila.js';
import { gitDoLaboratorio } from './gitTravado.js';
import { criarPropostas, lerManifestoValido, MANIFESTO, motivoDaRaizInsegura, NOME_DE_PROJETO, raizDoLab } from './servico.js';

export const MAX_ARQUIVOS = 5000;
export const MAX_BYTES_PADRAO = 100 * MB;
export const MAX_BYTES_TETO = 500 * MB;
export const TAMANHO_DA_PARTE = 3 * 1024 * 1024;
export const PRAZO_DO_ESTAGIO_MS = 2 * 60 * 60_000;
export const MAX_ESTAGIOS = 4;
export const MAX_PARTES_POR_LOTE = 200;
export const PREFIXO_ESTAGIO = '.yui-estagio-';
export const PREFIXO_LIXO = '.yui-lixo-';
export const FASES = Object.freeze(['abrir', 'parte', 'fechar']);
export const MAX_SEGREDOS_NA_RESPOSTA = 50;
const LER_PARA_BUSCAR_ATE = 5 * MB;
const RE_SHA = /^[0-9a-f]{64}$/;
const RE_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/; // o tamanho múltiplo de 4 é conferido à parte
const falha = (m) => Object.assign(new Error(m), { expor: true });
const minusculo = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const existe = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ───────────────────────── a lista de arquivos ─────────────────────────

/**
 * Confere a lista que o Desktop manda no `abrir`: [{ caminho, tamanho, sha256 }]. Função pura (o servidor usa antes de pôr o pedido na fila e o worker usa de novo).
 * @param {unknown} lista
 * @param {{ projeto?: string, maxBytes?: number }} [o]
 * @returns {{ ok: true, arquivos: Array<{ caminho: string, tamanho: number, sha256: string }>, bytes: number } | { ok: false, erro: string }}
 */
export function conferirListaDeArquivos(lista, { projeto = '', maxBytes = MAX_BYTES_PADRAO } = {}) {
  const recusa = (erro) => ({ ok: false, erro });
  if (!Array.isArray(lista) || lista.length === 0) return recusa('A lista de arquivos da cópia está vazia ou inválida.');
  if (lista.length > MAX_ARQUIVOS) return recusa(`A cópia tem arquivos demais (o máximo é ${MAX_ARQUIVOS}).`);
  const arquivos = [];
  const vistos = new Set();
  const pastas = new Set();
  let bytes = 0;
  for (const a of lista) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return recusa('Um item da lista de arquivos é inválido.');
    const chaves = Object.keys(a);
    if (chaves.length !== 3 || !['caminho', 'tamanho', 'sha256'].every((k) => Object.hasOwn(a, k))) return recusa('Cada arquivo da lista precisa ter só caminho, tamanho e sha256.');
    const { caminho, tamanho } = a;
    if (typeof caminho !== 'string') return recusa('Um caminho da lista não é texto.');
    if (caminho.includes('\\')) return recusa('Os caminhos da lista usam "/" (barra invertida não vale).');
    const c = conferirCaminho(caminho, { obrigatorio: true });
    if (!c.ok) return recusa(c.erro);
    const segs = caminho.split('/');
    if (segs.some((s) => s === '' || s === '.')) return recusa('Um caminho da lista não está na forma normal (sem "//", "./" nem barra no começo ou no fim).');
    if (ehNomeSensivel(caminho)) return recusa('A lista tem um arquivo com nome sensível (ele não pode ir para o laboratório).');
    if (motivoPorCaminho(caminho, { daYui: projeto === 'yui' })) return recusa('A lista tem um arquivo que as regras da cópia deixam sempre de fora.');
    if (caminho.toLowerCase() === MANIFESTO) return recusa('O lab-manifesto.json é gerado pelo laboratório: não pode vir na lista.');
    if (!Number.isInteger(tamanho) || tamanho < 0 || tamanho > LIMITE_ARQUIVO_BYTES) return recusa('Um arquivo da lista tem tamanho inválido ou maior que o limite de 5 MB.');
    if (motivoDeMidiaOuTamanho(caminho, tamanho)) return recusa('A lista tem um arquivo de mídia ou grande demais (as regras da cópia o deixam de fora).');
    if (typeof a.sha256 !== 'string' || !RE_SHA.test(a.sha256)) return recusa('Um sha256 da lista é inválido (64 caracteres hexadecimais em minúsculas).');
    const chave = caminho.toLowerCase();
    if (vistos.has(chave)) return recusa('A lista tem o mesmo caminho duas vezes.');
    vistos.add(chave);
    for (let i = 1; i < segs.length; i += 1) pastas.add(segs.slice(0, i).join('/').toLowerCase());
    bytes += tamanho;
    if (bytes > maxBytes) return recusa(`A cópia passa do limite de ${Math.floor(maxBytes / MB)} MB.`);
    arquivos.push({ caminho, tamanho, sha256: a.sha256 });
  }
  for (const v of vistos) if (pastas.has(v)) return recusa('A lista tem um caminho que é arquivo e pasta ao mesmo tempo.');
  return { ok: true, arquivos, bytes };
}

/** O limite de bytes pedido, entre 1 MB e o teto (padrão 100 MB). */
export const limiteDeBytes = (v) => (Number.isInteger(v) ? Math.min(MAX_BYTES_TETO, Math.max(MB, v)) : MAX_BYTES_PADRAO);
const partesDe = (tamanho) => Math.ceil(tamanho / TAMANHO_DA_PARTE);
const resultado = (fase, extra = {}) => ({ fase, arquivos: 0, bytes: 0, recebidas: 0, foraPorSegredo: [], hashDaLista: '', ...extra });

// ───────────────────────── disco sem seguir link ─────────────────────────

/** Tem link simbólico ou junção em qualquer ponto da pasta (inclusive ela mesma)? Devolve o primeiro caminho relativo achado, ou null. */
export function primeiroLinkDaArvore(dir) {
  const pilha = [{ p: dir, rel: '' }];
  while (pilha.length) {
    const { p, rel } = pilha.pop();
    let st;
    try { st = fs.lstatSync(p); } catch { return rel || '.'; }
    if (st.isSymbolicLink()) return rel || '.';
    if (!st.isDirectory()) continue;
    let entradas;
    try { entradas = fs.readdirSync(p, { withFileTypes: true }); } catch { return rel || '.'; }
    for (const e of entradas) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) return r;
      pilha.push({ p: path.join(p, e.name), rel: r });
    }
  }
  return null;
}

/** Apaga uma árvore SEM seguir link: um link ou junção que apareça é desligado (só o link), nunca percorrido. */
export function apagarArvore(dir) {
  let st;
  try { st = fs.lstatSync(dir); } catch { return; }
  if (st.isSymbolicLink() || !st.isDirectory()) {
    try { fs.unlinkSync(dir); } catch { fs.rmdirSync(dir); }
    return;
  }
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) { try { fs.unlinkSync(p); } catch { fs.rmdirSync(p); } } else if (e.isDirectory()) apagarArvore(p);
    else fs.rmSync(p, { force: true });
  }
  fs.rmdirSync(dir);
}

/** Todos os arquivos (caminho relativo com "/") de uma pasta, sem seguir link; um link ou item estranho vai em `estranhos`. */
function arquivosDaPasta(dir) {
  const arquivos = [];
  const estranhos = [];
  const pilha = [{ p: dir, rel: '' }];
  while (pilha.length) {
    const { p, rel } = pilha.pop();
    for (const e of fs.readdirSync(p, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) estranhos.push(r);
      else if (e.isDirectory()) pilha.push({ p: path.join(p, e.name), rel: r });
      else if (e.isFile()) arquivos.push(r);
      else estranhos.push(r);
    }
  }
  return { arquivos, estranhos };
}

async function renomear(de, para) {
  let ultimo;
  for (let i = 0; i < 6; i += 1) {
    try { fs.renameSync(de, para); return; } catch (err) {
      ultimo = err;
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) break;
      await dormir(150);
    }
  }
  throw ultimo;
}

const gravarJson = (arquivo, obj) => {
  const tmp = `${arquivo}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, arquivo);
};

// ───────────────────────── o receptor ─────────────────────────

/**
 * @param {object} o
 * @param {object} o.env  só YUI_LAB_RAIZ conta (raizDoLab) e a conferência de raiz insegura
 * @param {string} o.estadoDir  onde ficam os estados dos envios (<estadoDir>/estagios/<projeto>.json)
 * @param {(base: string, args: string[], o?: object) => Promise<{ ok: boolean, saida: string, erro?: string }>} o.git  o git da cópia (o do worker confere tudo antes de cada comando)
 * @param {(dir: string) => Promise<{ ok: boolean, saida: string, erro?: string }>} o.iniciarGit  `git init` numa pasta ainda sem .git
 * @param {{ abrir: (projeto: string, dados: object) => void, fechar: (projeto: string) => void }} o.diario
 * @param {() => Date} [o.agora]
 * @param {(nivel: string, evento: string, dados?: object) => void} [o.registrar]
 * @param {(projeto: string) => boolean} [o.temPropostaAberta]  só o serviço local (o YuiBot confere as propostas antes de pôr o pedido na fila)
 */
export function criarReceptorDeCopias({ env, estadoDir, git, iniciarGit, diario, agora = () => new Date(), registrar = () => {}, temPropostaAberta = null }) {
  const pastaDosEstagios = path.join(estadoDir, 'estagios');
  const arquivoDoEstado = (projeto) => path.join(pastaDosEstagios, `${projeto}.json`);
  const nomeDoEstagio = (projeto) => `${PREFIXO_ESTAGIO}${projeto}`;
  const nomeDoLixo = (projeto) => `${PREFIXO_LIXO}${projeto}`;

  function conferirProjeto(projeto) {
    if (typeof projeto !== 'string' || !NOME_DE_PROJETO.test(projeto)) throw falha('Projeto inválido.');
    return projeto;
  }
  /** A raiz real do laboratório (o worker nunca grava fora dela). */
  function raizReal() {
    let r;
    try { r = fs.realpathSync.native(raizDoLab(env)); } catch { throw falha('O laboratório não está disponível.'); }
    if (motivoDaRaizInsegura(env)) throw falha('O laboratório não está disponível.');
    return r;
  }
  const estagioDe = (raiz, projeto) => path.join(raiz, nomeDoEstagio(projeto));
  const lixoDe = (raiz, projeto) => path.join(raiz, nomeDoLixo(projeto));

  function lerEstado(projeto) {
    try {
      const e = JSON.parse(fs.readFileSync(arquivoDoEstado(projeto), 'utf8'));
      return e && typeof e === 'object' && e.projeto === projeto && Array.isArray(e.arquivos) && e.recebido && typeof e.recebido === 'object' ? e : null;
    } catch { return null; }
  }
  function gravarEstado(e) {
    fs.mkdirSync(pastaDosEstagios, { recursive: true });
    gravarJson(arquivoDoEstado(e.projeto), e);
  }
  const apagarEstado = (projeto) => { try { fs.rmSync(arquivoDoEstado(projeto), { force: true }); } catch { /* inofensivo */ } };
  function estadosAbertos() {
    let nomes = [];
    try { nomes = fs.readdirSync(pastaDosEstagios).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((n) => NOME_DE_PROJETO.test(n)); } catch { return []; }
    return nomes;
  }

  /** Apaga o estágio (a pasta dentro da raiz e o estado). Nunca segue link. */
  function descartarEstagio(raiz, projeto) {
    const dir = estagioDe(raiz, projeto);
    if (existe(dir)) apagarArvore(dir);
    apagarEstado(projeto);
  }

  /** O caminho de um arquivo DENTRO do estágio, sem link no caminho (as pastas do estágio foram criadas por este código). */
  function caminhoNoEstagio(estagio, rel) {
    const completo = path.join(estagio, ...rel.split('/'));
    if (!dentroDe(estagio, completo) || minusculo(path.resolve(completo)) === minusculo(path.resolve(estagio))) throw falha('Caminho fora da cópia.');
    let atual = estagio;
    for (const s of rel.split('/').slice(0, -1)) {
      atual = path.join(atual, s);
      let st = null;
      try { st = fs.lstatSync(atual); } catch { /* ainda não existe */ }
      if (st && (st.isSymbolicLink() || !st.isDirectory())) throw falha('O estágio da cópia tem um link ou um arquivo no lugar de uma pasta.');
    }
    try { if (fs.lstatSync(completo).isSymbolicLink()) throw falha('O estágio da cópia tem um link no lugar de um arquivo.'); } catch (err) { if (err?.expor) throw err; }
    return completo;
  }

  // ── abrir ──
  function abrir(args) {
    const projeto = conferirProjeto(args.projeto);
    const raiz = raizReal();
    const lista = conferirListaDeArquivos(args.arquivos, { projeto, maxBytes: limiteDeBytes(args.maxBytes) });
    if (!lista.ok) throw falha(lista.erro);
    const origem = typeof args.origemCommit === 'string' ? args.origemCommit : '';
    if (origem !== '' && !/^[0-9a-f]{40}$/.test(origem)) throw falha('O commit de origem é inválido.');
    const outros = estadosAbertos().filter((n) => n !== projeto).length;
    if (outros >= MAX_ESTAGIOS) throw falha('Há envios demais em andamento no laboratório. Tente de novo daqui a pouco.');
    descartarEstagio(raiz, projeto);
    const estagio = estagioDe(raiz, projeto);
    fs.mkdirSync(estagio);
    const recebido = {};
    for (const a of lista.arquivos) {
      recebido[a.caminho] = { bytes: 0, partes: [] };
      if (a.tamanho === 0) {
        fs.mkdirSync(path.dirname(caminhoNoEstagio(estagio, a.caminho)), { recursive: true });
        fs.writeFileSync(caminhoNoEstagio(estagio, a.caminho), '', { flag: 'wx' });
      }
    }
    const titulo = typeof args.titulo === 'string' && args.titulo.trim() ? args.titulo.trim().slice(0, 120) : projeto;
    const foraTotal = Number.isInteger(args.foraTotal) && args.foraTotal >= 0 ? Math.min(args.foraTotal, 1_000_000_000) : 0;
    gravarEstado({ versao: 1, projeto, abertoEm: agora().toISOString(), atividadeEm: agora().getTime(), origemCommit: origem, titulo, foraTotal, arquivos: lista.arquivos, recebido });
    registrar('info', 'copia-aberta', { projeto, arquivos: lista.arquivos.length, bytes: lista.bytes });
    return resultado('abrir', { arquivos: lista.arquivos.length, bytes: lista.bytes });
  }

  // ── parte ──
  /** Uma parte de um arquivo (já validada a forma). Devolve quantas partes do arquivo foram recebidas. Não grava o estado: quem chama grava depois do lote. */
  function aplicarParte(e, estagio, item) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.caminho !== 'string') throw falha('Um item do lote de partes é inválido.');
    const arq = e.arquivos.find((a) => a.caminho === item.caminho);
    if (!arq) throw falha('Esse arquivo não está na lista do envio.');
    const rec = e.recebido[arq.caminho];
    const total = partesDe(arq.tamanho);
    if (arq.tamanho === 0) throw falha('Esse arquivo é vazio e já foi criado: não precisa de parte.');
    if (!Number.isInteger(item.indice) || item.indice < 0 || item.indice >= total) throw falha('Número de parte inválido para esse arquivo.');
    if (typeof item.sha256 !== 'string' || !RE_SHA.test(item.sha256)) throw falha('O sha256 da parte é inválido.');
    if (typeof item.dados !== 'string' || item.dados.length === 0 || item.dados.length % 4 !== 0 || !RE_BASE64.test(item.dados)) throw falha('Os dados da parte não estão em base64 válido.');
    const buf = Buffer.from(item.dados, 'base64');
    const esperado = Math.min(TAMANHO_DA_PARTE, arq.tamanho - item.indice * TAMANHO_DA_PARTE);
    if (buf.length !== esperado) throw falha('A parte tem um tamanho diferente do esperado.');
    if (sha256(buf) !== item.sha256) throw falha('O sha256 da parte não confere com os dados (a parte veio corrompida).');
    if (item.indice < rec.partes.length) {
      if (rec.partes[item.indice] !== item.sha256) throw falha('Essa parte já foi recebida com outro conteúdo.');
      return rec.partes.length;
    }
    if (item.indice !== rec.partes.length) throw falha('Parte fora de ordem: mande as partes do arquivo em sequência.');
    const completo = caminhoNoEstagio(estagio, arq.caminho);
    fs.mkdirSync(path.dirname(completo), { recursive: true });
    if (item.indice > 0) {
      let tam = -1;
      try { tam = fs.lstatSync(completo).size; } catch { tam = -1; }
      if (tam !== rec.bytes) { rec.bytes = 0; rec.partes = []; throw falha('O arquivo no estágio não bate com o que foi recebido: reenvie o arquivo desde a primeira parte.'); }
    }
    fs.writeFileSync(completo, buf, { flag: item.indice === 0 ? 'w' : 'a' });
    rec.bytes += buf.length;
    rec.partes.push(item.sha256);
    return rec.partes.length;
  }

  /** Um LOTE de partes (`args.lote`, até 200): vale o que veio antes de um erro (o estado é gravado de qualquer jeito) e o Desktop pode mandar o lote de novo (partes repetidas são aceitas). */
  function parte(args) {
    const projeto = conferirProjeto(args.projeto);
    const raiz = raizReal();
    const e = lerEstado(projeto);
    const estagio = estagioDe(raiz, projeto);
    if (!e || !existe(estagio)) throw falha('Não há envio aberto para esse projeto (abra o envio de novo).');
    if (!Array.isArray(args.lote) || args.lote.length === 0 || args.lote.length > MAX_PARTES_POR_LOTE) throw falha(`O lote precisa ter de 1 a ${MAX_PARTES_POR_LOTE} partes.`);
    let aceitas = 0;
    try {
      for (let i = 0; i < args.lote.length; i += 1) {
        try { aplicarParte(e, estagio, args.lote[i]); } catch (err) { throw err?.expor ? falha(`${err.message} (parte ${i + 1} do lote; as anteriores foram guardadas)`) : err; }
        aceitas += 1;
      }
    } finally {
      e.atividadeEm = agora().getTime();
      gravarEstado(e);
    }
    const recebidoTotal = Object.values(e.recebido).reduce((s, r) => s + r.bytes, 0);
    return resultado('parte', { arquivos: e.arquivos.length, bytes: recebidoTotal, recebidas: aceitas });
  }

  // ── fechar ──
  async function fechar(args) {
    const projeto = conferirProjeto(args.projeto);
    const raiz = raizReal();
    const e = lerEstado(projeto);
    const estagio = estagioDe(raiz, projeto);
    if (!e || !existe(estagio)) throw falha('Não há envio aberto para esse projeto (abra o envio de novo).');
    // 1) tudo chegou, sem nada a mais, e cada arquivo bate com o SHA-256 da lista (nada é trocado se algo falha)
    const link = primeiroLinkDaArvore(estagio);
    if (link) { descartarEstagio(raiz, projeto); throw falha('O estágio da cópia tinha um link e foi descartado.'); }
    const lidos = arquivosDaPasta(estagio);
    const nomes = new Set(e.arquivos.map((a) => a.caminho));
    if (lidos.estranhos.length || lidos.arquivos.some((r) => !nomes.has(r))) { descartarEstagio(raiz, projeto); throw falha('O estágio da cópia tinha um item fora da lista e foi descartado.'); }
    for (const a of e.arquivos) {
      const rec = e.recebido[a.caminho];
      if (rec.partes.length !== partesDe(a.tamanho) || rec.bytes !== a.tamanho) throw falha(`Falta parte de um arquivo (${a.caminho.slice(0, 120)}): mande o que falta e feche de novo.`);
    }
    const conteudos = new Map();
    for (const a of e.arquivos) {
      const completo = caminhoNoEstagio(estagio, a.caminho);
      const st = fs.lstatSync(completo);
      const buf = st.isFile() && st.size === a.tamanho ? fs.readFileSync(completo) : null;
      if (!buf || sha256(buf) !== a.sha256) {
        const rec = e.recebido[a.caminho]; rec.bytes = 0; rec.partes = []; gravarEstado(e);
        throw falha(`O sha256 de um arquivo não bate com a lista (${a.caminho.slice(0, 120)}): reenvie esse arquivo desde a primeira parte. Nada foi trocado.`);
      }
      conteudos.set(a.caminho, buf);
    }
    // 2) a segunda passada do detector de segredos: na dúvida o arquivo fica fora
    const foraPorSegredo = [];
    const copiados = [];
    let bytes = 0;
    for (const a of e.arquivos) {
      const buf = conteudos.get(a.caminho);
      if (!buf.subarray(0, 8000).includes(0) && buf.length <= LER_PARA_BUSCAR_ATE) {
        const d = decidirSegredoParaCopia(buf.toString('utf8'), a.caminho);
        if (d.excluir) {
          fs.rmSync(caminhoNoEstagio(estagio, a.caminho), { force: true });
          if (foraPorSegredo.length < MAX_SEGREDOS_NA_RESPOSTA) foraPorSegredo.push({ arquivo: a.caminho.slice(0, 300), tipos: d.tipos.slice(0, 10) });
          continue;
        }
      }
      copiados.push(a.caminho);
      bytes += a.tamanho;
    }
    conteudos.clear();
    const forasPeloServidor = e.arquivos.length - copiados.length;
    if (!copiados.length) { descartarEstagio(raiz, projeto); throw falha('Depois da segunda conferência de segredos não sobrou nenhum arquivo para a cópia.'); }
    copiados.sort();
    const hashDaLista = crypto.createHash('sha256').update(copiados.join('\n')).digest('hex');
    const manifesto = {
      versao: 1, projeto, titulo: e.titulo, data: agora().toISOString(), arquivosCopiados: copiados.length,
      excluidosPorRegra: { total: e.foraTotal, porMotivo: e.foraTotal ? { 'filtro-do-desktop': e.foraTotal } : {} },
      excluidosPorSegredo: forasPeloServidor, foraTotal: e.foraTotal + forasPeloServidor, origemCommit: e.origemCommit, hashDaLista, via: 'copia-na-hora', bytes,
    };
    try {
      fs.writeFileSync(path.join(estagio, MANIFESTO), `${JSON.stringify(manifesto, null, 2)}\n`);
      // 3) o git NOVO da cópia (sem o histórico do projeto de origem), como o script de cópia faz
      const ini = await iniciarGit(estagio);
      if (!ini.ok) throw new Error('git init');
      const dia = agora().toISOString().slice(0, 10);
      const passos = [
        ['symbolic-ref', 'HEAD', 'refs/heads/main'], ['config', 'core.autocrlf', 'false'], ['config', 'core.safecrlf', 'false'], ['config', 'core.fileMode', 'false'],
        ['config', 'user.name', 'Yui Laboratorio'], ['config', 'user.email', 'laboratorio@yui.local'], ['config', 'commit.gpgsign', 'false'],
        ['add', '-A', '-f', '.'], ['commit', '-q', '--no-verify', '--allow-empty', '-m', `base do laboratório ${dia}`],
      ];
      for (const p of passos) {
        const r = await git(estagio, p);
        if (!r.ok) throw new Error(`git ${p[0]}`);
      }
    } catch (err) {
      if (err?.indisponivel || err?.prazo) throw err; // o worker decide o que fazer; o estágio fica e expira em 2 horas
      registrar('aviso', 'copia-git-falhou', { projeto, erro: String(err?.message ?? err).slice(0, 80) });
      descartarEstagio(raiz, projeto);
      throw falha('Não consegui montar o git da cópia. O envio foi descartado e a cópia antiga continua valendo.');
    }
    // 4) a troca por rename, com o diário
    const destino = path.join(raiz, projeto);
    const lixo = lixoDe(raiz, projeto);
    if (existe(lixo)) await recuperarProjeto(projeto, null);
    const tinhaVelho = existe(destino);
    diario.abrir(projeto, { op: 'receberCopia', fase: 'troca', tinhaVelho, lixo: nomeDoLixo(projeto), estagio: nomeDoEstagio(projeto) });
    try {
      if (tinhaVelho) await renomear(destino, lixo);
      await renomear(estagio, destino); // o ponto de confirmação
    } catch (err) {
      // só fecha o diário se a recuperação deu certo: se não deu, ele fica para a recuperação da inicialização
      let recuperou = false;
      try { await recuperarProjeto(projeto, 'receberCopia'); recuperou = true; } catch { /* o diário fica */ }
      if (recuperou) diario.fechar(projeto);
      registrar('erro', 'copia-troca-falhou', { projeto, codigo: String(err?.code ?? '').slice(0, 20) });
      throw falha('Não consegui trocar a cópia. A cópia antiga continua valendo.');
    }
    try { if (existe(lixo)) apagarArvore(lixo); } catch { registrar('aviso', 'copia-lixo-ficou', { projeto }); }
    apagarEstado(projeto);
    diario.fechar(projeto);
    registrar('info', 'copia-recebida', { projeto, arquivos: copiados.length, bytes, foraPorSegredo: forasPeloServidor });
    return resultado('fechar', { arquivos: copiados.length, bytes, recebidas: 0, foraPorSegredo, hashDaLista });
  }

  async function receber(args) {
    if (!args || typeof args !== 'object') throw falha('Pedido inválido.');
    if (args.fase === 'abrir') return abrir(args);
    if (args.fase === 'parte') return parte(args);
    if (args.fase === 'fechar') return fechar(args);
    throw falha('Fase de envio desconhecida (use abrir, parte ou fechar).');
  }

  // ── remover ──
  async function remover(projetoBruto) {
    const projeto = conferirProjeto(projetoBruto);
    const raiz = raizReal();
    const pasta = path.join(raiz, projeto);
    let st;
    try { st = fs.lstatSync(pasta); } catch { throw falha('Projeto não encontrado no laboratório.'); }
    if (st.isSymbolicLink() || !st.isDirectory()) throw falha('Projeto não encontrado no laboratório.');
    let real;
    try { real = fs.realpathSync.native(pasta); } catch { throw falha('Projeto não encontrado no laboratório.'); }
    if (minusculo(path.dirname(real)) !== minusculo(raiz) || minusculo(path.basename(real)) !== minusculo(projeto)) throw falha('Projeto não encontrado no laboratório.');
    if (lerManifestoValido(real, projeto) === null) throw falha('Essa pasta não é uma cópia do laboratório (sem manifesto válido): nada foi apagado.');
    if (temPropostaAberta?.(projeto)) throw falha('Essa cópia tem proposta aberta: decida a proposta antes de remover a cópia.');
    const link = primeiroLinkDaArvore(real);
    if (link) throw falha('A cópia tem um link ou junção dentro: nada foi apagado.');
    const lixo = lixoDe(raiz, projeto);
    if (existe(lixo)) await recuperarProjeto(projeto, null);
    diario.abrir(projeto, { op: 'removerCopia', lixo: nomeDoLixo(projeto) });
    try {
      await renomear(real, lixo);
      descartarEstagio(raiz, projeto);
      apagarArvore(lixo);
    } catch (err) {
      registrar('aviso', 'copia-remocao-incompleta', { projeto, codigo: String(err?.code ?? '').slice(0, 20) });
      diario.fechar(projeto);
      throw falha('Não consegui remover a cópia por completo.');
    }
    diario.fechar(projeto);
    registrar('info', 'copia-removida', { projeto });
    return { removida: true };
  }

  // ── recuperação ──
  /**
   * Refaz a ordem depois de uma queda ou falha, conforme a operação do diário:
   *  - `receberCopia`: o lixo com a cópia nova no lugar é só apagado (a troca já tinha sido confirmada); o lixo sem a cópia no lugar volta a ser a cópia (volta ao estado anterior); um estágio
   *    que sobrou é apagado; os três existindo ao mesmo tempo é dúvida e nada é apagado;
   *  - `removerCopia`: a remoção segue até o fim (o lixo é apagado; a pasta já tinha saído do nome do projeto);
   *  - sem operação (`null`): o lixo é apagado se a cópia está no lugar; se não está e o lixo ainda parece uma cópia inteira (manifesto válido), ele volta ao lugar (nunca perde dado).
   * @returns {Promise<string>} o que foi feito
   */
  async function recuperarProjeto(projeto, op = null) {
    conferirProjeto(projeto);
    const raiz = raizReal();
    const destino = path.join(raiz, projeto);
    const lixo = lixoDe(raiz, projeto);
    const estagio = estagioDe(raiz, projeto);
    if (existe(lixo)) {
      if (op === 'removerCopia') { apagarArvore(lixo); return 'remoção concluída; lixo apagado'; }
      if (existe(destino) && existe(estagio) && op === 'receberCopia') return 'ambíguo: nada foi apagado';
      if (existe(destino)) { apagarArvore(lixo); return op === 'receberCopia' ? 'cópia nova confirmada; lixo apagado' : 'lixo apagado'; }
      if (op === null && lerManifestoValido(lixo, projeto) === null) { apagarArvore(lixo); return 'lixo sem manifesto apagado'; }
      await renomear(lixo, destino);
      descartarEstagio(raiz, projeto);
      return 'troca desfeita; a cópia anterior voltou';
    }
    if (existe(estagio) && lerEstado(projeto) === null) { apagarArvore(estagio); return 'estágio sem estado apagado'; }
    if (op === 'receberCopia' && existe(estagio) && !existe(destino)) { descartarEstagio(raiz, projeto); return 'envio interrompido descartado'; }
    return 'nada a refazer';
  }

  /** Apaga os envios incompletos (sem parte nova há 2 horas) e as pastas de estágio órfãs. A cópia antiga nunca é tocada. @returns {number} quantos */
  function limparEstagios() {
    let n = 0;
    let raiz;
    try { raiz = raizReal(); } catch { return 0; }
    const t = agora().getTime();
    for (const projeto of estadosAbertos()) {
      const e = lerEstado(projeto);
      if (!e || t - Number(e.atividadeEm) >= PRAZO_DO_ESTAGIO_MS) { try { descartarEstagio(raiz, projeto); n += 1; } catch { /* tenta na próxima */ } }
    }
    let nomes = [];
    try { nomes = fs.readdirSync(raiz, { withFileTypes: true }); } catch { return n; }
    for (const ent of nomes) {
      if (!ent.name.startsWith(PREFIXO_ESTAGIO) || ent.isSymbolicLink() || !ent.isDirectory()) continue;
      const projeto = ent.name.slice(PREFIXO_ESTAGIO.length);
      if (!NOME_DE_PROJETO.test(projeto) || lerEstado(projeto)) continue;
      try { if (t - fs.lstatSync(path.join(raiz, ent.name)).mtimeMs >= PRAZO_DO_ESTAGIO_MS) { apagarArvore(path.join(raiz, ent.name)); n += 1; } } catch { /* tenta na próxima */ }
    }
    return n;
  }

  /** Na inicialização: o lixo que sobrou sem diário (apagado, ou devolvido ao lugar se ainda é uma cópia inteira sem a cópia no lugar). @returns {Promise<string[]>} o que foi feito */
  async function varrerLixo() {
    const feitos = [];
    let raiz;
    try { raiz = raizReal(); } catch { return feitos; }
    let nomes = [];
    try { nomes = fs.readdirSync(raiz, { withFileTypes: true }); } catch { return feitos; }
    for (const ent of nomes) {
      if (!ent.name.startsWith(PREFIXO_LIXO)) continue;
      const projeto = ent.name.slice(PREFIXO_LIXO.length);
      if (!NOME_DE_PROJETO.test(projeto)) continue;
      try { feitos.push(`${projeto}: ${await recuperarProjeto(projeto, null)}`); } catch { feitos.push(`${projeto}: não consegui recuperar`); }
    }
    return feitos;
  }

  return { receber, abrir, parte, fechar, remover, recuperarProjeto, limparEstagios, varrerLixo, estadosAbertos, pastaDosEstagios };
}

/**
 * O modo LOCAL (YUI_LAB_MODO=local: só testes e o PC): o mesmo receptor, com o git travado do servidor e o estado em <DATABASE_DIR>/lab-estagios. As duas operações vão uma por vez.
 * @returns {{ receberCopia: (args: object) => Promise<object>, removerCopia: (projeto: string) => Promise<{ removida: true }>, limparEstagiosDeCopia: () => number, recuperarCopias: () => Promise<string[]> }}
 */
export function criarCopiasLocais({ env = process.env, propostas = null, agora = () => new Date(), registrar = () => {} } = {}) {
  const base = env?.DATABASE_DIR || path.join(process.cwd(), 'database');
  const estadoDir = path.join(base, 'lab-estagios');
  const diarioDir = path.join(estadoDir, 'diario');
  const loja = propostas ?? criarPropostas({ env, agora });
  const arquivoDoDiario = (projeto) => path.join(diarioDir, `${projeto}.json`);
  const git = async (pasta, args, o = {}) => {
    const r = await gitDoLaboratorio(args, { cwd: pasta, gitDir: path.join(pasta, '.git'), workTree: pasta, timeoutMs: o.timeoutMs ?? 60_000, env });
    if (r.naoEncontrado) throw falha(r.erro);
    return r;
  };
  const iniciarGit = async (dir) => {
    const r = await gitDoLaboratorio(['init', '-q', '--template='], { cwd: dir, gitDir: path.join(dir, '.git'), workTree: dir, env });
    if (r.naoEncontrado) throw falha(r.erro);
    return r;
  };
  const receptor = criarReceptorDeCopias({
    env, estadoDir, git, iniciarGit, agora, registrar,
    diario: {
      abrir: (projeto, dados) => { fs.mkdirSync(diarioDir, { recursive: true }); fs.writeFileSync(arquivoDoDiario(projeto), JSON.stringify({ ...dados, inicio: agora().toISOString() })); },
      fechar: (projeto) => { try { fs.rmSync(arquivoDoDiario(projeto), { force: true }); } catch { /* inofensivo */ } },
    },
    temPropostaAberta: (projeto) => loja.abertas().some((p) => p.projeto === projeto),
  });
  let fila = Promise.resolve();
  const serializar = (fn) => { const r = fila.then(fn, fn); fila = r.catch(() => {}); return r; };
  /** Depois de uma queda: refaz o que o diário mostra (o worker faz isto sozinho ao iniciar). */
  async function recuperarCopias() {
    const feitos = [];
    let nomes = [];
    try { nomes = fs.readdirSync(diarioDir).filter((n) => n.endsWith('.json')); } catch { return feitos; }
    for (const n of nomes) {
      const projeto = n.slice(0, -5);
      if (!NOME_DE_PROJETO.test(projeto)) continue;
      let d = null;
      try { d = JSON.parse(fs.readFileSync(path.join(diarioDir, n), 'utf8')); } catch { d = null; }
      try { feitos.push(`${projeto}: ${await receptor.recuperarProjeto(projeto, d?.op === 'removerCopia' || d?.op === 'receberCopia' ? d.op : null)}`); fs.rmSync(path.join(diarioDir, n), { force: true }); } catch { feitos.push(`${projeto}: não consegui recuperar`); }
    }
    return feitos;
  }
  return {
    receberCopia: (args) => serializar(() => receptor.receber(args)),
    removerCopia: (projeto) => serializar(() => receptor.remover(projeto)),
    limparEstagiosDeCopia: () => receptor.limparEstagios(),
    recuperarCopias,
  };
}
