// MEDIÇÃO DO LEITOR EM FLUXO (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §4.6, passo E3.0). SÓ NÚMEROS, em memória: nada de texto de chat, nome, ID de autor nem de vídeo.
//
// Para cada conexão do fluxo (liveChatMessages.streamList): duração (aberta até fechada), código de fim (OK ou nome do status gRPC), quantas respostas com dados e quantas mensagens.
// Para cada mensagem NOVA entregue: o atraso entre `snippet.publishedAt` e o recebimento. O resumo traz mínimo, mediana, p95 e máximo da duração, as falhas por código e o atraso
// mediano e p95. Serve para decidir o ritmo dos amigos (E3.4/E3.6) e para o "como está" e o resumo final da live do dono. Não muda nada do que o leitor faz.
export const AMOSTRAS_MAX = 2000;
const CODIGO_VALIDO = /^[A-Z_]{2,30}$/;
const ATRASO_MAX_MS = 3_600_000; // atraso acima de 1 h é relógio errado ou mensagem velha: não entra na conta

const arredondar = (n) => (Number.isFinite(n) ? Math.round(n) : null);
function percentil(ordenado, p) {
  if (!ordenado.length) return null;
  const i = Math.min(ordenado.length - 1, Math.max(0, Math.ceil(p * ordenado.length) - 1));
  return ordenado[i];
}
function estatistica(valores) {
  if (!valores.length) return { n: 0, min: null, mediana: null, p95: null, max: null };
  const o = [...valores].sort((a, b) => a - b);
  return { n: o.length, min: arredondar(o[0]), mediana: arredondar(percentil(o, 0.5)), p95: arredondar(percentil(o, 0.95)), max: arredondar(o.at(-1)) };
}
const guardar = (lista, v) => { lista.push(v); if (lista.length > AMOSTRAS_MAX) lista.shift(); };

/** O código de fim vai para uma lista fechada de nomes (OK ou status gRPC em maiúsculas); qualquer outra coisa vira OUTRO. */
export const codigoSeguro = (c) => (typeof c === 'string' && CODIGO_VALIDO.test(c) ? c : 'OUTRO');

/** @param {{ agora?: () => number }} [o] */
export function criarMetricasDoFluxo({ agora = Date.now } = {}) {
  let aberta = null; // { em, respostas, mensagens }
  let abertas = 0;
  let fechadas = 0;
  let respostasComDados = 0;
  let mensagens = 0;
  const duracoes = [];
  const atrasos = [];
  const falhas = {};
  const fins = {};

  return {
    /** Uma conexão foi aberta (5 unidades na cota do YouTube). */
    abrir() {
      aberta = { em: agora(), respostas: 0, mensagens: 0 };
      abertas += 1;
    },
    /** Chegou uma resposta com dados. `atrasosMs`: um por mensagem nova (publishedAt até agora). */
    dados({ mensagens: n = 0, atrasosMs = [] } = {}) {
      respostasComDados += 1;
      mensagens += Math.max(0, Number(n) || 0);
      if (aberta) { aberta.respostas += 1; aberta.mensagens += Math.max(0, Number(n) || 0); }
      for (const a of atrasosMs) if (Number.isFinite(a) && a >= 0 && a <= ATRASO_MAX_MS) guardar(atrasos, a);
    },
    /** A conexão terminou, com o código de fim (OK, status gRPC ou FECHADO quando quem fechou foi a Yui). */
    fechar(codigo) {
      if (!aberta) return;
      const c = codigoSeguro(codigo);
      guardar(duracoes, Math.max(0, agora() - aberta.em));
      fechadas += 1;
      fins[c] = (fins[c] ?? 0) + 1;
      if (c !== 'OK' && c !== 'FECHADO') falhas[c] = (falhas[c] ?? 0) + 1;
      aberta = null;
    },
    /** Só números. `reconexoes` = conexões abertas depois da primeira. */
    resumo() {
      return {
        conexoes: abertas,
        concluidas: fechadas,
        reconexoes: Math.max(0, abertas - 1),
        respostasComDados,
        mensagens,
        duracaoMs: estatistica(duracoes),
        atrasoMs: estatistica(atrasos),
        fins: { ...fins },
        falhas: { ...falhas },
      };
    },
  };
}

/** O atraso (ms) entre `snippet.publishedAt` e agora, ou null se a data não vier ou não fizer sentido. */
export function atrasoDaMensagem(item, agoraMs) {
  const t = Date.parse(item?.snippet?.publishedAt ?? '');
  return Number.isFinite(t) ? agoraMs - t : null;
}

/**
 * A MARCA DE MODERADORA NA LIVE DO DONO (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13): responde à pergunta aberta "a marca de moderadora aparece antes de a Yui escrever no chat?". SÓ NÚMEROS, em memória.
 * Conta as mensagens da PRÓPRIA conta da Yui que o leitor vê, separadas em ANTES e DEPOIS da primeira fala dela (o instante é tomado logo antes do envio), e quantas vieram com a marca de moderadora
 * (`authorDetails.isChatModerator`) ou de dona do chat (`isChatOwner`). O ID da conta fica só nesta memória e NUNCA sai no resumo; nada do texto, do nome nem do ID de outra pessoa é lido. NÃO muda nada do que a live faz.
 * A divisão usa `snippet.publishedAt` contra o relógio local, com folga de 5 s (o relógio do YouTube e o daqui não são o mesmo): a mensagem da própria Yui publicada até 5 s antes do envio já conta como "depois".
 */
export const FOLGA_DA_FALA_MS = 5000;
const MENSAGENS_VISTAS_MAX = 2000;

