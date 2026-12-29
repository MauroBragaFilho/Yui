// O WhatsApp FALSO dos testes: guarda o que foi "enviado" e denuncia qualquer método fora do contrato (core/whatsapp/adaptador.js). Sem rede.
// Os contatos são inventados. `mensagens` é o que a guarda teria, para o pedido de ler. `receber` é o que chega de terceiros e nunca vira fala do dono.
export const FRASE_MARCADA = 'ZEBRA-LILAS-4471';

export const CONTATOS = Object.freeze([
  { id: 'c-ana', nome: 'Ana Exemplo', nomePublico: 'aninha', numero: '5500900001234', lid: null, grupo: false },
  { id: 'c-bruno', nome: 'Bruno Teste', nomePublico: null, numero: '5500900005678', lid: null, grupo: false },
  { id: 'c-bia', nome: 'Bruno Segundo', nomePublico: null, numero: '5500900009999', lid: null, grupo: false },
  { id: 'c-fora', nome: null, nomePublico: 'Carla Exemplo', numero: '5500900004321', lid: null, grupo: false },
  { id: 'g-fam', nome: 'Família de Teste', nomePublico: null, numero: null, lid: null, grupo: true, participantes: 12 },
]);

export function criarWhatsAppFalso({ contatos = CONTATOS, conectado = true, resultado = 'entregue', motivo, demoraMs = 0, lancar = false, guardadas = 0, mensagens = [],
  final, motivoDoEstado, fase = 'qr', qr = { fase: 'qr', lado: 21, bits: '10'.repeat(220) + '1' }, desconexao = { ok: true, noCelular: true } } = {}) {
  const enviados = [];
  const chamadas = [];
  const proibidas = [];
  const recebidas = [];
  const estado = { contatos: contatos.map((c) => ({ ...c })), conectado, resultado, motivo, demoraMs, lancar, guardadas, final, motivoDoEstado, fase, qr, desconexao, mensagens };
  const esperar = () => (estado.demoraMs ? new Promise((r) => setTimeout(r, estado.demoraMs)) : null);
  const contrato = {
    estado: async () => ({ conectado: estado.conectado, ...(estado.final ? { final: estado.final } : {}), ...(estado.motivoDoEstado ? { motivo: estado.motivoDoEstado } : {}) }),
    parear: async () => ({ fase: estado.fase }),
    qr: async () => ({ ...estado.qr }),
    desconectar: async () => ({ ...estado.desconexao }),
    contatos: async () => estado.contatos.map((c) => ({ ...c })),
    enviar: async ({ destino, texto, chave }) => {
      enviados.push({ destino, texto, chave });
      await esperar();
      if (estado.lancar) throw new Error(`falha ao mandar "${texto}" para ${destino}`); // o erro traz conteúdo de propósito: não pode vazar
      return { estado: estado.resultado, ...(estado.motivo ? { motivo: estado.motivo } : {}) };
    },
    mensagens: async ({ conversa = null, desde = 0, ate = Infinity, limite = 500 } = {}) => {
      const todas = estado.mensagens.filter((m) => (conversa === null || m.conversa === conversa) && m.quando >= desde && m.quando <= ate).sort((a, b) => a.quando - b.quando);
      return { mensagens: todas.slice(-limite).map((m) => ({ ...m })), mais: todas.length > limite };
    },
    apagarGuardado: async () => ({ ok: true, mensagens: estado.guardadas }),
  };
  const adaptador = new Proxy(contrato, {
    get(alvo, nome) {
      if (typeof nome === 'symbol' || nome === 'then') return undefined;
      if (Object.hasOwn(alvo, nome)) { chamadas.push(nome); return alvo[nome]; }
      proibidas.push(String(nome));
      throw new Error(`método fora do contrato do WhatsApp: ${String(nome)}`);
    },
  });
  return { adaptador, enviados, chamadas, proibidas, recebidas, estado, receber: (msg) => { recebidas.push(msg); } };
}
