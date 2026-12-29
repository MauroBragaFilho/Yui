// AUTOCONHECIMENTO, parte 2: a Yui LÊ O PRÓPRIO CÓDIGO (só leitura, do disco, na hora) e monta um índice dele.
//
// O que sai daqui não é escrito à mão em lugar nenhum: a descrição de cada parte é o comentário do começo do arquivo, as funções são as que o arquivo exporta, os números são
// contados, e "o que mudou" vem da data de cada arquivo (quem publica só regrava os arquivos que mudaram). Mudou o código, mudou o que ela sabe de si.
//
// Só arquivos .js de `src/` (o repositório é público): nunca .env, secrets/, database/, logs/, dados em JSON nem nada fora da pasta. O texto passa por ocultarSegredos por garantia.
// Lê uma vez por processo (cada publicação reinicia a Yui), em lotes, sem travar as conversas; se falhar, a resposta segue sem esta parte.
import fs from 'node:fs';
import path from 'node:path';
import { ocultarSegredos } from '../desktop/segredos.js';
import { FUSO_PADRAO } from '../fuso.js';
import { normalizar } from './pedido.js';

export const LIMITES_DO_RAIOX = Object.freeze({ arquivos: 3000, bytesPorArquivo: 2 * 1024 * 1024, descricao: 1400, exportacoes: 40, lote: 12 });

/** Os nomes que uma pessoa usa para as partes do código (o caminho começa por). O que não está aqui aparece com o nome da pasta. */
export const AREAS = Object.freeze([
  ['src/core/whatsapp', 'WhatsApp'], ['src/core/autoconhecimento', 'autoconhecimento'], ['src/core/desktop', 'Yui Desktop'], ['src/core/celular', 'app do celular'],
  ['src/core/laboratorio', 'laboratório'], ['src/core/automelhoria', 'automelhoria'], ['src/core/memory', 'memória'], ['src/core/context', 'contexto da conversa'],
  ['src/core/ai', 'inteligência (modelos e prompts)'], ['src/core/inteligencia', 'interpretador'], ['src/core/security', 'segurança'], ['src/core/orquestracao', 'aprovações'],
  ['src/core/avisos', 'avisos'], ['src/core/planos', 'planos'], ['src/core/tarefas', 'objetivos'], ['src/core/modos', 'modos de trabalho'], ['src/core/letras', 'letras de música'],
  ['src/core/live', 'live do YouTube'], ['src/core/presencaViva', 'status do Discord'], ['src/core/audio', 'áudio'], ['src/core/api', 'API do app'], ['src/core/channel', 'canal entre os processos'],
  ['src/core/runtime', 'registro de ferramentas'], ['src/cerebro', 'cérebro'], ['src/handlers', 'atendimento no Discord'], ['src/discord', 'Discord'], ['src/services/tts', 'voz'],
  ['src/services', 'serviços'], ['src/integrations/google', 'Google'], ['src/integrations', 'integrações'], ['src/engines/gtao', 'GTA Online'], ['src/engines', 'monitores'],
  ['src/music', 'rádio e música'], ['src/reminders', 'lembretes'], ['src/operacao', 'supervisor'], ['src/database', 'bancos de dados'], ['src/search', 'pesquisa na web'],
  ['src/utils', 'utilidades'], ['src/core', 'núcleo'],
]);
export function areaDe(caminho) {
  const c = String(caminho).replace(/\\/g, '/');
  const [, nome] = AREAS.find(([p]) => c === `${p}.js` || c.startsWith(`${p}/`)) ?? [];
  return nome ?? (c.split('/').length > 2 ? c.split('/').slice(1, 3).filter((x) => !x.endsWith('.js')).join('/') : 'base');
}

const umaLinha = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
/** O texto de um bloco de comentário, sem as marcas dele. */
function semMarcas(bloco) {
  return bloco.split('\n').map((l) => l.replace(/^\s*(?:\/\/+|\/\*+|\*+\/|\*)\s?/, '').replace(/\*\/\s*$/, '')).join('\n').trim();
}

/** A descrição que o próprio arquivo dá de si: o comentário do começo (ou o primeiro comentário de verdade nas primeiras linhas). '' quando ele não se descreve. */
export function descricaoDoArquivo(codigo) {
  const linhas = String(codigo ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, 90);
  for (let i = 0; i < linhas.length; i += 1) {
    const l = linhas[i].trim();
    let fim = i;
    if (l.startsWith('//')) { while (fim + 1 < linhas.length && linhas[fim + 1].trim().startsWith('//')) fim += 1; }
    else if (l.startsWith('/*')) { while (fim < linhas.length - 1 && !linhas[fim].includes('*/')) fim += 1; }
    else continue;
    const texto = semMarcas(linhas.slice(i, fim + 1).join('\n')).replace(/@(?:param|returns?|type|typedef|see)\b[^\n]*/g, '').trim();
    if (umaLinha(texto).length >= 40 && !/eslint|copyright/i.test(texto.slice(0, 60))) return texto.slice(0, LIMITES_DO_RAIOX.descricao);
    i = fim;
  }
  return '';
}

