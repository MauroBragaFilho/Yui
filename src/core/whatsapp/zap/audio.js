/**
 * A fila dos áudios (YUI_WHATSAPP_AUDIO=local): um por vez, o mais novo primeiro. O que dá para baixar cada um (com a chave dele) só existe
 * aqui, na memória: não vai a disco, log nem canal, e um reinício o esquece. Antes de baixar, pergunta à guarda se a mensagem ainda está lá:
 * apagada, vencida ou já transcrita não gasta nada. O texto volta como um evento e é cifrado junto da mensagem.
 */
const MAX_NA_FILA = 200;
const MAX_FALHAS = 5; // com a espera crescendo (1, 4, 9 e 16 minutos), aguenta meia hora sem internet
const FALHA_MS = 60_000;
const OCUPADA_MS = 2 * 60_000;
const FOLGA_MS = 2_500; // logo depois de um áudio a placa ainda conta o uso dele, e pareceria ocupada por outro programa
const DEFINITIVOS = new Set(['sem-fala', 'formato', 'sumiu', 'grande']);

/**
 * @param {{ transcritor: object, registro: object, agora?: () => number, tempos?: object, max?: number }} deps
 * `ligar(ganchos)`: `falta({ conversa, id })` diz se a guarda ainda espera este texto; `baixar(fonte, sinal)` devolve os bytes, e o erro dele
 * tem `code` 'AUDIO_SUMIU' ou 'AUDIO_GRANDE' quando não adianta repetir; `pronto(evento)` entrega a transcrição.
 */
export function criarFilaDeAudio({ transcritor, registro, agora = Date.now, tempos = {}, max = MAX_NA_FILA }) {
  const falhaMs = tempos.falhaMs ?? FALHA_MS;
  const ocupadaMs = tempos.ocupadaMs ?? OCUPADA_MS;
  const folgaMs = tempos.folgaMs ?? FOLGA_MS;
  let itens = [];
  let ganchos = null;
  let atual = null; // { item, controle } do que está em curso
  let relogio = null;
  let esperandoPlaca = false;
  let folgaAte = 0;

  function largar() {
    clearTimeout(relogio);
    relogio = null;
    const a = atual;
    atual = null;
    a?.controle.abort();
  }

  const tirar = (item) => { itens = itens.filter((x) => x !== item); };

  function marcar(ms) {
    clearTimeout(relogio);
    relogio = setTimeout(seguir, ms);
    relogio.unref();
  }

  /** Baixa e transcreve. Devolve { texto, cortado, segundos } ou { motivo }. */
  async function trabalhar(item, sinal) {
    const placa = await transcritor.livre({ sinal });
    if (placa !== 'sim') return { motivo: placa };
    let bytes;
    try {
      bytes = await ganchos.baixar(item.fonte, sinal);
    } catch (err) {
      return { motivo: { AUDIO_SUMIU: 'sumiu', AUDIO_GRANDE: 'grande' }[err?.code] ?? 'rede' };
    }
    if (sinal.aborted) return { motivo: 'cancelado' };
    const r = await transcritor.transcrever(bytes, { sinal });
    return r.ok ? r : { motivo: r.motivo };
  }

  function falhou(item, motivo) {
    if (motivo === 'ocupada' || motivo === 'sem-placa') { // não é culpa do áudio: ele fica, e a fila inteira espera
      if (!esperandoPlaca) registro.anotar(motivo === 'ocupada' ? 'audio-placa-ocupada' : 'audio-sem-placa', { fila: itens.length });
      esperandoPlaca = true;
      return ocupadaMs;
    }
    item.falhas += 1;
    if (DEFINITIVOS.has(motivo) || item.falhas >= MAX_FALHAS) {
      tirar(item);
      registro.anotar(`audio-${motivo}`, { falhas: item.falhas });
    } else item.naoAntes = agora() + falhaMs * item.falhas ** 2;
    return 0;
  }

  async function seguir() {
    if (!ganchos || atual) return;
    clearTimeout(relogio);
    itens = itens.filter((x) => ganchos.falta(x));
    const t = agora();
    const prontos = itens.filter((x) => x.naoAntes <= t);
    if (!prontos.length) esperandoPlaca = false; // ninguém mais espera a placa: o próximo áudio não pode ficar preso nessa espera
    if (!itens.length) return;
    if (t < folgaAte) return void marcar(Math.min(folgaMs, folgaAte - t));
    const item = prontos.sort((a, b) => b.quando - a.quando)[0];
    if (!item) return void marcar(Math.max(50, Math.min(...itens.map((x) => x.naoAntes)) - t));
    const vez = { item, controle: new AbortController() };
    atual = vez;
    const inicio = performance.now();
    let espera = 0;
    let r;
    try { r = await trabalhar(item, vez.controle.signal); } catch { r = { motivo: 'erro' }; }
    if (atual !== vez) return; // parou ou esqueceu no meio
    atual = null;
    folgaAte = agora() + folgaMs;
    if (r.texto) {
      esperandoPlaca = false;
      tirar(item);
      registro.anotar('audio-transcrito', { segundos: r.segundos, ms: Math.round(performance.now() - inicio), fila: itens.length });
      ganchos.pronto({ tipo: 'transcrita', conversa: item.conversa, id: item.id, texto: r.texto, cortado: r.cortado === true });
    } else {
      if (r.motivo !== 'ocupada' && r.motivo !== 'sem-placa') esperandoPlaca = false;
      espera = falhou(item, r.motivo);
    }
    marcar(espera);
  }

  return Object.freeze({
    ligar(novos) {
      ganchos = novos;
      if (!transcritor.pronto()) {
        ganchos = null;
        itens = [];
        registro.anotar('audio-sem-programa');
        return;
      }
      registro.anotar('audio-ligado', { fila: itens.length });
      marcar(0);
    },

    /** `ev` é o evento neutro da mensagem; `fonte`, o que o tradutor separou para baixar. */
    pedir({ conversa, id, quando }, fonte) {
      if (!ganchos || itens.some((x) => x.id === id && x.conversa === conversa)) return;
      itens.push({ conversa, id, quando, fonte, falhas: 0, naoAntes: 0 });
      if (itens.length > max) {
        // sai o mais antigo que não esteja em curso
        const velho = itens.filter((x) => x !== atual?.item).reduce((a, b) => (b.quando < a.quando ? b : a));
        tirar(velho);
        registro.anotar('audio-fila-cheia');
      }
      if (!atual && !esperandoPlaca) marcar(0);
    },

    /** A conexão parou: larga o que está em curso, mas os que esperam continuam para a próxima ligação. */
    pausar() {
      largar();
      ganchos = null;
      esperandoPlaca = false;
    },

    /** Apagar tudo ou desconectar: nada do que foi pedido vale mais. */
    esquecer() {
      largar();
      itens = [];
      esperandoPlaca = false;
    },

    numeros: () => ({ fila: itens.length }),
  });
}
