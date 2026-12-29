/**
 * A conexão de verdade, SÓ LEITURA. É o único arquivo que carrega a biblioteca do WhatsApp, e só com sessão salva ou pedido do
 * dono. Nada daqui marca como lida, envia, muda presença ou consulta alguém. Erro e estado levam apenas códigos fixos: a mensagem
 * da biblioteca pode citar número ou conversa.
 */
import path from 'node:path';
import * as sessaoReal from './sessao.js';
import * as traducaoReal from './traducao.js';
import { classificarQueda, esperaDaVez, criarSituacao, NOME_DA_LIGACAO } from './ritmo.js';

const LOTE = 500;
const REABERTURAS = 3;
const PAREAMENTO_MS = 210_000;
const ESTAVEL_MS = 10 * 60_000;
const LOGOUT_MS = 8_000;
const PARADA_MS = 4_000; // o programa dá 5 s à parada inteira
const PERDIDA = new Set(['SESSAO_ILEGIVEL', 'CHAVE_ILEGIVEL', 'CHAVE_AUSENTE']);
const ATIVAS = new Set(['abrindo', 'qr', 'conectando', 'conectado']);
const EVENTOS = [
  ['messaging-history.set', 'historico'], ['messages.upsert', 'mensagens'], ['messages.update', 'atualizacoes'], ['messages.delete', 'apagadas'],
  ['chats.upsert', 'conversas'], ['chats.update', 'conversas'], ['chats.delete', 'conversasApagadas'],
  ['contacts.upsert', 'contatos'], ['contacts.update', 'contatos'], ['groups.upsert', 'grupos'], ['groups.update', 'grupos'], ['lid-mapping.update', 'par'],
];

// a biblioteca escreve JID, nome e chave no log dela
const mudo = { level: 'silent', child: () => mudo, trace() {}, debug() {}, info() {}, warn() {}, error() {} };

/**
 * O que precisa acontecer antes de a biblioteca ver o evento:
 * - quando o nome do dono muda, ela manda `<presence name>`, que pode deixá-lo online. Com o nome já nas creds, o ouvinte dela não
 *   vê mudança e não manda nada;
 * - enquanto segura os eventos, ela escreve a edição e o apagar por cima da mensagem original, sem conferir o autor. A original é
 *   fotografada antes disso.
 */
function antesDaBiblioteca(sock, creds, lembrar) {
  const original = sock.ev.emit;
  sock.ev.emit = function emitir(evento, dado) {
    const nome = evento === 'creds.update' ? dado?.me?.name : null;
    if (nome) creds.me = { ...creds.me, name: nome };
    if (evento === 'messages.upsert' || evento === 'messaging-history.set') lembrar(dado);
    return original.apply(this, arguments);
  };
}

async function destruir(sock) {
  try { await sock.destroy(); } catch { /* largado de qualquer jeito */ }
}

async function comPrazo(promessa, ms) {
  let relogio;
  try {
    return await Promise.race([promessa, new Promise((_, recusar) => { relogio = setTimeout(() => recusar(Object.assign(new Error('PRAZO'), { code: 'PRAZO' })), ms); })]);
  } finally {
    clearTimeout(relogio);
  }
}

