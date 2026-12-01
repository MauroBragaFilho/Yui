// Laboratório da Yui: a DECISÃO de excluir da cópia por segredo (src/core/laboratorio/detectorCopia.js + scripts/laboratorio/copiar-para-lab.mjs; parecer da Liz de 01/12/2026).
// Formatos conhecidos excluem em qualquer arquivo; a heurística `configuracao` só em arquivo de configuração; em código e documentação a `credencial-generica` pega a atribuição
// de um nome estrito de credencial a um literal suspeito; a REVARREDURA da cópia tira o que escapou entre a origem e a cópia. O `ocultarSegredos` (Desktop e servidor) NÃO muda.
// Só pastas temporárias; o único programa é o git local (a cópia ganha um git novo). Sem rede.
// Os segredos de mentira são montados por concatenação ou escape Unicode, para não disparar a varredura de segredos do GitHub (veja também .github/secret_scanning.yml).
// Execução: npm run test:laboratoriocopiasegredos   (node tests/test-laboratorio-copia-segredos.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-lab-segredos-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); } catch { /* inofensivo */ } });

const D = await import('../src/core/laboratorio/detectorCopia.js');
const C = await import('../scripts/laboratorio/copiar-para-lab.mjs');
const { ocultarSegredos } = await import('../src/core/desktop/segredos.js');

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

// valores falsos de segredo, nunca escritos por inteiro no código-fonte
const X = (n, c = 'A') => c.repeat(n);
const FORMATOS = {
  aws: `${'AKIA'}${X(12, 'Q')}${'TEST'}`, // montado: nunca um AKIA... inteiro no fonte (o GitHub alertava a chave de exemplo da AWS)
  github: `ghp_${X(36, 'a')}`,
  anthropic: `sk-ant-api03-${X(40, 'a')}`,
  openai: `sk-${X(48, 'a')}`,
  google: `AIza${X(35, 'B')}`,
  groq: `gsk_${X(40, 'c')}`,
  huggingface: `hf_${X(34, 'd')}`,
  slack: `${'xox'}b-${X(10, '1')}-${X(10, 'k')}`,
  stripe: `sk_live_${X(24, 'e')}`,
  yui: `ydk_a_${X(43, 'i')}`,
  jwt: `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.${X(20, 'g')}`,
  discord: `MTA1NTUyNzY5ODc2NTQzMjE5.GaBcDe.${X(30, 'h')}`,
  bearer: `Authorization: Bearer ${X(40, 'k')}`,
  'senha-em-url': `postgres://usuario:${'SenhaFalsa' + '123'}@host.invalid/banco`,
  'chave-privada': `${'-----BEGIN RSA PRIV' + 'ATE KEY-----'}\n${X(60, 'Q')}\n${'-----END RSA PRIV' + 'ATE KEY-----'}`,
};
const lerArvore = (dir) => {
  const out = [];
  const anda = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === '.git') continue; const f = path.join(d, e.name); if (e.isDirectory()) anda(f); else out.push(path.relative(dir, f).replace(/\\/g, '/')); } };
  anda(dir);
  return out.sort();
};
let contador = 0;
/** Monta um projeto de mentira com os arquivos dados, copia e devolve { copiados, excluidos (arquivo -> entrada), r }. */
function copiar(arquivos, opcoes = {}) {
  contador += 1;
  const nome = `p${contador}`;
  const origem = path.join(tmp, 'origem', nome);
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    const f = path.join(origem, ...rel.split('/'));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, conteudo);
  }
  const r = C.copiarProjeto({ nome, caminho: origem }, path.join(tmp, 'destino'), { listarArquivos: () => Object.keys(arquivos), ...opcoes });
  const excluidos = Object.fromEntries(r.foraPorSegredo.map((s) => [s.arquivo, s]));
  return { copiados: lerArvore(r.pasta).filter((a) => a !== C.MANIFESTO), excluidos, r };
}

console.log('Laboratório: detecção de segredos da cópia');

