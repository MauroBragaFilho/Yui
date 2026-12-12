// Painel v2, etapa 0 (docs/fases/PROPOSTA_PAINEL_V2.md): trocar de seção do Admin ou de filtro da Configuração volta a rolagem ao topo.
// Antes, a lista nova abria no meio ou no fim, porque a rolagem da anterior ficava. Execução: npm test (dentro de apps/yui-app).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const tela = (nome) => fs.readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'screens', nome), 'utf8');

test('Admin: a rolagem volta ao topo quando a seção muda', () => {
  // painel v2, etapa 3: o contêiner das seções passou do AdminScreen para o AreaScreen (Pagina); a regra é a mesma.
  const s = tela('AreaScreen.tsx');
  assert.match(s, /<ScrollView ref=\{rolagem\}/);
  assert.match(s, /rolagem\.current\?\.scrollTo\(\{ y: 0, animated: false \}\)/);
  assert.match(s, /useEffect\(\(\) => \{ voltarAoTopo\(\); \}, \[destino, voltarAoTopo\]\)/);
  assert.match(s, /<ConfigPainel [^>]*aoTrocarFiltro=\{topo\}/);
});

test('Configuração: toda troca de grupo passa pelo aviso de troca (volta ao topo)', () => {
  // sem níveis desde 12/12/2026 (tudo junto por grupo, "Opções avançadas" no fim): o grupo segue avisando a troca.
  const s = tela('AdminConfig.tsx');
  assert.match(s, /const escolher = \(grupo: string\) => \{\s+setEscolha\(escolherGrupo\(data\.itens, grupo\)\);\s+aoTrocarFiltro\?\.\(\);\s+\};/);
  assert.doesNotMatch(s, /onPress=\{\(\) => setGrupo\(/, 'chip de filtro chamando setGrupo direto não volta ao topo');
  assert.doesNotMatch(s, /onPress=\{\(\) => setEscolha\(/, 'nem setEscolha direto');
});