/** @returns {import('./ligacao.js').Ligacao} */
export function criarConexao({
  pasta, registro, chaveiro, carregar = () => import('../../../../zap-lib/index.js'), agora = Date.now, tempos = {}, sorteio = Math.random,
  sessoes = sessaoReal, traducao = traducaoReal,
}) {
  const situacao = criarSituacao({ arquivo: path.join(pasta, NOME_DA_LIGACAO), agora });
  const calcularEspera = tempos.espera ?? esperaDaVez;
  let fase = 'sem-pareamento';
  let vez = 0; // muda a cada parar, desconectar ou parear: o que estava no meio desiste
  let geracao = 0; // qual socket vale: evento de um antigo é ignorado
  let lib = null;
  let tradutor = null;
  let sessao = null;
  let sock = null;
  let matriz = null; // o QR já desenhado; o texto dele não fica guardado
  let abrindo = false;
  let pareando = false;
  let pedido = null;
  let degrau = 0;
  let seguidas = 0;
  let relogio = null;
  let estavel = null;
  let prazoDoQr = null;
  let aoEvento = null;
  let aoAviso = null;
  const fila = [];
  let marcada = null;

  const anotar = (codigo, err) => registro.anotar(codigo, { erro: err });

  // nenhum destes relógios segura o programa na saída
  const depois = (ms, fn) => {
    const t = setTimeout(fn, ms);
    t.unref();
    return t;
  };

  function entregar() {
    try { aoEvento?.(fila.splice(0, LOTE)); } catch (err) { anotar('evento-falhou', err); }
  }

  // uma fila só, com folga entre os lotes: o histórico é grande e a saúde precisa responder
  function marcar() {
    marcada ??= setImmediate(() => {
      marcada = null;
      if (fila.length) entregar();
      if (fila.length) marcar();
    });
  }

  function emitir(lista) {
    if (!lista?.length) return;
    for (const ev of lista) fila.push(ev);
    marcar();
  }

  async function carregarLib() {
    lib ??= await carregar();
    tradutor ??= traducao.criarTradutor({ lib, agora, meu: () => (sessao?.creds.me?.id ? { id: sessao.creds.me.id, lid: sessao.creds.me.lid } : null) });
  }

  function fecharSessao(s = sessao) {
    if (s === sessao) sessao = null;
    try { s?.fechar(); } catch (err) { anotar('sessao-nao-fechou', err); }
  }

  function apagar() {
    fecharSessao();
    try {
      sessoes.apagarSessao({ pasta, chaveiro });
      return true;
    } catch (err) {
      anotar('sessao-nao-apagada', err);
      return false;
    }
  }

  function largar() {
    geracao += 1;
    clearTimeout(estavel);
    matriz = null;
    const velho = sock;
    sock = null;
    return velho ? destruir(velho) : Promise.resolve();
  }

  /** Desiste do que está esperando ou no meio. */
  function cancelar() {
    vez += 1;
    clearTimeout(relogio);
    clearTimeout(prazoDoQr);
    abrindo = false;
    pareando = false;
  }

  function encerrarPareamento(final) {
    cancelar();
    largar();
    apagar(); // sessão pela metade não serve para nada
    fase = final;
  }

  function pararDeVez(codigo) {
    cancelar();
    largar();
    situacao.parar(codigo);
    fase = codigo;
    if (codigo === 'desvinculado') apagar(); // o celular já tirou o aparelho
    try { aoAviso?.(); } catch (err) { anotar('aviso-falhou', err); }
  }

  function agendar() {
    clearTimeout(relogio);
    fase = 'esperando';
    const ms = Math.max(calcularEspera(degrau, sorteio), situacao.faltaParaAbrir());
    degrau += 1;
    relogio = depois(ms, () => { conectar().catch((err) => anotar('conectar-falhou', err)); });
  }

  function caiu(status) {
    const { acao, codigo } = classificarQueda(status);
    largar();
    if (pareando) {
      // antes de parear nada se repete sozinho; a recusa aparece na página com o motivo dela
      if (!sessao?.pareada()) return encerrarPareamento(acao === 'parar' && codigo !== 'desvinculado' ? codigo : 'venceu');
      pareando = false;
      clearTimeout(prazoDoQr);
    }
    if (acao === 'parar') return pararDeVez(codigo);
    if (acao === 'reabrir' && seguidas < REABERTURAS) {
      seguidas += 1;
      fase = 'conectando';
      return abrirSocket();
    }
    return agendar();
  }

  // um evento torto não pode lançar dentro da biblioteca
  function lembrar(dado) {
    try {
      for (const m of dado?.messages ?? []) tradutor.lembrarOriginal(m);
    } catch (err) { anotar('evento-falhou', err); }
  }

  /** O texto do QR vira pontos aqui e não sai do programa. */
  function desenhar(texto) {
    const q = lib.qrcode(0, 'L');
    q.addData(texto);
    q.make();
    const lado = q.getModuleCount();
    let bits = '';
    for (let l = 0; l < lado; l += 1) for (let c = 0; c < lado; c += 1) bits += q.isDark(l, c) ? '1' : '0';
    return { lado, bits };
  }

  function atualizou(u) {
    if (u.reachoutTimeLock?.isActive) return caiu(463); // o WhatsApp restringiu a conta: parar já
    if (u.qr && pareando) {
      matriz = desenhar(u.qr);
      fase = 'qr';
    }
    if (u.isNewLogin) {
      pareando = false;
      clearTimeout(prazoDoQr);
      matriz = null;
      fase = 'conectando';
    }
    if (u.connection === 'close') return caiu(u.lastDisconnect?.error?.output?.statusCode);
    if (u.connection === 'open') {
      pareando = false;
      clearTimeout(prazoDoQr);
      matriz = null;
      seguidas = 0;
      fase = 'conectado';
      situacao.retomar();
      clearTimeout(estavel);
      estavel = depois(tempos.estavelMs ?? ESTAVEL_MS, () => { degrau = 0; });
      // o par LID/número do próprio dono: sem ele, a mensagem para si mesmo vira duas conversas
      const me = sessao?.creds.me;
      if (me?.lid) emitir(tradutor.par({ lid: me.lid, pn: me.id }));
    }
  }

  function ouvir(novo, evento, fn, g) {
    const falhou = (err) => anotar('evento-falhou', err);
    novo.ev.on(evento, (dado) => {
      if (g !== geracao) return;
      try { fn(dado)?.catch?.(falhou); } catch (err) { falhou(err); }
    });
  }

  function abrirSocket() {
    if (situacao.faltaParaAbrir() > 0) return agendar();
    situacao.contarAbertura();
    geracao += 1;
    const g = geracao;
    try {
      const novo = lib.makeWASocket({
        auth: { creds: sessao.creds, keys: sessao.keys },
        logger: mudo,
        autoConnect: false,
        reconnect: false,
        markOnlineOnConnect: false,
        syncFullHistory: false,
        shouldSyncHistoryMessage: traducao.aceitarHistorico,
        shouldIgnoreJid: traducao.ignorarJid,
        browser: lib.Browsers.windows('Yui'),
        countryCode: 'BR',
        getMessage: async () => undefined,
      });
      sock = novo;
      antesDaBiblioteca(novo, sessao.creds, lembrar);
      // o fechamento de um socket largado não é queda
      ouvir(novo, 'connection.update', (u) => { if (sock === novo) atualizou(u); }, g);
      ouvir(novo, 'creds.update', () => {
        try { sessao.salvar(); } catch (err) {
          anotar('sessao-nao-gravou', err);
          if (sock === novo) caiu(undefined);
        }
      }, g);
      for (const [evento, metodo] of EVENTOS) ouvir(novo, evento, (dado) => emitir(tradutor[metodo](dado)), g);
      novo.connect().catch(() => { if (sock === novo) caiu(undefined); });
    } catch (err) {
      anotar('socket-falhou', err);
      caiu(undefined);
    }
    return undefined;
  }

  /** Abre a sessão salva. Devolve o que aconteceu, para quem chamou decidir. */
  async function abrirASessao(minha) {
    if (sessao) return 'ok';
    try { await carregarLib(); } catch (err) {
      anotar('biblioteca-falhou', err);
      return err?.code === 'ERR_MODULE_NOT_FOUND' ? 'sem-biblioteca' : 'depois';
    }
    let nova;
    try {
      const chave = await chaveiro.abrir();
      if (minha !== vez) return 'desistiu';
      nova = sessoes.abrirSessao({ pasta, chave, lib });
    } catch (err) {
      anotar('sessao-falhou', err);
      return PERDIDA.has(err?.code) ? 'perdida' : 'depois';
    }
    if (!nova.pareada()) { // o programa saiu no meio do QR
      fecharSessao(nova);
      apagar();
      return 'sem-pareamento';
    }
    sessao = nova;
    return 'ok';
  }

  function seguir(resultado) {
    if (resultado === 'ok') abrirSocket();
    else if (resultado === 'depois') agendar();
    else if (resultado === 'perdida') pararDeVez('sessao-perdida'); // não apaga sozinho: quem decide é o dono
    else fase = resultado; // sem-biblioteca ou sem-pareamento
  }

  async function conectar() {
    clearTimeout(relogio);
    if (abrindo || sock) return;
    const minha = vez;
    abrindo = true;
    fase = 'conectando';
    const r = await abrirASessao(minha);
    if (minha !== vez) return;
    abrindo = false;
    seguir(r);
  }

  async function novoPareamento(minha) {
    try {
      apagar(); // chave que sobrou, ou a sessão perdida
      const chave = await chaveiro.criar();
      if (minha !== vez) return;
      sessao = sessoes.abrirSessao({ pasta, chave, lib });
      abrirSocket();
    } catch (err) {
      anotar('pareamento-falhou', err);
      if (minha === vez) encerrarPareamento('venceu');
    }
  }

  const emCurso = () => fase === 'conectado' || pareando || abrindo || Boolean(sock);

  async function pedirPareamento() {
    if (emCurso()) return { fase };
    const antes = vez;
    try { await carregarLib(); } catch (err) {
      anotar('biblioteca-falhou', err);
      if (err?.code !== 'ERR_MODULE_NOT_FOUND') return { fase: 'esperando' };
      fase = 'sem-biblioteca';
      return { fase };
    }
    if (antes !== vez || emCurso()) return { fase };
    if (situacao.faltaParaAbrir() > 0) return { fase: 'espere' };
    cancelar();
    degrau = 0;
    seguidas = 0;
    if (sessoes.existeSessao(pasta) && situacao.parada()?.codigo !== 'sessao-perdida') {
      situacao.retomar();
      const minha = vez;
      abrindo = true;
      fase = 'conectando';
      const r = await abrirASessao(minha);
      if (minha !== vez) return { fase };
      abrindo = false;
      if (r !== 'perdida' && r !== 'sem-pareamento') {
        seguir(r);
        return { fase };
      }
    }
    situacao.retomar();
    pareando = true;
    fase = 'abrindo';
    prazoDoQr = depois(tempos.pareamentoMs ?? PAREAMENTO_MS, () => { if (pareando) encerrarPareamento('venceu'); });
    novoPareamento(vez);
    return { fase };
  }

  return Object.freeze({
    async iniciar(ouvintes) {
      ({ aoEvento, aoAviso } = ouvintes);
      if (emCurso()) return;
      cancelar();
      if (!sessoes.existeSessao(pasta)) { fase = 'sem-pareamento'; return; }
      const parada = situacao.parada();
      if (parada) { fase = parada.codigo; return; }
      conectar().catch((err) => anotar('conectar-falhou', err)); // resolve logo: a rede não segura o programa
    },

    async parar() {
      cancelar();
      clearTimeout(estavel);
      matriz = null;
      const velho = sock;
      sock = null; // a queda que o destroy provoca deixa de valer
      if (ATIVAS.has(fase)) fase = 'esperando';
      // ao destruir, a biblioteca solta o que ainda segurava. O aviso de entrega já foi, o WhatsApp não reenvia: o socket só deixa
      // de valer (e a sessão só fecha) depois
      try { if (velho) await comPrazo(destruir(velho), tempos.pararMs ?? PARADA_MS); } catch (err) { anotar('parada-falhou', err); }
      geracao += 1;
      clearImmediate(marcada);
      marcada = null;
      while (fila.length) entregar();
      fecharSessao();
    },

    estado() {
      if (fase !== 'conectado') return { conectado: false, motivo: fase };
      const final = sessao?.final();
      return { conectado: true, ...(final ? { final } : {}) };
    },

    enviar: async () => ({ estado: 'falhou', motivo: 'so-leitura' }),

    parear() {
      pedido ??= pedirPareamento().finally(() => { pedido = null; });
      return pedido;
    },

    qr() {
      if (fase === 'qr' && matriz) return { fase, ...matriz };
      const final = fase === 'conectado' ? sessao?.final() : null;
      return { fase, ...(final ? { final } : {}) };
    },

    async desconectar() {
      cancelar();
      const velho = sock;
      const conectado = fase === 'conectado';
      sock = null;
      largar(); // antes do logout: o fechamento que ele provoca não é queda nem gera aviso
      fila.length = 0;
      let noCelular = false;
      if (velho) {
        if (conectado) {
          try {
            await comPrazo(velho.logout(), tempos.logoutMs ?? LOGOUT_MS);
            noCelular = true;
          } catch (err) { anotar('logout-falhou', err); }
        }
        try { await comPrazo(destruir(velho), tempos.pararMs ?? PARADA_MS); } catch (err) { anotar('parada-falhou', err); }
      }
      const ok = apagar();
      situacao.limpar();
      fase = 'sem-pareamento';
      return { ok, noCelular };
    },

    /** No "apagar tudo": o que está na fila e os segredos das mensagens saem; o pareamento fica. */
    async esquecer() {
      fila.length = 0;
      try {
        if (sessao) return sessao.esquecerMensagens();
        if (!sessoes.existeSessao(pasta)) return undefined;
        await carregarLib();
        const chave = await chaveiro.abrir();
        if (sessao) return sessao.esquecerMensagens();
        if (!sessoes.existeSessao(pasta)) return undefined;
        const s = sessoes.abrirSessao({ pasta, chave, lib });
        try { s.esquecerMensagens(); } finally { s.fechar(); }
      } catch (err) { anotar('esquecer-falhou', err); }
      return undefined;
    },

    avisoPendente: () => situacao.avisoPendente(),
    avisoEntregue: () => situacao.avisoEntregue(),
  });
}