/** @param {{ agora?: () => number }} [o] */
export function criarMedicaoDaMarca({ agora = Date.now } = {}) {
  let conta = null; // o ID do canal da própria Yui: só em memória
  let primeiraFalaEm = null;
  const grupo = () => ({ n: 0, moderadora: 0, dona: 0, semMarca: 0 });
  const antes = grupo();
  const depois = grupo();
  const vistas = new Set(); // IDs das mensagens próprias já contadas (o mesmo item não conta duas vezes)
  const copia = (g) => ({ n: g.n, moderadora: g.moderadora, dona: g.dona, semMarca: g.semMarca });
  // true: veio com a marca; false: havia mensagem própria e nenhuma tinha marca; null: não havia mensagem própria para olhar (não dá para saber)
  const marcou = (g) => (g.n === 0 ? null : g.moderadora + g.dona > 0);
  return {
    definirConta(id) { conta = typeof id === 'string' && id ? id : null; },
    /** A Yui vai escrever no chat: a primeira vez marca o instante (logo antes do envio). */
    vaiFalar() { if (primeiraFalaEm === null) primeiraFalaEm = agora(); },
    /** Olha o lote que o leitor entregou: só as mensagens da própria conta, só as marcas. Nunca lança. */
    mensagens(itens) {
      if (!conta || !Array.isArray(itens)) return;
      for (const it of itens) {
        const autor = it?.authorDetails;
        if (!(autor?.channelId === conta || it?.snippet?.authorChannelId === conta)) continue;
        const id = typeof it?.id === 'string' ? it.id : null;
        if (id) { if (vistas.has(id)) continue; if (vistas.size >= MENSAGENS_VISTAS_MAX) vistas.clear(); vistas.add(id); }
        const t = Date.parse(it?.snippet?.publishedAt ?? '');
        const g = primeiraFalaEm === null ? antes : (Number.isFinite(t) && t < primeiraFalaEm - FOLGA_DA_FALA_MS ? antes : depois);
        g.n += 1;
        if (autor?.isChatModerator === true) g.moderadora += 1;
        if (autor?.isChatOwner === true) g.dona += 1;
        if (autor?.isChatModerator !== true && autor?.isChatOwner !== true) g.semMarca += 1;
      }
    },
    /** Só números (e três sim/não/null). */
    resumo() {
      return { falou: primeiraFalaEm !== null, antes: copia(antes), depois: copia(depois), marcaAntesDaFala: marcou(antes), marcaDepoisDaFala: marcou(depois) };
    },
  };
}

/**
 * O retrato da medição da live inteira: tempo, unidades por hora, memória antes e depois. Todos os campos são números (ou null quando não dá para saber).
 * @param {{ desdeMs: number, agoraMs: number, usadoAntes: number|null, usadoAgora: number|null, rssAntes: number|null, rssAgora: number|null, fluxo: object|null, moderacao?: object|null }} p
 */
export function resumoDaLive({ desdeMs, agoraMs, usadoAntes, usadoAgora, rssAntes, rssAgora, fluxo, moderacao }) {
  const duracaoS = Math.max(0, Math.round((agoraMs - desdeMs) / 1000));
  const unidades = Number.isFinite(usadoAntes) && Number.isFinite(usadoAgora) && usadoAgora >= usadoAntes ? usadoAgora - usadoAntes : null; // o dia virou: não dá para saber
  const horas = duracaoS / 3600;
  const mb = (b) => (Number.isFinite(b) ? Math.round(b / 1_048_576) : null);
  return {
    duracaoS,
    unidades,
    unidadesPorHora: unidades !== null && horas >= 0.01 ? Math.round(unidades / horas) : null,
    rssAntesMb: mb(rssAntes),
    rssAgoraMb: mb(rssAgora),
    fluxo,
    ...(moderacao ? { moderacao } : {}),
  };
}

/** Uma linha só com números (log e "como está"): sem nada do chat. */
export function textoDoResumo(r) {
  if (!r) return '';
  const f = r.fluxo;
  const partes = [];
  if (f) {
    partes.push(`conexões do fluxo: ${f.conexoes} (reconexões: ${f.reconexoes})`);
    if (f.duracaoMs.n) partes.push(`duração de cada conexão: mediana ${f.duracaoMs.mediana} ms, p95 ${f.duracaoMs.p95} ms, máx ${f.duracaoMs.max} ms`);
    if (f.atrasoMs.n) partes.push(`atraso da mensagem: mediana ${f.atrasoMs.mediana} ms, p95 ${f.atrasoMs.p95} ms`);
    const cods = Object.entries(f.falhas);
    if (cods.length) partes.push(`falhas: ${cods.map(([c, n]) => `${c}=${n}`).join(', ')}`);
  }
  if (r.unidadesPorHora !== null) partes.push(`cerca de ${r.unidadesPorHora} unidades/h contadas por mim`);
  if (r.rssAntesMb !== null && r.rssAgoraMb !== null) partes.push(`memória: ${r.rssAntesMb} MB na entrada, ${r.rssAgoraMb} MB agora`);
  const mo = r.moderacao;
  if (mo) {
    const g = (x) => `${x.n} mensagem(ns) da minha conta, ${x.moderadora} com a marca de moderadora e ${x.dona} com a de dona`;
    partes.push(`marca de moderadora: antes da minha primeira fala ${g(mo.antes)}; ${mo.falou ? `depois dela ${g(mo.depois)}` : 'ainda não falei'}${mo.falou && mo.marcaAntesDaFala === null ? ' (sem mensagem minha antes da fala: não dá para saber se a marca aparece antes)' : ''}`);
  }
  return partes.join('; ');
}
