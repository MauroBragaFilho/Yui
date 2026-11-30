// A cópia do cliente do Yui Desktop (movel/api/gerado/) precisa estar igual à origem. Sem a pasta do Desktop no computador, o teste pula.
// Se falhar: cd apps/yui-app && node scripts/sincronizar-cliente-movel.mjs   e versione o resultado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ARQUIVOS, CABECALHO, converter, DESTINO, origemDoDesktop } from '../scripts/sincronizar-cliente-movel.mjs';

const origem = origemDoDesktop();
const temOrigem = fs.existsSync(origem);

test('converter: cabeçalho de "gerado", imports .ts e tipos locais, sem "@pi-desktop"', () => {
  const saida = converter('import type { A } from "@pi-desktop/shared";\r\nimport { b } from "./erros.js";\r\nexport const x = 1;\r\n');
  assert.ok(saida.startsWith(CABECALHO));
  assert.match(CABECALHO, /Gerado de packages\/yui-api do Yui Desktop por scripts\/sincronizar-cliente-movel\.mjs — não edite aqui/);
  assert.ok(saida.includes('from "../tiposCompartilhados.ts"'));
  assert.ok(saida.includes('from "./erros.ts"'));
  assert.equal(saida.includes('\r'), false);
  assert.equal(saida.includes('@pi-desktop'), false);
});

test('a cópia versionada tem o cabeçalho e nenhum import do Desktop', () => {
  for (const nome of ARQUIVOS) {
    const texto = fs.readFileSync(path.join(DESTINO, nome), 'utf8').replace(/\r\n/g, '\n'); // o checkout pode trazer CRLF (core.autocrlf)
    assert.ok(texto.startsWith(CABECALHO), `${nome} sem cabeçalho de gerado`);
    assert.equal(/from "@pi-desktop/.test(texto), false, `${nome} importa do Desktop`);
    assert.equal(/from "\.\.?\/[^"]+\.js"/.test(texto), false, `${nome} ainda importa .js`);
  }
});

test('a cópia é igual à origem do Yui Desktop (pula se a pasta do fork não existe)', { skip: temOrigem ? false : 'pasta do Yui Desktop não encontrada neste computador' }, () => {
  for (const nome of ARQUIVOS) {
    const esperado = converter(fs.readFileSync(path.join(origem, nome), 'utf8'));
    const atual = fs.readFileSync(path.join(DESTINO, nome), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(atual, esperado, `${nome} está diferente da origem: rode node scripts/sincronizar-cliente-movel.mjs`);
  }
});
