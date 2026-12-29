/**
 * O programa do WhatsApp: abre a guarda (trava, chave, banco), liga a ligação só com ela aberta e atende o cérebro pelo canal.
 * É aqui que chega texto de fora, então log, erro, saúde e resposta levam apenas códigos fixos e números.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { connectChannel } from '../../channel/client.js';
import { acquireOwnerLock, OWNER_HELD, OWNER_HUNG } from '../../../database/ownerLock.js';
import { ownerLockTiming } from '../../../database/owners.js';
import { ligarAoSupervisor } from '../../../operacao/filho.js';
import { abrirGuarda, NOME_DO_BANCO } from './guarda.js';
import { criarChaveiro } from './chave.js';
import { criarRegistro } from './registro.js';
import { idDeConversa } from './regras.js';

const ESPERAS = [5_000, 10_000, 30_000, 60_000];
const VARREDURA_MS = 10 * 60_000;
const PRAZO_DA_PARADA_MS = 5_000;
const PRAZO_LONGO_MS = 20_000; // enviar e apagar (a chave nova passa pelo PowerShell) esperam o mesmo que o cérebro
const FILA_MAX = 1000;
const ESTADOS = ['entregue', 'enviado', 'falhou', 'incerto'];
const MOTIVO_RE = /^[a-z][a-z0-9-]{0,40}$/;
const CHAVE_DE_ENVIO_RE = /^[\w:-]{1,100}$/;
const FINAL_RE = /^\d{4}$/;
const AVISO_MS = 60_000;
const SOLTAS_MAX = 20; // promessas soltas por minuto
const NOME_DA_CHAVE = 'guarda.chave';
const NOME_DO_CORTE = 'apagado-ate';
const MENSAGENS_MAX = 500;
const RESPOSTA_MAX_BYTES = 600_000; // o quadro do canal é de 1 MiB

/** `expose: false`: a mensagem de um erro atravessa o canal. */
const erro = (code) => Object.assign(new Error(code), { code, expose: false });

