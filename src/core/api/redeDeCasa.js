// A porta da Yui na rede de casa (pedido do Braga, 11/12/2026): o Yui Desktop fala primeiro pela rede local e só depois pelo Tailscale.
//
// Desligada por padrão (YUI_REDE_DE_CASA=off): a porta nem existe. Ligada, um servidor HTTPS escuta na 3943 e entrega o pedido ao MESMO despacho da API
// (o ouvinte `request` dela), com as mesmas regras de sempre: token do aparelho, token do guarda, políticas e auditoria. O que esta porta acrescenta:
//  - só conversa com endereços da rede de casa (10/8, 172.16/12 e 192.168/16); a conexão de qualquer outro lugar cai antes do TLS;
//  - só /v1/desktop/*; o painel, o /v1/health e o resto respondem 404;
//  - o pedido nunca é "local": o endereço de origem não é loopback, então o que só vale neste computador continua só aqui;
//  - o certificado é o do nome do Tailscale deste PC (`tailscale cert`, emitido por uma autoridade pública). O app confere esse nome mesmo chegando pelo
//    IP da casa: numa rede estranha, uma máquina que responda pelo nome da Yui não tem o certificado e o app não manda nada a ela.
// O certificado e a chave vêm pela saída do comando e ficam só em memória: nada é gravado em disco nem vai para o log.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import { logger as loggerPadrao } from '../../utils/logger.js';

export const PORTA_PADRAO = 3943;
export const RENOVAR_A_CADA_MS = 12 * 60 * 60_000; // o `tailscale cert` só emite outro quando o atual está perto de vencer
export const TENTAR_DE_NOVO_MS = 10 * 60_000; // sem certificado (Tailscale fora, sem rede): tenta de novo mais cedo
export const VALIDADE_MINIMA = '336h'; // 14 dias: o certificado em uso nunca chega perto do fim
export const PRAZO_DO_COMANDO_MS = 90_000; // a primeira emissão fala com a autoridade e pode demorar
export const MAX_CONEXOES = 128;
const NOME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+\.ts\.net$/;

const ligado = (v) => String(v ?? 'off').trim().toLowerCase() === 'ativo';
/** Só existe com o Yui Desktop ligado: sem ele não há rota nenhuma para atender aqui. */
export const redeDeCasaLigada = (env = process.env) => ligado(env.YUI_REDE_DE_CASA) && ligado(env.YUI_DESKTOP);

export function portaDaRedeDeCasa(env = process.env) {
  const bruto = String(env.YUI_REDE_DE_CASA_PORTA ?? '').trim();
  const n = Number(bruto);
  return /^\d{1,5}$/.test(bruto) && n >= 1024 && n <= 65535 ? n : PORTA_PADRAO;
}

/** O endereço é da rede de casa (IPv4 privado)? Loopback, Tailscale (100.64/10), Radmin (26/8) e internet: não. */
export function ehIpDeCasa(ip) {
  const v = String(ip ?? '').replace(/^::ffff:/i, '');
  if (!net.isIPv4(v)) return false;
  const [a, b] = v.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** Só /v1/desktop/*. Lido com a mesma URL que a API usa: o caminho conferido aqui é o que ela vai atender. */
export function caminhoDoDesktop(rawUrl) {
  try { return new URL(String(rawUrl ?? ''), 'http://localhost').pathname.startsWith('/v1/desktop/'); } catch { return false; }
}

// ───────────────────────── o certificado ─────────────────────────

/** Onde está o `tailscale` (o serviço do Windows roda como SYSTEM e pode não ter o PATH do dono). */
export function comandoDoTailscale(env = process.env, existe = fs.existsSync) {
  const padrao = 'C:\\Program Files\\Tailscale\\tailscale.exe';
  return process.platform === 'win32' && existe(padrao) ? padrao : 'tailscale';
}

function executarPadrao(args, { env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    execFile(comandoDoTailscale(env), args, { timeout: PRAZO_DO_COMANDO_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
      // o erro NUNCA leva a saída junto: a do `tailscale cert` tem a chave
      if (err) reject(new Error(err.killed ? 'tempo-esgotado' : `saiu com ${err.code ?? 'erro'}`)); else resolve(stdout);
    });
  });
}

