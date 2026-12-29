/**
 * A conexão de verdade. É o único arquivo que carrega a biblioteca do WhatsApp, e só com sessão salva ou pedido do dono. Nada daqui
 * marca como lida, muda presença ou consulta alguém. Só envia com `podeEnviar`, um texto por vez, e nunca repete. Erro e estado
 * levam apenas códigos fixos: a mensagem da biblioteca pode citar número ou conversa.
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
const ENVIO_MS = 15_000; // o cérebro desiste em 20 s
const ENTREGA_MS = 6_000;
const ENVIADAS = 50;
const AUDIO_MS = 60_000;
const ACEITE = 'CB:ack,class:message'; // o "servidor aceitou" de uma mensagem comum não vira evento em `ev`
// o grupo antigo tem hífen no endereço
const DESTINO_RE = /^(\d+@(s\.whatsapp\.net|lid)|\d+(-\d+)?@g\.us)$/;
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
  sessoes = sessaoReal, traducao = traducaoReal, podeEnviar = false, audio = null,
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
  const enviadas = new Map(); // id -> conteúdo: o aparelho da outra pessoa pode pedir de novo
  let filaDeEnvio = Promise.resolve();
  let interromper = null; // encerra o envio que está esperando confirmação

  const anotar = (codigo, err) => registro.anotar(codigo, { erro: err });

  // nenhum destes relógios segura o programa na saída
  const depois = (ms, fn) => {
    const t = setTimeout(fn, ms);
    t.unref();
    return t;
  };

  function entregar() {
    const lote = fila.splice(0, LOTE);
    try { aoEvento?.(lote); } catch (err) { anotar('evento-falhou', err); }
    if (!audio) return;
    // só depois de a mensagem estar na guarda: a fila dos áudios pergunta por ela antes de baixar
    for (const ev of lote) {
      const fonte = tradutor?.fonteDoAudio(ev);
      if (fonte) audio.pedir(ev, fonte);
    }
  }

  /** Os bytes de uma mensagem de voz, direto do servidor do WhatsApp. É só um download: ninguém fica sabendo, e ela não vira "ouvida". */
  async function baixarAudio(fonte, sinal) {
    const pedacos = [];
    let total = 0;
    try {
      const corrente = await lib.downloadContentFromMessage(fonte, 'audio', { options: { signal: AbortSignal.any([sinal, AbortSignal.timeout(tempos.audioMs ?? AUDIO_MS)]) } });
      for await (const p of corrente) {
        total += p.length;
        if (total > traducaoReal.MAX_BYTES_DO_AUDIO) throw Object.assign(new Error('AUDIO_GRANDE'), { code: 'AUDIO_GRANDE' });
        pedacos.push(p);
      }
    } catch (err) {
      const status = err?.output?.statusCode; // 400 é da biblioteca: endereço ou conteúdo que não confere
      const code = err?.code === 'AUDIO_GRANDE' ? err.code : [400, 403, 404, 410].includes(status) ? 'AUDIO_SUMIU' : 'AUDIO_FALHOU';
      throw Object.assign(new Error(code), { code }); // o erro da biblioteca cita o endereço do arquivo
    }
    return Buffer.concat(pedacos);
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
    tradutor ??= traducao.criarTradutor({ lib, agora, comAudio: Boolean(audio), meu: () => (sessao?.creds.me?.id ? { id: sessao.creds.me.id, lid: sessao.creds.me.lid } : null) });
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
    interromper?.();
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
        getMessage: async (key) => enviadas.get(key?.id),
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

  const falhou = (motivo) => ({ estado: 'falhou', motivo });

  /**
   * Depois de a biblioteca ser chamada, a mensagem pode ter saído: sem resposta clara é "incerto". A chamada resolve quando o texto é
   * escrito no socket, sem esperar o servidor: quem confirma são os avisos abaixo, que podem chegar antes de ela resolver.
   */
  function enviarUm(destino, texto, fim, total) {
    if (fase !== 'conectado' || !sock) return falhou('sem-conexao');
    const resta = fim - performance.now();
    if (resta < total / 3) return falhou('ocupado'); // esperou demais na fila: sem tempo de confirmar, nem sai
    const atual = sock;
    return new Promise((resolver) => {
      let id = null;
      let aceito = false;
      let acabou = false;
      let prazo = null;
      let entrega = null;

      const fechar = (r) => {
        if (acabou) return;
        acabou = true;
        clearTimeout(prazo);
        clearTimeout(entrega);
        interromper = null;
        try {
          atual.ws.off(ACEITE, noAceite);
          atual.ev.off('messages.update', noUpdate);
          atual.ev.off('messages.upsert', noUpsert);
        } catch (err) { anotar('envio-falhou', err); }
        if (r.estado === 'falhou') {
          enviadas.delete(id);
          // a biblioteca devolve o eco ao escrever, antes da recusa: sem isto ela ficaria na guarda como enviada
          if (id) emitir([{ tipo: 'apagada', conversa: destino, id, por: 'eu' }]);
        }
        resolver(r);
      };
      const semMais = () => fechar({ estado: aceito ? 'enviado' : 'incerto' });
      const aceitou = () => {
        if (acabou || aceito) return;
        aceito = true;
        if (destino.endsWith('@g.us')) fechar({ estado: 'enviado' });
        else entrega = setTimeout(semMais, tempos.entregaMs ?? ENTREGA_MS);
      };
      // depois do aceite, a recusa é a de um reenvio pedido por outro aparelho da pessoa: a primeira já foi
      const recusou = () => { if (!aceito) fechar(falhou('recusado')); };
      const noStatus = (status) => {
        if (status === 0) recusou();
        else if (status >= 3) fechar({ estado: 'entregue' });
        else if (status === 2) aceitou();
      };
      // só o id: o `from` pode vir com o outro endereço da pessoa
      function noAceite(no) {
        if (no?.attrs?.id !== id) return;
        if (no.attrs.error) recusou();
        else aceitou();
      }
      // `fromMe: false` é o recibo de outro aparelho do próprio dono: não quer dizer que chegou à outra pessoa
      function noUpdate(lista) {
        for (const u of lista ?? []) if (u?.key?.id === id && u.key.fromMe !== false) noStatus(u.update?.status);
      }
      // com o eco ainda segurado, a biblioteca junta o recibo nele e não emite a atualização
      function noUpsert(dado) {
        for (const m of dado?.messages ?? []) if (m?.key?.id === id && m.status >= 3) noStatus(m.status);
      }

      let opcoes;
      try {
        id = lib.generateMessageIDV2(sessao.creds.me.id);
        const segundos = tradutor.duracao(destino);
        opcoes = { messageId: id, ...(segundos ? { ephemeralExpiration: segundos } : {}) };
        atual.ws.on(ACEITE, noAceite);
        atual.ev.on('messages.update', noUpdate);
        atual.ev.on('messages.upsert', noUpsert);
      } catch (err) { // nada foi chamado ainda: com certeza não saiu
        anotar('envio-falhou', err);
        fechar(falhou('erro'));
        return;
      }
      enviadas.delete(id);
      enviadas.set(id, { extendedTextMessage: { text: texto } });
      if (enviadas.size > ENVIADAS) enviadas.delete(enviadas.keys().next().value);
      prazo = setTimeout(semMais, resta);
      interromper = semMais;
      // `linkPreview: null`: sem ele a biblioteca abre o link que estiver no texto
      new Promise((r) => { r(sock.sendMessage(destino, { text: texto, linkPreview: null }, opcoes)); }).then(
        (m) => { if (m?.message && enviadas.has(id)) enviadas.set(id, m.message); },
        (err) => { anotar('envio-falhou', err); semMais(); },
      );
    });
  }

  return Object.freeze({
    async iniciar(ouvintes) {
      ({ aoEvento, aoAviso } = ouvintes);
      audio?.ligar({ falta: ouvintes.faltaTexto ?? (() => false), baixar: baixarAudio, pronto: (ev) => emitir([ev]) });
      if (emCurso()) return;
      cancelar();
      if (!sessoes.existeSessao(pasta)) { fase = 'sem-pareamento'; return; }
      const parada = situacao.parada();
      if (parada) { fase = parada.codigo; return; }
      conectar().catch((err) => anotar('conectar-falhou', err)); // resolve logo: a rede não segura o programa
    },

    async parar() {
      cancelar();
      interromper?.();
      audio?.pausar();
      enviadas.clear();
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

    async enviar({ destino, texto } = {}) {
      if (!podeEnviar) return falhou('so-leitura');
      if (fase !== 'conectado') return falhou('sem-conexao');
      if (typeof destino !== 'string' || !DESTINO_RE.test(destino)) return falhou('recusado');
      const total = tempos.envioMs ?? ENVIO_MS;
      const fim = performance.now() + total; // a espera na fila conta no prazo
      const r = filaDeEnvio.then(() => enviarUm(destino, texto, fim, total));
      filaDeEnvio = r.catch((err) => anotar('envio-falhou', err));
      return r;
    },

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
      audio?.esquecer();
      enviadas.clear();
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
      audio?.esquecer();
      enviadas.clear();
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
