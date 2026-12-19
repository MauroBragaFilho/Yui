// O SINAL DE VIDA: de poucos em poucos minutos a Yui chama um endereço de um serviço externo que manda e-mail quando a chamada PARA de chegar. Todo aviso dela sai pela DM do Discord;
// com o PC desligado, sem internet ou com o Discord fora, ninguém avisava.
//
// Mora no supervisor, que já sabe a saúde dos dois processos. Só bate com TUDO de pé (cérebro e bot prontos, respondendo, com o Discord e o canal entre eles): o silêncio é o aviso.
// Nasce desligado: sem YUI_SINAL_DE_VIDA_URL no .env nada sai da máquina. A chamada é um GET vazio, sem dado nenhum da Yui ou do dono. O endereço é um segredo (quem o tem consegue bater no
// lugar dela): nunca vai para o log nem para o estado.

export const MINUTOS_PADRAO = 5;
export const PRAZO_DA_BATIDA_MS = 10_000;
/** A última resposta de saúde mais velha que isto não vale como "de pé" (o supervisor pergunta a cada 15 s). */
export const SAUDE_VALE_MS = 2 * 60_000;

/**
 * @returns {{ ligado: boolean, motivo: null | 'sem-endereco' | 'endereco-invalido', url: string | null, cadaMs: number }}
 * Só https, sem usuário e senha no endereço. YUI_SINAL_DE_VIDA_MIN: de 1 a 60 minutos (padrão 5).
 */
export function configDoSinal(env = process.env) {
  const n = Number(String(env?.YUI_SINAL_DE_VIDA_MIN ?? '').trim() || MINUTOS_PADRAO);
  const cadaMs = (Number.isFinite(n) && n >= 1 && n <= 60 ? Math.round(n) : MINUTOS_PADRAO) * 60_000;
  const bruto = String(env?.YUI_SINAL_DE_VIDA_URL ?? '').trim();
  if (!bruto) return { ligado: false, motivo: 'sem-endereco', url: null, cadaMs };
  try {
    const u = new URL(bruto);
    if (u.protocol === 'https:' && !u.username && !u.password) return { ligado: true, motivo: null, url: u.href, cadaMs };
  } catch { /* inválido */ }
  return { ligado: false, motivo: 'endereco-invalido', url: null, cadaMs };
}

/** Está tudo de pé? `estado` é o retrato do supervisor (supervisor.estado()). @returns {{ ok: boolean, motivo: string | null }} motivo = palavra fixa */
export function tudoDePe(estado, agora = Date.now()) {
  if (estado?.estado !== 'rodando') return { ok: false, motivo: 'supervisor-parado' };
  for (const papel of ['cerebro', 'bot']) {
    const p = estado.processos?.[papel];
    if (p?.estado !== 'pronto') return { ok: false, motivo: `${papel}-fora` };
    const em = Date.parse(p.ultimaSaude?.em ?? '');
    if (!Number.isFinite(em) || agora - em > SAUDE_VALE_MS) return { ok: false, motivo: `${papel}-sem-resposta` };
  }
  const bot = estado.processos.bot.ultimaSaude;
  if (bot.discord === false) return { ok: false, motivo: 'discord-fora' };
  if (bot.canal === false) return { ok: false, motivo: 'canal-fora' };
  return { ok: true, motivo: null };
}

/**
 * @param {{ config: ReturnType<typeof configDoSinal>, estado: () => object, log?: (nivel: string, msg: string) => void, buscar?: typeof fetch, agora?: () => number,
 *   relogio?: { setInterval: Function, clearInterval: Function } }} o
 */
export function criarSinalDeVida({ config, estado, log = () => {}, buscar = (...a) => globalThis.fetch(...a), agora = () => Date.now(), relogio = globalThis }) {
  let timer = null;
  let batendo = false;
  let situacao = null; // a última situação escrita no log: só as mudanças aparecem
  const mudou = (nova, nivel, msg) => { if (situacao !== nova) { situacao = nova; log(nivel, msg); } };

  /** Uma batida agora. Nunca lança. @returns {Promise<'enviado' | 'calado' | 'falhou' | 'ocupado' | 'desligado'>} */
  async function bater() {
    if (!config.ligado) return 'desligado';
    if (batendo) return 'ocupado';
    batendo = true;
    try {
      const pe = tudoDePe(estado(), agora());
      if (!pe.ok) { mudou(pe.motivo, 'aviso', `Sinal de vida: calado (${pe.motivo}).`); return 'calado'; }
      const r = await buscar(config.url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(PRAZO_DA_BATIDA_MS) });
      try { await r.body?.cancel?.(); } catch { /* a resposta não interessa */ }
      if (!r.ok) { mudou(`http-${r.status}`, 'aviso', `Sinal de vida: o serviço respondeu ${r.status}.`); return 'falhou'; }
      mudou('enviado', 'info', 'Sinal de vida: chegando ao serviço.');
      return 'enviado';
    } catch (err) {
      mudou('sem-rede', 'aviso', `Sinal de vida: não saiu (${String(err?.name ?? 'erro').slice(0, 30)}).`); // nunca a mensagem: ela pode citar o endereço
      return 'falhou';
    } finally { batendo = false; }
  }

  return {
    bater,
    iniciar() {
      if (config.motivo === 'endereco-invalido') log('aviso', 'Sinal de vida desligado: YUI_SINAL_DE_VIDA_URL precisa ser um endereço https, sem usuário e senha.');
      if (!config.ligado || timer) return false;
      log('info', `Sinal de vida ligado: uma batida a cada ${config.cadaMs / 60_000} min, só com tudo de pé.`);
      timer = relogio.setInterval(() => { void bater(); }, config.cadaMs);
      timer?.unref?.();
      return true;
    },
    parar() { if (timer) relogio.clearInterval(timer); timer = null; },
  };
}
