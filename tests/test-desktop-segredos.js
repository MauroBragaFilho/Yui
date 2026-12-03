// Yui Desktop: SEGREDOS OCULTOS antes de ir para a IA (src/core/desktop/segredos.js; ligado em agente.js lerCauda, ferramentasServidor.js executarLaco, conversas.js e rotas.js).
// Só dublês: modelo falso, armazenamento temporário, sem Discord e sem rede (só 127.0.0.1 deste teste).
// Execução: npm run test:desktopsegredos   (node tests/test-desktop-segredos.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-desktop-segredos-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false',
  LOG_LEVEL: 'error', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'),
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_DESKTOP_AGENTE_MODELO']) delete process.env[k];

const { ocultarSegredos, somarOcultos, REGRA_DO_SEGREDO_OCULTO } = await import('../src/core/desktop/segredos.js');
const { buildContext } = await import('../src/core/permissions.js');
const { despacharRotaDesktop, criarFioDoDesktop } = await import('../src/core/desktop/rotas.js');
const A = await import('../src/core/desktop/agente.js');
const K = await import('../src/core/desktop/conversas.js');
const S = await import('../src/core/desktop/ferramentasServidor.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };
const oc = (t) => ocultarSegredos(t);
const X = (n, c = 'A') => c.repeat(n);

console.log('Segredos ocultos antes de ir para a IA');

await test('formatos conhecidos: cada um vira [segredo oculto: tipo] e o valor some', () => {
  const casos = [
    ['aws', '\u0041KIAIOSFODNN7EXAMPLE'], ['aws', '\u0041SIAIOSFODNN7EXAMPLE'],
    ['github', `ghp_${X(36, 'a')}`], ['github', `gho_${X(36, 'b')}`], ['github', `ghu_${X(36, 'c')}`], ['github', `ghs_${X(36, 'd')}`], ['github', `ghr_${X(36, 'e')}`], ['github', `github_pat_${X(30, 'f')}_${X(20, 'g')}`],
    ['openai', `sk-${X(48, 'a')}`], ['openai', `sk-proj-${X(40, 'a')}_${X(10, 'b')}`], ['anthropic', `sk-ant-api03-${X(40, 'a')}`],
    ['google', `AIza${X(35, 'B')}`], ['groq', `gsk_${X(40, 'c')}`], ['huggingface', `hf_${X(34, 'd')}`],
    ['slack', '\u0078oxb-1234567890-abcdefghij'], ['slack', '\u0078oxp-1234567890-abcdefghij'], ['stripe', `sk_live_${X(24, 'e')}`], ['stripe', `rk_live_${X(24, 'f')}`],
    ['jwt', `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.${X(20, 'g')}`],
    ['discord', `MTA1NTUyNzY5ODc2NTQzMjE5.GaBcDe.${X(30, 'h')}`],
    ['yui', `ydk_a_${X(43, 'i')}`], ['yui', `ydk_r_${X(43, 'j')}`],
    ['bearer', `Authorization: Bearer ${X(40, 'k')}`],
  ];
  for (const [tipo, bruto] of casos) {
    const r = oc(`antes ${bruto} depois`);
    assert.deepEqual(r.ocultos.map((o) => o.tipo), [tipo], bruto);
    assert.match(r.texto, new RegExp(`^antes .*\\[segredo oculto: ${tipo}\\] depois$`), bruto);
    const valor = bruto.replace(/^Authorization: Bearer /, '');
    assert.ok(!r.texto.includes(valor), `o valor sumiu: ${tipo}`);
  }
});

await test('bloco de chave privada (até o END, e sem END quando o resultado foi cortado) e senha em URL (só a senha)', () => {
  let r = oc('a\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nQQQQ\n-----END OPENSSH PRIVATE KEY-----\nb');
  assert.equal(r.texto, 'a\n[segredo oculto: chave-privada]\nb');
  r = oc('-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\nresto sem fim');
  assert.equal(r.texto, '[segredo oculto: chave-privada]');
  r = oc('postgres://admin:S3nh4Forte!@db.exemplo.com:5432/app e https://user:abc123@host.dev/x');
  assert.equal(r.texto, 'postgres://admin:[segredo oculto: senha-em-url]@db.exemplo.com:5432/app e https://user:[segredo oculto: senha-em-url]@host.dev/x');
  assert.equal(oc('https://exemplo.com:8080/caminho e https://u:${SENHA}@h.dev').ocultos.length, 0);
});

await test('linhas de .env e config: só o VALOR sai, o nome fica (SECRET, TOKEN, PASSWORD, PASSWD, PWD, API_KEY, APIKEY, PRIVATE, CLIENT_SECRET, SENHA, CHAVE, ACCESS_KEY)', () => {
  const nomes = ['MY_SECRET', 'GITHUB_TOKEN', 'DB_PASSWORD', 'DB_PASSWD', 'DB_PWD', 'OPENAI_API_KEY', 'STRIPEAPIKEY', 'PRIVATE_THING', 'CLIENT_SECRET', 'SENHA_BANCO', 'CHAVE_X', 'AWS_ACCESS_KEY'];
  for (const n of nomes) assert.equal(oc(`${n}=hunter2valor99`).texto, `${n}=[segredo oculto: configuracao]`, n);
  assert.equal(oc('"password": "minhaSenhaSecreta1"').texto, '"password": "[segredo oculto: configuracao]"');
  assert.equal(oc("api_key: 'abc-123-def-456'").texto, "api_key: '[segredo oculto: configuracao]'");
  assert.equal(oc('export TOKEN=abc123def456\nOUTRA=1').texto, 'export TOKEN=[segredo oculto: configuracao]\nOUTRA=1');
  assert.equal(oc('{"client_secret": "abc123xyz789", "name": "x"}').texto, '{"client_secret": "[segredo oculto: configuracao]", "name": "x"}');
});

await test('SEM falso positivo: hash de commit, UUID, sha256/sha512 de lockfile, base64 de imagem, números e código que só cita o nome', () => {
  const imagem = `data:image/png;base64,${Buffer.alloc(3000, 7).toString('base64')}`;
  const limpos = [
    'commit 3f786850e387550fdab836ed7e6dc881de23001b (HEAD -> main)', 'id 123e4567-e89b-12d3-a456-426614174000',
    `"integrity": "sha512-${Buffer.alloc(64, 9).toString('base64')}"`, `resolved sha256-${Buffer.alloc(32, 3).toString('base64')}`, imagem,
    'max_tokens: 8192', '"max_tokens": 4096,', 'const token = process.env.GITHUB_TOKEN;', 'apiKey: string,', 'private readonly cache: Map', 'password = getPassword()',
    'TOKEN=${GITHUB_TOKEN}', 'API_KEY=<sua chave>', 'senha: ***', '"private": true', 'tokens=1500', 'npm@10.9.0 e task-runner-abcdefghijklmnopqrstuvwxyz', 'AIza curto', 'hf_ não é token',
  ];
  for (const t of limpos) { const r = oc(t); assert.equal(r.texto, t, t.slice(0, 60)); assert.deepEqual(r.ocultos, []); }
  // base64 enorme com um "AIza" dentro não vira segredo
  assert.deepEqual(oc(`${X(500, 'Q')}AIza${X(35, 'Z')}${X(500, 'Q')}`).ocultos, []);
});

await test('SEM falso positivo de CAMINHO (03/12, Braga Boost): chave do registro, disco, rede, relativo e pasta pessoal não são segredo; o segredo de verdade continua oculto', () => {
  const caminhos = [
    "$ChaveGpu = 'HKCU:\\Software\\Microsoft\\DirectX\\UserGpuPreferences'", // o caso real: "Chave" no nome, caminho do registro no valor
    '$ChaveJogo = "HKLM:\\SOFTWARE\\Microsoft\\GameBar"', 'CHAVE_REG=HKEY_CURRENT_USER\\Software\\X', 'chave: HKCU\\Software\\Y',
    "$chave = 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Z'", 'chave_cert = "C:\\Users\\x\\certificado.txt"', 'TOKEN_PATH=D:/dados/arquivo.json',
    'SENHA_ARQ=\\\\servidor\\compartilhado\\senha.txt', 'TOKEN_FILE=./config/arquivo.json', 'SECRET_DIR=../segredos-de-teste', 'PRIVATE_KEY_PATH=~/.config/x',
  ];
  for (const t of caminhos) { const r = oc(t); assert.equal(r.texto, t, t); assert.deepEqual(r.ocultos, []); }
  // o mesmo nome com valor que NÃO é caminho continua oculto
  assert.equal(oc("$ChaveApi = 'abc123def456ghi'").texto, "$ChaveApi = '[segredo oculto: configuracao]'");
  assert.equal(oc('CHAVE_X=hunter2valor99').texto, 'CHAVE_X=[segredo oculto: configuracao]');
  assert.equal(oc('PASSWORD=C:senha99').texto, 'PASSWORD=[segredo oculto: configuracao]'); // "C:" sem barra não é caminho
  // a regra do agente proíbe copiar o marcador para um arquivo
  assert.match(REGRA_DO_SEGREDO_OCULTO, /Nunca escreva o marcador num arquivo, comando ou parâmetro/);
});

await test('contagem por tipo, idempotência, entradas estranhas e texto grande rápido', () => {
  const r = oc(`a \u0041KIAIOSFODNN7EXAMPLE b \u0041KIAIOSFODNN7EXAMPLF c ghp_${X(36, 'a')}`);
  assert.deepEqual(r.ocultos, [{ tipo: 'aws', quantidade: 2 }, { tipo: 'github', quantidade: 1 }]);
  assert.equal(oc(r.texto).texto, r.texto); assert.deepEqual(oc(r.texto).ocultos, []);
  for (const v of [undefined, null, 5, {}, '', 'curto']) assert.deepEqual(oc(v).ocultos, []);
  assert.equal(oc(5).texto, 5);
  assert.deepEqual(somarOcultos([{ tipo: 'a', quantidade: 1 }], [{ tipo: 'a', quantidade: 2 }, { tipo: 'b', quantidade: 1 }]), [{ tipo: 'a', quantidade: 3 }, { tipo: 'b', quantidade: 1 }]);
  const grande = `${X(60_000, 'x')}\n${'linha normal de log com token_count 5\n'.repeat(1500)}`;
  const t0 = Date.now(); oc(grande); assert.ok(Date.now() - t0 < 1500, 'sem retrocesso quadrático');
});

await test('lerCauda: o resultado de ferramenta sai sem segredo (só o último lote entra na contagem); a fala do dono NÃO muda', () => {
  const msgs = [
    { role: 'user', content: `minha chave é ghp_${X(36, 'z')}, não esconda` },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Read', arguments: '{"path":".env"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: `OPENAI_API_KEY=sk-${X(48, 'q')}\nPORTA=3000` },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'Bash', arguments: '{"command":"env"}' } }] },
    { role: 'tool', tool_call_id: 'c2', content: `\u0041KIAIOSFODNN7EXAMPLE e ghp_${X(36, 'y')}` },
  ];
  const cauda = A.lerCauda(msgs);
  assert.equal(cauda[1].content, 'OPENAI_API_KEY=[segredo oculto: openai]\nPORTA=3000');
  assert.equal(cauda[3].content, '[segredo oculto: aws] e [segredo oculto: github]');
  assert.deepEqual(cauda.ocultos, [{ tipo: 'aws', quantidade: 1 }, { tipo: 'github', quantidade: 1 }]);
  assert.ok(!Object.keys(cauda).includes('ocultos'));
  assert.equal(msgs[0].content.includes(`ghp_${X(36, 'z')}`), true);
});

