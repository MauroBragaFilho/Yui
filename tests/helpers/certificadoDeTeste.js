// Um certificado autoassinado gerado na hora (ECDSA P-256), só para testes que sobem um HTTPS em 127.0.0.1. Nada de chave guardada no repositório.
import crypto from 'node:crypto';

const tlv = (tipo, ...partes) => {
  const corpo = Buffer.concat(partes); const n = corpo.length;
  return Buffer.concat([Buffer.from([tipo, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), corpo]);
};
const seq = (...p) => tlv(0x30, ...p);
const hex = (h) => Buffer.from(h, 'hex');
const ALGORITMO = seq(hex('06082a8648ce3d040302')); // ecdsa-with-SHA256
const data = (ms) => tlv(0x17, Buffer.from(new Date(ms).toISOString().replace(/^20(\d\d)-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d).*/, '$1$2$3$4$5$6Z')));

/** @returns {{ cert: string, key: string }} em PEM, válido para `nome` */
export function certificadoDeTeste(nome, { dias = 30, agora = Date.now() } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const quem = seq(tlv(0x31, seq(hex('0603550403'), tlv(0x0c, Buffer.from(nome)))));
  const extensoes = seq(
    seq(hex('0603551d13'), hex('0101ff'), tlv(0x04, seq(hex('0101ff')))), // é a própria autoridade
    seq(hex('0603551d11'), tlv(0x04, seq(tlv(0x82, Buffer.from(nome))))), // o nome
  );
  const numero = Buffer.concat([hex('01'), crypto.randomBytes(8)]);
  const tbs = seq(tlv(0xa0, hex('020102')), tlv(0x02, numero), ALGORITMO, quem, seq(data(agora - 86_400_000), data(agora + dias * 86_400_000)), quem, publicKey.export({ format: 'der', type: 'spki' }), tlv(0xa3, extensoes));
  const der = seq(tbs, ALGORITMO, tlv(0x03, hex('00'), crypto.sign('sha256', tbs, privateKey)));
  return { cert: `-----BEGIN CERTIFICATE-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}