await test('código e documentação legítimos SEM segredo são COPIADOS (falsos positivos da regra antiga)', () => {
  const legitimos = {
    'src/a.js': "const chave = item.id;\nconst lista = { chave: 'clientes', private: true, tokens: 1500 };\nconst maxTokens = 8192;\nconst CHAVE_RE = /x/;\n",
    'src/b.ts': 'class A {\n  private readonly x = 1;\n  private y: string;\n}\n',
    'package.json': '{\n  "name": "x",\n  "private": true,\n  "version": "1.0.0"\n}\n',
    'docs/discord.md': 'Use o token do Discord no .env (DISCORD_TOKEN=...) e reinicie.\nDISCORD_TOKEN=cole-aqui\n',
    'src/ui.js': "const t = { titulo: 'Digite sua senha', dica: \"Informe a senha do app\" };\n",
    'src/refs.js': 'const c = { token: process.env.X, senha: config.senha, password: process.env.SENHA, apiKey: cfg.apiKey };\n',
    'src/amostras.py': 'senha = "<sua-senha-aqui>"\ntoken = "your_token_here"\napi_key = "${API_KEY}"\npassword = "changeme-agora"\nsecret = "xxxxxxxxxxxx"\n',
    'src/metadados.js': "const o = { apiKeyEnv: 'GROQ_API_KEY', TOKEN_RE: 'padrao-do-token', tokenPath: '/etc/yui/token.txt', url: 'https://exemplo.com/token' };\n",
    'src/numeros.js': "const o = { token: '12345678901234', senha: 123456789 };\n",
    'src/curto.js': "const o = { senha: 'abc', token: 'curto' };\n",
    'src/comparacao.js': "if (token === 'valor-comparado-aqui') { x(); }\nconst ok = valido ? 'token-recusado' : 'token-aceito-aqui';\n",
    'src/camel.js': "const tokenizer = 'um-valor-qualquer'; const chaveDoMapa = 'abcdefghijkl';\n",
    'src/rotulo.js': "const l = { password: 'Password', token: 'token' };\n",
  };
  const { copiados, excluidos } = copiar(legitimos);
  assert.deepEqual(Object.keys(excluidos), [], `excluídos por engano: ${JSON.stringify(excluidos)}`);
  assert.deepEqual(copiados, Object.keys(legitimos).sort());
  // e a regra ANTIGA (ocultarSegredos) continua escondendo para a IA: não mudou
  assert.ok(ocultarSegredos("const x = { chave: 'valor-qualquer-aqui' };").ocultos.some((o) => o.tipo === 'configuracao'));
});

await test('credenciais genéricas simuladas em código e documentação ficam FORA, com tipo credencial-generica e sem o valor no relatório', () => {
  const arquivos = {
    'src/a.js': 'const senha = "minha-senha-real";\n',
    'src/b.py': 'token = "valor-secreto-aqui"\n',
    'src/c.cpp': 'std::string password = "S3nh4!Forte2026";\n',
    'docs/d.md': '```\nAPI_KEY = "' + 'a8f5f167f44f4964e6c998dee827110c' + '"\n```\n',
    'scripts/e.ps1': "$senha = 'Pa55w0rd-Real'\n",
    'src/f.ts': 'export const apiToken = `crase-de-segredo-1`;\nconst x = { accessToken: "abcdefgh12345678" };\n',
    'src/g.java': 'private static final String CLIENT_SECRET = "segredo-do-cliente";\n',
    'src/h.js': "const dados = { key: 'f3Kq9ZxT2mLp8WvB4nYc' };\n", // nome fraco + alta entropia
    'src/ok.js': 'export const a = 1;\n',
  };
  const { copiados, excluidos } = copiar(arquivos);
  assert.deepEqual(copiados, ['src/ok.js']);
  for (const rel of Object.keys(arquivos).filter((r) => r !== 'src/ok.js')) {
    assert.ok(excluidos[rel], `deveria sair: ${rel}`);
    assert.deepEqual(excluidos[rel].tipos, ['credencial-generica'], rel);
    assert.ok(excluidos[rel].credenciaisGenericas.length >= 1 && excluidos[rel].credenciaisGenericas.every((g) => g.nome && g.tamanho >= 8), rel);
  }
  assert.deepEqual(excluidos['src/a.js'].credenciaisGenericas, [{ nome: 'senha', tamanho: 16, linha: 1 }]);
  assert.deepEqual(excluidos['src/b.py'].credenciaisGenericas.map((g) => g.nome), ['token']);
  // o relatório (o arquivo gravado) nunca leva o valor
  const rel = JSON.parse(fs.readFileSync(C.gravarRelatorio(copiar(arquivos).r, tmp), 'utf8'));
  const texto = JSON.stringify(rel);
  for (const v of ['minha-senha-real', 'valor-secreto-aqui', 'S3nh4!Forte2026', 'a8f5f167f44f4964e6c998dee827110c', 'Pa55w0rd-Real', 'segredo-do-cliente']) assert.ok(!texto.includes(v), 'valor no relatório');
  assert.ok(texto.includes('credencial-generica'));
});

