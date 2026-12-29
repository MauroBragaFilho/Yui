/**
 * O registro do programa do WhatsApp (logs/zap.log). Só entram um código fixo e números: não há como escrever texto livre,
 * então mensagem, nome ou número não têm por onde vazar.
 */
import fs from 'node:fs';
import path from 'node:path';

const CODIGO_RE = /^[a-z][a-z0-9-]{0,39}$/;
const NOME_RE = /^[a-z]{1,20}$/;
const ERRO_RE = /^[A-Z][A-Z0-9_]{1,39}$/;
const NATIVOS = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'AbortError']);

/** O código de um erro, nunca a mensagem (que pode citar o conteúdo). */
export function codigoDoErro(e) {
  if (typeof e?.code === 'string' && ERRO_RE.test(e.code)) return e.code;
  return NATIVOS.has(e?.name) ? e.name : 'DESCONHECIDO';
}

const dois = (n) => String(n).padStart(2, '0');
const hora = (d) => `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())} ${dois(d.getHours())}:${dois(d.getMinutes())}:${dois(d.getSeconds())}`;

/** Fica a metade final, a partir de uma linha inteira. */
function aparar(arquivo, maxBytes) {
  if (fs.statSync(arquivo).size <= maxBytes) return;
  const bytes = fs.readFileSync(arquivo);
  const inicio = bytes.indexOf(0x0a, bytes.length - Math.floor(maxBytes / 2) - 1);
  fs.writeFileSync(arquivo, inicio < 0 ? '' : bytes.subarray(inicio + 1));
}

export function criarRegistro({ arquivo, agora = Date.now, maxBytes = 256 * 1024 }) {
  return Object.freeze({
    anotar(codigo, numeros = {}) {
      try {
        const partes = [hora(new Date(agora())), typeof codigo === 'string' && CODIGO_RE.test(codigo) ? codigo : 'codigo-invalido'];
        for (const [nome, valor] of Object.entries(numeros ?? {})) {
          if (nome === 'erro') { if (valor !== undefined) partes.push(`erro=${codigoDoErro(valor)}`); } else if (NOME_RE.test(nome) && Number.isFinite(valor)) partes.push(`${nome}=${valor}`);
        }
        fs.mkdirSync(path.dirname(arquivo), { recursive: true });
        fs.appendFileSync(arquivo, `${partes.join(' ')}\n`);
        aparar(arquivo, maxBytes);
      } catch { /* o registro nunca derruba o programa */ }
    },
  });
}
