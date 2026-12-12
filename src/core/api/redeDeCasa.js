// A porta da Yui na rede de casa (pedido do Braga, 11/12/2026): o Yui Desktop fala primeiro pela rede local e só depois pelo Tailscale.
//
// Desligada por padrão (YUI_REDE_DE_CASA=off): a porta nem existe. Ligada, um servidor HTTPS escuta na 3943 e entrega o pedido ao MESMO despacho da API
// (o ouvinte `request` dela), com as mesmas regras de sempre: token do aparelho, token do guarda, políticas e auditoria. O que esta porta acrescenta:
//  - só conversa com endereços da rede de casa (10/8, 172.16/12 e 192.168/16); a conexão de qualquer outro lugar cai antes do TLS;
//  - só /v1/desktop/*; o painel, o /v1/health e o resto respondem 404;
//  - o pedido nunca é "local": o endereço de origem não é loopback, então o que só vale neste computador continua só aqui;
//  - o certificado é o do nome do Tailscale deste PC (`tailscale cert`, emitido por uma autoridade pública). O app confere esse nome mesmo chegando pelo
//    IP da casa: numa rede estranha, uma máquina que responda pelo nome da Yui não tem o certificado e o app não manda nada a ela.
// De onde vem o certificado (12/12/2026): na produção a Yui roda como a conta YuiServico (sem privilégio), e o Tailscale no Windows só atende o dono do Tailscale
// ou um administrador; por isso o `tailscale cert` falharia ali. Então o DONO roda uma tarefa agendada (scripts/rede-de-casa/instalar-certificado.ps1) que grava
// cert.pem e key.pem numa pasta protegida (C:\ProgramData\YuiRedeDeCasa): só SISTEMA, Administradores, o dono e, só para leitura, a conta da Yui entram nela.
//  1. Se os dois arquivos existem, a Yui lê deles (o nome vem da chave YUI_REDE_DE_CASA_NOME ou do próprio certificado) e confere tudo antes de usar.
//  2. Senão, o caminho antigo: `tailscale status` e `tailscale cert` pela saída do comando, só em memória (serve quando a Yui roda como o dono do Tailscale).
// O conteúdo do certificado e da chave nunca vai para o log: os erros levam só palavras fixas.
// Ligar e desligar (12/12/2026): o vigia confere a chave a cada 15 s; mudar YUI_REDE_DE_CASA (ou a porta) no painel vale sem reiniciar.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { logger as loggerPadrao } from '../../utils/logger.js';

export const PORTA_PADRAO = 3943;
export const RENOVAR_A_CADA_MS = 12 * 60 * 60_000; // o `tailscale cert` só emite outro quando o atual está perto de vencer
export const TENTAR_DE_NOVO_MS = 10 * 60_000; // sem certificado (Tailscale fora, sem rede): tenta de novo mais cedo
export const VALIDADE_MINIMA = '336h'; // 14 dias: o certificado em uso nunca chega perto do fim
export const PRAZO_DO_COMANDO_MS = 90_000; // a primeira emissão fala com a autoridade e pode demorar
export const MAX_CONEXOES = 128;
export const PASTA_DO_CERTIFICADO = 'C:\\ProgramData\\YuiRedeDeCasa'; // padrão no Windows; YUI_REDE_DE_CASA_CERT_DIR troca (usado nos testes)
export const RELER_ARQUIVOS_MS = 60 * 60_000; // certificado vindo de arquivo: relê a cada 1 h (é só ler um arquivo) para pegar a renovação logo
export const VIGIA_MS = 15_000; // quanto em quanto tempo a chave YUI_REDE_DE_CASA é conferida
const UM_DIA_MS = 24 * 60 * 60_000;
const AVISO_DE_VALIDADE_MS = 14 * UM_DIA_MS;
const ERROS_FIXOS = new Set(['resposta-sem-certificado', 'certificado-de-outro-nome', 'chave-de-outro-certificado', 'certificado-vencido', 'nome-invalido', 'certificado-sem-nome-ts-net']);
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

/** A pasta onde a tarefa do dono grava cert.pem e key.pem (null fora do Windows sem a chave: aí só vale o `tailscale`). */
export function pastaDoCertificado(env = process.env) {
  const fixa = String(env.YUI_REDE_DE_CASA_CERT_DIR ?? '').trim();
  if (fixa) return fixa;
  return process.platform === 'win32' ? PASTA_DO_CERTIFICADO : null;
}