await test('formatos conhecidos excluem em QUALQUER extensão (.txt, .cpp, .md, .json, .py, .ps1, sem extensão)', () => {
  const arquivos = {};
  const exts = ['txt', 'cpp', 'md', 'json', 'py', 'ps1'];
  let i = 0;
  for (const [tipo, valor] of Object.entries(FORMATOS)) {
    const ext = exts[i % exts.length]; i += 1;
    arquivos[`dados/${tipo}.${ext}`] = ext === 'json' ? JSON.stringify({ campo: valor }) : `// anotação\n${valor}\n`;
  }
  arquivos['dados/sem-extensao'] = `x ${FORMATOS.github}\n`;
  arquivos['dados/limpo.txt'] = 'nada aqui\n';
  const { copiados, excluidos } = copiar(arquivos);
  assert.deepEqual(copiados, ['dados/limpo.txt']);
  for (const tipo of Object.keys(FORMATOS)) {
    const rel = Object.keys(arquivos).find((a) => a.startsWith(`dados/${tipo}.`));
    assert.ok(excluidos[rel], `deveria sair: ${tipo}`);
    assert.ok(excluidos[rel].tipos.includes(tipo), `${tipo}: ${excluidos[rel].tipos}`);
  }
  // as quatro extensões pedidas, explicitamente
  for (const ext of ['txt', 'cpp', 'md', 'json']) assert.ok(Object.keys(arquivos).some((a) => a.endsWith(`.${ext}`) && excluidos[a]), ext);
  assert.ok(excluidos['dados/sem-extensao']);
});

await test('arquivos de configuração: a heurística `configuracao` vale (json, yaml, toml, ini, conf, cfg, properties, xml)', () => {
  const arquivos = {
    'config.json': '{ "apiToken": "abc123def456" }\n',
    'app.yaml': 'banco:\n  password: segredo123\n',
    'app.yml': 'secret: valor-do-segredo\n',
    'a.toml': 'api_key = "chave-do-toml-123"\n',
    'a.ini': '[x]\npassword=senha-do-ini-123\n',
    'a.conf': 'token = abcdef123456\n',
    'a.cfg': 'SECRET=valor-do-cfg-123\n',
    'a.properties': 'db.password=valor-do-properties\n',
    'a.xml': '<c><x password="senha-do-xml-123"/></c>\n',
    'limpo.json': '{ "private": true, "tokens": 1500, "maxTokens": 8192 }\n',
    'limpo.yaml': 'private: true\ntokens: 1500\n',
  };
  const { copiados, excluidos } = copiar(arquivos);
  assert.deepEqual(copiados, ['limpo.json', 'limpo.yaml']);
  assert.ok(excluidos['config.json'].tipos.includes('configuracao'));
  assert.ok(excluidos['app.yaml'].tipos.includes('configuracao'));
  for (const rel of Object.keys(arquivos).filter((r) => !r.startsWith('limpo'))) assert.ok(excluidos[rel], rel);
  // a MESMA linha de configuração em código NÃO sai pela heurística genérica larga (sem aspas e sem literal suspeito)
  const { copiados: c2 } = copiar({ 'src/x.js': 'segredoAtual = tokenDaSessao;\n// SECRET=abcdef123456 no .env\n' });
  assert.deepEqual(c2, ['src/x.js']);
});

await test('arquivo .env* e nomes sensíveis continuam saindo pela regra de nome', () => {
  const { copiados, r } = copiar({ '.env': 'A=1\n', '.env.local': 'B=2\n', 'src/ok.js': 'export const a = 1;\n' });
  assert.deepEqual(copiados, ['src/ok.js']);
  assert.equal(r.foraPorRegra.length, 2);
  assert.ok(D.ehArquivoDeConfiguracao('.env.production') && D.ehArquivoDeConfiguracao('a/b/c.YAML') && !D.ehArquivoDeConfiguracao('a.js') && !D.ehArquivoDeConfiguracao('a.md'));
});

