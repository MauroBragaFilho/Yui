/**
 * A página do QR code (GET /v1/whatsapp/qr/<código>): o dono abre no computador e lê com o celular. O código do link é a credencial, só vive na RAM
 * e vale 5 minutos. A página não tem script (o navegador a recarrega sozinho) e nada do que vem do programa do WhatsApp entra no HTML sem ser
 * conferido: a fase escolhe um texto daqui, a matriz são só 0 e 1 e o final são 4 dígitos.
 */
import crypto from 'node:crypto';
import { conferirQr } from './adaptador.js';

export const VALIDADE_DA_PAGINA_MS = 5 * 60_000;
const MARGEM = 4; // módulos brancos em volta: sem eles a câmera não acha o código
const EM_ANDAMENTO = new Set(['abrindo', 'qr', 'conectando']);
const PEDIR = 'Peça de novo no Yui Desktop.';
const PASSOS = 'No celular, abra o WhatsApp &gt; Aparelhos conectados &gt; Conectar um aparelho e aponte para este código.';

const TEXTOS = Object.freeze({
  'sem-pareamento': `O WhatsApp não está conectado. ${PEDIR}`,
  abrindo: 'Preparando o código. Esta página se atualiza sozinha.',
  qr: 'Preparando o código. Esta página se atualiza sozinha.', // só sem matriz válida; com ela, os passos
  conectando: 'Código lido. Conectando...',
  conectado: 'Pronto, conectado. Pode fechar esta página.',
  esperando: 'A conexão caiu e estou tentando de novo. Pergunte à Yui daqui a pouco como está o WhatsApp.',
  espere: `Foram muitas tentativas seguidas. Espere um pouco, para o WhatsApp não estranhar. ${PEDIR}`,
  venceu: `O código venceu. ${PEDIR}`,
  desvinculado: `O aparelho Yui foi removido no celular. ${PEDIR}`,
  recusado: 'O WhatsApp recusou a conexão. Veja no celular se há algum aviso antes de tentar de novo.',
  substituido: `Outra conexão assumiu o lugar desta. ${PEDIR}`,
  desatualizado: 'O WhatsApp não aceita mais esta versão. A Yui precisa ser atualizada.',
  'sessao-perdida': `A conexão salva se perdeu. ${PEDIR}`,
  'sem-biblioteca': 'A parte que fala com o WhatsApp não está instalada neste servidor.',
  'sem-conexao': `O programa do WhatsApp ainda está abrindo. ${PEDIR}`,
  'sem-programa': `O programa do WhatsApp não respondeu. ${PEDIR}`,
  erro: `Não consegui conectar. ${PEDIR}`,
});

/** Um <path> só, juntando os módulos escuros vizinhos de cada linha. Preto no branco em qualquer tema. */
function svg({ lado, bits }) {
  let d = '';
  for (let y = 0; y < lado; y += 1) {
    const linha = bits.slice(y * lado, (y + 1) * lado);
    for (const m of linha.matchAll(/1+/g)) d += `M${m.index + MARGEM} ${y + MARGEM}h${m[0].length}v1h-${m[0].length}z`;
  }
  const n = lado + 2 * MARGEM;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="320" height="320" shape-rendering="crispEdges" role="img" aria-label="QR code do WhatsApp">`
    + `<rect width="${n}" height="${n}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
}

function html(miolo, atualizar = false) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${atualizar ? '<meta http-equiv="refresh" content="3">\n' : ''}<title>WhatsApp na Yui</title>
<style>body{font-family:system-ui,sans-serif;background:#fff;color:#111;text-align:center;margin:2rem auto;max-width:28rem;padding:0 1rem}</style>
</head>
<body>
<h1>WhatsApp na Yui</h1>
${miolo}
</body>
</html>
`;
}

const NAO_VALE = () => ({ status: 404, corpo: html(`<p>Este link não vale mais. ${PEDIR}</p>`) });

export function criarPaginaDoQr({ adaptador, agora = Date.now }) {
  let atual = null; // { codigo, expiraEm }: um pareamento por vez

  const vivo = () => atual !== null && agora() < atual.expiraEm;

  /** O código do link; pedir de novo enquanto vale devolve o mesmo, com o prazo renovado (a resposta promete 5 minutos). */
  function abrir() {
    if (!vivo()) atual = { codigo: crypto.randomBytes(24).toString('base64url') };
    atual.expiraEm = agora() + VALIDADE_DA_PAGINA_MS;
    return atual.codigo;
  }

  function confere(codigo) {
    if (!vivo()) return false;
    const dado = Buffer.from(String(codigo));
    const certo = Buffer.from(atual.codigo);
    return dado.length === certo.length && crypto.timingSafeEqual(dado, certo);
  }

  async function responder(codigo) {
    if (!confere(codigo)) return NAO_VALE();
    let r;
    try { r = conferirQr(await adaptador.qr()); } catch { r = { fase: 'sem-programa' }; }
    let miolo = `<p>${TEXTOS[r.fase]}</p>`;
    if (r.fase === 'qr' && r.bits) miolo = `${svg(r)}\n<p>${PASSOS}</p>`;
    else if (r.fase === 'conectado' && r.final) miolo = `<p>Pronto, conectado ao número com final ${r.final}. Pode fechar esta página.</p>`;
    return { status: 200, corpo: html(miolo, EM_ANDAMENTO.has(r.fase)) };
  }

  return { abrir, responder };
}
