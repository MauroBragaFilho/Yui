/**
 * Baixa um arquivo para a MEMÓRIA, com prazo e limite de bytes: recusa pelo tamanho declarado e corta no meio se passar dele.
 * Sem seguir redirecionamento: quem chama confere o host antes. Lança 'grande' quando passa do limite e 'download HTTP <status>' (com `status`) quando o servidor recusa.
 * @param {string} url
 * @param {{ maxBytes: number, prazoMs: number, fetch: Function }} o
 * @returns {Promise<Buffer>}
 */
export async function baixarComLimite(url, { maxBytes, prazoMs, fetch }) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(prazoMs) });
  if (!res?.ok) throw Object.assign(new Error(`download HTTP ${res?.status}`), { status: res?.status });
  const declarado = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declarado) && declarado > maxBytes) throw new Error('grande');
  if (res.body && typeof res.body.getReader === 'function') {
    const leitor = res.body.getReader();
    const pedacos = [];
    let total = 0;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) { try { await leitor.cancel(); } catch { /* */ } throw new Error('grande'); }
      pedacos.push(Buffer.from(value));
    }
    return Buffer.concat(pedacos);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('grande');
  return buf;
}
