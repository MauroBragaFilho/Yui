// Live dos amigos, etapa 2 (perfil e consentimento): docs/fases/LIVE_AMIGOS_ETAPA2_RELATORIO.md. Critério da Liz: "pronto quando o perfil e os consentimentos
// estiverem documentados e testados, sem permissões implícitas". Nada toca o Discord, a IA nem o YouTube de verdade.
// Execução: npm run test:liveamigosetapa2
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useIsolatedDatabaseDir, assertNotRealDatabaseDir } from './helpers/isolatedDatabaseDir.js';

const isolated = useIsolatedDatabaseDir('yui-live-amigos2-');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-live-amigos2-cwd-'));
process.chdir(work);
const OWNER = '111111111111111111';
const AMIGO = '222222222222222222';
const AMIGO2 = '333333333333333333';
const OUTRO = '444444444444444444';
const CANAL = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CANAL2 = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const POLITICA_URL = 'https://exemplo.github.io/yui/privacidade';
const PROVEDOR = 'Provedor Teste';
process.env.YUI_OWNER_ID = OWNER;
process.env.YUI_AUDIT_FILE = path.join(work, 'logs', 'audit.jsonl');
delete process.env.YUI_POLICY_MODE;
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { config } = await import('../src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const { criarServicoLiveAmigos, TEXTOS, minimizarParaProvedor } = await import('../src/core/liveAmigos/servico.js');
const { criarStoreLiveAmigos, NOME_VINCULOS, NOME_DIARIO, NOME_PERFIS, NOME_PASTA_PERFIS, nomeDoArquivoDoPerfil } = await import('../src/core/liveAmigos/store.js');
const { conferirLiveAmigos, consentimentoVale, ACOES } = await import('../src/core/liveAmigos/camada.js');
const { reconhecerFrase, FRASES_DE_AMIGO, lerMudancasDePerfil } = await import('../src/core/liveAmigos/frases.js');
const perfil = await import('../src/core/liveAmigos/perfil.js');
const { urlSegura, ipBloqueado, verificarPoliticaNoAr } = await import('../src/core/liveAmigos/politicaUrl.js');
const { createPolicyEngine } = await import('../src/core/security/policyEngine.js');
const { MATRIX } = await import('../src/core/security/permissionMatrix.js');
const { audit, verifyAudit } = await import('../src/core/audit.js');
const { portaA } = await import('../src/discord/liveAmigosDiscord.js');
const backup = await import('../src/core/memory/backup.js');

let passed = 0;
let finished = false;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const ehDono = (id) => String(id) === OWNER;
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const eventos = (nome) => linhasDaAuditoria().filter((e) => e.event === nome);
let relogio = Date.parse('2026-12-01T12:00:00Z');
const agora = () => relogio;
let contador = 0;

function montar({ pasta = null, modo = 'observe', ligado = true, politica = POLITICA_URL, provedor = PROVEDOR, falhar = () => {}, gravar = undefined, readOnly = false, verificarPolitica = undefined } = {}) {
  const dir = pasta ?? fs.mkdtempSync(path.join(isolated.dir, `caso-${++contador}-`));
  const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_AMIGOS: ligado ? 'true' : 'false' };
  if (politica) env.YUI_LIVE_AMIGOS_POLITICA_URL = politica; else delete env.YUI_LIVE_AMIGOS_POLITICA_URL;
  if (provedor) env.YUI_LIVE_AMIGOS_PROVEDOR = provedor; else delete env.YUI_LIVE_AMIGOS_PROVEDOR;
  const avisos = [];
  const store = criarStoreLiveAmigos({ env, ...(gravar ? { gravar } : {}) });
  const engine = createPolicyEngine({ env: { YUI_POLICY_MODE: modo }, auditFn: audit, readOnly: () => readOnly });
  const s = criarServicoLiveAmigos({ env, store, engine, ehDono, agora, logger: quiet, falhar, avisar: async (a) => { avisos.push(a); return true; }, limparDm: async () => ({ feito: true }), ...(verificarPolitica ? { verificarPolitica } : {}) });
  return { s, dir, env, store, avisos };
}
const clicar = (s, userId, r, i = 0) => s.botao({ userId, customId: r.botoes[i].customId });
const lerArquivo = (dir, nome) => (fs.existsSync(path.join(dir, nome)) ? JSON.parse(fs.readFileSync(path.join(dir, nome), 'utf8')) : null);

async function autorizar(m, discordId = AMIGO, canal = CANAL) {
  const r = await m.s.comando({ userId: OWNER, texto: `autoriza amigo da live ${discordId} canal ${canal}` });
  const f = await clicar(m.s, OWNER, r);
  assert.match(f.texto, /Pronto: amigo autorizado/);
  return f.codigo;
}
const folga = () => { relogio += 16 * 60_000; }; // fora da janela do limite de 3 pedidos em 15 min (nenhum token fica pendente aqui)
async function consentir(m, userId = AMIGO) {
  folga();
  const r = await m.s.comando({ userId, texto: 'aceitar os termos da live' });
  assert.ok(r.botoes, `pediu o aceite: ${r.texto}`);
  const f = await clicar(m.s, userId, r);
  assert.match(f.texto, /Anotado: você concordou/);
}
const mudar = async (m, userId, texto) => {
  folga();
  const r = await m.s.comando({ userId, texto: `mudar meu perfil da live: ${texto}` });
  assert.ok(r.botoes, `pediu confirmação: ${r.texto}`);
  return clicar(m.s, userId, r);
};

// ── Revisão da Liz (28/11/2026): ajudantes dos testes novos ──
const pronto = async (m, discordId = AMIGO, canal = CANAL) => { const c = await autorizar(m, discordId, canal); await consentir(m, discordId); return c; };
const espiao = () => { const s = { chamadas: [], enviar: async (p) => { s.chamadas.push(p); return { resposta: 'oi' }; } }; return s; };
const lento = () => { let liberar; const trava = new Promise((r) => { liberar = r; }); const s = { chamadas: [], liberar: () => liberar(), enviar: async (p) => { s.chamadas.push(p); await trava; return { resposta: 'tarde demais' }; } }; return s; };
const motorObserve = () => createPolicyEngine({ env: { YUI_POLICY_MODE: 'observe' }, auditFn: audit, readOnly: () => false });
/** Outro serviço (reinício, outra configuração) sobre o MESMO store e a mesma pasta. */
const servicoCom = (m, envExtra = {}, extra = {}) => criarServicoLiveAmigos({ env: { ...m.env, ...envExtra }, store: m.store, engine: motorObserve(), ehDono, agora, logger: quiet, avisar: async () => true, limparDm: async () => ({ feito: true }), ...extra });
const processar = (s, codigo, provedor, o = {}) => s.processarMensagem({ codigo, canalId: CANAL, texto: 'oi pessoal, tudo bem?', enviarAoProvedor: provedor.enviar, ...o });
/** Todos os arquivos da pasta, inclusive os da pasta dos perfis: [nome relativo, texto]. */
const todosOsArquivos = (dir, pre = '') => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? todosOsArquivos(path.join(dir, e.name), `${pre}${e.name}/`) : [[`${pre}${e.name}`, fs.readFileSync(path.join(dir, e.name), 'utf8')]]));
/** O arquivo do perfil de um vínculo (um por perfil). */
const arqPerfil = (dir, codigo) => path.join(dir, NOME_PASTA_PERFIS, `${codigo}.json`);
const perfisNaPasta = (dir) => (fs.existsSync(path.join(dir, NOME_PASTA_PERFIS)) ? fs.readdirSync(path.join(dir, NOME_PASTA_PERFIS)).sort() : []);

