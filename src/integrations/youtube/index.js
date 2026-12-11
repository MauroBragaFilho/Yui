// A PORTA DE ENTRADA do canal do YouTube do dono (YUI_CANAL_YOUTUBE=ativo; padrão desligado). SOMENTE LEITURA, SÓ O DONO, SÓ EM CONVERSA PRIVADA (DM e app).
// Com a chave desligada nada aqui é lido, guardado nem chamado: devolve null e a conversa segue como sempre.
import { ROLES, MEMORY_SCOPES } from '../../core/permissions.js';
import { fusoDoDono } from '../../core/fuso.js';
import { pareceChamadaDeFerramenta, RESPOSTA_SEGURA } from '../google/dados.js';
import { canalLigado, criarCanal, horasDaLeitura } from './canal.js';
import { classificarPedidoDoCanal, classificarContinuacaoDoCanal } from './pedido.js';
import { vistaDoCanal } from './painel.js';
import { fraseDaFalha, textoDoResumo, textoDosMelhores, textoDosUltimos, textoDosComentarios, linhasDaManha, promptDoCanal } from './texto.js';

export { canalLigado, classificarPedidoDoCanal };

const POR_CODIGO = { resumo: textoDoResumo, melhores: textoDosMelhores, ultimos: textoDosUltimos, comentarios: textoDosComentarios };

/** @param {{ env?: object, canal?: object, agora?: () => number }} [deps] */
export function criarPortaDoCanal(deps = {}) {
  const env = deps.env ?? process.env;
  const agora = deps.agora ?? Date.now;
  const canal = deps.canal ?? criarCanal({ ...deps, env, agora });
  const ultimas = new Map(); // a última consulta de cada conversa, só para "e os comentários?"

  /** O pedido sobre o canal (ou null), só do dono e só em conversa privada. */
  function pedidoDe(ctx, call, texto) {
    if (!canalLigado(env) || !ctx || ctx.role !== ROLES.OWNER || ctx.memoryScope !== MEMORY_SCOPES.PERSONAL) return null;
    if (call.voice || call.voiceItem || call.voiceInteraction || call.thirdParty || call.chatter) return null;
    const chave = `${ctx.userId ?? ''}|${ctx.channelId ?? ''}`;
    const pedido = classificarPedidoDoCanal(texto) ?? classificarContinuacaoDoCanal(texto, ultimas.get(chave), agora());
    ultimas.delete(chave); // mudou de assunto: a continuação seguinte já não vale
    if (!pedido) return null;
    ultimas.set(chave, { tipo: pedido.tipo, em: agora() });
    if (ultimas.size > 20) ultimas.delete(ultimas.keys().next().value);
    return pedido;
  }

  const RODAPE_DO_APP = 'As sugestões de resposta eu escrevo na sua DM do Discord. Quem publica é você.';
  const contexto = (dados) => ({ doDia: canal.doDia(dados), daSemana: canal.daSemana(dados), fuso: fusoDoDono(env) });
  const porCodigo = (tipo, dados, extra = {}) => POR_CODIGO[tipo]?.(dados, { ...contexto(dados), ...extra }) ?? null;

  /** A pré-rota da conversa. null | { resposta } | { prompt, opcoes, revisar, tipo } (o mesmo formato da pré-rota do Google). */
  async function rotear({ ctx, call = {}, texto, prompt }) {
    const pedido = pedidoDe(ctx, call, texto);
    if (!pedido) return null;
    // daqui em diante o pedido É sobre o canal: um defeito vira a frase da falha, nunca a IA respondendo sem os números
    try { return await responder(pedido, prompt); } catch { return { resposta: fraseDaFalha() }; }
  }

  async function responder(pedido, prompt) {
    const r = await canal.coletar();
    if (!r.ok) return { resposta: fraseDaFalha(r.motivo) };
    const pronto = porCodigo(pedido.tipo, r.dados, { formato: pedido.formato ?? null });
    if (pronto !== null) return { resposta: pronto };
    const comDados = promptDoCanal(pedido.tipo, r.dados, { pedido: prompt, ...contexto(r.dados) });
    if (comDados === null) return { resposta: porCodigo('comentarios', r.dados) };
    return {
      tipo: pedido.tipo, prompt: comDados,
      // texto de terceiros no prompt: sem ferramentas, sem busca e nunca provedor anônimo (como na pré-rota do Google)
      opcoes: { noTools: true, attachment: true, allowSearch: false, main: false },
      revisar: (resposta) => (pareceChamadaDeFerramenta(resposta) ? RESPOSTA_SEGURA : resposta),
    };
  }

  /** O mesmo no app, onde a resposta é sempre do código: a análise vira os números e as sugestões viram a lista. */
  async function rotearNoApp({ ctx, texto }) {
    const pedido = pedidoDe(ctx, {}, texto);
    if (!pedido) return null;
    try {
      const r = await canal.coletar();
      if (!r.ok) return fraseDaFalha(r.motivo);
      if (pedido.tipo === 'analise') return `${porCodigo('resumo', r.dados)}\nA análise eu faço na sua DM do Discord.`;
      return porCodigo(pedido.tipo === 'sugerir' ? 'comentarios' : pedido.tipo, r.dados, { formato: pedido.formato ?? null, rodape: RODAPE_DO_APP });
    } catch { return fraseDaFalha(); }
  }

  async function linhasDoRelatorio() {
    if (!canalLigado(env)) return null;
    const r = await canal.coletar();
    return r.ok ? linhasDaManha(r.dados, contexto(r.dados)) : null;
  }

  /** A tela do Yui Desktop (GET /v1/admin/canal): { ligado, situacao, frase?, dados? }. Desligada, nada é lido. */
  async function dadosDaTela() {
    if (!canalLigado(env)) return { ligado: false, situacao: 'desligado', frase: 'A leitura do seu canal do YouTube está desligada na Yui.' };
    const r = await canal.coletar();
    if (!r.ok) return { ligado: true, situacao: r.motivo, frase: fraseDaFalha(r.motivo) };
    return { ligado: true, situacao: 'ok', dados: vistaDoCanal(r.dados, { doDia: canal.doDia(r.dados), daSemana: canal.daSemana(r.dados), fotos: canal.fotos() }) };
  }

  return { rotear, rotearNoApp, linhasDoRelatorio, dadosDaTela, coletar: () => canal.coletar() };
}