/** O primeiro nome do certificado que serve (termina em .ts.net), lido do subjectAltName. null se nenhum. */
export function nomeDoCertificado(certPem) {
  try {
    const x = new crypto.X509Certificate(String(certPem));
    for (const m of String(x.subjectAltName ?? '').matchAll(/DNS:([^,\s]+)/g)) {
      const n = m[1].toLowerCase();
      if (NOME_RE.test(n)) return n;
    }
  } catch { /* não é um certificado */ }
  return null;
}

const lerArquivoPadrao = (caminho) => fs.readFileSync(caminho, 'utf8');
function lerSeExistir(lerArquivo, caminho) {
  try { const t = lerArquivo(caminho); return typeof t === 'string' && t.trim() ? t : null; } catch { return null; }
}

/**
 * Acha o certificado: primeiro os arquivos da pasta protegida; se não estiverem lá, o `tailscale cert`.
 * @returns {Promise<{cert: string, key: string, ate: number, nome: string, origem: 'arquivos'|'tailscale', perto: boolean}>}
 */
export async function obterCertificado({ env = process.env, executar = executarPadrao, lerArquivo = lerArquivoPadrao, pasta = pastaDoCertificado(env), agora = Date.now, nomeAnterior = null } = {}) {
  const certTxt = pasta ? lerSeExistir(lerArquivo, path.join(pasta, 'cert.pem')) : null;
  const keyTxt = pasta ? lerSeExistir(lerArquivo, path.join(pasta, 'key.pem')) : null;
  if (certTxt && keyTxt) {
    try {
      const fixo = String(env.YUI_REDE_DE_CASA_NOME ?? '').trim().toLowerCase();
      if (fixo && !NOME_RE.test(fixo)) throw new Error('nome-invalido');
      const nome = fixo || nomeDoCertificado(certTxt);
      if (!nome) throw new Error('certificado-sem-nome-ts-net');
      const c = lerCertificado(`${certTxt}\n${keyTxt}`, nome);
      const falta = c.ate - agora();
      if (!(falta > UM_DIA_MS)) throw new Error('certificado-vencido');
      return { ...c, nome, origem: 'arquivos', perto: falta < AVISO_DE_VALIDADE_MS };
    } catch (err) {
      // só palavras fixas: o erro do OpenSSL não vai para o log
      const e = new Error(ERROS_FIXOS.has(err?.message) ? err.message : 'arquivo-invalido');
      e.origem = 'arquivos';
      throw e;
    }
  }
  const nome = await nomeDoPc({ env, executar }) ?? nomeAnterior;
  if (!nome) throw new Error('sem-nome-do-tailscale');
  return { ...(await pedirCertificado(nome, { executar })), nome, origem: 'tailscale', perto: false };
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
 * Cuida da porta da rede de casa. Devolve um controlador mesmo com a chave desligada (null só sem `apiServer`): um vigia leve (a cada 15 s) lê a chave e a porta
 * e liga, desliga ou reabre a porta sem reiniciar nada. Nunca derruba a API: sem certificado ou com a porta ocupada, avisa no log e tenta de novo.
 * Fecha junto com a API.
 * @returns {{ fechar: () => void, pronto: Promise<void>, servidor: () => (import('node:https').Server|null), conferir: () => Promise<void>, vigiar: () => void, ativa: () => boolean } | null}
 */
export function iniciarRedeDeCasa({
  apiServer, env = process.env, logger = loggerPadrao, executar = executarPadrao, enderecoPermitido = ehIpDeCasa, host = '0.0.0.0', porta,
  lerArquivo = lerArquivoPadrao, pasta, agora = Date.now,
  agendar = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); },
  agendarVigia = agendar,
} = {}) {
  if (!apiServer) return null;
  const portaDaVez = () => porta ?? portaDaRedeDeCasa(env);
  let servidor = null; let certAtual = null; let cancelar = () => {}; let cancelarVigia = () => {}; let fechado = false; let nome = null; let avisou = false; let avisouValidade = false;
  let ativa = false; let portaAtiva = null; let geracao = 0; let pronto = Promise.resolve();

  const escutar = (c) => new Promise((resolve) => {
    const s = criarServidorDaCasa({ apiServer, ...c, enderecoPermitido });
    s.once('error', (err) => { logger.error(`[API] A porta da rede de casa não subiu: ${err.code ?? err.message}`); resolve(false); });
    s.listen(portaAtiva, host, () => {
      servidor = s;
      s.on('error', (err) => logger.error(`[API] Porta da rede de casa: ${err.code ?? err.message}`));
      logger.info(`[API] Rede de casa LIGADA em https://${nome}:${s.address().port} (só /v1/desktop/*, só endereços da rede local).`);
      resolve(true);
    });
  });

  /** Uma passada: pega o certificado; na primeira vez sobe a porta, nas outras troca o certificado se ele mudou. */
  async function conferir() {
    if (fechado || !ativa) return;
    const g = geracao;
    let bom = false; let origem = 'tailscale';
    try {
      const c = await obterCertificado({ env, executar, lerArquivo, pasta, agora, nomeAnterior: nome });
      origem = c.origem;
      if (fechado || g !== geracao) return;
      nome = c.nome;
      if (!servidor) bom = await escutar(c);
      else { if (c.cert !== certAtual) servidor.setSecureContext({ cert: c.cert, key: c.key, minVersion: 'TLSv1.2' }); bom = true; }
      if (bom) { certAtual = c.cert; avisou = false; }
      if (bom && c.perto && !avisouValidade) { logger.warn('[API] Rede de casa: o certificado da pasta vence em menos de 14 dias; a tarefa de renovação do dono pode estar parada.'); avisouValidade = true; }
      if (bom && !c.perto) avisouValidade = false;
    } catch (err) {
      if (!avisou) {
        const depois = `eu tento de novo em ${TENTAR_DE_NOVO_MS / 60_000} min.`;
        logger.warn(err.origem === 'arquivos'
          ? `[API] Rede de casa: o certificado da pasta foi recusado (${err.message}); o app segue pelo Tailscale e ${depois}`
          : `[API] Rede de casa: sem o certificado do Tailscale (${err.message}); o app segue pelo Tailscale e ${depois}`);
      }
      avisou = true;
    } finally {
      if (fechado) fecharTudo();
      else if (g !== geracao) { if (!ativa) fecharPorta(); } // desligada ou reaberta enquanto esperava: quem mudou já cuidou do resto
      else if (ativa) { cancelar(); cancelar = agendar(() => { conferir(); }, bom ? (origem === 'arquivos' ? RELER_ARQUIVOS_MS : RENOVAR_A_CADA_MS) : TENTAR_DE_NOVO_MS); }
    }
  }
  function fecharPorta() {
    try { servidor?.close(); servidor?.closeAllConnections?.(); } catch { /* já fechado */ }
    servidor = null; certAtual = null;
  }
  function fecharTudo() {
    fechado = true; ativa = false; geracao += 1;
    cancelar(); cancelarVigia();
    fecharPorta();
  }
  function comecar() {
    ativa = true; geracao += 1; portaAtiva = portaDaVez(); avisou = false; avisouValidade = false;
    pronto = conferir();
  }
  function parar() {
    ativa = false; geracao += 1; cancelar(); fecharPorta();
  }
  /** Lê a chave e a porta agora: liga, desliga ou reabre. */
  function vigiar() {
    if (fechado) return;
    const quer = redeDeCasaLigada(env); const p = portaDaVez();
    if (quer && !ativa) { logger.info(`[API] Rede de casa: ligada pela chave (porta ${p}).`); comecar(); }
    else if (!quer && ativa) { logger.info('[API] Rede de casa: desligada pela chave; porta fechada.'); parar(); }
    else if (quer && ativa && p !== portaAtiva) { logger.info(`[API] Rede de casa: porta mudou de ${portaAtiva} para ${p}; reabrindo.`); parar(); comecar(); }
  }
  function vigia() {
    try { vigiar(); } catch (err) { logger.error(`[API] Rede de casa: o vigia falhou (${err.message})`); }
    if (!fechado) { cancelarVigia(); cancelarVigia = agendarVigia(vigia, VIGIA_MS); }
  }

  apiServer.on('close', fecharTudo);
  if (redeDeCasaLigada(env)) comecar();
  cancelarVigia = agendarVigia(vigia, VIGIA_MS);
  return { fechar: fecharTudo, get pronto() { return pronto; }, servidor: () => servidor, conferir, vigiar, ativa: () => ativa };
}