export function criarProcessoDoZap({ pasta, registro, ligacao, chaveiro, conectarCanal = connectChannel, agora = Date.now, tempos = {}, trava = acquireOwnerLock }) {
  const esperas = tempos.esperas ?? ESPERAS;
  const banco = path.join(pasta, NOME_DO_BANCO);
  let canal = null;
  let guarda = null;
  let posse = null; // a trava de dono
  let situacao = 'abrindo';
  let ligada = false;
  let parado = false;
  let tentativas = 0;
  let relogio = null;
  let varredura = null;
  let fila = null; // eventos que chegam enquanto se apaga tudo
  let tentativa = 0; // qual `ligacao.iniciar` vale: a resposta de uma antiga não mexe na nova
  let apagando = null;
  let parando = null;
  let avisando = false;
  let relogioDoAviso = null;

  // abrir e apagar mexem nos mesmos arquivos e têm esperas no meio: um de cada vez
  let corrente = Promise.resolve();
  const emOrdem = (fn) => {
    const r = corrente.then(fn);
    corrente = r.catch(() => {});
    return r;
  };

  function mudar(nova, numeros) {
    if (nova === situacao) return;
    situacao = nova;
    registro.anotar(`guarda-${nova}`, numeros);
  }

  const contarMensagens = () => {
    try { return guarda?.numeros().mensagens ?? 0; } catch { return 0; }
  };

  /** Um evento ou uma lista (o histórico vem em blocos: um lote é uma gravação só). */
  function aplicar(ev) {
    try {
      if (Array.isArray(ev)) guarda.aplicarVarios(ev);
      else guarda.aplicar(ev);
    } catch (err) { registro.anotar('evento-falhou', { erro: err }); }
  }

  function aoEvento(ev) {
    if (fila) { if (fila.length < FILA_MAX) fila.push(ev); } else if (guarda) aplicar(ev);
  }

  /** A fila dos áudios pergunta antes de baixar. Guarda fechada ou com defeito: não vale. */
  function faltaTexto(chave) {
    try { return guarda?.faltaTexto(chave) === true; } catch { return false; }
  }

  /** O dono precisa saber que a conexão parou. Fica pendente na ligação até o cérebro confirmar. */
  async function avisar() {
    if (avisando || parado || !canal?.connected) return; // o canal ao abrir chama de novo
    clearTimeout(relogioDoAviso);
    avisando = true;
    try {
      for (;;) {
        const codigo = ligacao.avisoPendente?.();
        if (!codigo || !MOTIVO_RE.test(codigo)) break;
        const r = await canal.request('zap.aviso', { codigo });
        if (r?.ok !== true) throw erro('AVISO_RECUSADO');
        if (ligacao.avisoPendente() === codigo) ligacao.avisoEntregue(); // senão parou de novo por outro motivo: avisa esse
      }
    } catch (err) {
      registro.anotar('aviso-falhou', { erro: err });
      relogioDoAviso = setTimeout(avisar, tempos.avisoMs ?? AVISO_MS);
      relogioDoAviso.unref();
    }
    avisando = false;
  }

  function ligar() {
    if (ligada || parado || !guarda) return;
    ligada = true;
    tentativa += 1;
    const esta = tentativa;
    Promise.resolve().then(() => ligacao.iniciar({ aoEvento, aoAviso: avisar, faltaTexto })).catch((err) => {
      registro.anotar('ligacao-falhou', { erro: err });
      if (esta !== tentativa) return;
      ligada = false;
      setTimeout(ligar, esperas.at(-1)).unref();
    });
  }

  /** Com prazo: uma ligação que não responde à parada não pode impedir a guarda de reabrir. */
  async function desligar() {
    if (!ligada) return;
    ligada = false;
    tentativa += 1;
    let prazo;
    try {
      await Promise.race([
        ligacao.parar(),
        new Promise((_, recusar) => { prazo = setTimeout(() => recusar(erro('PRAZO')), tempos.pararLigacaoMs ?? PRAZO_DA_PARADA_MS); }),
      ]);
    } catch (err) { registro.anotar('ligacao-falhou', { erro: err }); }
    clearTimeout(prazo);
  }

  function fecharGuarda() {
    clearInterval(varredura);
    varredura = null;
    const velha = guarda;
    guarda = null;
    try { velha?.fechar(); } catch (err) { registro.anotar('fechar-falhou', { erro: err }); }
  }

  function pegarTrava() {
    if (posse?.held) return;
    posse = trava(path.join(pasta, 'guarda'), {
      role: 'zap', ...(tempos.trava ?? ownerLockTiming()),
      onLost: () => {
        posse = null;
        registro.anotar('trava-perdida');
        fecharGuarda(); // já: sem a trava não se grava mais nada
        mudar('abrindo');
        desligar().then(agendar);
      },
    });
  }

  function apagarArquivos(prefixo) {
    for (const nome of fs.readdirSync(pasta)) {
      if (nome.startsWith(prefixo)) fs.rmSync(path.join(pasta, nome), { force: true });
    }
  }

  // A hora do último "apagar", em arquivo até a guarda nova recebê-la: se o programa sair no meio, o histórico não traz o apagado de volta.
  const arquivoDoCorte = path.join(pasta, NOME_DO_CORTE);
  function aplicarCorte(nova) {
    if (!fs.existsSync(arquivoDoCorte)) return;
    const ms = Number(fs.readFileSync(arquivoDoCorte, 'utf8'));
    if (ms > 0) nova.marcarApagadoAte(ms);
    fs.rmSync(arquivoDoCorte, { force: true });
  }

  /** A guarda nova passa a valer: a marca do apagar, o que ficou na fila, a varredura e só então a ligação. */
  function assumir(nova) {
    try { aplicarCorte(nova); } catch (err) { nova.fechar(); throw err; }
    guarda = nova;
    tentativas = 0;
    const pendentes = fila ?? [];
    fila = null;
    for (const ev of pendentes) aplicar(ev);
    const varrer = () => {
      try { guarda?.limpar(); } catch (err) { registro.anotar('varredura-falhou', { erro: err }); }
    };
    varrer();
    varredura = setInterval(varrer, tempos.varreduraMs ?? VARREDURA_MS);
    mudar('aberta', { mensagens: contarMensagens() });
    ligar();
  }

  function agendar() {
    if (parado || relogio || guarda) return;
    const espera = esperas[Math.min(tentativas, esperas.length - 1)];
    tentativas += 1;
    relogio = setTimeout(() => { relogio = null; emOrdem(abrir); }, espera);
  }

  function falhou(nova, err) {
    mudar(nova, { erro: err });
    agendar();
  }

  /** Chave e banco. Só apaga o que está ilegível de vez; o que pode passar (proteção, banco ocupado, permissão) espera. */
  async function abrir() {
    if (parado || guarda) return;
    try { pegarTrava(); } catch (err) {
      return falhou(err?.code === OWNER_HELD || err?.code === OWNER_HUNG ? 'ocupada' : 'indisponivel', err);
    }
    try {
      let recriada = false;
      let chave;
      try {
        chave = chaveiro.existe() ? await chaveiro.abrir() : await chaveiro.criar();
      } catch (err) {
        if (err?.code !== 'CHAVE_ILEGIVEL') return falhou(err?.code === 'CHAVE_PROTECAO' ? 'sem-chave' : 'indisponivel', err);
        if (!posse?.held) return agendar();
        apagarArquivos(NOME_DO_BANCO);
        chaveiro.apagar();
        recriada = true;
        chave = await chaveiro.criar();
      }
      if (parado || !posse?.held) return agendar();
      let nova;
      try {
        nova = abrirGuarda({ pasta, chave, agora });
      } catch (err) {
        if (err.code !== 'GUARDA_ESTRAGADA') return falhou('indisponivel', err);
        apagarArquivos(NOME_DO_BANCO); // é só uma cópia de 7 dias
        recriada = true;
        nova = abrirGuarda({ pasta, chave, agora });
      }
      if (recriada) registro.anotar('guarda-recriada');
      assumir(nova);
    } catch (err) {
      falhou(err?.code === 'CHAVE_PROTECAO' ? 'sem-chave' : 'indisponivel', err);
    }
  }

  /** Com a guarda fechada, só as contagens (que estão em claro). */
  function contar() {
    if (guarda) {
      try {
        const { mensagens, contatos } = guarda.numeros();
        return { mensagens, contatos };
      } catch { /* conta pelo arquivo */ }
    }
    let db = null;
    try {
      db = new DatabaseSync(banco, { readOnly: true });
      const n = (tabela) => db.prepare(`SELECT COUNT(*) AS n FROM ${tabela}`).get().n;
      return { mensagens: n('mensagens'), contatos: n('contatos') };
    } catch {
      return { mensagens: 0, contatos: 0 };
    } finally {
      try { db?.close(); } catch { /* não abriu */ }
    }
  }

  /** Chave nova e banco novo: nada do que sobrou no disco abre mais. */
  async function apagarTudo() {
    try { pegarTrava(); } catch { throw erro('GUARDA_OCUPADA'); }
    const inicio = agora();
    const tinha = contar();
    fila = [];
    fecharGuarda();
    mudar('abrindo');
    try {
      fs.writeFileSync(arquivoDoCorte, String(inicio));
      chaveiro.apagar(); // a chave antes do banco: mesmo que o resto falhe, nada mais abre
      apagarArquivos(`${NOME_DA_CHAVE}.tmp-`);
      apagarArquivos(NOME_DO_BANCO);
    } catch (err) {
      registro.anotar('apagar-falhou', { erro: err });
      agendar();
      throw erro('APAGAR_FALHOU');
    }
    registro.anotar('apagado', tinha);
    // sem esperar: abrir a chave da sessão pode demorar, e o pedido tem prazo
    Promise.resolve().then(() => ligacao.esquecer?.()).catch((err) => registro.anotar('esquecer-falhou', { erro: err }));
    try {
      const chave = await chaveiro.criar();
      if (parado || !posse?.held) agendar();
      else assumir(abrirGuarda({ pasta, chave, agora }));
    } catch (err) {
      // o que era para apagar já saiu; a guarda nova fica para o laço
      await desligar();
      falhou(err?.code === 'CHAVE_PROTECAO' ? 'sem-chave' : 'indisponivel', err);
    }
    return { ok: true, ...tinha };
  }

  function estadoDaLigacao() {
    if (!ligada) return { conectado: false, motivo: 'sem-programa' }; // ainda subindo: não dá para dizer que não há aparelho
    try {
      const e = ligacao.estado();
      return {
        conectado: e?.conectado === true,
        ...(MOTIVO_RE.test(e?.motivo ?? '') ? { motivo: e.motivo } : {}),
        ...(FINAL_RE.test(e?.final ?? '') ? { final: e.final } : {}),
      };
    } catch {
      return { conectado: false, motivo: 'erro' };
    }
  }

  async function enviar({ destino, texto, chave } = {}) {
    if (!idDeConversa(destino) || typeof texto !== 'string' || !texto || texto.length > 1500 || typeof chave !== 'string' || !CHAVE_DE_ENVIO_RE.test(chave)) {
      return { estado: 'falhou', motivo: 'invalido' };
    }
    if (!ligada) return { estado: 'falhou', motivo: 'sem-conexao' };
    try {
      const r = await ligacao.enviar({ destino, texto, chave });
      if (!ESTADOS.includes(r?.estado)) return { estado: 'incerto' };
      return { estado: r.estado, ...(MOTIVO_RE.test(r.motivo ?? '') ? { motivo: r.motivo } : {}) };
    } catch (err) {
      registro.anotar('envio-falhou', { erro: err });
      return { estado: 'incerto' };
    }
  }

  /** As mais recentes do intervalo, em ordem de tempo. `mais`: ficaram outras para trás, pelo limite ou pelo tamanho. */
  function mensagens({ conversa = null, desde = null, ate = null, limite = null }) {
    const id = conversa === null ? null : idDeConversa(conversa);
    const hora = (v) => v === null || (Number.isFinite(v) && v >= 0);
    const max = limite ?? MENSAGENS_MAX;
    if ((conversa !== null && !id) || !hora(desde) || !hora(ate) || !Number.isInteger(max) || max < 1 || max > MENSAGENS_MAX) throw erro('BAD_PARAMS');
    if (!guarda) throw erro('GUARDA_FECHADA');
    let lidas;
    try {
      lidas = guarda.mensagens({ conversa: id, desde: desde ?? 0, ate: ate ?? Infinity, limite: max + 1 }); // uma a mais só para saber do `mais`
    } catch (err) { throw erro(err.code ?? 'GUARDA_INDISPONIVEL'); }
    // da mais nova para a mais antiga: quando não cabe, quem sai é a antiga
    let bytes = Buffer.byteLength('{"mensagens":[],"mais":false}');
    let primeira = lidas.length;
    while (primeira > 0 && lidas.length - primeira < max) {
      bytes += Buffer.byteLength(JSON.stringify(lidas[primeira - 1])) + 1;
      if (bytes > RESPOSTA_MAX_BYTES) break;
      primeira -= 1;
    }
    return { mensagens: lidas.slice(primeira), mais: primeira > 0 };
  }

  const fase = (r) => (MOTIVO_RE.test(r?.fase ?? '') ? r.fase : 'erro');

  async function parear() {
    if (!ligada) return { fase: 'sem-conexao' };
    try { return { fase: fase(await ligacao.parear()) }; } catch (err) {
      registro.anotar('parear-falhou', { erro: err });
      return { fase: 'erro' };
    }
  }

  function qr() {
    if (!ligada) return { fase: 'sem-conexao' };
    try {
      const r = ligacao.qr();
      const { lado, bits, final } = r ?? {};
      const desenho = Number.isInteger(lado) && lado >= 21 && lado <= 177 && typeof bits === 'string' && bits.length === lado * lado && /^[01]+$/.test(bits);
      return { fase: fase(r), ...(desenho ? { lado, bits } : {}), ...(FINAL_RE.test(final ?? '') ? { final } : {}) };
    } catch (err) {
      registro.anotar('qr-falhou', { erro: err });
      return { fase: 'erro' };
    }
  }

  async function desconectar() {
    if (!ligada) return { ok: false, noCelular: false };
    try {
      const r = await ligacao.desconectar();
      return { ok: r?.ok === true, noCelular: r?.noCelular === true };
    } catch (err) {
      registro.anotar('desconectar-falhou', { erro: err });
      return { ok: false, noCelular: false };
    }
  }

  const metodos = {
    'zap.estado': () => ({ ...estadoDaLigacao(), guarda: situacao, mensagens: contarMensagens() }),
    'zap.contatos': (p) => {
      if (!guarda) throw erro('GUARDA_FECHADA');
      try { return guarda.contatos({ depois: p?.depois }); } catch (err) { throw erro(err.code ?? 'GUARDA_INDISPONIVEL'); }
    },
    'zap.mensagens': (p) => mensagens(p ?? {}),
    'zap.enviar': (p) => enviar(p ?? {}),
    'zap.parear': () => parear(),
    'zap.qr': () => qr(),
    'zap.desconectar': () => desconectar(),
    'zap.apagar': () => {
      apagando ??= emOrdem(apagarTudo).finally(() => { apagando = null; });
      return apagando;
    },
  };

  function iniciar() {
    try {
      canal = conectarCanal({ role: 'zap', logger: {} }); // logger vazio: o canal não escreve nada daqui
      let ligado = false;
      canal.onState(({ state }) => {
        const agoraLigado = state === 'open';
        if (agoraLigado !== ligado) registro.anotar(agoraLigado ? 'canal-ligado' : 'canal-caiu');
        ligado = agoraLigado;
        if (agoraLigado) avisar();
      });
      for (const [nome, fn] of Object.entries(metodos)) canal.handle(nome, fn, { timeoutMs: PRAZO_LONGO_MS });
    } catch (err) {
      registro.anotar('canal-falhou', { erro: err });
    }
    emOrdem(abrir);
  }

  async function encerrar() {
    parado = true;
    clearTimeout(relogio);
    clearTimeout(relogioDoAviso);
    relogio = null;
    const fim = Date.now() + PRAZO_DA_PARADA_MS;
    // cada passo tem o que sobrar do prazo: um que trave não deixa os seguintes por fazer
    const passo = async (fn) => {
      let prazo;
      try {
        await Promise.race([fn(), new Promise((resolve) => { prazo = setTimeout(resolve, Math.max(100, fim - Date.now())); })]);
      } catch (err) {
        registro.anotar('parada-falhou', { erro: err });
      }
      clearTimeout(prazo);
    };
    await passo(desligar);
    await passo(async () => canal?.close());
    await passo(async () => fecharGuarda());
    await passo(async () => posse?.release());
  }

  return {
    iniciar,
    parar() {
      parando ??= encerrar();
      return parando;
    },
    saude: () => ({ ok: true, pronto: true, canal: canal?.connected === true, guarda: situacao, conectado: estadoDaLigacao().conectado, mensagens: contarMensagens() }),
  };
}

