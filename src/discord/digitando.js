// O "Yui está digitando..." nativo do Discord no lugar da mensagem provisória "Processando...".
//
// channel.sendTyping() vale ~10 s: repete a cada `intervaloMs` (8 s) enquanto o pedido roda. Para sozinho no teto (`tetoMs`, 60 s)
// se ninguém chamar renovar() (um pedido travado não deixa a Yui "digitando" para sempre); renovar() recomeça a contagem do teto.
// Nunca lança: erro síncrono ou rejeição do sendTyping é engolido; canal sem sendTyping não faz nada. Timers com unref.
// Módulo puro: o relógio (setInterval/clearInterval/now) é injetável para teste.

/**
 * @param {{ sendTyping?: () => any } | null} canal
 * @param {{ intervaloMs?: number, tetoMs?: number, setInterval?: Function, clearInterval?: Function, now?: () => number }} [o]
 * @returns {{ parar: () => void, renovar: () => void, readonly ativo: boolean }}
 */
export function comecarADigitar(canal, {
  intervaloMs = 8000,
  tetoMs = 60_000,
  setInterval: setIntervalFn = globalThis.setInterval,
  clearInterval: clearIntervalFn = globalThis.clearInterval,
  now = Date.now,
} = {}) {
  let timer = null;
  let parado = false; // parar() é definitivo
  let desde = now(); // início da contagem do teto

  const digitar = () => {
    try {
      const r = canal?.sendTyping?.();
      if (r && typeof r.then === 'function') r.then(undefined, () => { /* engolido */ });
    } catch (_) { /* engolido */ }
  };
  const limpar = () => {
    if (timer !== null) { try { clearIntervalFn(timer); } catch (_) { /* */ } timer = null; }
  };
  const ligar = () => {
    if (timer !== null || parado || typeof canal?.sendTyping !== 'function') return;
    digitar();
    try {
      timer = setIntervalFn(() => {
        if (now() - desde >= tetoMs) { limpar(); return; }
        digitar();
      }, intervaloMs);
      timer?.unref?.();
    } catch (_) { timer = null; }
  };

  ligar();
  return {
    parar() { parado = true; limpar(); },
    renovar() {
      if (parado) return;
      desde = now();
      if (timer === null) ligar(); // tinha parado pelo teto: religa
    },
    get ativo() { return timer !== null && !parado; },
  };
}