await test('prompt: a regra do [segredo oculto] está no REGRAS_DO_AGENTE', () => {
  assert.ok(A.REGRAS_DO_AGENTE.includes(REGRA_DO_SEGREDO_OCULTO));
  assert.match(A.REGRAS_DO_AGENTE, /segredo oculto/); assert.match(A.REGRAS_DO_AGENTE, /nunca tente adivinhar nem pe[çc]a o valor/);
});

await test('executarLaco: o resultado de uma yui_* sai sem segredo antes de entrar nas mensagens e na memória do turno; a contagem volta em `ocultos`', async () => {
  let n = 0; const vistas = [];
  const chamar = async (msgs) => { vistas.push(msgs); n += 1; return n === 1 ? { message: { content: '', tool_calls: [{ id: 'm1', type: 'function', function: { name: 'yui_pesquisa_web', arguments: '{"consulta":"x"}' } }] } } : { message: { content: 'pronto' } }; };
  const r = await S.executarLaco({
    chamar, normalizar: A.normalizarMensagemDoModelo, mensagens: [{ role: 'system', content: 's' }, { role: 'user', content: 'pesquisa' }], toolsApp: [], nomesApp: new Set(),
    toolsServidor: [{ type: 'function', function: { name: 'yui_pesquisa_web' } }],
    executar: async () => ({ conteudo: `achei: GROQ_API_KEY=gsk_${X(30, 'm')} e hf_${X(34, 'n')}`, decisao: 'allow', executou: true }),
  });
  assert.equal(r.novos[1].content, 'achei: GROQ_API_KEY=[segredo oculto: groq] e [segredo oculto: huggingface]');
  assert.ok(!JSON.stringify(vistas[1]).includes('gsk_'));
  assert.deepEqual(r.ocultos, [{ tipo: 'groq', quantidade: 1 }, { tipo: 'huggingface', quantidade: 1 }]);
});