try {
  console.log('Frases, perfil e política (funções puras)');
  await test('frases: o amigo pede termos, perfil e retirada; o dono não ganha nada a mais; conversa comum não é frase', () => {
    assert.equal(reconhecerFrase('ver os termos da live').acao, 'consentir');
    assert.equal(reconhecerFrase('Aceitar os termos da live!').acao, 'consentir');
    assert.equal(reconhecerFrase('retirar meu consentimento da live').acao, 'retirar_consentimento');
    assert.equal(reconhecerFrase('ver meu perfil da live').acao, 'ver_perfil');
    assert.equal(reconhecerFrase('mudar meu perfil da live: puxar assunto pouco').acao, 'mudar_perfil');
    for (const a of ['consentir', 'retirar_consentimento', 'ver_perfil', 'mudar_perfil', 'apagar_meus_dados']) assert.ok(FRASES_DE_AMIGO.has(a));
    for (const a of ['autorizar', 'listar', 'revogar', 'recomecar']) assert.ok(!FRASES_DE_AMIGO.has(a), `${a} segue só do dono`);
    assert.equal(reconhecerFrase('eu aceito tudo'), null);
    assert.equal(reconhecerFrase('quero ver o perfil de outro amigo da live'), null);
  });
  await test('perfil: lista fechada; qualquer pedaço fora da lista invalida a frase inteira (nada aplicado pela metade)', () => {
    const ok = lerMudancasDePerfil('puxar assunto pouco; so responder quando me chamam sim; evitar politica, outros jogos e spoilers');
    assert.deepEqual(ok, { mudancas: { puxarAssunto: 'pouco', soChamado: true, evitar: ['politica', 'outros-jogos', 'spoilers'] }, formatoInvalido: false });
    assert.deepEqual(lerMudancasDePerfil('evitar nada').mudancas, { evitar: [] });
    for (const ruim of ['', 'puxar assunto muito', 'puxar assunto pouco; jeito de falar formal', 'evitar politica, futebol', 'evitar politica, politica', 'so responder quando me chamam talvez', 'puxar assunto pouco; puxar assunto desligado', 'tom: engraçado']) {
      assert.equal(lerMudancasDePerfil(ruim).formatoInvalido, true, `"${ruim}" deveria ser recusado`);
    }
  });
  await test('perfil: o padrão é o mais contido, só aceita valores da lista e não tem jeito de falar', () => {
    assert.deepEqual({ ...perfil.PERFIL_PADRAO }, { puxarAssunto: 'pouco', soChamado: false, evitar: [] });
    assert.equal(perfil.perfilValido(perfil.PERFIL_PADRAO), true);
    for (const ruim of [null, {}, { puxarAssunto: 'muito', soChamado: false, evitar: [] }, { puxarAssunto: 'pouco', soChamado: 'sim', evitar: [] }, { puxarAssunto: 'pouco', soChamado: false, evitar: ['futebol'] }, { puxarAssunto: 'pouco', soChamado: false, evitar: ['politica', 'politica'] }]) {
      assert.equal(perfil.perfilValido(ruim), false);
    }
    assert.deepEqual(perfil.CHAVES_DO_PERFIL.filter((k) => /tom|jeito|persona|estilo/i.test(k)), []);
    assert.equal(perfil.aplicarMudancas(null, { puxarAssunto: 'muito' }), null);
    assert.deepEqual(perfil.aplicarMudancas({ puxarAssunto: 'padrao', soChamado: true, evitar: ['spoilers'] }, { evitar: ['politica'] }), { puxarAssunto: 'padrao', soChamado: true, evitar: ['politica'] });
    const previa = perfil.previaDoPerfil({ puxarAssunto: 'desligado', soChamado: true, evitar: ['religiao'] });
    assert.match(previa, /só responde a quem chamar/);
    assert.match(previa, /nunca puxa assunto/);
    assert.match(previa, /religião/);
    assert.match(previa, /não muda com o perfil/);
  });
  await test('política: só vale https bem formado e com provedor; o texto da Liz traz as 8 seções, o provedor e as três URLs, em partes que cabem no Discord', () => {
    const env = (url, ...resto) => ({ YUI_LIVE_AMIGOS_POLITICA_URL: url, YUI_LIVE_AMIGOS_PROVEDOR: resto.length ? resto[0] : PROVEDOR });
    for (const ruim of [undefined, '', '   ', 'http://x.github.io/p', 'ftp://x.io/p', 'x.github.io/p', 'https://x y.io/p', 'https://user:senha@x.io/p', 'https://localhost/p', `https://x.io/${'a'.repeat(400)}`]) {
      assert.equal(perfil.politicaPublicada(env(ruim)), null, `${ruim} não vale`);
    }
    for (const semProvedor of [undefined, '', '  ', 'x', 'a'.repeat(61), 'Provedor <script>', 'linha\noutra']) {
      assert.equal(perfil.politicaPublicada(env(POLITICA_URL, semProvedor)), null, `provedor ${JSON.stringify(semProvedor)} não vale: sem provedor, sem aceite`);
    }
    const p = perfil.politicaPublicada(env(POLITICA_URL));
    assert.deepEqual(p, { url: POLITICA_URL, versao: perfil.POLITICA_VERSAO, provedor: PROVEDOR });
    const partes = perfil.partesDoConsentimento(p);
    const texto = partes.join('\n');
    assert.ok(partes.length >= 2 && partes.every((x) => x.length < 1900), `cabem no limite do Discord (${partes.map((x) => x.length)})`);
    assert.match(texto, /^Termos de Participação — Yui Live com Amigos \(versão 1\)/);
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) assert.ok(texto.includes(`\n${n}. `), `seção ${n}`);
    for (const trecho of [`<${POLITICA_URL}>`, `<${perfil.LINK_TERMOS_YOUTUBE}>`, `<${perfil.LINK_PRIVACIDADE_GOOGLE}>`, `na nuvem (${PROVEDOR})`, /Mauro Braga, proprietário do sistema/, /inteligência artificial externo/, /O nome do canal não é armazenado/, /o proprietário da Yui não o consulta/, /retirar meu consentimento da live/, /apagar meus dados da live/, /vínculo suspenso/, /Nenhuma das duas exige autorização do proprietário/, /não é consentimento para tratamento de dados/, /Ao selecionar Concordo/]) {
      assert.ok(typeof trecho === 'string' ? texto.includes(trecho) : trecho.test(texto), `o texto cita ${trecho}`);
    }
    assert.ok(!texto.includes('{PROVEDOR}') && !texto.includes('<URL>'));
    const info = perfil.partesDoConsentimento(p, { aceite: false }).join('\n');
    assert.ok(!/Ao selecionar Concordo/.test(info), 'a versão de informação não pede o Concordo');
    const longo = perfil.partesDoConsentimento({ url: `https://x.io/${'a'.repeat(280)}`, versao: 12, provedor: 'P'.repeat(60) });
    assert.ok(longo.every((x) => x.length < 1900), `mesmo com URL e provedor longos, cada parte cabe (${longo.map((x) => x.length)})`);
  });
  await test('URL da política: https obrigatório; recusa localhost, *.local, IPs locais e privados (v4 e v6, inclusive em formas disfarçadas) e destinos sem ponto', () => {
    const mal = ['http://exemplo.github.io/p', 'https://localhost/p', 'https://LOCALHOST./p', 'https://app.localhost/p', 'https://yui.local/p', 'https://nas.lan/p', 'https://intranet/p',
      'https://127.0.0.1/p', 'https://127.1/p', 'https://2130706433/p', 'https://0x7f.0.0.1/p', 'https://10.0.0.5/p', 'https://172.16.0.1/p', 'https://172.31.255.255/p', 'https://192.168.1.10/p',
      'https://169.254.169.254/latest', 'https://[::1]/p', 'https://[fc00::1]/p', 'https://[fd12:3456::1]/p', 'https://[fe80::1]/p', 'https://[::ffff:127.0.0.1]/p', 'https://8.8.8.8/p',
      'https://user@exemplo.io/p', 'javascript:alert(1)', 'file:///etc/passwd', 'https://exemplo..io/p x'];
    for (const u of mal) assert.equal(urlSegura(u), null, `${u} recusada`);
    assert.ok(urlSegura('https://exemplo.github.io/yui/privacidade'));
    assert.ok(urlSegura('https://172.32.0.1.exemplo.io/p'), 'nome de site que só começa parecido com IP é nome de site');
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.0.1', '169.254.1.1', '0.0.0.0', '::1', 'fc00::1', 'fd00::2', 'fe80::1', '::ffff:10.0.0.1', 'isto-nao-e-ip']) assert.equal(ipBloqueado(ip), true, ip);
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111']) assert.equal(ipBloqueado(ip), false, ip);
  });
  await test('política no ar: segue só redirecionamento seguro; recusa destino local, DNS que resolve para IP privado, status ruim, muitos saltos e queda', async () => {
    const resp = (status, location) => ({ status, headers: { get: (k) => (String(k).toLowerCase() === 'location' ? location ?? null : null) }, body: { cancel: async () => {} } });
    const publico = async () => ['185.199.108.153'];
    const roda = (mapa, resolver = publico) => verificarPoliticaNoAr(POLITICA_URL, { resolver, fetchFn: async (url, op) => { assert.equal(op.redirect, 'manual', 'nunca segue sozinho'); const r = mapa[url]; if (r instanceof Error) throw r; return r ?? resp(404); } });
    assert.deepEqual(await roda({ [POLITICA_URL]: resp(200) }), { ok: true, motivo: null });
    assert.equal((await roda({ [POLITICA_URL]: resp(301, 'https://www.exemplo.github.io/yui/privacidade'), 'https://www.exemplo.github.io/yui/privacidade': resp(200) })).ok, true, 'redirecionamento seguro');
    for (const destino of ['http://exemplo.github.io/p', 'https://localhost/admin', 'https://127.0.0.1/p', 'https://192.168.0.1/p', 'https://[::1]/p', 'https://169.254.169.254/latest/meta-data', 'ftp://x.io/p']) {
      const r = await roda({ [POLITICA_URL]: resp(302, destino) });
      assert.deepEqual([r.ok, r.motivo], [false, 'redirecionamento-inseguro'], destino);
    }
    assert.equal((await roda({ [POLITICA_URL]: resp(200) }, async () => ['10.0.0.8'])).motivo, 'dns-local', 'o nome do site resolve para IP privado');
    assert.equal((await roda({ [POLITICA_URL]: resp(200) }, async () => ['185.199.108.153', '127.0.0.1'])).motivo, 'dns-local', 'qualquer resposta privada barra');
    assert.equal((await roda({ [POLITICA_URL]: resp(200) }, async () => { throw new Error('dns'); })).motivo, 'indisponivel');
    assert.equal((await roda({ [POLITICA_URL]: resp(404) })).motivo, 'status');
    assert.equal((await roda({ [POLITICA_URL]: resp(500) })).ok, false);
    assert.equal((await roda({ [POLITICA_URL]: new Error('rede') })).motivo, 'indisponivel');
    const laco = { [POLITICA_URL]: resp(302, 'https://b.exemplo.io/p'), 'https://b.exemplo.io/p': resp(302, 'https://c.exemplo.io/p'), 'https://c.exemplo.io/p': resp(302, 'https://d.exemplo.io/p'), 'https://d.exemplo.io/p': resp(302, 'https://e.exemplo.io/p'), 'https://e.exemplo.io/p': resp(200) };
    assert.equal((await roda(laco)).motivo, 'muitos-saltos');
    assert.equal((await verificarPoliticaNoAr('http://exemplo.io/p', { fetchFn: async () => { throw new Error('não deveria buscar'); } })).motivo, 'url-insegura');
  });

  console.log('Camada obrigatória e matriz');
  await test('camada: consentir e perfil só do PRÓPRIO vínculo; o dono não consente nem muda perfil por ninguém', () => {
    const pol = { url: POLITICA_URL, versao: 1, provedor: PROVEDOR };
    const sem = { codigo: 'amigo-aaaaaaaaaaaaaaaa', discordId: AMIGO, canalId: CANAL, estado: 'ativo' };
    const com = { ...sem, consentimento: { versao: 1, aceitoEm: '2026-12-01T00:00:00.000Z', provedor: PROVEDOR } };
    const c = (acao, o) => conferirLiveAmigos(acao, { interruptor: true, politica: pol, agora: relogio, ...o });
    assert.equal(c('consentir', { userId: OWNER, ehDono: true, vinculos: [sem] }).motivo, 'sem-vinculo', 'o dono não tem vínculo: não consente pelo amigo');
    assert.equal(c('consentir', { userId: OUTRO, vinculos: [sem] }).motivo, 'sem-vinculo');
    assert.equal(c('consentir', { userId: AMIGO, vinculos: [sem], alvo: { codigo: 'amigo-bbbbbbbbbbbbbbbb' } }).motivo, 'vinculo-de-outro');
    assert.equal(c('consentir', { userId: AMIGO, vinculos: [sem] }).ok, true);
    assert.equal(c('consentir', { userId: AMIGO, vinculos: [com] }).motivo, 'ja-consentiu');
    assert.equal(c('consentir', { userId: AMIGO, vinculos: [{ ...sem, estado: 'encerrando' }] }).motivo, 'sem-vinculo');
    assert.equal(c('consentir', { userId: AMIGO, vinculos: [sem], bloqueados: new Set([sem.codigo]) }).motivo, 'sem-vinculo');
    assert.equal(c('consentir', { userId: AMIGO, vinculos: [sem], interruptor: false }).motivo, 'desligado');
    assert.equal(c('consentir', { userId: AMIGO, vinculos: [sem], politica: null }).motivo, 'politica-nao-publicada');
    for (const acao of ['ver_perfil', 'mudar_perfil']) {
      const alvo = { perfil: perfil.PERFIL_PADRAO };
      assert.equal(c(acao, { userId: AMIGO, vinculos: [sem], alvo }).motivo, 'sem-consentimento', `${acao}: autorizar não é consentir`);
      assert.equal(c(acao, { userId: AMIGO, vinculos: [com], alvo }).ok, true);
      assert.equal(c(acao, { userId: OWNER, ehDono: true, vinculos: [com], alvo }).motivo, 'sem-vinculo', `${acao}: nem o dono mexe no perfil do amigo`);
      assert.equal(c(acao, { userId: AMIGO, vinculos: [com], alvo, interruptor: false }).motivo, 'desligado');
      assert.equal(c(acao, { userId: AMIGO, vinculos: [com], alvo, politica: { url: POLITICA_URL, versao: 2 } }).motivo, 'sem-consentimento', `${acao}: política nova exige novo aceite`);
      assert.equal(c(acao, { userId: AMIGO, vinculos: [{ ...com, consentimento: { versao: 1 } }], alvo }).motivo, 'sem-consentimento', 'aceite torto não vale');
    }
    assert.equal(c('mudar_perfil', { userId: AMIGO, vinculos: [com], alvo: { perfil: { puxarAssunto: 'muito', soChamado: false, evitar: [] } } }).motivo, 'perfil-invalido');
    assert.equal(c('mudar_perfil', { userId: AMIGO, vinculos: [com], alvo: { perfil: null } }).motivo, 'perfil-invalido');
    assert.equal(consentimentoVale(com, pol, relogio), true);
    assert.equal(consentimentoVale(com, null), false);
  });
  await test('camada: tirar o consentimento nunca é bloqueado (interruptor desligado e política fora do ar não impedem)', () => {
    const com = { codigo: 'amigo-aaaaaaaaaaaaaaaa', discordId: AMIGO, canalId: CANAL, estado: 'ativo', consentimento: { versao: 1, aceitoEm: 'x' } };
    assert.equal(conferirLiveAmigos('retirar_consentimento', { userId: AMIGO, vinculos: [com], interruptor: false, politica: null }).ok, true);
    assert.equal(conferirLiveAmigos('retirar_consentimento', { userId: AMIGO, vinculos: [{ ...com, consentimento: undefined }], interruptor: false }).motivo, 'sem-consentimento');
    assert.equal(conferirLiveAmigos('retirar_consentimento', { userId: OUTRO, vinculos: [com], interruptor: true }).motivo, 'sem-vinculo');
  });
  await test('matriz: quatro linhas novas propostas; dar aceite e mudar perfil gravam estado (modifies), retirar não; ver só lê', () => {
    for (const a of ['consentir', 'retirar_consentimento', 'ver_perfil', 'mudar_perfil']) assert.equal(MATRIX.get(ACOES[a])?.proposed, true, a);
    assert.equal(MATRIX.get('live_amigos.consentir').modifies, true);
    assert.equal(MATRIX.get('live_amigos.mudar_perfil').modifies, true);
    assert.equal(MATRIX.get('live_amigos.retirar_consentimento').modifies, false);
    assert.equal(MATRIX.get('live_amigos.ver_perfil').modifies, false);
  });

  console.log('Consentimento');
  await test('autorizar NÃO é consentir: o vínculo nasce sem aceite, nada vale, e a lista do dono mostra "termos pendentes"', async () => {
    const m = montar();
    const codigo = await autorizar(m);
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
    assert.equal(await m.s.perfilParaLive(codigo), null, 'sem aceite, o perfil não vale para a live');
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' })).texto, /ainda não aceitou os termos/);
    const lista = await m.s.comando({ userId: OWNER, texto: 'lista os amigos da live' });
    assert.match(lista.texto, /termos pendentes/);
    assert.equal(m.avisos.length, 0, 'ninguém é avisado nem convidado por DM: o amigo é quem pede os termos');
  });
  await test('a frase não consente: só o clique em "Concordo", e o aceite guarda a versão e a data', async () => {
    const m = montar();
    const codigo = await autorizar(m);
    const r = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    assert.equal(r.botoes[0].label, 'Concordo');
    assert.ok(r.texto.includes(POLITICA_URL) && r.texto.includes(perfil.LINK_TERMOS_YOUTUBE));
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined, 'a frase sozinha não consentiu');
    const f = await clicar(m.s, AMIGO, r);
    assert.match(f.texto, /versão 1/);
    assert.deepEqual(m.store.lerVinculos()[0].consentimento, { versao: 1, aceitoEm: new Date(relogio).toISOString(), provedor: PROVEDOR });
    assert.equal(m.store.lerVinculos()[0].codigo, codigo);
    const e = eventos('LIVE_CONSENT_GRANTED').at(-1);
    assert.equal(e.resultado, 'concluido');
    assert.equal(e.vinculo, codigo);
    assert.equal(e.politica, 1);
    assert.deepEqual(await m.s.perfilParaLive(codigo), { codigo, versao: 0, puxarAssunto: 'pouco', soChamado: false, evitar: [] });
    assert.match((await m.s.comando({ userId: OWNER, texto: 'lista os amigos da live' })).texto, /termos aceitos \(versão 1\)/);
  });
  await test('o dono não consente em nome do amigo: o clique dele no botão do amigo é recusado e a frase do dono não acha vínculo', async () => {
    const m = montar();
    await autorizar(m);
    const r = await m.s.comando({ userId: AMIGO, texto: 'ver os termos da live' });
    const alheio = await clicar(m.s, OWNER, r);
    assert.match(alheio.texto, /não é sua/);
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
    const doDono = await m.s.comando({ userId: OWNER, texto: 'aceitar os termos da live' });
    assert.equal(doDono.botoes, undefined);
    assert.match(doDono.texto, /Não achei esse vínculo/);
    assert.ok((await clicar(m.s, AMIGO, r)).texto.length, 'o amigo ainda consegue, uma vez');
    assert.match((await clicar(m.s, AMIGO, r)).texto, /venceu/, 'clique duplicado não aceita de novo');
  });
  await test('sem política publicada: nenhum termo é mostrado e nada é aceito (nem por um botão que ficou de antes)', async () => {
    const m = montar({ politica: null });
    await autorizar(m);
    const r = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    assert.equal(r.botoes, undefined);
    assert.match(r.texto, /falta publicar a política/);
    // botão emitido com a política no ar e clicado depois que ela saiu
    const com = montar();
    await autorizar(com);
    const pedido = await com.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    const semPolitica = criarServicoLiveAmigos({ env: { ...com.env, YUI_LIVE_AMIGOS_POLITICA_URL: '' }, store: com.store, engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'observe' }, auditFn: audit, readOnly: () => false }), ehDono, agora, logger: quiet });
    // o token vive na memória do serviço que o emitiu: outro serviço não o conhece
    assert.match((await clicar(semPolitica, AMIGO, pedido)).texto, /venceu/);
    assert.equal(com.store.lerVinculos()[0].consentimento, undefined);
  });
  await test('interruptor desligado: não se consente nem se mexe no perfil; retirar o consentimento e apagar os dados continuam', async () => {
    const m = montar();
    await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'puxar assunto desligado');
    const off = { ...m.env, YUI_LIVE_AMIGOS: 'false' };
    const s = criarServicoLiveAmigos({ env: off, store: m.store, engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'observe' }, auditFn: audit, readOnly: () => false }), ehDono, agora, logger: quiet, avisar: async () => true });
    for (const t of ['ver meu perfil da live', 'mudar meu perfil da live: puxar assunto padrao', 'aceitar os termos da live']) {
      const r = await s.comando({ userId: AMIGO, texto: t });
      assert.equal(r.botoes, undefined, t);
      assert.match(r.texto, /desligada/, t);
    }
    assert.equal(await s.perfilParaLive(m.store.lerVinculos()[0].codigo), null, 'desligado, o perfil não vale para a live');
    folga();
    const ret = await s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    assert.match((await clicar(s, AMIGO, ret)).texto, /Pronto: seu consentimento/);
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
    assert.equal(m.store.lerPerfis().length, 0);
  });
  await test('o motor só aperta: somente leitura nega dar aceite e mudar perfil, mas nunca retirar; "off" e "observe" não afrouxam a camada', async () => {
    const m = montar();
    await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar spoilers');
    const ro = montar({ pasta: m.dir, modo: 'enforce', readOnly: true });
    assert.equal((await ro.s.comando({ userId: AMIGO, texto: 'mudar meu perfil da live: evitar politica' })).botoes, undefined, 'mudar perfil negado em somente leitura');
    assert.match((await ro.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' })).texto, /spoilers/, 'ver continua');
    const ret = await ro.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    assert.match((await clicar(ro.s, AMIGO, ret)).texto, /Pronto: seu consentimento/, 'retirar funciona sempre');
    const novo = montar({ modo: 'off' });
    await autorizar(novo);
    novo.env.YUI_LIVE_AMIGOS = 'false';
    const desligado = criarServicoLiveAmigos({ env: { ...novo.env, YUI_LIVE_AMIGOS: 'false' }, store: novo.store, engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'off' }, auditFn: audit, readOnly: () => false }), ehDono, agora, logger: quiet });
    assert.equal((await desligado.comando({ userId: AMIGO, texto: 'aceitar os termos da live' })).botoes, undefined, 'motor "off" não transforma a negação da camada em autorização');
    const ro2 = montar({ modo: 'enforce', readOnly: true });
    await autorizar(montar({ pasta: ro2.dir }));
    assert.equal((await ro2.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' })).botoes, undefined, 'somente leitura nega dar o aceite');
  });
  await test('política com versão nova: o aceite antigo deixa de valer e o perfil não vale para a live até concordar de novo', async () => {
    const m = montar();
    const codigo = await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar religiao');
    assert.ok(await m.s.perfilParaLive(codigo));
    const lista = m.store.lerVinculos();
    lista[0].consentimento.versao = 0; // como se o texto tivesse mudado depois do aceite
    m.store.gravarVinculos(lista);
    assert.equal(await m.s.perfilParaLive(codigo), null);
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'mudar meu perfil da live: evitar politica' })).texto, /ainda não aceitou os termos desta versão/);
    assert.ok((await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' })).botoes, 'pode concordar de novo');
  });

  console.log('Perfil');
  await test('ver o perfil: padrão contido e prévia em frases fixas; só o dele, sem ID de ninguém e sem dado do dono', async () => {
    const m = montar();
    await autorizar(m);
    await autorizar(m, AMIGO2, CANAL2);
    await consentir(m);
    const r = await m.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' });
    assert.match(r.texto, /este é o padrão/);
    assert.match(r.texto, /puxar pouco assunto/);
    assert.match(r.texto, /Como a Yui vai se comportar/);
    for (const proibido of [OWNER, AMIGO, AMIGO2, CANAL, CANAL2, 'amigo-', 'Braga: ', 'YUI_']) assert.ok(!r.texto.includes(proibido), `a resposta não leva ${proibido}`);
    assert.equal(r.botoes, undefined);
    assert.equal(eventos('live_amigos.ver_perfil').at(-1).resultado, 'permitido');
  });
  await test('mudar o perfil: só vale depois do clique, valida no servidor, versiona e cada amigo tem o seu isolado', async () => {
    const m = montar();
    const cA = await autorizar(m);
    const cB = await autorizar(m, AMIGO2, CANAL2);
    await consentir(m, AMIGO);
    await consentir(m, AMIGO2);
    const pedido = await m.s.comando({ userId: AMIGO, texto: 'mudar meu perfil da live: puxar assunto desligado; so responder quando me chamam sim; evitar politica, spoilers' });
    assert.match(pedido.texto, /próxima live/);
    assert.equal(m.store.lerPerfis().length, 0, 'antes do clique nada foi gravado');
    assert.match((await clicar(m.s, AMIGO, pedido)).texto, /versão 1/);
    assert.deepEqual(await m.s.perfilParaLive(cA), { codigo: cA, versao: 1, puxarAssunto: 'desligado', soChamado: true, evitar: ['politica', 'spoilers'] });
    assert.deepEqual(await m.s.perfilParaLive(cB), { codigo: cB, versao: 0, puxarAssunto: 'pouco', soChamado: false, evitar: [] }, 'o outro amigo continua no padrão');
    const b = await m.s.comando({ userId: AMIGO2, texto: 'ver meu perfil da live' });
    assert.ok(!/desligado|política|spoilers/i.test(b.texto.split('Como a Yui')[0]), 'o perfil de A não aparece para B');
    assert.match((await mudar(m, AMIGO, 'evitar religiao')).texto, /versão 2/);
    assert.deepEqual((await m.s.perfilParaLive(cA)).evitar, ['religiao']);
    assert.equal((await m.s.perfilParaLive(cA)).puxarAssunto, 'desligado', 'o que não foi pedido continua');
    for (const ruim of ['mudar meu perfil da live: puxar assunto muito', 'mudar meu perfil da live: jeito de falar formal', 'mudar meu perfil da live']) {
      folga();
      const r = await m.s.comando({ userId: AMIGO, texto: ruim });
      assert.equal(r.botoes, undefined, ruim);
      assert.match(r.texto, /Não entendi o perfil/);
    }
    assert.equal((await m.s.perfilParaLive(cA)).versao, 2);
    // perfil gravado só com campos da lista fechada
    for (const p of m.store.lerPerfis()) assert.deepEqual(Object.keys(p).sort(), ['atualizadoEm', 'codigo', 'evitar', 'puxarAssunto', 'soChamado', 'versao']);
    // o clique de outro não muda nada
    const alheio = await m.s.comando({ userId: AMIGO2, texto: 'mudar meu perfil da live: evitar spoilers' });
    assert.match((await clicar(m.s, AMIGO, alheio)).texto, /não é sua/);
  });
  await test('quem não tem vínculo recebe só "não achei"; o terceiro não vê nem muda nada', async () => {
    const m = montar();
    await autorizar(m);
    await consentir(m);
    for (const t of ['ver meu perfil da live', 'mudar meu perfil da live: evitar politica', 'retirar meu consentimento da live', 'ver os termos da live']) {
      folga();
      const r = await m.s.comando({ userId: OUTRO, texto: t });
      assert.equal(r.botoes, undefined, t);
      assert.match(r.texto, /Não achei esse vínculo/);
    }
    assert.equal(m.store.lerPerfis().length, 0);
    assert.ok(m.store.lerVinculos()[0].consentimento, 'o aceite do amigo continua');
  });

  console.log('Retirar, apagar e retenção');
  await test('retirar o consentimento: apaga aceite e perfil, o vínculo fica parado (ativo, sem uso) e dá para concordar de novo', async () => {
    const m = montar();
    const codigo = await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar spoilers');
    assert.equal(m.store.lerPerfis().length, 1);
    const r = await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    assert.equal(m.store.lerVinculos()[0].consentimento !== undefined, true, 'a frase sozinha não retira: pede confirmação');
    assert.match((await clicar(m.s, AMIGO, r)).texto, /Pronto: seu consentimento e o seu perfil foram apagados/);
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
    assert.equal(m.store.lerVinculos()[0].estado, 'suspenso', 'o vínculo fica SUSPENSO (nunca reativa sozinho)');
    assert.equal(m.store.lerPerfis().length, 0);
    assert.equal(fs.existsSync(arqPerfil(m.dir, codigo)), false, 'o arquivo do perfil sumiu');
    assert.equal(await m.s.perfilParaLive(codigo), null);
    const e = eventos('LIVE_CONSENT_WITHDRAWN').at(-1);
    assert.deepEqual([e.resultado, e.perfil, e.vinculo], ['concluido', 'apagado', codigo]);
    assert.equal(eventos('LIVE_PROFILE_INVALIDATED').at(-1).motivo, 'retirada');
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' })).texto, /ainda não aceitou|Você ainda não aceitou/);
    await consentir(m);
    assert.equal(m.store.lerVinculos()[0].estado, 'ativo', 'só um novo aceite explícito do amigo tira o vínculo da suspensão');
  });
  await test('queda no meio da retirada (o perfil não apaga): a retomada apaga o que sobrou; perfil sem aceite nunca vale', async () => {
    const m = montar();
    await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar politica');
    const ctrl = { falha: true };
    const store2 = criarStoreLiveAmigos({ env: m.env });
    const original = store2.apagarPerfil.bind(store2);
    store2.apagarPerfil = (c) => { if (ctrl.falha) throw new Error('disco'); return original(c); };
    const s2 = criarServicoLiveAmigos({ env: m.env, store: store2, engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'observe' }, auditFn: audit, readOnly: () => false }), ehDono, agora, logger: quiet });
    const ret = await s2.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    await clicar(s2, AMIGO, ret);
    assert.equal(store2.lerVinculos()[0].consentimento, undefined, 'o aceite caiu primeiro');
    assert.equal(store2.lerPerfis().length, 1, 'o perfil sobrou');
    assert.equal(eventos('LIVE_CONSENT_WITHDRAWN').at(-1).perfil, 'pendente');
    ctrl.falha = false;
    await s2.retomar();
    assert.equal(store2.lerPerfis().length, 0);
  });
  await test('revogar, "apagar meus dados" e "esquecer" apagam o perfil junto com o vínculo e o aceite', async () => {
    const m = montar();
    const cA = await autorizar(m);
    const cB = await autorizar(m, AMIGO2, CANAL2);
    await consentir(m, AMIGO);
    await consentir(m, AMIGO2);
    await mudar(m, AMIGO, 'evitar politica');
    await mudar(m, AMIGO2, 'evitar spoilers');
    assert.equal(m.store.lerPerfis().length, 2);
    const rev = await m.s.comando({ userId: OWNER, texto: `revoga o amigo ${cA}` });
    assert.match((await clicar(m.s, OWNER, rev)).texto, /revogado/);
    assert.deepEqual(m.store.lerPerfis().map((p) => p.codigo), [cB]);
    assert.ok(!JSON.stringify(m.store.lerVinculos()).includes(AMIGO));
    const ap = await m.s.comando({ userId: AMIGO2, texto: 'apagar meus dados da live' });
    await clicar(m.s, AMIGO2, ap);
    assert.equal(m.store.lerPerfis().length, 0);
    assert.equal(m.store.lerVinculos().length, 0);
    assert.deepEqual(perfisNaPasta(m.dir), [], 'sem perfil, sem arquivo');
    const cC = await autorizar(m, AMIGO, CANAL);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar religiao');
    assert.deepEqual((await m.s.apagarVinculoDe(AMIGO)).ok, true);
    assert.equal(m.store.lerPerfis().length, 0);
    assert.equal(eventos('live_amigos.encerramento').at(-1).exclusao, 'concluida');
    assert.ok(cC);
  });
  await test('encerramento com falha ao apagar o perfil: o passo não avança, a auditoria só diz "concluída" depois, e a retomada termina', async () => {
    const m = montar();
    const codigo = await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar politica');
    const ctrl = { falha: true };
    const store2 = criarStoreLiveAmigos({ env: m.env });
    const original = store2.apagarPerfil.bind(store2);
    store2.apagarPerfil = (c) => { if (ctrl.falha) throw new Error('disco'); return original(c); };
    const antes = eventos('live_amigos.encerramento').length;
    const s2 = criarServicoLiveAmigos({ env: m.env, store: store2, engine: createPolicyEngine({ env: { YUI_POLICY_MODE: 'observe' }, auditFn: audit, readOnly: () => false }), ehDono, agora, logger: quiet, avisar: async () => true });
    const rev = await s2.comando({ userId: OWNER, texto: `revoga o amigo ${codigo}` });
    await clicar(s2, OWNER, rev);
    assert.equal(eventos('live_amigos.encerramento').length, antes, 'nada de "concluído" enquanto o perfil existe');
    assert.equal(store2.lerDiario().encerramentos[0].passo, 'iniciado');
    ctrl.falha = false;
    await s2.retomar();
    assert.equal(store2.lerPerfis().length, 0);
    assert.equal(store2.lerDiario().encerramentos.length, 0);
    assert.equal(eventos('live_amigos.encerramento').length, antes + 1);
  });
  await test('perfil ilegível: SÓ aquele arquivo é apagado, sem ler, copiar nem registrar o conteúdo; auditoria só com o código da falha; preferências desativadas (regras padrão); o resto continua', async () => {
    const SEGREDO = 'CONTEUDO-ILEGIVEL-QUE-NAO-PODE-VAZAR-9981';
    const m = montar();
    const codigo = await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar politica');
    fs.writeFileSync(arqPerfil(m.dir, codigo), `{ isso nao e json ${SEGREDO}`);
    folga();
    const ver = await m.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' });
    assert.match(ver.texto, /estava ilegível e foi apagado \(nada foi copiado\)/);
    assert.match(ver.texto, /este é o padrão/, 'valem as regras padrão: as preferências estão desativadas');
    assert.equal(fs.existsSync(arqPerfil(m.dir, codigo)), false, 'o arquivo ilegível foi apagado');
    assert.deepEqual(todosOsArquivos(m.dir).map(([n]) => n).filter((n) => /corrompido|\.bak|\.old/.test(n)), [], 'sem cópia');
    const inval = eventos('LIVE_PROFILE_INVALIDATED').filter((e) => e.motivo === 'leitura');
    assert.equal(inval.length, 1);
    assert.deepEqual([inval[0].falha, inval[0].resultado, inval[0].vinculo, inval[0].escopo], ['LEITURA_PERFIL', 'apagado', codigo, 'perfil']);
    assert.ok(!fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').includes(SEGREDO), 'o conteúdo ilegível nunca vai para a auditoria');
    for (const [nome, texto] of todosOsArquivos(m.dir)) assert.ok(!texto.includes(SEGREDO), `${nome} não guarda o conteúdo`);
    assert.deepEqual(await m.s.perfilParaLive(codigo), { codigo, versao: 0, puxarAssunto: 'pouco', soChamado: false, evitar: [] }, 'a live recebe o padrão, não o que estava no arquivo');
    assert.match((await mudar(m, AMIGO, 'evitar spoilers')).texto, /versão 1/, 'o amigo escolhe de novo e funciona');
    // o portão de processamento também apaga, na leitura do perfil para a live
    fs.writeFileSync(arqPerfil(m.dir, codigo), `### ${SEGREDO}`);
    relogio += 61_000;
    assert.equal((await m.s.perfilParaLive(codigo)).puxarAssunto, 'pouco');
    assert.equal(fs.existsSync(arqPerfil(m.dir, codigo)), false);
    // "mudar" e "meus dados" com o arquivo ilegível
    fs.writeFileSync(arqPerfil(m.dir, codigo), `@@@ ${SEGREDO}`);
    folga();
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'meus dados da live' })).texto, /Perfil: estava ilegível e foi apagado/);
    // a retomada e o encerramento também apagam sem ler
    fs.writeFileSync(arqPerfil(m.dir, codigo), `%%% ${SEGREDO}`);
    await m.s.retomar();
    assert.equal(fs.existsSync(arqPerfil(m.dir, codigo)), false);
    const m2 = montar();
    const c2 = await autorizar(m2);
    await consentir(m2);
    await mudar(m2, AMIGO, 'evitar politica');
    fs.writeFileSync(arqPerfil(m2.dir, c2), '###');
    const rev = await m2.s.comando({ userId: OWNER, texto: `revoga o amigo ${c2}` });
    await clicar(m2.s, OWNER, rev);
    assert.equal(fs.existsSync(arqPerfil(m2.dir, c2)), false);
    // outra falha de leitura (disco) NÃO é "ilegível": falha fechada, sem apagar nada e sem presumir permissão
    const m3 = montar();
    const c3 = await pronto(m3);
    await mudar(m3, AMIGO, 'evitar politica');
    const orig = m3.store.lerPerfisDetalhado.bind(m3.store);
    m3.store.lerPerfisDetalhado = () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); };
    folga();
    assert.match((await m3.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' })).texto, /indisponíveis/);
    assert.equal(await m3.s.perfilParaLive(c3), null);
    m3.store.lerPerfisDetalhado = orig;
    assert.equal(m3.store.lerPerfis().length, 1, 'nada foi apagado por um erro de disco');
  });
  await test('retomada: perfil de vínculo que não existe mais, ou sem aceite, é apagado; o de quem tem aceite fica', async () => {
    const m = montar();
    const cA = await autorizar(m);
    const cB = await autorizar(m, AMIGO2, CANAL2);
    await consentir(m, AMIGO);
    await mudar(m, AMIGO, 'evitar politica');
    const lista = m.store.lerPerfis();
    lista.push({ codigo: cB, versao: 1, puxarAssunto: 'padrao', soChamado: false, evitar: [], atualizadoEm: 'x' }, { codigo: 'amigo-zzzzzzzzzzzzzzzz', versao: 1, puxarAssunto: 'padrao', soChamado: false, evitar: [], atualizadoEm: 'x' });
    m.store.gravarPerfis(lista);
    await m.s.retomar();
    assert.deepEqual(m.store.lerPerfis().map((p) => p.codigo), [cA]);
  });
  await test('um perfil por arquivo: um perfil corrompido (JSON, formato, código trocado, grande demais) não apaga os outros', async () => {
    const SEGREDO = 'SEGREDO-DO-PERFIL-QUEBRADO-4417';
    const casos = [
      ['json inválido', () => `{ nao e json ${SEGREDO}`],
      ['formato errado', () => JSON.stringify({ versao: 1, perfis: [SEGREDO] })],
      ['versão errada', () => JSON.stringify({ versao: 99, perfil: { codigo: 'x', nota: SEGREDO } })],
      ['código trocado', (outro) => JSON.stringify({ versao: 1, perfil: { codigo: outro, puxarAssunto: 'muito', soChamado: false, evitar: [], nota: SEGREDO } })],
      ['grande demais', () => `{"versao":1,"x":"${SEGREDO}${'a'.repeat(70 * 1024)}"}`],
    ];
    for (const [nome, conteudo] of casos) {
      const m = montar();
      const cA = await pronto(m, AMIGO, CANAL);
      const cB = await pronto(m, AMIGO2, CANAL2);
      await mudar(m, AMIGO, 'evitar politica');
      await mudar(m, AMIGO2, 'evitar spoilers');
      const antes = eventos('LIVE_PROFILE_INVALIDATED').length;
      fs.writeFileSync(arqPerfil(m.dir, cA), conteudo(cB));
      // o amigo B segue com o perfil dele, e a leitura apaga SÓ o arquivo de A
      assert.deepEqual((await m.s.perfilParaLive(cB)).evitar, ['spoilers'], `${nome}: o perfil de B continua valendo`);
      assert.equal(fs.existsSync(arqPerfil(m.dir, cA)), false, `${nome}: só o arquivo de A foi apagado`);
      assert.equal(fs.existsSync(arqPerfil(m.dir, cB)), true, `${nome}: o arquivo de B ficou`);
      assert.deepEqual(m.store.lerPerfis().map((p) => p.codigo), [cB]);
      const novos = eventos('LIVE_PROFILE_INVALIDATED').slice(antes);
      assert.equal(novos.length, 1, `${nome}: um registro só`);
      assert.deepEqual([novos[0].vinculo, novos[0].escopo, novos[0].motivo, novos[0].falha, novos[0].resultado], [cA, 'perfil', 'leitura', 'LEITURA_PERFIL', 'apagado']);
      assert.deepEqual((await m.s.perfilParaLive(cA)).evitar, [], `${nome}: A volta às regras padrão`);
      folga();
      const verB = await m.s.comando({ userId: AMIGO2, texto: 'ver meu perfil da live' });
      assert.doesNotMatch(verB.texto, /ilegível/, `${nome}: B não recebe aviso de perfil ilegível`);
      assert.ok(!fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').includes(SEGREDO), `${nome}: o conteúdo nunca vai para a auditoria`);
      for (const [n, texto] of todosOsArquivos(m.dir)) assert.ok(!texto.includes(SEGREDO), `${nome}: ${n} não guarda o conteúdo`);
    }
    // o aviso ao próprio amigo quando é o perfil DELE
    const m = montar();
    const cA = await pronto(m, AMIGO, CANAL);
    const cB = await pronto(m, AMIGO2, CANAL2);
    await mudar(m, AMIGO, 'evitar politica');
    await mudar(m, AMIGO2, 'evitar spoilers');
    fs.writeFileSync(arqPerfil(m.dir, cA), '###');
    folga();
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' })).texto, /Seu perfil estava ilegível e foi apagado/);
    assert.deepEqual(m.store.lerPerfis().map((p) => p.codigo), [cB]);
    // erro de pasta (a pasta dos perfis virou um arquivo): falha fechada, nada é apagado nem presumido
    const m4 = montar();
    const c4 = await pronto(m4);
    fs.writeFileSync(path.join(m4.dir, NOME_PASTA_PERFIS), 'nao e pasta');
    assert.throws(() => m4.store.lerPerfis());
    assert.equal(await m4.s.perfilParaLive(c4), null, 'erro de pasta: nada vale');
    assert.equal(fs.readFileSync(path.join(m4.dir, NOME_PASTA_PERFIS), 'utf8'), 'nao e pasta', 'nada foi apagado');
  });
  await test('nome do arquivo do perfil: só de um código válido (sem path traversal); nomes estranhos na pasta nunca são abertos nem apagados', async () => {
    assert.equal(nomeDoArquivoDoPerfil('amigo-abcdefghjkmnpqrs'), 'amigo-abcdefghjkmnpqrs.json');
    for (const ruim of ['../vinculos-live-amigos', '..\\..\\x', 'amigo-abc/../../x', 'amigo-ABCDEFGHJKMNPQRS', 'amigo-abcdefghjkmnpqrs.json', '', null, undefined, 123, 'amigo-abcdefghjkmnpqr', 'amigo-abcdefghjkmnpqrs\0', 'C:\\Windows\\x', '/etc/passwd']) {
      assert.throws(() => nomeDoArquivoDoPerfil(ruim), (e) => e.code === 'CODIGO_INVALIDO', String(ruim));
    }
    const m = montar();
    const c = await pronto(m);
    await mudar(m, AMIGO, 'evitar politica');
    const vinculosAntes = fs.readFileSync(path.join(m.dir, NOME_VINCULOS), 'utf8');
    assert.throws(() => m.store.gravarPerfil({ codigo: '../vinculos-live-amigos', versao: 1, evitar: [] }), (e) => e.code === 'CODIGO_INVALIDO');
    assert.throws(() => m.store.apagarPerfil('../vinculos-live-amigos'), (e) => e.code === 'CODIGO_INVALIDO');
    assert.throws(() => m.store.apagarPerfilIlegivel('..'), (e) => e.code === 'CODIGO_INVALIDO');
    assert.equal(fs.readFileSync(path.join(m.dir, NOME_VINCULOS), 'utf8'), vinculosAntes, 'o arquivo dos vínculos não foi tocado');
    assert.deepEqual(perfisNaPasta(m.dir), [`${c}.json`]);
    // um arquivo de nome fora do formato na pasta: ignorado pela leitura (nem aberto, nem apagado)
    fs.writeFileSync(path.join(m.dir, NOME_PASTA_PERFIS, 'lixo.json'), '{ nao e perfil');
    assert.deepEqual(m.store.lerPerfis().map((p) => p.codigo), [c]);
    assert.ok(fs.existsSync(path.join(m.dir, NOME_PASTA_PERFIS, 'lixo.json')));
    assert.equal(eventos('LIVE_PROFILE_INVALIDATED').filter((e) => e.vinculo === 'lixo').length, 0);
  });
  await test('migração do arquivo único antigo: legível vira um arquivo por perfil e é apagado; ilegível é apagado uma vez, sem cópia', async () => {
    const m = montar();
    const cA = await pronto(m, AMIGO, CANAL);
    const cB = await pronto(m, AMIGO2, CANAL2);
    const p = (codigo, evitar) => ({ codigo, versao: 3, puxarAssunto: 'padrao', soChamado: false, evitar, atualizadoEm: '2026-11-28T00:00:00.000Z' });
    fs.writeFileSync(path.join(m.dir, NOME_PERFIS), JSON.stringify({ versao: 1, perfis: [p(cA, ['politica']), p(cB, ['spoilers']), p('../fora-da-pasta', [])] }));
    const store2 = criarStoreLiveAmigos({ env: m.env });
    assert.deepEqual(store2.lerPerfis().map((x) => [x.codigo, x.evitar]), [[cA, ['politica']], [cB, ['spoilers']]].sort((a, b) => a[0].localeCompare(b[0])));
    assert.equal(fs.existsSync(path.join(m.dir, NOME_PERFIS)), false, 'o arquivo antigo foi apagado');
    assert.deepEqual(perfisNaPasta(m.dir), [`${cA}.json`, `${cB}.json`].sort(), 'o código inválido não virou arquivo');
    assert.ok(!fs.existsSync(path.join(m.dir, 'fora-da-pasta.json')));
    assert.deepEqual((await m.s.perfilParaLive(cA)).evitar, ['politica']);
    assert.equal((await m.s.perfilParaLive(cA)).versao, 3, 'a versão do perfil veio junto');
    // a exclusão de um vínculo com o arquivo antigo ainda presente: migra antes e apaga só o dele
    fs.writeFileSync(path.join(m.dir, NOME_PERFIS), JSON.stringify({ versao: 1, perfis: [p(cA, ['religiao'])] }));
    assert.equal(m.store.apagarPerfil(cA), true);
    assert.equal(fs.existsSync(path.join(m.dir, NOME_PERFIS)), false);
    assert.deepEqual(m.store.lerPerfis().map((x) => x.codigo), [cB]);
    // ilegível: apagado sem cópia, com UM registro (escopo arquivo-antigo); os arquivos novos não são tocados
    const SEGREDO = 'ANTIGO-ILEGIVEL-3391';
    fs.writeFileSync(path.join(m.dir, NOME_PERFIS), `{ ${SEGREDO}`);
    const antes = eventos('LIVE_PROFILE_INVALIDATED').length;
    assert.deepEqual((await m.s.perfilParaLive(cB)).evitar, ['spoilers'], 'o perfil já migrado continua valendo');
    assert.equal(fs.existsSync(path.join(m.dir, NOME_PERFIS)), false);
    await m.s.perfilParaLive(cB);
    const novos = eventos('LIVE_PROFILE_INVALIDATED').slice(antes);
    assert.equal(novos.length, 1, 'uma vez só');
    assert.deepEqual([novos[0].escopo, novos[0].motivo, novos[0].falha, novos[0].resultado, novos[0].vinculo], ['arquivo-antigo', 'leitura', 'LEITURA_PERFIL', 'apagado', undefined]);
    assert.ok(!fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').includes(SEGREDO));
    for (const [n, texto] of todosOsArquivos(m.dir)) assert.ok(!texto.includes(SEGREDO), `${n} não guarda o conteúdo`);
    // formato antigo com estrutura errada também é ilegível
    fs.writeFileSync(path.join(m.dir, NOME_PERFIS), JSON.stringify({ versao: 1, perfis: 'x' }));
    assert.equal(m.store.lerPerfisDetalhado().antigo, 'ilegivel');
    assert.equal(fs.existsSync(path.join(m.dir, NOME_PERFIS)), false);
  });
  await test('revisão: a exclusão do perfil não depende da migração; arquivo antigo travado ou que é pasta não segura o arquivo do perfil', async () => {
    const m = montar();
    const cA = await pronto(m, AMIGO, CANAL);
    const cB = await pronto(m, AMIGO2, CANAL2);
    await mudar(m, AMIGO, 'evitar politica');
    await mudar(m, AMIGO2, 'evitar spoilers');
    const pastaP = path.join(m.dir, NOME_PASTA_PERFIS);
    const antigo = path.join(m.dir, NOME_PERFIS);
    // o antigo (legível no conteúdo) fica travado para leitura, sem novas tentativas: a exclusão prevalece e ele é apagado inteiro
    fs.writeFileSync(antigo, JSON.stringify({ versao: 1, perfis: [{ codigo: cA, versao: 1, puxarAssunto: 'padrao', soChamado: false, evitar: ['religiao'], atualizadoEm: '2026-11-28T00:00:00.000Z' }] }));
    fs.writeFileSync(path.join(pastaP, `${cA}.json.888.tmp`), '{}');
    const original = fs.readFileSync;
    fs.readFileSync = function (p, ...r) { if (path.resolve(String(p)) === path.resolve(antigo)) throw Object.assign(new Error('travado'), { code: 'EBUSY' }); return original.call(this, p, ...r); };
    try {
      assert.equal(m.store.apagarPerfil(cA), true);
    } finally { fs.readFileSync = original; }
    assert.equal(fs.existsSync(antigo), false, 'o antigo ilegível por disco foi apagado (a exclusão prevalece)');
    assert.deepEqual(perfisNaPasta(m.dir), [`${cB}.json`], 'o arquivo de A e o temporário dele sumiram; o de B continua');
    assert.deepEqual(m.store.varrer({ codigo: cA, discordId: AMIGO, canalId: CANAL }).filter((e) => e !== 'vinculos'), []);
    assert.deepEqual((await m.s.perfilParaLive(cB)).evitar, ['spoilers'], 'B segue valendo');
    // o caminho do antigo é uma PASTA (não dá para apagar sem recursão): o arquivo do perfil some mesmo assim; a exclusão fica pendente (lança)
    fs.mkdirSync(antigo);
    assert.ok(fs.existsSync(path.join(pastaP, `${cB}.json`)));
    assert.throws(() => m.store.apagarPerfil(cB));
    assert.equal(fs.existsSync(path.join(pastaP, `${cB}.json`)), false, 'o arquivo do perfil foi apagado antes da migração');
    assert.ok(fs.statSync(antigo).isDirectory(), 'a pasta não foi apagada');
    fs.rmdirSync(antigo);
    // migração legível que recria o arquivo do próprio código: apagado de novo (nada sobra)
    fs.writeFileSync(antigo, JSON.stringify({ versao: 1, perfis: [{ codigo: cB, versao: 1, puxarAssunto: 'padrao', soChamado: false, evitar: ['x'], atualizadoEm: '2026-11-28T00:00:00.000Z' }] }));
    assert.equal(m.store.apagarPerfil(cB), true, 'havia o perfil dele no antigo');
    assert.equal(fs.existsSync(antigo), false);
    assert.deepEqual(perfisNaPasta(m.dir), []);
  });
  await test('exclusão verificada pelo varrer: acha o código, o ID do Discord e o do canal em QUALQUER arquivo da pasta dos perfis (temporários e nomes estranhos inclusive)', async () => {
    const m = montar();
    const cA = await pronto(m, AMIGO, CANAL);
    const cB = await pronto(m, AMIGO2, CANAL2);
    await mudar(m, AMIGO, 'evitar politica');
    await mudar(m, AMIGO2, 'evitar spoilers');
    const pastaP = path.join(m.dir, NOME_PASTA_PERFIS);
    const vp = (x) => m.store.varrer(x).filter((e) => e !== 'vinculos'); // o vínculo segue existindo aqui: só os perfis interessam
    assert.ok(vp({ codigo: cA }).includes('perfis'), 'o perfil de A ainda existe');
    assert.equal(m.store.apagarPerfil(cA), true);
    assert.equal(m.store.apagarPerfil(cA), false, 'idempotente');
    assert.deepEqual(vp({ codigo: cA }), []);
    // um temporário com o código no nome e outro com o ID do canal no conteúdo
    fs.writeFileSync(path.join(pastaP, `${cA}.json.999.tmp`), '{}');
    assert.deepEqual(vp({ codigo: cA }), ['temporario']);
    fs.rmSync(path.join(pastaP, `${cA}.json.999.tmp`));
    fs.writeFileSync(path.join(pastaP, 'qualquer.json.123.tmp'), `{"x":"${CANAL}"}`);
    assert.deepEqual(vp({ codigo: cA, discordId: AMIGO, canalId: CANAL }), ['temporario']);
    fs.rmSync(path.join(pastaP, 'qualquer.json.123.tmp'));
    // um arquivo de nome estranho com o ID do Discord no conteúdo
    fs.writeFileSync(path.join(pastaP, 'estranho.json'), `{"x":"${AMIGO}"}`);
    assert.deepEqual(vp({ codigo: cA, discordId: AMIGO, canalId: CANAL }), ['perfis']);
    fs.rmSync(path.join(pastaP, 'estranho.json'));
    // apagarPerfil leva junto o temporário do próprio arquivo
    fs.writeFileSync(path.join(pastaP, `${cB}.json.555.tmp`), '{}');
    m.store.apagarPerfil(cB);
    assert.deepEqual(perfisNaPasta(m.dir), []);
    assert.deepEqual(vp({ codigo: cB, discordId: AMIGO2, canalId: CANAL2 }), []);
    // ponta a ponta: "apagar meus dados" com o perfil e um temporário dele: a exclusão só conclui sem sobras
    const m2 = montar();
    const c2 = await pronto(m2);
    await mudar(m2, AMIGO, 'evitar politica');
    fs.writeFileSync(path.join(m2.dir, NOME_PASTA_PERFIS, `${c2}.json.777.tmp`), `{"x":"${AMIGO}"}`);
    folga();
    const ap = await m2.s.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    assert.match((await clicar(m2.s, AMIGO, ap)).texto, /Pronto: seu vínculo e seus dados foram apagados/);
    assert.deepEqual(m2.store.varrer({ codigo: c2, discordId: AMIGO, canalId: CANAL }), []);
    assert.deepEqual(perfisNaPasta(m2.dir), []);
    assert.equal(eventos('LIVE_DATA_DELETION_COMPLETED').at(-1).vinculo, c2);
  });
  await test('fora de todo backup: o arquivo de perfis não está em nenhuma lista, e o store do bot é recusado', async () => {
    for (const lista of [backup.MEMORY_DATABASES, backup.EXTRA_DATABASES, backup.DATA_FILES]) for (const n of [NOME_PERFIS, NOME_VINCULOS, NOME_DIARIO]) assert.ok(!lista.includes(n), `${n} fora do backup`);
    const dir = fs.mkdtempSync(path.join(isolated.dir, 'bot-'));
    assert.throws(() => criarStoreLiveAmigos({ env: { ...process.env, DATABASE_DIR: dir, YUI_DB_OWNER_ROLE: 'bot' } }), (e) => e.code === 'PAPEL_ERRADO');
    const m = montar();
    await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar politica');
    const codigoBk = m.store.lerVinculos()[0].codigo;
    assert.ok(!fs.readdirSync(m.dir).includes(NOME_PERFIS), 'não existe mais o arquivo único');
    assert.deepEqual(perfisNaPasta(m.dir), [`${codigoBk}.json`], 'um arquivo por perfil, com o código no nome');
    assert.deepEqual(todosOsArquivos(m.dir).map(([n]) => n).filter((n) => n.endsWith('.tmp')), [], 'sem temporário esquecido');
    for (const lista of [backup.MEMORY_DATABASES, backup.EXTRA_DATABASES, backup.DATA_FILES]) assert.ok(!lista.some((n) => n.includes(NOME_PASTA_PERFIS)), 'a pasta dos perfis fora do backup');
  });
  await test('gravação do perfil falha: nada é dado por feito e o perfil antigo continua', async () => {
    let falha = false;
    const m = montar({ gravar: (f, d) => { if (falha && f.includes(NOME_PASTA_PERFIS)) throw new Error('disco'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(d)); } });
    const codigo = await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar politica');
    falha = true;
    assert.match((await mudar(m, AMIGO, 'evitar religiao')).texto, /falha ao gravar/);
    falha = false;
    assert.deepEqual((await m.s.perfilParaLive(codigo)).evitar, ['politica']);
    assert.equal(eventos('live_amigos.mudar_perfil').at(-1).resultado, 'falhou');
  });

  console.log('Discord, auditoria e escopo');
  await test('Porta A: o amigo pede termos e perfil pela DM; frases do dono vindas de terceiros e conversa comum seguem o fluxo normal', async () => {
    const enviados = [];
    const chamadas = [];
    const porta = { comando: async (p) => { chamadas.push(p.texto); return { texto: 'ok' }; }, mensagemEnviada: async () => true };
    const msg = (autor, content) => ({ guildId: null, author: { id: autor, bot: false }, content, attachments: { size: 0 }, reference: null, id: '1', channel: { send: async (p) => { enviados.push(p); return { id: '2', channelId: '3' }; } } });
    for (const t of ['aceitar os termos da live', 'ver meu perfil da live', 'mudar meu perfil da live: evitar politica', 'retirar meu consentimento da live', 'apagar meus dados da live']) {
      assert.equal(await portaA(msg(OUTRO, t), null, { porta, ehDono }), true, t);
    }
    assert.equal(chamadas.length, 5);
    for (const t of ['lista os amigos da live', `revoga o amigo amigo-aaaaaaaaaaaaaaaa`, `autoriza amigo da live ${AMIGO} canal ${CANAL}`, 'oi yui, ver o perfil dele?']) {
      assert.equal(await portaA(msg(OUTRO, t), null, { porta, ehDono }), false, t);
    }
    assert.equal(chamadas.length, 5, 'o resto não chegou ao serviço');
  });
  await test('auditoria: cada evento novo leva só o código e o resultado; nenhum ID, nenhum conteúdo do perfil; a corrente está íntegra', async () => {
    const m = montar();
    await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'puxar assunto desligado; evitar spoilers, religiao');
    await m.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' });
    const ret = await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    await clicar(m.s, AMIGO, ret);
    for (const nome of ['LIVE_TERMS_VIEWED', 'LIVE_CONSENT_GRANTED', 'LIVE_PROFILE_UPDATED', 'live_amigos.ver_perfil', 'LIVE_CONSENT_WITHDRAWN']) assert.ok(eventos(nome).length, `${nome} gravado`);
    const novos = linhasDaAuditoria().filter((e) => /^(LIVE_(TERMS_VIEWED|CONSENT_GRANTED|CONSENT_WITHDRAWN|PROFILE_UPDATED|PROFILE_INVALIDATED)|live_amigos\.ver_perfil)$/.test(e.event));
    for (const e of novos) {
      assert.equal(e.userId, null);
      const t = JSON.stringify(e);
      for (const proibido of [OWNER, AMIGO, AMIGO2, CANAL, 'puxarAssunto', 'spoilers', 'religiao', 'desligado', POLITICA_URL, 'youtube.com']) assert.ok(!t.includes(proibido), `${e.event} não leva ${proibido}`);
    }
    for (const e of linhasDaAuditoria().filter((x) => x.event === 'policy.evaluate' && String(x.action ?? '').startsWith('live_amigos.'))) assert.equal(e.userId, null);
    assert.equal(verifyAudit(process.env.YUI_AUDIT_FILE).ok, true);
    const cru = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8');
    for (const id of [OWNER, AMIGO, AMIGO2, OUTRO, CANAL, CANAL2]) assert.ok(!cru.includes(id), 'nenhum ID na auditoria inteira');
  });
  await test('escopo: nenhuma chamada ao YouTube, à IA ou à rede nos arquivos novos; o dicionário do painel conhece os eventos', () => {
    for (const f of ['src/core/liveAmigos/perfil.js', 'src/core/liveAmigos/servico.js', 'src/core/liveAmigos/store.js', 'src/core/liveAmigos/camada.js', 'src/core/liveAmigos/frases.js']) {
      const t = fs.readFileSync(path.join(RAIZ, f), 'utf8');
      assert.ok(!/adaptadores\/youtube|googleapis|youtubei|llmHandler|(^|[^.\w])fetch\(|node:https?'/m.test(t), `${f} não fala com o YouTube, a IA nem a rede`);
    }
    const dic = fs.readFileSync(path.join(RAIZ, 'apps/yui-app/src/auditoriaLogic.ts'), 'utf8');
    for (const nome of ['consentir', 'retirar_consentimento', 'ver_perfil', 'mudar_perfil']) assert.ok(dic.includes(`'live_amigos.${nome}'`), `${nome} no dicionário do painel`);
    assert.ok(!/live_amigos\.perfil/.test(fs.readFileSync(path.join(RAIZ, 'src/core/liveAmigos/servico.js'), 'utf8')), 'sem ação de perfil fora das quatro');
  });

  console.log('Revisão da Liz: o consentimento como condição dinâmica, o portão do processamento e a minimização');
  await test('amigo autorizado SEM consentimento: nada vai ao provedor, o portão barra e a auditoria registra só códigos', async () => {
    const m = montar();
    const codigo = await autorizar(m);
    const prov = espiao();
    const r = await processar(m.s, codigo, prov);
    assert.deepEqual([r.ok, r.motivo, r.detalhe], [false, 'sem-consentimento', 'sem-aceite']);
    assert.equal(prov.chamadas.length, 0, 'autorizar não é consentir: nenhuma mensagem vai ao provedor');
    assert.deepEqual(m.s.autorizarProcessamento({ codigo, canalId: CANAL }), { ok: false, motivo: 'sem-consentimento', detalhe: 'sem-aceite' });
    const e = eventos('LIVE_PROCESSING_BLOCKED').at(-1);
    assert.deepEqual([e.vinculo, e.motivo, e.detalhe, e.userId], [codigo, 'sem-consentimento', 'sem-aceite', null]);
    assert.ok(!JSON.stringify(e).includes(AMIGO) && !JSON.stringify(e).includes('oi pessoal'));
  });
  await test('NÃO autorizado, mesmo com consentimento antigo no arquivo: vínculo inexistente, em encerramento, revogado ou suspenso não processa', async () => {
    const m = montar();
    const codigo = await pronto(m);
    const prov = espiao();
    assert.equal((await processar(m.s, codigo, prov)).ok, true, 'com tudo certo, processa');
    assert.equal(prov.chamadas.length, 1);
    // um código que nunca foi autorizado
    assert.equal((await processar(m.s, 'amigo-zzzzzzzzzzzzzzzz', prov)).motivo, 'sem-vinculo');
    // o arquivo com um aceite "esquecido" num vínculo em encerramento ou suspenso: o estado manda, não o aceite
    const lista = m.store.lerVinculos();
    const aceite = lista[0].consentimento;
    for (const estado of ['encerrando', 'suspenso']) {
      m.store.gravarVinculos(lista.map((v) => ({ ...v, estado, consentimento: aceite })));
      const r = await processar(m.s, codigo, prov);
      assert.equal(r.ok, false, estado);
      assert.equal(r.motivo, estado === 'suspenso' ? 'sem-consentimento' : 'sem-vinculo', estado);
    }
    m.store.gravarVinculos(lista);
    // revogado pelo dono: some tudo
    folga();
    const rev = await m.s.comando({ userId: OWNER, texto: `revoga o amigo ${codigo}` });
    await clicar(m.s, OWNER, rev);
    assert.equal((await processar(m.s, codigo, prov)).motivo, 'sem-vinculo');
    assert.equal(prov.chamadas.length, 1, 'só a primeira, feita com tudo válido');
  });
  await test('consentimento válido + perfil padrão: processa; o provedor recebe SÓ o texto (sem código, ID, canal nem perfil)', async () => {
    const m = montar();
    const codigo = await pronto(m);
    await mudar(m, AMIGO, 'puxar assunto desligado; evitar spoilers');
    const prov = espiao();
    const r = await processar(m.s, codigo, prov, { texto: `Oi <@${AMIGO}> e @Fulana, meu e-mail é fulano@exemplo.com, canal https://www.youtube.com/channel/${CANAL} ${CANAL} ${codigo} id ${AMIGO2}  quero jogar` });
    assert.deepEqual([r.ok, r.resposta.resposta], [true, 'oi']);
    assert.equal(prov.chamadas.length, 1);
    assert.deepEqual(Object.keys(prov.chamadas[0]), ['texto'], 'o provedor recebe um objeto só, com o texto');
    const enviado = JSON.stringify(prov.chamadas[0]);
    for (const proibido of [AMIGO, AMIGO2, OWNER, CANAL, codigo, 'amigo-', 'fulano@', '@Fulana', 'youtube.com', 'spoilers', 'desligado', 'puxarAssunto', PROVEDOR, POLITICA_URL]) assert.ok(!enviado.includes(proibido), `não vai ao provedor: ${proibido}`);
    assert.match(prov.chamadas[0].texto, /quero jogar/);
    // perfil padrão, para quem não escolheu nada
    const m2 = montar();
    const c2 = await pronto(m2);
    assert.deepEqual(await m2.s.perfilParaLive(c2), { codigo: c2, versao: 0, puxarAssunto: 'pouco', soChamado: false, evitar: [] });
    assert.equal(minimizarParaProvedor('   '), '');
    assert.equal(minimizarParaProvedor('a'.repeat(900)).length, 500);
    assert.equal((await processar(m2.s, c2, prov, { texto: `  <@${AMIGO}>  ` })).motivo, 'vazio', 'sem nada além de identificadores, nada é enviado');
    assert.equal(prov.chamadas.length, 1);
  });
  await test('atualização dos termos com consentimento antigo: versão, provedor e validade são conferidos a CADA processamento; vencido ou antigo = preferências inativas', async () => {
    const m = montar();
    const codigo = await pronto(m);
    await mudar(m, AMIGO, 'evitar religiao');
    const prov = espiao();
    assert.equal((await processar(m.s, codigo, prov)).ok, true);
    // 1) os termos mudaram de versão depois do aceite
    const original = m.store.lerVinculos();
    m.store.gravarVinculos(original.map((v) => ({ ...v, consentimento: { ...v.consentimento, versao: 0 } })));
    relogio += 61_000;
    let r = await processar(m.s, codigo, prov);
    assert.deepEqual([r.ok, r.motivo, r.detalhe], [false, 'sem-consentimento', 'versao-antiga']);
    assert.equal(await m.s.perfilParaLive(codigo), null, 'as preferências ficam inativas');
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' })).texto, /ainda não aceitou os termos desta versão/);
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'meus dados da live' })).texto, /Perfil \(inativo\)/);
    m.store.gravarVinculos(original);
    // 2) o provedor de IA mudou: o texto que ele leu já não vale
    relogio += 61_000;
    const outro = servicoCom(m, { YUI_LIVE_AMIGOS_PROVEDOR: 'Outro Provedor' });
    r = await processar(outro, codigo, prov);
    assert.deepEqual([r.ok, r.detalhe], [false, 'provedor-mudou']);
    folga();
    assert.ok((await outro.comando({ userId: AMIGO, texto: 'aceitar os termos da live' })).botoes, 'pode concordar de novo, agora com o provedor novo');
    // 3) o aceite venceu (validade) — no MEIO de uma "live" que já vinha processando
    const antes = relogio;
    assert.equal((await processar(m.s, codigo, prov)).ok, true);
    relogio += perfil.CONSENTIMENTO_VALIDADE_MS + 1000;
    r = await processar(m.s, codigo, prov);
    assert.deepEqual([r.ok, r.detalhe], [false, 'vencido']);
    assert.equal(await m.s.perfilParaLive(codigo), null);
    folga();
    const novo = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    assert.ok(novo.botoes, 'vencido pode concordar de novo');
    assert.match((await clicar(m.s, AMIGO, novo)).texto, /Anotado/);
    assert.equal((await processar(m.s, codigo, prov)).ok, true, 'volta depois do novo aceite');
    // 4) data inválida ou no futuro não vale
    const lista = m.store.lerVinculos();
    for (const aceitoEm of ['ontem', '2999-01-01T00:00:00.000Z', '']) {
      m.store.gravarVinculos(lista.map((v) => ({ ...v, consentimento: { ...v.consentimento, aceitoEm } })));
      assert.equal((await processar(m.s, codigo, prov)).ok, false, `aceitoEm ${JSON.stringify(aceitoEm)}`);
    }
    m.store.gravarVinculos(lista);
    assert.equal(perfil.consentimentoVigente({ versao: 1, aceitoEm: new Date(antes).toISOString(), provedor: PROVEDOR }, { versao: 1, provedor: PROVEDOR }, antes).ok, true);
    assert.equal(perfil.consentimentoVigente(null, { versao: 1, provedor: PROVEDOR }, antes).motivo, 'sem-aceite');
    assert.equal(perfil.consentimentoVigente({ versao: 1, aceitoEm: new Date(antes).toISOString(), provedor: PROVEDOR }, { versao: 1, provedor: PROVEDOR }, antes + perfil.CONSENTIMENTO_VALIDADE_MS).ok, true, 'no último instante ainda vale');
    assert.equal(perfil.consentimentoVigente({ versao: 1, aceitoEm: new Date(antes).toISOString(), provedor: PROVEDOR }, { versao: 1, provedor: PROVEDOR }, antes + perfil.CONSENTIMENTO_VALIDADE_MS + 1).motivo, 'vencido');
  });
  await test('retirada DURANTE a live: bloqueia na hora; a resposta que o provedor devolve depois é descartada; o que já foi retirado nunca mais chega ao provedor', async () => {
    const m = montar();
    const codigo = await pronto(m);
    const prov = lento();
    const pendente = processar(m.s, codigo, prov);
    assert.equal(prov.chamadas.length, 1, 'o consentimento valia no instante do envio');
    folga();
    const pedido = await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    assert.match((await clicar(m.s, AMIGO, pedido)).texto, /Pronto: seu consentimento/);
    assert.deepEqual(m.s.autorizarProcessamento({ codigo, canalId: CANAL }).detalhe, 'suspenso', 'barrado na hora');
    prov.liberar();
    const r = await pendente;
    assert.deepEqual([r.ok, r.descartada, r.resposta], [false, true, undefined], 'a resposta do provedor NÃO é entregue');
    const seguinte = espiao();
    assert.equal((await processar(m.s, codigo, seguinte)).ok, false);
    assert.equal(seguinte.chamadas.length, 0, 'depois da retirada, nenhuma mensagem vai ao provedor');
    assert.equal(eventos('LIVE_PROCESSING_BLOCKED').filter((e) => e.etapa === 'depois-da-resposta').length >= 1, true);
  });
  await test('processamento SIMULTÂNEO à retirada e ao encerramento: se a retirada chega primeiro nada sai; se chega no meio, a resposta é descartada', async () => {
    // retirada na fila (ainda não executada) e processamento começando: o consentimento ainda vale; a retirada vence antes da resposta
    const m = montar();
    const codigo = await pronto(m);
    folga();
    const pedido = await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    const prov = lento();
    const [ret, proc] = await Promise.all([clicar(m.s, AMIGO, pedido), (async () => { const p = processar(m.s, codigo, prov); setTimeout(() => prov.liberar(), 20); return p; })()]);
    assert.match(ret.texto, /Pronto: seu consentimento/);
    assert.equal(proc.ok, false, 'nenhuma resposta sai depois da retirada');
    assert.equal(proc.resposta, undefined);
    // retirada pendente (a gravação falhou): continua BARRADO até gravar
    let falha = false;
    const m2 = montar({ gravar: (f, d) => { if (falha && f.endsWith(NOME_VINCULOS)) throw new Error('disco'); fs.writeFileSync(f, JSON.stringify(d)); } });
    const c2 = await pronto(m2);
    folga();
    const p2 = await m2.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    falha = true;
    assert.match((await clicar(m2.s, AMIGO, p2)).texto, /falha ao gravar/);
    assert.ok(m2.store.lerVinculos()[0].consentimento, 'o arquivo ainda tem o aceite');
    const sp = espiao();
    assert.deepEqual([(await processar(m2.s, c2, sp)).ok, sp.chamadas.length], [false, 0], 'mesmo assim o processamento está barrado (retirada pendente)');
    falha = false;
    await m2.s.retomar();
    assert.equal(m2.store.lerVinculos()[0].estado, 'suspenso');
    assert.equal(m2.store.lerVinculos()[0].consentimento, undefined);
    // encerramento (apagar meus dados) durante o processamento
    const m3 = montar();
    const c3 = await pronto(m3);
    const prov3 = lento();
    const pend3 = processar(m3.s, c3, prov3);
    folga();
    const ap = await m3.s.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    await clicar(m3.s, AMIGO, ap);
    prov3.liberar();
    const r3 = await pend3;
    assert.deepEqual([r3.ok, r3.descartada], [false, true]);
  });
  await test('falha ao gravar o aceite: a pessoa NÃO é considerada consentida (nem se a gravação "passar em branco"); banco ou leitura fora do ar não presume permissão', async () => {
    const g0 = eventos('LIVE_CONSENT_GRANTED').length;
    let modo = null;
    const m = montar({ gravar: (f, d) => { if (modo === 'erro' && f.endsWith(NOME_VINCULOS)) throw new Error('disco'); if (modo === 'branco' && f.endsWith(NOME_VINCULOS)) return; fs.writeFileSync(f, JSON.stringify(d)); } });
    const codigo = await autorizar(m);
    for (const mm of ['erro', 'branco']) {
      folga();
      const r = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
      modo = mm;
      const f = await clicar(m.s, AMIGO, r);
      modo = null;
      assert.match(f.texto, /falha ao gravar/, mm);
      assert.equal(m.store.lerVinculos()[0].consentimento, undefined, `${mm}: sem aceite no arquivo`);
      assert.equal(await m.s.perfilParaLive(codigo), null);
      assert.equal((await processar(m.s, codigo, espiao())).ok, false);
    }
    assert.equal(eventos('LIVE_CONSENT_GRANTED').length, g0, 'nenhum "concedido" foi registrado');
    assert.equal(eventos('live_amigos.consentir').at(-1).resultado, 'falhou');
    // agora grava de verdade: só então é considerado consentido
    await consentir(m);
    assert.equal(eventos('LIVE_CONSENT_GRANTED').length, g0 + 1);
    // o arquivo de vínculos fora do ar (erro de disco, não "ilegível"): nada é presumido
    const prov = espiao();
    const orig = m.store.lerVinculos.bind(m.store);
    m.store.lerVinculos = () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); };
    let r = await processar(m.s, codigo, prov);
    assert.deepEqual([r.ok, r.motivo, r.detalhe], [false, 'indisponivel', 'leitura']);
    // arquivo ilegível de verdade
    m.store.lerVinculos = orig;
    fs.writeFileSync(path.join(m.dir, NOME_VINCULOS), '{ quebrado');
    r = await processar(m.s, codigo, prov);
    assert.equal(r.ok, false);
    assert.equal(prov.chamadas.length, 0);
  });
  await test('exclusão completa e VERIFICADA em todas as estruturas: vínculo, perfil, diário, limpezas, memória; só sobra a auditoria por códigos; o outro amigo fica intacto', async () => {
    const m = montar();
    const cA = await pronto(m, AMIGO, CANAL);
    const cB = await pronto(m, AMIGO2, CANAL2);
    await mudar(m, AMIGO, 'evitar politica');
    await mudar(m, AMIGO2, 'evitar spoilers');
    folga();
    const aberto = await m.s.comando({ userId: AMIGO, texto: 'mudar meu perfil da live: evitar religiao' });
    const MSG = '555555555555555555';
    const DM = '666666666666666666';
    assert.equal(await m.s.mensagemEnviada({ ref: aberto.ref, messageId: MSG, channelId: DM, limpeza: { acao: 'editar', emMs: 300000, texto: 'venceu' } }), true);
    assert.equal(m.store.lerDiario().limpezas.length, 1, 'a limpeza de DM está no diário');
    folga();
    const ap = await m.s.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    assert.match((await clicar(m.s, AMIGO, ap)).texto, /Pronto: seu vínculo e seus dados foram apagados/);
    for (const [nome, conteudo] of todosOsArquivos(m.dir)) {
      for (const id of [AMIGO, CANAL, cA, MSG, DM]) assert.ok(!conteudo.includes(id), `${nome} ainda tem ${id}`);
    }
    assert.deepEqual(m.store.varrer({ codigo: cA, discordId: AMIGO, canalId: CANAL }), [], 'a varredura não acha nada');
    assert.deepEqual(m.store.lerVinculos().map((v) => v.codigo), [cB], 'só o outro amigo');
    assert.deepEqual(m.store.lerPerfis().map((p) => p.codigo), [cB]);
    assert.equal(m.store.lerDiario().limpezas.length, 0);
    assert.equal(m.store.lerDiario().encerramentos.length, 0);
    assert.equal(m.s.estado().confirmacoes, 0, 'nenhuma confirmação em memória');
    assert.match((await clicar(m.s, AMIGO, aberto)).texto, /venceu/, 'o botão que ficou aberto morreu junto');
    const req = eventos('LIVE_DATA_DELETION_REQUESTED').at(-1);
    const fim = eventos('LIVE_DATA_DELETION_COMPLETED').at(-1);
    assert.deepEqual([req.vinculo, fim.vinculo, fim.resultado, fim.verificacao], [cA, cA, 'concluido', 'ok']);
    for (const est of ['vinculos', 'perfis', 'diario-limpezas', 'memoria-confirmacoes', 'memoria-pedidos']) assert.ok(fim.estruturas.includes(est), `verificou ${est}`);
    const cru = fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8');
    for (const id of [AMIGO, AMIGO2, CANAL, MSG, DM]) assert.ok(!cru.includes(id), 'a auditoria não guarda identificador');
    // sobrou algo na verificação: não diz "concluída"; a retomada limpa e só então conclui
    const m2 = montar();
    const c2 = await pronto(m2);
    const store2 = criarStoreLiveAmigos({ env: m2.env });
    let sobra = true;
    const varrer = store2.varrer.bind(store2);
    store2.varrer = (a) => (sobra ? ['perfis'] : varrer(a));
    const s2 = criarServicoLiveAmigos({ env: m2.env, store: store2, engine: motorObserve(), ehDono, agora, logger: quiet, avisar: async () => true });
    const antes = eventos('LIVE_DATA_DELETION_COMPLETED').length;
    const rev = await s2.comando({ userId: OWNER, texto: `revoga o amigo ${c2}` });
    await clicar(s2, OWNER, rev);
    assert.equal(eventos('LIVE_DATA_DELETION_COMPLETED').length, antes, 'com sobra, nada de "concluída"');
    assert.deepEqual(eventos('LIVE_PROCESSING_BLOCKED').filter((e) => e.motivo === 'exclusao-com-sobras').at(-1).estruturas, ['perfis']);
    assert.equal(store2.lerDiario().encerramentos[0].passo, 'iniciado');
    sobra = false;
    await s2.retomar();
    assert.equal(eventos('LIVE_DATA_DELETION_COMPLETED').length, antes + 1);
    assert.equal(store2.lerDiario().encerramentos.length, 0);
  });
  await test('acesso ao perfil de OUTRO amigo: o amigo só vê o próprio (a camada barra o código de outro) e a resposta nunca leva dado de ninguém mais', async () => {
    const m = montar();
    const cA = await pronto(m, AMIGO, CANAL);
    const cB = await pronto(m, AMIGO2, CANAL2);
    await mudar(m, AMIGO, 'puxar assunto desligado; evitar politica, religiao');
    await mudar(m, AMIGO2, 'puxar assunto padrao; evitar spoilers');
    const lista = m.store.lerVinculos();
    const pol = perfil.politicaPublicada(m.env);
    for (const acao of ['ver_perfil', 'mudar_perfil', 'acessar_dados', 'consentir', 'retirar_consentimento', 'apagar_meus_dados']) {
      const r = conferirLiveAmigos(acao, { userId: AMIGO2, vinculos: lista, interruptor: true, politica: pol, agora: relogio, alvo: { codigo: cA, perfil: perfil.PERFIL_PADRAO } });
      assert.equal(r.ok, false, `${acao}: o amigo B não age sobre o vínculo de A`);
      assert.equal(r.motivo, 'vinculo-de-outro', acao);
    }
    folga();
    const b = await m.s.comando({ userId: AMIGO2, texto: 'meus dados da live' });
    assert.ok(b.texto.includes(cB) && !b.texto.includes(cA));
    for (const dadoDeA of [AMIGO, CANAL, 'termina em aaaa', 'religião', 'política', 'não puxar assunto']) assert.ok(!b.texto.includes(dadoDeA), `o acesso de B não leva ${dadoDeA}`);
    assert.match(b.texto, /spoilers/);
    assert.equal(await m.s.perfilParaLive(cA, { canalId: CANAL2 }), null, 'o perfil de A não sai para o canal de B');
    assert.deepEqual(m.s.autorizarProcessamento({ codigo: cA, canalId: CANAL2 }), { ok: false, motivo: 'canal-diferente' });
    const prov = espiao();
    assert.equal((await processar(m.s, cA, prov, { canalId: CANAL2 })).motivo, 'canal-diferente');
    assert.equal((await processar(m.s, cB, prov, { canalId: CANAL })).motivo, 'canal-diferente');
    assert.equal(prov.chamadas.length, 0, 'isolamento total por participante e por canal');
    assert.equal((await m.s.perfilParaLive(cB, { canalId: CANAL2 })).evitar[0], 'spoilers');
  });
  await test('o DONO nunca vê preferências de amigos: sem comando, sem listagem, sem acesso pelo código; o que ele consulta é só se aceitaram ou não', async () => {
    const m = montar();
    const cA = await pronto(m);
    await mudar(m, AMIGO, 'puxar assunto desligado; so responder quando me chamam sim; evitar politica, spoilers');
    for (const t of ['ver meu perfil da live', 'meus dados da live', 'mudar meu perfil da live: evitar religiao', 'ver os termos da live', 'retirar meu consentimento da live', 'como a yui trata meus dados da live']) {
      folga();
      const r = await m.s.comando({ userId: OWNER, texto: t });
      assert.match(r.texto, /Não achei esse vínculo/, `o dono não tem vínculo: ${t}`);
    }
    folga();
    const lista = await m.s.comando({ userId: OWNER, texto: 'lista os amigos da live' });
    assert.match(lista.texto, /termos aceitos \(versão 1\)/);
    for (const preferencia of ['desligado', 'puxar', 'política', 'politica', 'spoilers', 'só responder', 'soChamado']) assert.ok(!lista.texto.includes(preferencia), `a lista do dono não leva "${preferencia}"`);
    const pol = perfil.politicaPublicada(m.env);
    for (const acao of ['ver_perfil', 'acessar_dados', 'mudar_perfil']) {
      assert.equal(conferirLiveAmigos(acao, { userId: OWNER, ehDono: true, vinculos: m.store.lerVinculos(), interruptor: true, politica: pol, agora: relogio, alvo: { codigo: cA, perfil: perfil.PERFIL_PADRAO } }).ok, false, `${acao} pelo código`);
    }
    assert.ok(!fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').includes('"spoilers"'), 'nem a auditoria leva a preferência');
  });
  await test('política INDISPONÍVEL (fora do ar, DNS local ou página que não responde): o aceite não é apresentado; um botão antigo também não consente; volta quando a política volta', async () => {
    const g1 = eventos('LIVE_CONSENT_GRANTED').length;
    let estado = { ok: true, motivo: null };
    const verificar = async () => estado;
    const m = montar({ verificarPolitica: verificar });
    const codigo = await autorizar(m);
    folga();
    const ok = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    assert.ok(ok.botoes && ok.antes?.length >= 1, 'no ar: termos em partes e o botão na última');
    estado = { ok: false, motivo: 'indisponivel' };
    const velho = await clicar(m.s, AMIGO, ok);
    assert.match(velho.texto, /não consegui confirmar que a política/);
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined, 'o clique com a política fora do ar não consente');
    folga();
    const r = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    assert.equal(r.botoes, undefined);
    assert.match(r.texto, /não consegui confirmar que a política/);
    folga();
    assert.equal((await m.s.comando({ userId: AMIGO, texto: 'como a yui trata meus dados da live' })).botoes, undefined);
    assert.equal(eventos('live_amigos.negado').at(-1).motivo, 'politica-indisponivel');
    for (const motivo of ['dns-local', 'redirecionamento-inseguro', 'status', 'url-insegura']) {
      estado = { ok: false, motivo };
      relogio += 60_000;
      folga();
      assert.equal((await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' })).botoes, undefined, motivo);
    }
    estado = { ok: true, motivo: null };
    relogio += 60_000;
    await consentir(m);
    assert.equal(eventos('LIVE_CONSENT_GRANTED').length, g1 + 1);
    assert.ok(codigo);
  });
  await test('URL maliciosa na configuração (http, localhost, IP privado, link local, redirecionamento para destino interno): sem aceite, sem termos, sem consentimento', async () => {
    const ruins = ['http://exemplo.github.io/yui/p', 'https://localhost/p', 'https://127.0.0.1/p', 'https://10.0.0.5/p', 'https://192.168.0.10/p', 'https://172.16.0.1/p', 'https://169.254.169.254/p', 'https://[::1]/p', 'https://[fd00::1]/p', 'https://yui.local/p'];
    for (const url of ruins) {
      const m = montar({ politica: url });
      await autorizar(m);
      const r = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
      assert.equal(r.botoes, undefined, url);
      assert.match(r.texto, /falta publicar a política/, url);
      assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
      assert.equal(m.s.autorizarProcessamento({ codigo: m.store.lerVinculos()[0].codigo, canalId: CANAL }).ok, false);
    }
    // a política legítima responde com redirecionamento para um destino interno: a verificação não segue
    const resp = (status, location) => ({ status, headers: { get: () => location ?? null }, body: { cancel: async () => {} } });
    const buscas = [];
    const verificar = (url) => verificarPoliticaNoAr(url, { resolver: async () => ['185.199.108.153'], fetchFn: async (u) => { buscas.push(u); return u === POLITICA_URL ? resp(302, 'https://192.168.0.1/admin') : resp(200); } });
    const m = montar({ verificarPolitica: verificar });
    await autorizar(m);
    folga();
    const r = await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    assert.equal(r.botoes, undefined);
    assert.deepEqual(buscas, [POLITICA_URL], 'o destino interno nunca foi buscado');
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
  });
  await test('provedor de IA não configurado: o aceite não é apresentado a ninguém, nem a informação; um aceite que já existia deixa de valer', async () => {
    const m = montar({ provedor: null });
    const codigo = await autorizar(m);
    for (const t of ['aceitar os termos da live', 'como a yui trata meus dados da live']) {
      folga();
      const r = await m.s.comando({ userId: AMIGO, texto: t });
      assert.equal(r.botoes, undefined, t);
      assert.match(r.texto, /falta publicar a política de privacidade da Yui ou informar o provedor de IA/, t);
    }
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
    // havia aceite (com provedor), o provedor sumiu da configuração: nada é processado
    const m2 = montar();
    const c2 = await pronto(m2);
    const semProvedor = servicoCom(m2, { YUI_LIVE_AMIGOS_PROVEDOR: '' });
    const prov = espiao();
    assert.deepEqual([(await processar(semProvedor, c2, prov)).motivo, prov.chamadas.length], ['politica-nao-publicada', 0]);
    assert.ok(codigo);
  });
  await test('reinício com vínculos SUSPENSOS: continuam suspensos, sem aceite e sem perfil; nada reativa sozinho; só o amigo reativa (aceitando de novo); o dono revoga e o amigo apaga', async () => {
    const m = montar();
    const cA = await pronto(m, AMIGO, CANAL);
    const cB = await pronto(m, AMIGO2, CANAL2);
    await mudar(m, AMIGO, 'evitar politica');
    folga();
    const ret = await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    await clicar(m.s, AMIGO, ret);
    const v = () => m.store.lerVinculos().find((x) => x.codigo === cA);
    assert.deepEqual([v().estado, v().consentimento, typeof v().suspensoEm], ['suspenso', undefined, 'string']);
    // "reinício": serviço novo sobre os mesmos arquivos, e várias rodadas de retomada ao longo do tempo
    const reinicio = servicoCom(m);
    for (let i = 0; i < 3; i++) { relogio += 24 * 3_600_000; await reinicio.retomar(); }
    assert.deepEqual([v().estado, v().consentimento], ['suspenso', undefined]);
    assert.equal(m.store.lerPerfis().length, 0, 'sem aceite, sem perfil');
    assert.equal(await reinicio.perfilParaLive(cA), null);
    const prov = espiao();
    assert.equal((await processar(reinicio, cA, prov)).detalhe, 'suspenso');
    assert.equal(prov.chamadas.length, 0);
    assert.equal((await processar(reinicio, cB, prov, { canalId: CANAL2 })).ok, true, 'o outro amigo segue normal');
    // o dono não reativa nem autoriza de novo por cima
    folga();
    assert.match((await reinicio.comando({ userId: OWNER, texto: `autoriza amigo da live ${AMIGO} canal ${CANAL}` })).texto, /já tem um vínculo/);
    assert.match((await reinicio.comando({ userId: OWNER, texto: 'lista os amigos da live' })).texto, /suspenso: consentimento retirado/);
    // o amigo suspenso vê o que está guardado e pode apagar tudo
    folga();
    const dados = await reinicio.comando({ userId: AMIGO, texto: 'meus dados da live' });
    assert.match(dados.texto, /SUSPENSO/);
    assert.match(dados.texto, /Consentimento: nenhum \(foi retirado\)/);
    // só um novo "Concordo" do amigo reativa
    folga();
    const termos = await reinicio.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    assert.ok(termos.botoes);
    assert.equal(v().estado, 'suspenso', 'a frase não reativa');
    await clicar(reinicio, AMIGO, termos);
    assert.deepEqual([v().estado, v().consentimento.versao], ['ativo', 1]);
    assert.equal((await processar(reinicio, cA, prov)).ok, true);
    // o dono revoga um suspenso; o amigo apaga os dados de um suspenso
    folga();
    const r2 = await reinicio.comando({ userId: AMIGO2, texto: 'retirar meu consentimento da live' });
    await clicar(reinicio, AMIGO2, r2);
    const rev = await reinicio.comando({ userId: OWNER, texto: `revoga o amigo ${cB}` });
    assert.match((await clicar(reinicio, OWNER, rev)).texto, /revogado/);
    assert.equal(m.store.lerVinculos().some((x) => x.codigo === cB), false);
    folga();
    const r3 = await reinicio.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    await clicar(reinicio, AMIGO, r3);
    folga();
    const ap = await reinicio.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    await clicar(reinicio, AMIGO, ap);
    assert.equal(m.store.lerVinculos().length, 0);
  });
  await test('NENHUMA mensagem vai ao provedor sem consentimento válido: todos os estados inválidos, um por um, com o provedor espião zerado', async () => {
    const prov = espiao();
    const casos = [];
    const base = async () => { const m = montar(); const c = await pronto(m); return { m, c }; };
    { const { m, c } = await base(); const s = servicoCom(m, { YUI_LIVE_AMIGOS: 'false' }); casos.push(['interruptor desligado', processar(s, c, prov)]); }
    { const { m, c } = await base(); const s = servicoCom(m, { YUI_LIVE_AMIGOS_POLITICA_URL: '' }); casos.push(['sem URL da política', processar(s, c, prov)]); }
    { const { m, c } = await base(); const s = servicoCom(m, { YUI_LIVE_AMIGOS_POLITICA_URL: 'http://exemplo.io/p' }); casos.push(['URL http', processar(s, c, prov)]); }
    { const { m, c } = await base(); const s = servicoCom(m, { YUI_LIVE_AMIGOS_PROVEDOR: undefined }); casos.push(['provedor não configurado', processar(s, c, prov)]); }
    { const { m, c } = await base(); const s = servicoCom(m, { YUI_LIVE_AMIGOS_PROVEDOR: 'Provedor Novo' }); casos.push(['provedor mudou', processar(s, c, prov)]); }
    { const { m, c } = await base(); casos.push(['canal de outro', processar(m.s, c, prov, { canalId: CANAL2 })]); }
    { const { m, c } = await base(); casos.push(['sem canal', processar(m.s, c, prov, { canalId: null })]); }
    { const { m, c } = await base(); m.store.gravarVinculos(m.store.lerVinculos().map((v) => ({ ...v, consentimento: undefined }))); casos.push(['sem aceite no arquivo', processar(m.s, c, prov)]); }
    { const { m, c } = await base(); m.store.gravarVinculos(m.store.lerVinculos().map((v) => ({ ...v, consentimento: { ...v.consentimento, versao: 99 } }))); casos.push(['versão diferente', processar(m.s, c, prov)]); }
    { const { m, c } = await base(); m.store.gravarVinculos(m.store.lerVinculos().map((v) => ({ ...v, consentimento: { ...v.consentimento, aceitoEm: new Date(relogio - perfil.CONSENTIMENTO_VALIDADE_MS - 5000).toISOString() } }))); casos.push(['vencido', processar(m.s, c, prov)]); }
    { const { m, c } = await base(); m.store.gravarVinculos(m.store.lerVinculos().map((v) => ({ ...v, estado: 'suspenso' }))); casos.push(['suspenso', processar(m.s, c, prov)]); }
    { const { m, c } = await base(); m.store.gravarVinculos(m.store.lerVinculos().map((v) => ({ ...v, estado: 'encerrando' }))); casos.push(['encerrando', processar(m.s, c, prov)]); }
    { const { m, c } = await base(); fs.rmSync(path.join(m.dir, NOME_VINCULOS)); casos.push(['arquivo de vínculos apagado', processar(m.s, c, prov)]); }
    { const { m, c } = await base(); fs.writeFileSync(path.join(m.dir, NOME_VINCULOS), 'não é json'); casos.push(['arquivo ilegível', processar(m.s, c, prov)]); }
    { const { m } = await base(); casos.push(['código inventado', processar(m.s, 'amigo-aaaaaaaaaaaaaaaa', prov)]); }
    { const { m } = await base(); casos.push(['código vazio', processar(m.s, '', prov)]); }
    for (const [nome, p] of casos) { const r = await p; assert.equal(r.ok, false, nome); }
    assert.equal(prov.chamadas.length, 0, `nenhum dos ${casos.length} casos mandou algo ao provedor`);
    const bom = await base();
    assert.equal((await processar(bom.m.s, bom.c, prov)).ok, true);
    assert.equal(prov.chamadas.length, 1, 'só o caso válido chegou ao provedor');
    await assert.rejects(() => bom.m.s.processarMensagem({ codigo: bom.c, canalId: CANAL, texto: 'x' }), /enviarAoProvedor/, 'sem a função do provedor nem tenta');
  });

  console.log('Direitos do titular (acesso, correção, informação) e os oito eventos de auditoria');
  await test('direito de ACESSO ("meus dados da live"): o amigo vê só o que é dele (vínculo, consentimento, perfil), sem o ID do Discord nem o canal inteiro; funciona até com a live desligada', async () => {
    const m = montar();
    const codigo = await pronto(m);
    await mudar(m, AMIGO, 'puxar assunto padrao; so responder quando me chamam sim; evitar spoilers');
    folga();
    const r = await m.s.comando({ userId: AMIGO, texto: 'ver meus dados da live' });
    assert.equal(r.botoes, undefined);
    for (const trecho of [codigo, /ativo/, /termina em aaaa/, /versão 1/, new RegExp(PROVEDOR), /vigente/, /puxar assunto no ritmo padrão/, /só quando chamam pelo nome: sim|nome: sim/, /spoilers/, /só com códigos/, /não fica guardado/]) {
      assert.ok(typeof trecho === 'string' ? r.texto.includes(trecho) : trecho.test(r.texto), `o acesso mostra ${trecho}`);
    }
    for (const proibido of [AMIGO, CANAL, OWNER, 'youtube.com']) assert.ok(!r.texto.includes(proibido), `o acesso não leva ${proibido}`);
    assert.equal(eventos('live_amigos.acessar_dados').at(-1).vinculo, codigo);
    // com a chave desligada o acesso continua (é um direito)
    const off = servicoCom(m, { YUI_LIVE_AMIGOS: 'false', YUI_LIVE_AMIGOS_POLITICA_URL: '' });
    folga();
    const r2 = await off.comando({ userId: AMIGO, texto: 'meus dados da live' });
    assert.match(r2.texto, /O que a Yui guarda sobre você/);
    assert.match(r2.texto, /inativo/, 'sem os termos no ar o aceite está inativo');
    // quem não tem vínculo não recebe nada
    folga();
    assert.match((await m.s.comando({ userId: OUTRO, texto: 'meus dados da live' })).texto, /Não achei esse vínculo/);
  });
  await test('direito de INFORMAÇÃO ("como a Yui trata meus dados da live") e de CORREÇÃO ("mudar meu perfil"): termos completos sem botão de aceite, com a situação do próprio aceite', async () => {
    const m = montar();
    await autorizar(m);
    folga();
    const r = await m.s.comando({ userId: AMIGO, texto: 'informação sobre o tratamento dos meus dados da live' });
    assert.equal(r.botoes, undefined, 'informar não consente');
    const tudo = [...r.antes, r.texto].join('\n');
    assert.match(tudo, /Termos de Participação — Yui Live com Amigos/);
    assert.ok(tudo.includes(PROVEDOR) && tudo.includes(POLITICA_URL));
    assert.ok(!/Ao selecionar Concordo/.test(tudo));
    assert.match(r.texto, /Sua situação: o seu aceite está inexistente/);
    assert.equal(eventos('LIVE_TERMS_VIEWED').at(-1).via, 'informacao');
    assert.equal(m.store.lerVinculos()[0].consentimento, undefined);
    // correção: o perfil pode ser mudado a qualquer momento (com aceite vigente), com confirmação e versão
    await consentir(m);
    assert.match((await mudar(m, AMIGO, 'evitar politica')).texto, /versão 1/);
    assert.match((await mudar(m, AMIGO, 'evitar religiao')).texto, /versão 2/);
    folga();
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'como a yui trata meus dados da live' })).texto, /vigente/);
    folga();
    assert.match((await m.s.comando({ userId: OUTRO, texto: 'como a yui trata meus dados da live' })).texto, /Não achei esse vínculo/);
  });
  await test('os oito eventos de auditoria (LIVE_*): nomes, quando saem e o que NUNCA levam (termos, mensagens, preferências, IDs)', async () => {
    const n0 = linhasDaAuditoria().length;
    const m = montar();
    const codigo = await autorizar(m);
    folga();
    await m.s.comando({ userId: AMIGO, texto: 'aceitar os termos da live' });
    await consentir(m);
    await mudar(m, AMIGO, 'puxar assunto desligado; evitar spoilers, religiao');
    await processar(servicoCom(m, { YUI_LIVE_AMIGOS_PROVEDOR: 'Outro' }), codigo, espiao());
    folga();
    const ret = await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' });
    await clicar(m.s, AMIGO, ret);
    folga();
    const ap = await m.s.comando({ userId: AMIGO, texto: 'apagar meus dados da live' });
    await clicar(m.s, AMIGO, ap);
    const NOMES = ['LIVE_TERMS_VIEWED', 'LIVE_CONSENT_GRANTED', 'LIVE_CONSENT_WITHDRAWN', 'LIVE_PROFILE_UPDATED', 'LIVE_PROFILE_INVALIDATED', 'LIVE_DATA_DELETION_REQUESTED', 'LIVE_DATA_DELETION_COMPLETED', 'LIVE_PROCESSING_BLOCKED'];
    const desta = linhasDaAuditoria().slice(n0);
    for (const n of NOMES) assert.ok(desta.some((x) => x.event === n), `${n} gravado`);
    const dic = fs.readFileSync(path.join(RAIZ, 'apps/yui-app/src/auditoriaLogic.ts'), 'utf8');
    for (const n of NOMES) assert.ok(dic.includes(n), `${n} no dicionário do painel`);
    for (const antigo of ['live_amigos.consentir', 'live_amigos.retirar_consentimento', 'live_amigos.mudar_perfil']) assert.ok(dic.includes(`'${antigo}'`), `${antigo} continua legível no painel`);
    const novos = desta.filter((e) => NOMES.includes(e.event));
    for (const e of novos) {
      assert.equal(e.userId, null, e.event);
      const t = JSON.stringify(e);
      for (const proibido of [OWNER, AMIGO, CANAL, 'puxarAssunto', 'spoilers', 'religiao', 'desligado"', POLITICA_URL, PROVEDOR, 'Outro', 'Termos de Participação', 'pessoal', 'youtube']) assert.ok(!t.includes(proibido), `${e.event} não leva ${proibido}`);
    }
    assert.equal(desta.filter((x) => x.event === 'LIVE_PROFILE_UPDATED').at(-1).versaoPerfil, 1);
    assert.equal(desta.filter((x) => x.event === 'LIVE_CONSENT_WITHDRAWN').at(-1).vinculoEstado, 'suspenso');
    assert.equal(desta.find((e) => e.event === 'LIVE_PROCESSING_BLOCKED' && e.detalhe === 'provedor-mudou').vinculo, codigo);
    assert.equal(verifyAudit(process.env.YUI_AUDIT_FILE).ok, true);
  });
  await test('Porta A: as partes dos termos saem em ordem (só texto) e a última leva os botões; as frases novas do amigo chegam ao serviço', async () => {
    const enviados = [];
    const chamadas = [];
    const porta = { comando: async (p) => { chamadas.push(p.texto); return { antes: ['parte um', 'parte dois'], texto: 'parte três', botoes: [{ customId: 'liveamg_ok_aaaaaaaaaaaaaaaa', label: 'Concordo', estilo: 'perigo' }] }; }, mensagemEnviada: async () => true };
    const msg = (autor, content) => ({ guildId: null, author: { id: autor, bot: false }, content, attachments: { size: 0 }, reference: null, id: '1', channelId: '9', channel: { send: async (p) => { enviados.push(p); return { id: '2', channelId: '9' }; } } });
    assert.equal(await portaA(msg(AMIGO, 'aceitar os termos da live'), null, { porta, ehDono }), true);
    assert.deepEqual(enviados.map((e) => e.content), ['parte um', 'parte dois', 'parte três']);
    assert.deepEqual(enviados.map((e) => e.components.length), [0, 0, 1], 'só a última parte leva os botões');
    for (const t of ['meus dados da live', 'como a yui trata meus dados da live', 'ver meus dados da live']) assert.equal(await portaA(msg(OUTRO, t), null, { porta, ehDono }), true, t);
    assert.deepEqual(chamadas.slice(1), ['meus dados da live', 'como a yui trata meus dados da live', 'ver meus dados da live']);
    assert.equal(reconhecerFrase('meus dados da live').acao, 'acessar_dados');
    assert.equal(reconhecerFrase('apagar meus dados da live').acao, 'apagar_meus_dados');
    assert.equal(reconhecerFrase('como a Yui trata meus dados da live?').acao, 'informar');
    assert.equal(reconhecerFrase('meus dados'), null);
    for (const a of ['acessar_dados', 'informar']) assert.ok(FRASES_DE_AMIGO.has(a));
  });
  await test('backup: nenhum arquivo da live dos amigos entra nas listas do backup (nem a auditoria por códigos leva dado pessoal): excluir já é excluir de tudo', () => {
    for (const nome of [NOME_PERFIS, NOME_PASTA_PERFIS, NOME_VINCULOS, NOME_DIARIO]) {
      for (const lista of [backup.MEMORY_DATABASES, backup.EXTRA_DATABASES, backup.DATA_FILES]) assert.ok(!lista.includes(nome));
    }
    const fonte = fs.readFileSync(path.join(RAIZ, 'src/core/memory/backup.js'), 'utf8');
    assert.ok(!/live-amigos|perfis-live|vinculos-live/.test(fonte), 'o backup não cita arquivo algum da live dos amigos');
  });
  console.log(`\n${passed} testes OK`);
  finished = true;
} finally {
  try { (await import('../src/utils/logger.js')).logger.close(); } catch { /* */ }
  process.chdir(os.tmpdir());
  await new Promise((r) => setTimeout(r, 150));
  try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* */ }
  isolated.cleanup();
}
process.exit(finished ? 0 : 1);