await test('REVARREDURA: segredo que aparece na cópia depois da origem sai da cópia, com achadoNaRevarredura e aviso em destaque', () => {
  const injetar = (destino) => {
    fs.writeFileSync(path.join(destino, 'src', 'injetado.txt'), `x ${FORMATOS.github}\n`);
    fs.writeFileSync(path.join(destino, 'src', 'injetado.js'), 'const senha = "senha-injetada-1";\n');
    fs.writeFileSync(path.join(destino, 'src', 'ok-injetado.js'), 'export const b = 2;\n');
  };
  const { copiados, excluidos, r } = copiar({ 'src/a.js': 'export const a = 1;\n' }, { aposMontarCopia: injetar });
  assert.deepEqual(copiados, ['src/a.js', 'src/ok-injetado.js']);
  for (const rel of ['src/injetado.txt', 'src/injetado.js']) {
    assert.equal(excluidos[rel]?.achadoNaRevarredura, true, rel);
    assert.ok(!fs.existsSync(path.join(r.pasta, ...rel.split('/'))), `${rel} ainda na cópia`);
  }
  assert.ok(excluidos['src/injetado.txt'].tipos.includes('github'));
  assert.deepEqual(excluidos['src/injetado.js'].tipos, ['credencial-generica']);
  assert.equal(excluidos['src/a.js'], undefined);
  const aviso = C.avisoDaRevarredura(r.foraPorSegredo).join('\n');
  assert.match(aviso, /!!! ATENÇÃO !!!/);
  assert.match(aviso, /src\/injetado\.txt/);
  assert.ok(!aviso.includes(FORMATOS.github) && !aviso.includes('senha-injetada-1'));
  assert.deepEqual(C.avisoDaRevarredura([{ arquivo: 'x', tipos: ['y'] }]), []);
  assert.ok(r.manifesto.excluidosPorSegredo >= 2);
});

await test('detectorCopia: nome, valor e entropia', () => {
  for (const n of ['senha', 'password', 'passwd', 'pwd', 'secret', 'token', 'TOKEN', 'apiToken', 'access_token', 'api_key', 'apikey', 'apiKey', 'API_KEY', 'access_key', 'client_secret', 'clientSecret', 'private_key', 'credential', 'auth_token', 'bearer', 'DISCORD_TOKEN', 'tokenAtual', '$senha', 'authtoken', 'x-yui-token']) assert.equal(D.classificarNome(n), 'estrito', n);
  for (const n of ['chave', 'private', 'tokens', 'chaveCliente', 'CHAVE_RE', 'maxTokens', 'max_tokens', 'apiKeyEnv', 'modoToken', 'tokenizer', 'itemId', 'privado']) assert.equal(D.classificarNome(n), null, n);
  assert.equal(D.classificarNome('key'), 'fraco');
  assert.equal(D.valorSuspeito('valor-secreto-aqui', 'estrito'), true, 'entropia baixa com nome estrito');
  assert.equal(D.valorSuspeito('curto', 'estrito'), false);
  assert.equal(D.valorSuspeito('tem espaco no meio', 'estrito'), false);
  assert.equal(D.valorSuspeito('123456789012', 'estrito'), false);
  assert.equal(D.valorSuspeito('/etc/yui/token.txt', 'estrito'), false);
  assert.equal(D.valorSuspeito('https://exemplo.com/a', 'estrito'), false);
  assert.equal(D.valorSuspeito('${SEGREDO_AQUI}', 'estrito'), false);
  assert.equal(D.valorSuspeito('GROQ_API_KEY', 'estrito'), false);
  assert.equal(D.valorSuspeito('f3Kq9ZxT2mLp8WvB4nYc', 'fraco'), true, 'alta entropia');
  assert.equal(D.valorSuspeito('apenas-palavras-longas', 'fraco'), false, 'nome fraco sem alta entropia');
  assert.ok(D.entropia('aaaa') < 0.1 && D.entropia('f3Kq9ZxT2mLp8WvB4nYc') >= 3.5);
  // falso positivo ACEITO e documentado: nome de cabeçalho com literal de 8+ caracteres
  assert.equal(D.decidirSegredoParaCopia("const h = { 'x-yui-token': 'cabecalho-do-token' };\n", 'a.js').excluir, true);
  // decisão: config vs. código
  assert.equal(D.decidirSegredoParaCopia('SECRET=abcdef123456\n', 'a.ini').excluir, true);
  assert.equal(D.decidirSegredoParaCopia('SECRET=abcdef123456\n', 'a.js').excluir, false);
});

console.log(`\n${passed} testes ok`);
