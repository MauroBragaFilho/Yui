import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ler = (nome) => fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'screens', nome), 'utf8').replace(/\r\n/g, '\n');

test('IA: permitir conversas pessoais confirma com o nome do provedor; bloquear não; toggles com useOcupado', () => {
  const s = ler('AdminAi.tsx');
  assert.match(s, /import \{ useOcupado \}/);
  assert.match(s, /if \(!permitir\) \{ aplicar\(\); return; \}\s+confirmAction\(`Permitir conversas pessoais em \$\{c\.label\}\?`, `\$\{c\.label\} poderá atender conversas privadas: recebe o texto dessas conversas e as lembranças pessoais que a Yui usar para responder\.`/);
  assert.match(s, /testID=\{`ai-private-\$\{c\.id\}`\}[\s\S]*?onPress=\{alternarConversasPessoais\}/);
  assert.equal((s.match(/useOcupado\(\)/g) ?? []).length, 2, 'os dois cartões');
  assert.equal((s.match(/await rodar\(chave,/g) ?? []).length, 2);
  assert.equal((s.match(/loading=\{ocupado === 'toggle'\}/g) ?? []).length, 2, 'Ligar/Desligar nos dois cartões');
});

test('Planos: Recusar confirma com o plano e a consequência, sem chave da DM', () => {
  const s = ler('AdminPlanos.tsx');
  assert.match(s, /if \(!aprovar\) \{\s+confirmAction\(\s+`Recusar o plano \$\{p\.id\.slice\(0, 12\)\}\?`,\s+'A Yui não executará este plano\.',\s+\(\) => \{ setChave\(null\); enviarDecisao\(p, false\); \},\s+'Recusar',/);
  assert.doesNotMatch(s, /recusar não pede nenhuma das duas/);
  assert.match(s, /recusar pede só a confirmação/);
  assert.match(s, /confirmAction\(c\.titulo, c\.mensagem, \(\) => \{ pedirChave\(p\); \}, c\.sim\)/, 'aprovar continua igual');
});

test('Rádio: Pular/Pausar/Retomar/Parar com trava; Tirar da call confirma o servidor e é dangerOutline', () => {
  const s = ler('AdminOps.tsx');
  assert.match(s, /await rodarAcao\(action, async \(\) => \{/);
  for (const a of ['pause', 'resume', 'skip', 'stop', 'leave']) assert.match(s, new RegExp(`loading=\{ocupado === '${a}'\}`), a);
  assert.match(s, /label="Tirar da call"\s+variant="dangerOutline"/);
  assert.match(s, /`Retirar a Yui da call em \$\{s\.guildName \?\? `servidor \$\{s\.guildId\}`\}\?`/);
  assert.match(s, /'O rádio será encerrado e a fila atual será perdida\.',\s+\(\) => act\('leave'\),\s+'Retirar',\s+\)\}/);
});

test('Tarefas: pausar, retomar e cancelar (tarefa e objetivo) passam pela trava', () => {
  const s = ler('AdminTarefas.tsx');
  assert.match(s, /await rodar\(`\$\{alvo\}-\$\{id\}-\$\{acao\}`/);
  assert.equal((s.match(/disabled=\{ocupado !== null\}/g) ?? []).length, 6);
  for (const k of ['tarefa-${t.id}-pausar', 'tarefa-${t.id}-retomar', 'objetivo-${o.id}-pausar', 'objetivo-${o.id}-retomar']) assert.ok(s.includes(k), k);
});

test('Chat: Nova conversa confirma só quando há mensagens', () => {
  const s = ler('ChatScreen.tsx');
  assert.match(s, /if \(messages\.length === 0\) \{ newConversation\(\); return; \}\s+confirmAction\('Iniciar uma nova conversa\?', 'O histórico desta conversa será removido deste aparelho\. As memórias da Yui e os registros do servidor não são apagados\.'/);
  assert.match(s, /testID="btn-new-chat"[^>]*onPress=\{pedirNovaConversa\}/);
});

test('avisos acessíveis: as telas de ação usam AvisoDeResultado (ícone + texto, aria-live) e mantêm os testIDs', () => {
  const usa = (nome, ids = []) => {
    const s = ler(nome);
    assert.match(s, /AvisoDeResultado/, nome);
    for (const id of ids) assert.ok(s.includes(`testID="${id}"`), `${nome} ${id}`);
  };
  usa('AdminConfig.tsx');
  usa('AdminScreen.tsx', ['restart-msg']);
  usa('AdminGuildExtras.tsx');
  usa('OverviewScreen.tsx', ['morning-msg']);
  usa('AdminTarefas.tsx', ['tarefas-msg']);
  usa('AdminAi.tsx');
  usa('AdminOps.tsx');
  usa('AdminPlanos.tsx', ['planos-resposta']);
});

test('avisos: resposta de plano que a regra recusou (atencao) não aparece como sucesso; ações usam AvisoDeResultado', () => {
  const s = ler('AdminPlanos.tsx');
  assert.match(s, /resposta\.tom === 'ok' \|\| resposta\.tom === 'neutro' \? 'ok' : 'erro'/);
  for (const [tela, id] of [['AdminGuild.tsx', ''], ['AdminMonitores.tsx', 'monitores-msg'], ['AdminTransparencia.tsx', 'continuidade-msg'], ['AdminGoogle.tsx', 'google-resultado'], ['AdminGta.tsx', '']]) {
    const t = ler(tela);
    assert.match(t, /<AvisoDeResultado/, tela);
    if (id) assert.match(t, new RegExp(`<AvisoDeResultado testID="${id}"`), tela);
  }
});