/** A parte de "programa": supervisor, sinais e erros graves. O dublê dos testes passa por aqui também. */
export function rodarPrograma({ pasta, arquivoDoRegistro, ligacao, protetor, restringir, tempos, relogioDasSoltas = Date.now }) {
  const registro = criarRegistro({ arquivo: arquivoDoRegistro });
  // nada na saída de erro: ela iria para o log do supervisor, e um erro pode citar uma mensagem
  const grave = (err) => {
    registro.anotar('erro-grave', { erro: err });
    process.exit(1);
  };
  process.on('uncaughtException', grave);
  // a biblioteca solta promessas ao fechar; sair por uma faria reconectar à toa. Uma enxurrada já é defeito.
  let soltas = [];
  process.on('unhandledRejection', (err) => {
    const t = relogioDasSoltas();
    soltas = [...soltas.filter((x) => t - x < 60_000), t];
    if (soltas.length > SOLTAS_MAX) grave(err);
    else registro.anotar('promessa-solta', { erro: err });
  });
  const chaveiro = criarChaveiro({ arquivo: path.join(pasta, NOME_DA_CHAVE), protetor, restringir });
  const processo = criarProcessoDoZap({ pasta, registro, ligacao, chaveiro, tempos });
  const desligar = () => { processo.parar().then(() => process.exit(0)); };
  const supervisor = ligarAoSupervisor({ papel: 'zap', saude: processo.saude, desligar });
  for (const sinal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sinal, desligar);
  processo.iniciar();
  supervisor.pronto();
  return processo;
}
