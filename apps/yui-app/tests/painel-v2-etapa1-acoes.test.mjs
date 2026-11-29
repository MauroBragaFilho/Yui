import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ler = (nome) => fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'screens', nome), 'utf8').replace(/\r\n/g, '\n');

test('IA: permitir conversas pessoais confirma com o nome do provedor; bloquear não; toggles com useOcupado', () => {
  const s = ler('AdminAi.tsx');
  assert.match(s, /import \{ useOcupado \}/);
  assert.match(s, /if \(!permitir\) \{ aplicar\(\); return; \}\s+confirmAction\(`Permitir conversas pessoais em \$\{c\.label\}\?`, `\$\{c\.label\} passará a receber suas conversas pessoais e memória\.`/);
  assert.match(s, /testID=\{`ai-private-\$\{c\.id\}`\}[\s\S]*?onPress=\{alternarConversasPessoais\}/);
  assert.equal((s.match(/useOcupado\(\)/g) ?? []).length, 2, 'os dois cartões');
  assert.equal((s.match(/await rodar\(chave,/g) ?? []).length, 2);
  assert.equal((s.match(/loading=\{ocupado === 'toggle'\}/g) ?? []).length, 2, 'Ligar/Desligar nos dois cartões');
});

test('Planos: Recusar confirma com o plano e a consequência, sem chave da DM', () => {
  const s = ler('AdminPlanos.tsx');
  assert.match(s, /if \(!aprovar\) \{\s+confirmAction\(\s+`Recusar o plano \$\{p\.id\.slice\(0, 12\)\}\?`,\s+'[^']*não vai executar[^']*',\s+\(\) => \{ setChave\(null\); enviarDecisao\(p, false\); \},\s+'Recusar',/);
  assert.doesNotMatch(s, /recusar não pede nenhuma das duas/);
  assert.match(s, /recusar pede só a confirmação/);
  assert.match(s, /confirmAction\(c\.titulo, c\.mensagem, \(\) => \{ pedirChave\(p\); \}, c\.sim\)/, 'aprovar continua igual');
});

test('Rádio: Pular/Pausar/Retomar/Parar com trava; Tirar da call confirma o servidor e é dangerOutline', () => {
  const s = ler('AdminOps.tsx');
  assert.match(s, /await rodarAcao\(action, async \(\) => \{/);
  for (const a of ['pause', 'resume', 'skip', 'stop', 'leave']) assert.match(s, new RegExp(`loading=\{ocupado === '${a}'\}`), a);
  assert.match(s, /label="Tirar da call"\s+variant="dangerOutline"/);
  assert.match(s, /`Tirar a Yui da call em \$\{s\.guildName \?\? `servidor \$\{s\.guildId\}`\}\?`/);
  assert.match(s, /'Tirar da call',\s+\)\}/);
});

test('Tarefas: pausar, retomar e cancelar (tarefa e objetivo) passam pela trava', () => {
  const s = ler('AdminTarefas.tsx');
  assert.match(s, /await rodar\(`\$\{alvo\}-\$\{id\}-\$\{acao\}`/);
  assert.equal((s.match(/disabled=\{ocupado !== null\}/g) ?? []).length, 6);
  for (const k of ['tarefa-${t.id}-pausar', 'tarefa-${t.id}-retomar', 'objetivo-${o.id}-pausar', 'objetivo-${o.id}-retomar']) assert.ok(s.includes(k), k);
});

test('Chat: Nova conversa confirma só quando há mensagens', () => {
  const s = ler('ChatScreen.tsx');
  assert.match(s, /if \(messages\.length === 0\) \{ newConversation\(\); return; \}\s+confirmAction\('Começar uma nova conversa\?', 'O histórico desta conversa some deste aparelho\.'/);
  assert.match(s, /testID="btn-new-chat"[^>]*onPress=\{pedirNovaConversa\}/);
});