/** As funções que o arquivo oferece, cada uma com a primeira frase do comentário dela: [{ nome, doc }]. */
export function exportacoesDoArquivo(codigo) {
  const linhas = String(codigo ?? '').split(/\r?\n/);
  const saida = [];
  for (let i = 0; i < linhas.length && saida.length < LIMITES_DO_RAIOX.exportacoes; i += 1) {
    const m = /^export (?:async )?(?:function\*?|class|const) ([A-Za-z_$][\w$]*)/.exec(linhas[i]);
    if (!m || m[1].startsWith('_')) continue;
    let doc = '';
    const antes = (linhas[i - 1] ?? '').trim();
    if (antes.startsWith('//')) {
      let ini = i - 1;
      while (ini > 0 && linhas[ini - 1].trim().startsWith('//')) ini -= 1;
      if (linhas.slice(0, ini).some((l) => l.trim())) doc = semMarcas(linhas.slice(ini, i).join('\n')); // o comentário do começo é do arquivo, não da função
    }
    else if (antes.endsWith('*/')) {
      let ini = i - 1;
      while (ini > 0 && i - ini < 30 && !linhas[ini].trim().startsWith('/*')) ini -= 1;
      doc = semMarcas(linhas.slice(ini, i).join('\n')).split(/\n\s*@/)[0];
    }
    doc = umaLinha(doc);
    saida.push({ nome: m[1], doc: ocultarSegredos((/^.{12,}?[.;](?=\s|$)/.exec(doc)?.[0] ?? doc).slice(0, 160)).texto });
  }
  return saida;
}

async function listar(fsp, raiz, dir, saida) {
  for (const e of await fsp.readdir(path.join(raiz, dir), { withFileTypes: true })) {
    if (saida.length >= LIMITES_DO_RAIOX.arquivos) return saida;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.')) await listar(fsp, raiz, rel, saida); }
    else if (e.isFile() && e.name.endsWith('.js')) saida.push(rel);
  }
  return saida;
}

const diaLocal = (ms, fuso) => new Intl.DateTimeFormat('en-CA', { timeZone: fuso, dateStyle: 'short' }).format(new Date(ms));

/** Lê o código de `raiz`/src: { arquivos: [{ caminho, area, linhas, descricao, exporta, dia }], linhas, testes, em }. */
export async function lerCodigo({ raiz = process.cwd(), fsp = fs.promises, fuso = FUSO_PADRAO, agora = Date.now() } = {}) {
  const nomes = (await listar(fsp, raiz, 'src', [])).sort();
  const arquivos = [];
  for (let i = 0; i < nomes.length; i += LIMITES_DO_RAIOX.lote) {
    const lote = await Promise.all(nomes.slice(i, i + LIMITES_DO_RAIOX.lote).map(async (caminho) => {
      try {
        const st = await fsp.stat(path.join(raiz, caminho));
        if (st.size > LIMITES_DO_RAIOX.bytesPorArquivo) return null;
        const codigo = await fsp.readFile(path.join(raiz, caminho), 'utf8');
        return {
          caminho, area: areaDe(caminho), linhas: codigo.split('\n').length, dia: diaLocal(st.mtimeMs, fuso),
          descricao: ocultarSegredos(descricaoDoArquivo(codigo)).texto, exporta: exportacoesDoArquivo(codigo),
        };
      } catch { return null; }
    }));
    arquivos.push(...lote.filter(Boolean));
  }
  let testes = null;
  try { testes = Object.keys(JSON.parse(await fsp.readFile(path.join(raiz, 'package.json'), 'utf8')).scripts ?? {}).filter((k) => k.startsWith('test:')).length; } catch { /* sem o número */ }
  return { arquivos, linhas: arquivos.reduce((n, a) => n + a.linhas, 0), testes, em: agora };
}

/**
 * O que mudou no código, por dia de publicação: [{ dia, arquivos, areas: ['WhatsApp', ...] }], do mais novo para o mais antigo. O dia em que a cópia inteira foi gravada (a
 * instalação, ou um repositório recém-baixado) não conta como mudança.
 */
export function mudancasPorDia(codigo, { dias = 4, areasPorDia = 4 } = {}) {
  const total = codigo?.arquivos?.length ?? 0;
  const porDia = new Map();
  for (const a of codigo?.arquivos ?? []) { if (!porDia.has(a.dia)) porDia.set(a.dia, []); porDia.get(a.dia).push(a); }
  return [...porDia].filter(([, l]) => l.length < total * 0.3 || l.length < 5).sort((x, y) => (x[0] < y[0] ? 1 : -1)).slice(0, dias).map(([dia, lista]) => {
    const conta = new Map();
    for (const a of lista) conta.set(a.area, (conta.get(a.area) ?? 0) + 1);
    return { dia, arquivos: lista.length, areas: [...conta].sort((x, y) => y[1] - x[1]).slice(0, areasPorDia).map(([nome]) => nome) };
  });
}