const portas = new WeakMap();
/** A porta destas variáveis de ambiente (criada na primeira vez). */
export function portaDoCanal(env = process.env) {
  let p = portas.get(env);
  if (!p) { p = criarPortaDoCanal({ env }); portas.set(env, p); }
  return p;
}

/** A pré-rota do cérebro. Desligada: null NA HORA (sem Promise). Um defeito aqui nunca derruba a conversa. */
export function preRotaDoCanal({ env = process.env, ...p }) {
  return canalLigado(env) ? portaDoCanal(env).rotear(p).catch(() => null) : null;
}

/** As linhas da seção "Seu canal no YouTube" do relatório da manhã, ou null (desligado ou sem dados: o relatório fica igual ao de sempre). */
export async function linhasDoCanalNoRelatorio({ env = process.env } = {}) {
  if (!canalLigado(env)) return null;
  try { return await portaDoCanal(env).linhasDoRelatorio(); } catch { return null; }
}

/** A leitura automática (a "foto" dos números, para medir o crescimento): { cron, timezone, horas, rodar } ou null com a chave desligada. */
export function leituraAutomatica(env = process.env) {
  if (!canalLigado(env)) return null;
  const horas = horasDaLeitura(env);
  return { cron: `0 ${horas.join(',')} * * *`, timezone: fusoDoDono(env), horas, rodar: () => portaDoCanal(env).coletar() };
}