/** O nome deste PC no Tailscale (o que está no certificado). YUI_REDE_DE_CASA_NOME vale na frente. */
export async function nomeDoPc({ env = process.env, executar = executarPadrao } = {}) {
  const fixo = String(env.YUI_REDE_DE_CASA_NOME ?? '').trim().toLowerCase();
  if (fixo) return NOME_RE.test(fixo) ? fixo : null;
  try {
    const nome = String(JSON.parse(await executar(['status', '--json', '--peers=false']))?.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase();
    return NOME_RE.test(nome) ? nome : null;
  } catch { return null; }
}

/** Separa o certificado e a chave da saída do `tailscale cert` e confere que um é do outro e que o nome bate. @returns {{cert: string, key: string, ate: number}} */
export function lerCertificado(saida, nome) {
  const texto = String(saida ?? '');
  const cert = (texto.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []).join('\n');
  const key = texto.match(/-----BEGIN (?:EC |RSA )?PRIVATE KEY-----[\s\S]+?-----END (?:EC |RSA )?PRIVATE KEY-----/)?.[0] ?? '';
  if (!cert || !key) throw new Error('resposta-sem-certificado');
  const x = new crypto.X509Certificate(cert);
  if (!x.checkHost(nome)) throw new Error('certificado-de-outro-nome');
  if (!x.checkPrivateKey(crypto.createPrivateKey(key))) throw new Error('chave-de-outro-certificado');
  return { cert: `${cert}\n`, key: `${key}\n`, ate: Date.parse(x.validTo) };
}

/** Pede o certificado ao Tailscale, só em memória. */
export async function pedirCertificado(nome, { executar = executarPadrao } = {}) {
  return lerCertificado(await executar(['cert', '--min-validity', VALIDADE_MINIMA, '--cert-file', '-', '--key-file', '-', nome]), nome);
}

// ───────────────────────── o servidor ─────────────────────────

/** Cria (sem escutar) a porta da rede de casa. `apiServer` é o servidor da API: o pedido segue pelo ouvinte `request` dele. */
export function criarServidorDaCasa({ apiServer, cert, key, enderecoPermitido = ehIpDeCasa, maxConexoes = MAX_CONEXOES }) {
  const negar = (res) => {
    const corpo = JSON.stringify({ error: { code: 'rota-inexistente' } });
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(corpo), 'Cache-Control': 'no-store' });
    res.end(corpo);
  };
  const servidor = https.createServer({ cert, key, minVersion: 'TLSv1.2' }, (req, res) => {
    if (!enderecoPermitido(req.socket?.remoteAddress)) { req.socket?.destroy(); return; }
    if (!caminhoDoDesktop(req.url)) { req.resume(); negar(res); return; }
    apiServer.emit('request', req, res);
  });
  // antes do TLS: quem não é da casa nem chega a negociar
  servidor.on('connection', (s) => { if (!enderecoPermitido(s.remoteAddress)) s.destroy(); });
  servidor.on('tlsClientError', (_e, s) => { try { s.destroy(); } catch { /* já caiu */ } });
  servidor.headersTimeout = 10_000;
  servidor.maxConnections = maxConexoes;
  return servidor;
}

/**
 * Sobe a porta se YUI_REDE_DE_CASA=ativo (senão devolve null e nada é executado). Nunca derruba a API: sem certificado ou com a porta ocupada, avisa no log e
 * tenta de novo. Fecha junto com a API.
 * @returns {{ fechar: () => void, pronto: Promise<void>, servidor: () => (import('node:https').Server|null), conferir: () => Promise<void> } | null}
 */
export function iniciarRedeDeCasa({
  apiServer, env = process.env, logger = loggerPadrao, executar = executarPadrao, enderecoPermitido = ehIpDeCasa, host = '0.0.0.0', porta = portaDaRedeDeCasa(env),
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
} = {}) {
  if (!redeDeCasaLigada(env) || !apiServer) return null;
  let servidor = null; let certAtual = null; let cancelar = () => {}; let fechado = false; let nome = null; let avisou = false;

  const escutar = (c) => new Promise((resolve) => {
    const s = criarServidorDaCasa({ apiServer, ...c, enderecoPermitido });
    s.once('error', (err) => { logger.error(`[API] A porta da rede de casa não subiu: ${err.code ?? err.message}`); resolve(false); });
    s.listen(porta, host, () => {
      servidor = s;
      s.on('error', (err) => logger.error(`[API] Porta da rede de casa: ${err.code ?? err.message}`));
      logger.info(`[API] Rede de casa LIGADA em https://${nome}:${s.address().port} (só /v1/desktop/*, só endereços da rede local).`);
      resolve(true);
    });
  });

  /** Uma passada: pega o certificado; na primeira vez sobe a porta, nas outras troca o certificado se ele mudou. */
  async function conferir() {
    if (fechado) return;
    let bom = false;
    try {
      nome = await nomeDoPc({ env, executar }) ?? nome;
      if (!nome) throw new Error('sem-nome-do-tailscale');
      const c = await pedirCertificado(nome, { executar });
      if (fechado) return;
      if (!servidor) bom = await escutar(c);
      else { if (c.cert !== certAtual) servidor.setSecureContext({ cert: c.cert, key: c.key, minVersion: 'TLSv1.2' }); bom = true; }
      if (bom) { certAtual = c.cert; avisou = false; }
    } catch (err) {
      if (!avisou) logger.warn(`[API] Rede de casa: sem o certificado do Tailscale (${err.message}); o app segue pelo Tailscale e eu tento de novo em ${TENTAR_DE_NOVO_MS / 60_000} min.`);
      avisou = true;
    } finally {
      if (fechado) encerrar(); else { cancelar(); cancelar = agendar(() => { conferir(); }, bom ? RENOVAR_A_CADA_MS : TENTAR_DE_NOVO_MS); }
    }
  }
  function encerrar() {
    fechado = true;
    cancelar();
    try { servidor?.close(); servidor?.closeAllConnections?.(); } catch { /* já fechado */ }
    servidor = null;
  }
  apiServer.on('close', encerrar);
  return { fechar: encerrar, pronto: conferir(), servidor: () => servidor, conferir };
}
