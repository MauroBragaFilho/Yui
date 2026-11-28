// Live dos amigos, etapa 2 (perfil e consentimento): docs/LIVE_AMIGOS_ETAPA2_RELATORIO.md. Critério da Liz: "pronto quando o perfil e os consentimentos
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
process.env.YUI_OWNER_ID = OWNER;
process.env.YUI_AUDIT_FILE = path.join(work, 'logs', 'audit.jsonl');
delete process.env.YUI_POLICY_MODE;
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { config } = await import('../src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const { criarServicoLiveAmigos, TEXTOS } = await import('../src/core/liveAmigos/servico.js');
const { criarStoreLiveAmigos, NOME_VINCULOS, NOME_DIARIO, NOME_PERFIS } = await import('../src/core/liveAmigos/store.js');
const { conferirLiveAmigos, consentimentoVale, ACOES } = await import('../src/core/liveAmigos/camada.js');
const { reconhecerFrase, FRASES_DE_AMIGO, lerMudancasDePerfil } = await import('../src/core/liveAmigos/frases.js');
const perfil = await import('../src/core/liveAmigos/perfil.js');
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

function montar({ pasta = null, modo = 'observe', ligado = true, politica = POLITICA_URL, falhar = () => {}, gravar = undefined, readOnly = false } = {}) {
  const dir = pasta ?? fs.mkdtempSync(path.join(isolated.dir, `caso-${++contador}-`));
  const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_AMIGOS: ligado ? 'true' : 'false' };
  if (politica) env.YUI_LIVE_AMIGOS_POLITICA_URL = politica; else delete env.YUI_LIVE_AMIGOS_POLITICA_URL;
  const avisos = [];
  const store = criarStoreLiveAmigos({ env, ...(gravar ? { gravar } : {}) });
  const engine = createPolicyEngine({ env: { YUI_POLICY_MODE: modo }, auditFn: audit, readOnly: () => readOnly });
  const s = criarServicoLiveAmigos({ env, store, engine, ehDono, agora, logger: quiet, falhar, avisar: async (a) => { avisos.push(a); return true; }, limparDm: async () => ({ feito: true }) });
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
  await test('política: só vale https bem formado; o texto do consentimento traz tudo o que a proposta §3.8 pede e cabe numa mensagem do Discord', () => {
    for (const ruim of [undefined, '', '   ', 'http://x.github.io/p', 'ftp://x.io/p', 'x.github.io/p', 'https://x y.io/p', 'https://user:senha@x.io/p', 'https://localhost/p', `https://x.io/${'a'.repeat(400)}`]) {
      assert.equal(perfil.politicaPublicada({ YUI_LIVE_AMIGOS_POLITICA_URL: ruim }), null, `${ruim} não vale`);
    }
    const p = perfil.politicaPublicada({ YUI_LIVE_AMIGOS_POLITICA_URL: POLITICA_URL });
    assert.deepEqual(p, { url: POLITICA_URL, versao: perfil.POLITICA_VERSAO });
    const texto = perfil.textoDoConsentimento(p);
    for (const trecho of [POLITICA_URL, perfil.LINK_TERMOS_YOUTUBE, perfil.LINK_PRIVACIDADE_GOOGLE, /Braga/, /provedor de IA na nuvem/, /lê o chat/, /vínculo/, /perfil/, /auditoria/, /retirar meu consentimento da live/, /apagar meus dados da live/, /IA que lê o chat/, /Versão do texto: 1/]) {
      assert.ok(typeof trecho === 'string' ? texto.includes(trecho) : trecho.test(texto), `o texto cita ${trecho}`);
    }
    const longo = perfil.textoDoConsentimento({ url: `https://x.io/${'a'.repeat(280)}`, versao: 12 });
    assert.ok(longo.length < 1900, `cabe no limite do Discord (${longo.length})`);
  });

  console.log('Camada obrigatória e matriz');
  await test('camada: consentir e perfil só do PRÓPRIO vínculo; o dono não consente nem muda perfil por ninguém', () => {
    const pol = { url: POLITICA_URL, versao: 1 };
    const sem = { codigo: 'amigo-aaaaaaaaaaaaaaaa', discordId: AMIGO, canalId: CANAL, estado: 'ativo' };
    const com = { ...sem, consentimento: { versao: 1, aceitoEm: '2026-12-01T00:00:00.000Z' } };
    const c = (acao, o) => conferirLiveAmigos(acao, { interruptor: true, politica: pol, ...o });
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
    assert.equal(consentimentoVale(com, pol), true);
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
    assert.deepEqual(m.store.lerVinculos()[0].consentimento, { versao: 1, aceitoEm: new Date(relogio).toISOString() });
    assert.equal(m.store.lerVinculos()[0].codigo, codigo);
    const e = eventos('live_amigos.consentir').at(-1);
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
    assert.match(r.texto, /ainda não foi publicada/);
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
    assert.equal(m.store.lerVinculos()[0].estado, 'ativo');
    assert.equal(m.store.lerPerfis().length, 0);
    assert.equal(fs.existsSync(path.join(m.dir, NOME_PERFIS)) ? lerArquivo(m.dir, NOME_PERFIS).perfis.length : 0, 0);
    assert.equal(await m.s.perfilParaLive(codigo), null);
    const e = eventos('live_amigos.retirar_consentimento').at(-1);
    assert.deepEqual([e.resultado, e.perfil, e.vinculo], ['concluido', 'apagado', codigo]);
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'retirar meu consentimento da live' })).texto, /ainda não aceitou|Você ainda não aceitou/);
    await consentir(m);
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
    assert.equal(eventos('live_amigos.retirar_consentimento').at(-1).perfil, 'pendente');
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
    assert.equal(fs.existsSync(path.join(m.dir, NOME_PERFIS)), false, 'sem perfil, sem arquivo');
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
  await test('arquivo de perfis ilegível: ninguém lê nem muda perfil; o encerramento e a retomada apagam o arquivo sem cópia', async () => {
    const m = montar();
    const codigo = await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar politica');
    fs.writeFileSync(path.join(m.dir, NOME_PERFIS), '{ isso nao e json');
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'ver meu perfil da live' })).texto, /indisponíveis/);
    assert.match((await m.s.comando({ userId: AMIGO, texto: 'mudar meu perfil da live: evitar religiao' })).texto, /indisponíveis/);
    assert.equal(await m.s.perfilParaLive(codigo), null);
    await m.s.retomar();
    assert.equal(fs.existsSync(path.join(m.dir, NOME_PERFIS)), false);
    assert.deepEqual(fs.readdirSync(m.dir).filter((n) => /corrompido|\.bak/.test(n)), [], 'sem cópia');
    // e o encerramento com o arquivo ilegível também apaga
    const m2 = montar();
    const c2 = await autorizar(m2);
    await consentir(m2);
    await mudar(m2, AMIGO, 'evitar politica');
    fs.writeFileSync(path.join(m2.dir, NOME_PERFIS), '###');
    const rev = await m2.s.comando({ userId: OWNER, texto: `revoga o amigo ${c2}` });
    await clicar(m2.s, OWNER, rev);
    assert.equal(fs.existsSync(path.join(m2.dir, NOME_PERFIS)), false);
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
  await test('fora de todo backup: o arquivo de perfis não está em nenhuma lista, e o store do bot é recusado', async () => {
    for (const lista of [backup.MEMORY_DATABASES, backup.EXTRA_DATABASES, backup.DATA_FILES]) for (const n of [NOME_PERFIS, NOME_VINCULOS, NOME_DIARIO]) assert.ok(!lista.includes(n), `${n} fora do backup`);
    const dir = fs.mkdtempSync(path.join(isolated.dir, 'bot-'));
    assert.throws(() => criarStoreLiveAmigos({ env: { ...process.env, DATABASE_DIR: dir, YUI_DB_OWNER_ROLE: 'bot' } }), (e) => e.code === 'PAPEL_ERRADO');
    const m = montar();
    await autorizar(m);
    await consentir(m);
    await mudar(m, AMIGO, 'evitar politica');
    const g = fs.readdirSync(m.dir);
    assert.ok(g.includes(NOME_PERFIS));
    assert.deepEqual(g.filter((n) => n.endsWith('.tmp')), [], 'sem temporário esquecido');
  });
  await test('gravação do perfil falha: nada é dado por feito e o perfil antigo continua', async () => {
    let falha = false;
    const m = montar({ gravar: (f, d) => { if (falha && f.endsWith(NOME_PERFIS)) throw new Error('disco'); fs.writeFileSync(f, JSON.stringify(d)); } });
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
    for (const nome of ['live_amigos.consentir', 'live_amigos.mudar_perfil', 'live_amigos.ver_perfil', 'live_amigos.retirar_consentimento']) assert.ok(eventos(nome).length, `${nome} gravado`);
    const novos = linhasDaAuditoria().filter((e) => /^live_amigos\.(consentir|mudar_perfil|ver_perfil|retirar_consentimento)$/.test(e.event));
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
