#!/usr/bin/env node
// Laboratório da Yui: medição da regra NOVA de exclusão por segredo (src/core/laboratorio/detectorCopia.js) sobre os arquivos que a regra ANTIGA tinha deixado de fora
// (logs/lab-relatorios/<projeto>.relatorio.json, `excluidosPorSegredo`). Imprime quantos voltariam e quantos continuam fora (com o tipo) e, dos que continuam fora por
// `credencial-generica`, o NOME da variável e o TAMANHO do valor. NUNCA imprime o valor de um segredo. Só lê; não grava nada.
// Uso: node scripts/laboratorio/comparar-detector.mjs [--projeto yui] [--origem yui=<pasta>]...
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decidirSegredoParaCopia, TIPO_GENERICO } from '../../src/core/laboratorio/detectorCopia.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RELATORIOS = path.join(AQUI, '..', '..', 'logs', 'lab-relatorios');
const ORIGENS = {
  yui: path.resolve(AQUI, '..', '..'),
  'braga-boost': 'D:/Projetos/Braga Boost',
  'braga-link': 'D:/Projetos/Braga Link/Inicial',
};

const args = process.argv.slice(2);
const projetos = [];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--projeto') projetos.push(args[++i]);
  else if (args[i] === '--origem') { const [n, ...p] = String(args[++i]).split('='); ORIGENS[n] = p.join('='); }
  else throw new Error(`argumento desconhecido: ${args[i]}`);
}

for (const nome of projetos.length ? projetos : Object.keys(ORIGENS)) {
  const rel = path.join(RELATORIOS, `${nome}.relatorio.json`);
  if (!fs.existsSync(rel)) { console.log(`${nome}: sem relatório (${rel})`); continue; }
  const lista = JSON.parse(fs.readFileSync(rel, 'utf8')).excluidosPorSegredo ?? [];
  let voltam = 0; let ausentes = 0;
  const continuam = []; const porTipo = {};
  for (const e of lista) {
    const completo = path.join(ORIGENS[nome], ...e.arquivo.split('/'));
    let texto;
    try { texto = fs.readFileSync(completo, 'utf8'); } catch { ausentes += 1; continue; }
    const d = decidirSegredoParaCopia(texto, e.arquivo);
    if (!d.excluir) { voltam += 1; continue; }
    continuam.push({ arquivo: e.arquivo, tipos: d.tipos, genericos: d.genericos });
    for (const t of d.tipos) porTipo[t] = (porTipo[t] ?? 0) + 1;
  }
  console.log(`\n=== ${nome}: antes ${lista.length} fora por segredo; depois ${continuam.length} (voltam ${voltam}${ausentes ? `, ${ausentes} não achados na origem` : ''}) ===`);
  console.log(`  tipos dos que continuam fora: ${Object.entries(porTipo).map(([k, v]) => `${k}=${v}`).join(', ') || '(nenhum)'}`);
  for (const c of continuam) {
    const g = c.genericos.map((x) => `${x.nome}(${x.tamanho})@${x.linha}`).join(', ');
    console.log(`  - ${c.arquivo} [${c.tipos.join(', ')}]${c.tipos.includes(TIPO_GENERICO) ? ` ${g}` : ''}`);
  }
}
