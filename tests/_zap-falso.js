// O programa do WhatsApp com uma ligação de mentira, aberto como processo filho por tests/test-whatsapp-zap.js (com IPC). O teste
// manda os eventos pelo IPC. A proteção da chave também é de mentira (sem DPAPI nem icacls). Tudo na pasta YUI_TESTE_PASTA.
import fs from 'node:fs';
import path from 'node:path';
import { rodarPrograma } from '../src/core/whatsapp/zap/processo.js';

const raiz = process.env.YUI_TESTE_PASTA;
const avisar = (msg) => { if (process.connected) process.send(msg); };
const trocar = (buf) => Buffer.from(buf.map((b) => b ^ 0x5a));
const marca = (nome) => fs.existsSync(path.join(raiz, nome));
const protetor = {
  rotulo: 'teste',
  async proteger(buf) {
    if (marca('protecao-lenta')) await new Promise((r) => { setTimeout(r, 700); });
    return trocar(buf);
  },
  async abrir(buf) {
    if (marca('sem-protecao')) throw new Error('a proteção não abriu');
    return trocar(buf);
  },
};

let salto = 0; // adianta o relógio da conta de promessas soltas
let entregar = null;
let parou = null; // o aoAviso
let pendente = marca('aviso-pendente') ? 'desvinculado' : null;
const ligacao = {
  async iniciar({ aoEvento, aoAviso }) { entregar = aoEvento; parou = aoAviso; avisar({ tipo: 'ligacao', acao: 'iniciar' }); },
  avisoPendente: () => pendente,
  avisoEntregue() { pendente = null; avisar({ tipo: 'aviso-entregue' }); },
  async parar() { entregar = null; avisar({ tipo: 'ligacao', acao: 'parar' }); },
  estado: () => ({ conectado: Boolean(entregar), motivo: 'de-mentira' }),
  async enviar({ destino, texto }) {
    avisar({ tipo: 'enviou' });
    if (texto.startsWith('LANCAR')) throw new Error(`não consegui mandar "${texto}" para ${destino}`);
    if (texto.startsWith('ESTRANHO')) return { estado: texto, motivo: texto };
    return { estado: 'enviado' };
  },
};

process.on('message', (m) => {
  if (m?.tipo === 'evento') {
    entregar?.(m.ev);
    avisar({ tipo: 'entregue', n: m.n });
  } else if (m?.tipo === 'explosivo') {
    // um evento que faz a guarda lançar, com o conteúdo na mensagem do erro
    entregar?.({ tipo: 'mensagem', get unicaVez() { throw new Error(m.texto); } });
    avisar({ tipo: 'entregue', n: m.n });
  } else if (m?.tipo === 'lancar') {
    setImmediate(() => { throw Object.assign(new TypeError(m.texto), { detalhe: m.texto }); });
  } else if (m?.tipo === 'rejeitar') {
    salto += m.salto ?? 0;
    for (let i = 0; i < (m.vezes ?? 1); i += 1) Promise.reject(new Error(m.texto));
  } else if (m?.tipo === 'parou') {
    pendente = 'recusado';
    parou?.();
  }
});

rodarPrograma({
  pasta: path.join(raiz, 'secrets', 'whatsapp'),
  arquivoDoRegistro: path.join(raiz, 'logs', 'zap.log'),
  ligacao,
  protetor,
  restringir: () => {},
  relogioDasSoltas: () => Date.now() + salto,
  tempos: { esperas: [100], varreduraMs: 200, avisoMs: 100 },
});
