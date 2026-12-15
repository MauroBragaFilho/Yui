// Dublê do backend "gateway" do AI Manager para os testes do llmHandler (Gateway único, fase 2).
// Os testes antigos simulavam os provedores da cadeia antiga (LM Studio, Hugging Face, Groq, Gemini...) pelo axios.post falso do próprio teste, em
// URLs como config.localLlmUrl. Com a cadeia antiga apagada, o generateResponse fala com o AI Manager (backend "gateway"); este dublê ocupa o lugar
// desse backend e repassa o pedido ao MESMO axios.post falso, tentando as `urls` em ordem (a primeira que responder vence, como o roteador do Gateway).
// A resposta é lida como texto: um fluxo SSE (Readable), um corpo { choices:[{ message }] } (uma chamada de ferramenta nativa vira o JSON que o
// despachante lê, como textFromGatewayToolCall do llmHandler) ou uma string. Se todas as URLs falham, o último erro é relançado como veio (httpError,
// ECONNREFUSED...) e o llmHandler o trata como trata a falha do Gateway de verdade. Nada aqui abre rede.
// Uso: instalarGatewayFalsoViaAxios({ axios, url: config.localLlmUrl | urls: [...], manager })
async function lerCorpo(data) {
  if (typeof data === 'string') return data;
  const escolha = data?.choices?.[0];
  if (escolha) {
    const chamada = escolha.message?.tool_calls?.[0]?.function;
    if (chamada?.name) {
      let args = {};
      try { args = JSON.parse(chamada.arguments); } catch { /* argumentos quebrados */ }
      if (chamada.name === 'generate_reply') return String(args.content ?? args.text ?? args.reply ?? '');
      return JSON.stringify({ thought: 'Action triggered by Gateway MCP', tool: chamada.name, args });
    }
    return escolha.message?.content ?? '';
  }
  if (data && typeof data[Symbol.asyncIterator] === 'function') {
    let bruto = '';
    for await (const pedaco of data) bruto += Buffer.isBuffer(pedaco) ? pedaco.toString('utf8') : String(pedaco);
    let texto = '';
    for (const linha of bruto.split(/\r?\n/)) {
      const m = /^data:\s*(.*)$/.exec(linha);
      if (!m || m[1] === '[DONE]') continue;
      try { texto += JSON.parse(m[1])?.choices?.[0]?.delta?.content ?? ''; } catch { /* linha ilegível */ }
    }
    return texto;
  }
  return '';
}

export function instalarGatewayFalsoViaAxios({ axios, url, urls, manager }) {
  const lista = (urls ?? [url]).filter(Boolean);
  manager.registerBackend({
    name: 'gateway',
    local: false,
    async chat({ prompt, system, history = [] }) {
      const body = {
        stream: true,
        messages: [{ role: 'system', content: system }, ...history.map((h) => ({ role: h.role, content: h.content })), { role: 'user', content: prompt }],
      };
      let ultimoErro = null;
      let erroComStatus = null; // o primeiro erro que traz o status HTTP (413, 429...) vale mais que o "offline" dos provedores seguintes
      for (const alvo of lista) {
        try {
          const resposta = await axios.post(alvo, body, {});
          const texto = await lerCorpo(resposta?.data);
          if (texto && String(texto).trim()) return texto;
          ultimoErro = new Error('Resposta vazia');
        } catch (err) {
          ultimoErro = err;
          if (!erroComStatus && err?.response?.status) erroComStatus = err;
        }
      }
      throw erroComStatus ?? ultimoErro ?? new Error('sem provedor (teste)');
    },
  });
}
