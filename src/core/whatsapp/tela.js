/**
 * A tela do WhatsApp no Yui Desktop (/v1/desktop/whatsapp): o que cada rota responde. Quem pode pedir é decidido antes, na rota.
 *
 * As frases são as da conversa (assistente.js), menos as que mandariam pedir por conversa: a tela já tem os botões.
 * Nada daqui vai para log: o QR code e o final do número só saem na resposta.
 */
import { nivelDoWhatsApp } from './modo.js';
import { FASES, finalValido, conferirQr } from './adaptador.js';
import { fraseDoEstado, TEXTOS } from './assistente.js';

const FRASES = Object.freeze({
  'sem-pareamento': TEXTOS.desconectado,
  venceu: 'O WhatsApp não está conectado: o QR code venceu.',
  desvinculado: 'Parei porque o aparelho Yui foi removido no seu celular.',
  'sessao-perdida': 'Perdi a conexão salva do WhatsApp. Conecte de novo para ler um QR code novo.',
});
const PREPARANDO = 'Preparando o QR code.';
const LEIA = 'Leia o QR code com o celular.';
const DESCONECTEI = 'Desconectei o WhatsApp e parei de ler. As mensagens somem em até 7 dias; contatos e grupos ficam até você apagar o que está guardado.';

// sem sessão ou com o QR ainda por ler, não há aparelho no celular para mandar remover (a mesma lista de desconectar() no assistente)
const SEM_APARELHO = new Set(['sem-pareamento', 'venceu', 'desvinculado', 'abrindo', 'qr']);

const frase = (e) => (e?.conectado !== true && Object.hasOwn(FRASES, e?.motivo) ? FRASES[e.motivo] : fraseDoEstado(e));

const DO_PEDIDO_DE_CONECTAR = Object.freeze({
  abrindo: PREPARANDO,
  qr: LEIA,
  conectando: TEXTOS.voltando,
  esperando: TEXTOS.voltando,
  espere: TEXTOS.espere,
  conectado: 'O WhatsApp já está conectado.',
  'sem-biblioteca': TEXTOS.semBiblioteca,
  'sem-programa': TEXTOS.semPrograma,
  'sem-conexao': TEXTOS.semPrograma,
});

/** @param {{ adaptador: import('./adaptador.js').AdaptadorDoWhatsApp, env?: object }} deps */
export function criarTelaDoWhatsApp({ adaptador, env = process.env }) {
  return Object.freeze({
    async estado() {
      const e = await adaptador.estado();
      const conectado = e?.conectado === true;
      const motivo = conectado || !e?.motivo ? null : FASES.includes(e.motivo) ? e.motivo : 'erro';
      return {
        nivel: nivelDoWhatsApp(env) === 'ativo' ? 'ativo' : 'leitura',
        conectado,
        motivo,
        final: finalValido(e?.final) ? e.final : null,
        frase: frase({ conectado, motivo, final: e?.final }),
      };
    },
    async conectar() {
      const e = await adaptador.estado();
      if (e?.conectado === true) return { fase: 'conectado', frase: fraseDoEstado(e).replace('está', 'já está') };
      const r = await adaptador.parear();
      const fase = FASES.includes(r?.fase) ? r.fase : 'erro';
      return { fase, frase: DO_PEDIDO_DE_CONECTAR[fase] ?? TEXTOS.naoConectei };
    },
    async qr() {
      const { fase, lado, bits, final } = conferirQr(await adaptador.qr());
      // a matriz é a chave do pareamento: só sai enquanto é para ser lida
      const matriz = fase === 'qr' && bits ? { lado, bits } : null;
      let dizer = frase({ conectado: fase === 'conectado', motivo: fase, final });
      if (matriz) dizer = LEIA;
      else if (fase === 'abrindo' || fase === 'qr') dizer = PREPARANDO;
      else if (fase === 'conectando') dizer = 'Conectando ao WhatsApp...';
      return { fase, ...matriz, ...(final ? { final } : {}), frase: dizer };
    },
    async desconectar() {
      let antes = null;
      try { antes = await adaptador.estado(); } catch { /* sem o estado, vale a resposta do desconectar */ }
      let r = null; // chamado mesmo sem conexão: cancela um QR em curso
      try { r = await adaptador.desconectar(); } catch { r = null; }
      if (r?.ok !== true) return { ok: false, noCelular: false, frase: TEXTOS.naoDesconectei };
      if (r.noCelular === true) return { ok: true, noCelular: true, frase: DESCONECTEI };
      // `noCelular` falso faz a tela cobrar uma ação no celular: sem aparelho lá, não há o que cobrar
      if (SEM_APARELHO.has(antes?.motivo)) return { ok: true, noCelular: true, frase: TEXTOS.desconectado };
      return { ok: true, noCelular: false, frase: TEXTOS.esqueci };
    },
    async apagar() {
      let r = null;
      try { r = await adaptador.apagarGuardado(); } catch { r = null; }
      if (r?.ok !== true) return { ok: false, frase: TEXTOS.naoApaguei };
      return { ok: true, frase: r.mensagens > 0 || r.contatos > 0 ? TEXTOS.apaguei : TEXTOS.nadaGuardado };
    },
  });
}