/** O tamanho de cada parte: [{ area, arquivos, linhas }], da maior para a menor. */
export function areasDoCodigo(codigo) {
  const m = new Map();
  for (const a of codigo?.arquivos ?? []) { const v = m.get(a.area) ?? { area: a.area, arquivos: 0, linhas: 0 }; v.arquivos += 1; v.linhas += a.linhas; m.set(a.area, v); }
  return [...m.values()].sort((x, y) => y.linhas - x.linhas);
}

// ── a busca: por palavras, com o peso maior para o nome do arquivo e o da parte ──
const PARECIDAS = Object.freeze({
  memoria: 'memory', lembrete: 'reminders', lembretes: 'reminders', zap: 'whatsapp', wpp: 'whatsapp', whats: 'whatsapp', lembra: 'memoria lembranca', guarda: 'memoria lembranca', aprende: 'memoria aprendizado', escuta: 'transcricao audio voz', ouve: 'transcricao audio voz',
  ouvir: 'transcricao audio voz', fala: 'voz tts', falar: 'voz tts', voz: 'voz tts fala', ve: 'visao imagem', ver: 'visao imagem', enxerga: 'visao imagem', imagem: 'imagem visao', imagens: 'imagem visao',
  pesquisa: 'pesquisa busca web', pesquisar: 'pesquisa busca web', agenda: 'agenda google', calendario: 'agenda google', arte: 'artes imagem', artes: 'artes imagem', desenha: 'artes imagem',
  computador: 'desktop guarda', pc: 'desktop guarda', celular: 'celular android', musica: 'musica radio letras', seguranca: 'security politica', protege: 'security politica segredos',
  decide: 'intencao rota conversa', escolhe: 'modelo provedor', pensa: 'conversa prompt modelo', entende: 'intencao conversa', laboratorio: 'laboratorio lab', avisa: 'avisos',
});
const raizDaPalavra = (p) => (p.length > 5 ? p.replace(/(?:coes|cao|mentos?|ndo|res|es|s|r)$/, '') : p.replace(/s$/, ''));
const termosDe = (texto) => normalizar(texto).split(' ').filter((p) => p.length > 1).map(raizDaPalavra);

/** Os arquivos que melhor respondem ao assunto, do mais ao menos parecido. Vazio quando nada casa de verdade. */
export function procurarNoCodigo(codigo, assunto, { max = 3 } = {}) {
  const palavras = normalizar(assunto).split(' ').filter((p) => p.length > 1);
  const busca = new Map(); // termo -> peso (a palavra dita vale 1; a parecida, 0,6)
  for (const p of palavras) {
    busca.set(raizDaPalavra(p), 1);
    for (const x of (PARECIDAS[p] ?? '').split(' ').filter(Boolean)) if (!busca.has(raizDaPalavra(x))) busca.set(raizDaPalavra(x), 0.6);
  }
  if (!busca.size || !codigo?.arquivos?.length) return [];
  const docs = codigo.arquivos.map((a) => {
    a.termos ??= {
      nome: new Set(termosDe(a.caminho.replace(/^src\//, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\.js$/, ''))), area: new Set(termosDe(a.area)),
      texto: termosDe(a.descricao).reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map()), funcoes: new Set(termosDe(a.exporta.map((e) => `${e.nome.replace(/([a-z])([A-Z])/g, '$1 $2')} ${e.doc}`).join(' '))),
    };
    return a;
  });
  const tem = (a, t) => a.termos.nome.has(t) || a.termos.area.has(t) || a.termos.texto.has(t) || a.termos.funcoes.has(t);
  const pontos = docs.map((a) => ({ a, nota: 0 }));
  for (const [t, peso] of busca) {
    const n = docs.reduce((c, a) => c + (tem(a, t) ? 1 : 0), 0);
    if (!n) continue;
    const idf = Math.log(1 + docs.length / n);
    for (const p of pontos) {
      const { nome, area, texto, funcoes } = p.a.termos;
      const tf = texto.get(t) ?? 0;
      p.nota += peso * idf * ((nome.has(t) ? 3 : 0) + (area.has(t) ? 2 : 0) + (tf ? (tf * 2.2) / (tf + 1.2) : 0) + (funcoes.has(t) ? 0.7 : 0));
    }
  }
  // entre parecidos, vale mais quem se descreve
  return pontos.filter((p) => p.nota > 3).map((p) => ({ ...p, nota: p.nota + (p.a.descricao ? 1.5 : 0) })).sort((x, y) => y.nota - x.nota || (x.a.caminho < y.a.caminho ? -1 : 1)).slice(0, max).map((p) => p.a);
}

// ── a cópia deste processo ──
let guardada = null; // { raiz, promessa }
/** O índice deste processo (lê na primeira vez). Falha vira null e a próxima pergunta tenta de novo. */
export function codigoDoProcesso({ raiz = process.cwd(), ...resto } = {}) {
  if (guardada?.raiz !== raiz) {
    const promessa = lerCodigo({ raiz, ...resto }).then((c) => (c.arquivos.length ? c : null)).catch(() => null);
    guardada = { raiz, promessa };
    promessa.then((c) => { if (!c && guardada?.promessa === promessa) guardada = null; });
  }
  return guardada.promessa;
}
export function _esquecerCodigo() { guardada = null; }
