/**
 * O ritmo da conexão: o que fazer quando o WhatsApp fecha, quanto esperar e quantas vezes abrir. Insistir é o que mais arrisca o
 * número, então só cai na espera o que é claramente passageiro; o desconhecido para de vez. A situação vai para um arquivo, para
 * a parada e o teto valerem depois de reiniciar. Nele só há códigos e números.
 */
import fs from 'node:fs';
import path from 'node:path';

export const NOME_DA_LIGACAO = 'ligacao.json';
const HORA = 3_600_000;
const TETO = 10; // aberturas por hora
const CODIGO_RE = /^[a-z][a-z0-9-]{0,40}$/;

const PASSAGEIRAS = new Set([undefined, 408, 428, 500, 502, 503, 504]);
const PARADAS = new Map([[401, 'desvinculado'], [440, 'substituido'], [405, 'desatualizado']]);

export function classificarQueda(status) {
  if (status === 515) return { acao: 'reabrir', codigo: 'reinicio' }; // o próprio WhatsApp pede, logo depois de parear
  if (PASSAGEIRAS.has(status)) return { acao: 'esperar', codigo: 'queda' };
  return { acao: 'parar', codigo: PARADAS.get(status) ?? 'recusado' };
}

export const ESPERAS = [30_000, 120_000, 300_000, 900_000, 1_800_000, 3_600_000];

export function esperaDaVez(n, sorteio = Math.random) {
  const base = ESPERAS[Math.min(Math.max(n, 0), ESPERAS.length - 1)];
  return Math.min(Math.round(base * (0.8 + 0.4 * sorteio())), ESPERAS.at(-1) * 1.2);
}

const vazia = () => ({ parada: null, avisada: false, aberturas: [] });

function ler(arquivo, agora) {
  let texto;
  try { texto = fs.readFileSync(arquivo, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return vazia();
  }
  try {
    const { v, parada, avisada, aberturas } = JSON.parse(texto);
    const paradaBoa = parada === null || (CODIGO_RE.test(parada?.codigo) && Number.isFinite(parada.em));
    if (v === 1 && paradaBoa && typeof avisada === 'boolean' && Array.isArray(aberturas) && aberturas.every(Number.isFinite)) {
      return { parada: parada && { codigo: parada.codigo, em: parada.em }, avisada, aberturas };
    }
  } catch { /* torto */ }
  // sem saber quantas vezes abriu há pouco, conta metade do teto
  return { ...vazia(), aberturas: Array(TETO / 2).fill(agora()) };
}

export function criarSituacao({ arquivo, agora = Date.now }) {
  let s = ler(arquivo, agora);

  function gravar() {
    try {
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      fs.writeFileSync(`${arquivo}.tmp`, JSON.stringify({ v: 1, ...s }));
      fs.renameSync(`${arquivo}.tmp`, arquivo);
    } catch { /* sem disco vale a memória */ }
  }

  // hora no futuro (relógio mexido) seguraria a conexão sem prazo
  const recentes = () => {
    const t = agora();
    s.aberturas = s.aberturas.filter((a) => a <= t && t - a < HORA).sort((a, b) => a - b).slice(-TETO);
    return s.aberturas;
  };

  return {
    parada: () => s.parada && { ...s.parada },
    parar(codigo) {
      s.parada = { codigo: CODIGO_RE.test(codigo) ? codigo : 'recusado', em: agora() };
      s.avisada = false;
      gravar();
    },
    avisoPendente: () => (s.parada && !s.avisada ? s.parada.codigo : null),
    avisoEntregue() {
      if (!s.parada || s.avisada) return;
      s.avisada = true;
      gravar();
    },
    retomar() {
      if (!s.parada) return;
      s.parada = null;
      s.avisada = false;
      gravar();
    },
    faltaParaAbrir() {
      const a = recentes();
      return a.length < TETO ? 0 : a[0] + HORA - agora();
    },
    contarAbertura() {
      recentes();
      s.aberturas.push(agora());
      gravar();
    },
    limpar() {
      s = vazia();
      try { fs.rmSync(arquivo, { force: true }); } catch { gravar(); }
    },
  };
}
