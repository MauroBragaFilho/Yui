/**
 * O adaptador do WhatsApp no cérebro: o mesmo contrato de adaptador.js, falando pelo canal com o programa separado (papel zap).
 * É lá que chega texto de fora, então tudo o que volta é conferido campo a campo, e os erros que sobem só têm código fixo.
 */
import { conferirQr, finalValido } from './adaptador.js';
import { idDeConversa, idDeMensagem, MAX_TEXTO_GUARDADO, MIDIAS } from './zap/regras.js';

const PAPEL = 'zap';
const PAGINAS_MAX = 20;
const MENSAGENS_MAX = 500;
const ESTADOS = ['entregue', 'enviado', 'falhou', 'incerto'];
/** Recusas do canal em que o envio com certeza não chegou a executar. */
const NUNCA_EXECUTOU = new Set(['NOT_CONNECTED', 'METHOD_NOT_FOUND', 'BAD_PARAMS', 'FRAME_TOO_LARGE', 'BUSY']);

const MOTIVO_RE = /^[a-z][a-z0-9-]{0,40}$/;
const inteiro = (n) => Number.isSafeInteger(n) && n >= 0;
const textoOuNada = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);

function erro(codigo) {
  const code = /^[A-Z][A-Z0-9_]{1,39}$/.test(String(codigo ?? '')) ? codigo : 'ZAP_FALHOU';
  return Object.assign(new Error(code), { code });
}

/** O contato só com os campos do contrato; torto = null. */
function conferirContato(c) {
  if (!c || typeof c !== 'object' || !idDeConversa(c.id)) return null;
  const { id, nome, nomePublico, numero, lid, grupo, participantes } = c;
  if (!textoOuNada(nome, 100) || !textoOuNada(nomePublico, 100)) return null;
  if (!textoOuNada(numero, 20) || (numero && !/^\d+$/.test(numero))) return null;
  if (lid !== undefined && lid !== null && !(idDeConversa(lid) && lid.endsWith('@lid'))) return null;
  if (grupo !== undefined && typeof grupo !== 'boolean') return null;
  if (participantes !== undefined && participantes !== null && !inteiro(participantes)) return null;
  return {
    id, nome: nome ?? null, nomePublico: nomePublico ?? null, numero: numero ?? null, lid: lid ?? null, grupo: grupo ?? id.endsWith('@g.us'),
    ...(inteiro(participantes) ? { participantes } : {}),
  };
}

/** A mensagem só com os campos do contrato; torta = null (as outras seguem). */
function conferirMensagem(m) {
  if (!m || typeof m !== 'object') return null;
  const { conversa, id, autor, autorNome, minha, quando, texto, midia, cortado } = m;
  if (!idDeConversa(conversa) || !idDeMensagem(id) || !(autor === 'eu' || idDeConversa(autor))) return null;
  if (!textoOuNada(autorNome, 100) || typeof minha !== 'boolean' || !inteiro(quando) || typeof cortado !== 'boolean') return null;
  if (typeof texto !== 'string' || texto.length > MAX_TEXTO_GUARDADO) return null;
  if (midia !== undefined && midia !== null && !MIDIAS.includes(midia)) return null;
  return { conversa, id, autor, autorNome: autorNome ?? null, minha, quando, texto, midia: midia ?? null, cortado };
}

/** @param {{ canal: { request: Function }, prazoMs?: number, prazoDoEnvioMs?: number }} opcoes @returns {import('./adaptador.js').AdaptadorDoWhatsApp} */
export function peloZap({ canal, prazoMs = 8_000, prazoDoEnvioMs = 20_000 }) {
  const pedir = (metodo, params, opcoes) => canal.request(PAPEL, metodo, params, { timeoutMs: prazoMs, ...opcoes });
  return Object.freeze({
    async estado() {
      try {
        const r = await pedir('zap.estado', {});
        if (typeof r?.conectado === 'boolean') {
          return { conectado: r.conectado, ...(MOTIVO_RE.test(r.motivo ?? '') ? { motivo: r.motivo } : {}), ...(finalValido(r.final) ? { final: r.final } : {}) };
        }
      } catch { /* cai no "sem programa" */ }
      return { conectado: false, motivo: 'sem-programa' };
    },
    async parear() {
      try {
        // o prazo longo: parear cria a chave da sessão, que no Windows passa pelo PowerShell
        return { fase: conferirQr(await pedir('zap.parear', {}, { timeoutMs: prazoDoEnvioMs })).fase };
      } catch { return { fase: 'sem-programa' }; }
    },
    async qr() {
      try { return conferirQr(await pedir('zap.qr', {})); } catch { return { fase: 'sem-programa' }; }
    },
    async desconectar() {
      try {
        const r = await pedir('zap.desconectar', {}, { timeoutMs: prazoDoEnvioMs });
        if (r?.ok === true) return { ok: true, noCelular: r.noCelular === true };
      } catch { /* cai no "não consegui" */ }
      return { ok: false, noCelular: false };
    },
    async contatos() {
      const todos = [];
      let depois = 0;
      for (let pagina = 0; pagina < PAGINAS_MAX; pagina += 1) {
        let r;
        try { r = await pedir('zap.contatos', { depois }); } catch (e) { throw erro(e?.code); }
        if (!Array.isArray(r?.contatos)) throw erro('RESPOSTA_INVALIDA');
        todos.push(...r.contatos.map(conferirContato).filter(Boolean));
        if (!inteiro(r.proximo) || r.proximo <= depois) break;
        depois = r.proximo;
      }
      return todos;
    },
    async mensagens({ conversa = null, desde, ate, limite = MENSAGENS_MAX } = {}) {
      let r;
      try { r = await pedir('zap.mensagens', { conversa, desde, ate, limite }); } catch (e) { throw erro(e?.code); }
      if (!Array.isArray(r?.mensagens) || r.mensagens.length > MENSAGENS_MAX || typeof r.mais !== 'boolean') throw erro('RESPOSTA_INVALIDA');
      return { mensagens: r.mensagens.map(conferirMensagem).filter(Boolean), mais: r.mais };
    },
    // nunca tenta de novo: na dúvida é "incerto"
    async enviar({ destino, texto, chave }) {
      let r;
      try {
        r = await pedir('zap.enviar', { destino, texto, chave }, { idem: `zap:${chave}`, timeoutMs: prazoDoEnvioMs });
      } catch (e) {
        return NUNCA_EXECUTOU.has(e?.code) ? { estado: 'falhou', motivo: 'sem-conexao' } : { estado: 'incerto' };
      }
      if (!ESTADOS.includes(r?.estado)) return { estado: 'incerto' };
      return { estado: r.estado, ...(MOTIVO_RE.test(r.motivo ?? '') ? { motivo: r.motivo } : {}) };
    },
    async apagarGuardado() {
      try {
        // o prazo longo: apagar também cria a chave nova, que no Windows passa pelo PowerShell
        const r = await pedir('zap.apagar', {}, { timeoutMs: prazoDoEnvioMs });
        if (r?.ok === true && inteiro(r.mensagens)) return { ok: true, mensagens: r.mensagens, contatos: inteiro(r.contatos) ? r.contatos : 0 };
      } catch { /* cai no "não apagou" */ }
      return { ok: false, mensagens: 0 };
    },
  });
}