await test('conversas: o resultado de ferramenta guardado (e o que volta ao modelo) sai sem segredo; a fala do dono fica como veio', () => {
  const dir = path.join(tmp, 'conv');
  const store = K.criarConversas({ env: { DATABASE_DIR: dir } });
  const id = 'abcdef012345abcdef012345';
  const fala = `guarde esta chave ghp_${X(36, 'p')} por favor`;
  store.anexarTurno(id, {
    fala,
    trilha: [
      { role: 'assistant', content: null, tool_calls: [{ id: 'a1', type: 'function', function: { name: 'Read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'a1', content: 'DB_PASSWORD=umaSenha123abc\n\u0041KIAIOSFODNN7EXAMPLE' },
    ],
    resposta: 'ok',
  });
  const c = store.obter(id);
  assert.equal(c.mensagens[0].content, fala);
  assert.equal(c.mensagens[2].content, 'DB_PASSWORD=[segredo oculto: configuracao]\n[segredo oculto: aws]');
  const arquivo = fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).find((f) => f.endsWith(`${id}.json`));
  assert.ok(arquivo && !fs.readFileSync(arquivo, 'utf8').includes('umaSenha123abc'));
  // conversa gravada antes (com segredo no disco): a leitura para o prompt também esconde
  const velha = { ...c, mensagens: [c.mensagens[0], c.mensagens[1], { ...c.mensagens[2], content: `TOKEN=abcdef123456 e ghp_${X(36, 'w')}` }, c.mensagens[3]] };
  assert.equal(store.mensagensParaOPrompt(velha).find((m) => m.role === 'tool').content, 'TOKEN=[segredo oculto: configuracao] e [segredo oculto: github]');
});

await test('rota ponta a ponta: a cauda do app chega ao modelo SEM segredo, a contagem vai ao registro (sem o valor) e a fala do dono passa inteira', async () => {
  const CTX = { ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-seg-1', userId: DONO }, canal: 'desktop:owner' };
  const linhas = []; const chamadasDoModelo = [];
  const deps = {
    ligado: () => true, agora: () => new Date('2026-11-30T15:00:00Z'), cache: { em: 0, valor: null }, montarMemoria: () => '', capturar: () => {}, servidor: null, fio: criarFioDoDesktop(),
    registrarSegredos: (l) => linhas.push(l),
    modeloAgente: async (a) => { chamadasDoModelo.push(a); return { message: { role: 'assistant', content: 'li o arquivo' }, usage: null }; },
  };
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: CTX, deps }).then((t) => { if (!t) { res.writeHead(418); res.end('{}'); } });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const fala = `leia o .env (minha chave de teste é ghp_${X(36, 'k')})`;
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/v1/desktop/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'yui', tools: [{ type: 'function', function: { name: 'Read', parameters: { type: 'object' } } }],
        messages: [{ role: 'user', content: fala },
          { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'Read', arguments: '{"path":".env"}' } }] },
          { role: 'tool', tool_call_id: 'call_1', content: 'SECRET_KEY=valorSuperSecreto99\n\u0041KIAIOSFODNN7EXAMPLE' }],
      }),
    });
    assert.equal(r.status, 200);
    const enviado = JSON.stringify(chamadasDoModelo[0].messages);
    assert.ok(!enviado.includes('valorSuperSecreto99') && !enviado.includes('\u0041KIAIOSFODNN7EXAMPLE'), 'o resultado de ferramenta não leva segredo');
    assert.ok(enviado.includes('[segredo oculto: configuracao]') && enviado.includes('[segredo oculto: aws]'));
    assert.ok(enviado.includes(`ghp_${X(36, 'k')}`), 'a fala do dono não muda');
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0].evento, 'segredos_ocultos'); assert.equal(linhas[0].total, 2); assert.deepEqual(linhas[0].tipos, { configuracao: 1, aws: 1 });
    assert.ok(!JSON.stringify(linhas).includes('valorSuperSecreto99') && !JSON.stringify(linhas).includes('AKIA'));
    assert.match(chamadasDoModelo[0].messages[0].content, /segredo oculto/);
  } finally { srv.close(); }
});

console.log(`\n${passed} testes OK`);
process.exit(0);
