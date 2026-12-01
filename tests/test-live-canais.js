// Entrada automática por moderação (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13), passos 2 e 3: o REGISTRO DE CANAIS AUTORIZADOS (sem Discord) e a DESCOBERTA pelo registro.
// Confere: as frases do dono (registrar com todos os campos, listar, mostrar, revogar, apagar com "confirmo", mudar perfil), a recusa sem confirmação e com política que não é a vigente, só o dono,
// o arquivo fora de todo backup e sem ID cru na auditoria, a exclusão que tira do orçamento e do avisador, a troca de dono (revogar e registrar de novo), as rotas do painel e o app (mesmas operações),
// e a descoberta: com YUI_LIVE_ENTRADA_AUTO ligada os canais do avisador vêm do registro (só ativos e com a confirmação); desligada, vêm dos vínculos como sempre.
// Sem rede: YouTube, Discord e IA nem são importados. Execução: npm run test:livecanais
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useIsolatedDatabaseDir, assertNotRealDatabaseDir } from './helpers/isolatedDatabaseDir.js';

const isolated = useIsolatedDatabaseDir('yui-live-canais-');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-live-canais-cwd-'));
process.chdir(work);
const OWNER = '111111111111111111';
const OUTRO = '444444444444444444';
const CANAL = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CANAL2 = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const CANAL3 = 'UCcccccccccccccccccccccc';
process.env.YUI_OWNER_ID = OWNER;
process.env.LOG_LEVEL = 'error';
process.env.YUI_LIVE_AMIGOS_PROVEDOR = 'Provedor Teste'; // o registro de canais guarda o provedor aceito (Liz D7): sem ele nenhum canal registra nem vale
process.env.YUI_AUDIT_FILE = path.join(work, 'logs', 'audit.jsonl');
delete process.env.YUI_POLICY_MODE;
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const { config } = await import('../src/config/index.js');
assertNotRealDatabaseDir(path.resolve(config.database.dir));
const { criarServicoLiveAmigos } = await import('../src/core/liveAmigos/servico.js');
const { criarStoreLiveAmigos } = await import('../src/core/liveAmigos/store.js');
const { criarOrcamento } = await import('../src/core/liveAmigos/orcamento.js');
const { criarRegistroDeCanais, NOME_CANAIS, POLITICA_CANAIS_VERSAO, MAX_CANAIS_REGISTRADOS, canalAbreviado } = await import('../src/core/liveAmigos/canaisAutorizados.js');
const { reconhecerFraseDeCanal } = await import('../src/core/liveAmigos/canaisFrases.js');
const { reconhecerFrase, FRASES_DE_AMIGO } = await import('../src/core/liveAmigos/frases.js');
const { definirServicoLiveAmigos } = await import('../src/core/liveAmigos/porta.js');
const { definirCanaisInternos, canaisInternos } = await import('../src/core/liveAmigos/canaisInternos.js');
const { portaA } = await import('../src/discord/liveAmigosDiscord.js');
const { createAdmin, AdminError } = await import('../src/core/api/admin.js');
const { preRotaDoApp } = await import('../src/core/api/preRotas.js');
const { actionForRoute } = await import('../src/core/security/routeGuard.js');
const { audit } = await import('../src/core/audit.js');
const { modoDaEntradaAuto, modoPedidoDaEntradaAuto, prazoDaVerificacaoMs } = await import('../src/core/liveAmigos/modo.js');

let passed = 0;
let finished = false;
const test = async (name, fn) => { await fn(); passed++; console.log(`  ✔ ${name}`); };
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const ehDono = (id) => String(id) === OWNER;
const linhasDaAuditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
let relogio = Date.parse('2026-12-01T12:00:00Z');
const agora = () => relogio;
let contador = 0;
const REGISTRA = (canal = CANAL, extra = '') => `registra o canal da live ${canal} responsável Ana Souza política ${POLITICA_CANAIS_VERSAO} autorização sim${extra}`;

function montar({ ligado = true, entradaAuto = undefined, comOrcamento = true } = {}) {
  const dir = fs.mkdtempSync(path.join(isolated.dir, `caso-${++contador}-`));
  const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_AMIGOS: ligado ? 'true' : 'false' };
  if (entradaAuto !== undefined) env.YUI_LIVE_ENTRADA_AUTO = entradaAuto; else delete env.YUI_LIVE_ENTRADA_AUTO;
  const orcamento = comOrcamento ? criarOrcamento({ env, agora, logger: quiet }) : null;
  const publicadas = [];
  const descricoes = new Map(); // canalId -> descrição pública que o "YouTube" de mentira devolve (a prova de propriedade, Liz)
  const store = criarStoreLiveAmigos({ env });
  const s = criarServicoLiveAmigos({ env, store, ehDono, agora, logger: quiet, orcamento, publicarCanais: async (c) => { publicadas.push([...c]); return true; },
    lerDescricaoDoCanal: async ({ canalId }) => (descricoes.has(canalId) ? { ok: true, existe: true, canalId, descricao: descricoes.get(canalId) } : { ok: true, existe: false }) });
  return { s, dir, env, orcamento, publicadas, descricoes, arquivo: path.join(dir, NOME_CANAIS) };
}
// registrar vale com a entrada automática em observar/ligado (desde 01/12/2026 não depende mais de YUI_LIVE_AMIGOS); com a chave desligada ela vale só durante a frase de registro
const dono = async (m, texto, canal = 'dm') => {
  const abre = /^(registra|confirmo) /.test(texto) && !m.env.YUI_LIVE_ENTRADA_AUTO && !m.fechado;
  if (abre) m.env.YUI_LIVE_ENTRADA_AUTO = 'observar';
  try { return await m.s.comando({ userId: OWNER, texto, canal }); } finally { if (abre) delete m.env.YUI_LIVE_ENTRADA_AUTO; }
};
const lerArquivo = (m) => (fs.existsSync(m.arquivo) ? JSON.parse(fs.readFileSync(m.arquivo, 'utf8')) : null);
async function registrar(m, canal = CANAL, { provar = true } = {}) {
  const r = await dono(m, REGISTRA(canal));
  assert.match(r.texto, /^Registrei o canal /, r.texto);
  const codigo = /amigo-[a-z2-9]{16}/.exec(r.texto)[0];
  // o canal nasce PENDENTE: prova de verdade (o responsável põe o código na descrição e o dono manda conferir), como em produção
  if (provar) {
    m.descricoes.set(canal, `Canal do Fulano. ${/yui-[a-z2-9]{10}/.exec(r.texto)[0]} ótimos vídeos`);
    const v = await dono(m, `confere o canal ${codigo}`);
    assert.match(v.texto, /VERIFICADO/, v.texto);
  }
  return codigo;
}

try {
  console.log('As frases do dono (puras)');
  await test('registrar: reconhece o ID e o link do canal, o responsável, a política, a autorização e o perfil; "sim" e "não" valem os dois', () => {
    const f = reconhecerFraseDeCanal(REGISTRA());
    assert.deepEqual([f.acao, f.canalId, f.responsavel, f.politicaVersao, f.autorizacao, f.formatoInvalido], ['canal_registrar', CANAL, 'Ana Souza', '1.1', true, false]);
    const g = reconhecerFraseDeCanal(`registra canal da live https://www.youtube.com/channel/${CANAL2}/ responsavel Bia politica v1.1 autorizado nao`);
    assert.deepEqual([g.canalId, g.responsavel, g.autorizacao], [CANAL2, 'Bia', false]);
    const h = reconhecerFraseDeCanal(REGISTRA(CANAL, '; puxar assunto pouco; só responder quando me chamam sim; evitar política, spoilers'));
    assert.deepEqual(h.mudancas, { puxarAssunto: 'pouco', soChamado: true, evitar: ['politica', 'spoilers'] });
  });
  await test('registrar: sem um campo, com @handle, com link de vídeo ou com perfil fora da lista, o formato é inválido (nada é adivinhado)', () => {
    for (const t of [
      `registra o canal da live ${CANAL} responsável Ana autorização sim`,
      `registra o canal da live ${CANAL} responsável Ana política 1.1`,
      'registra o canal da live @alguem responsável Ana política 1.1 autorização sim',
      'registra o canal da live https://youtube.com/watch?v=abcdefghijk responsável Ana política 1.1 autorização sim',
      REGISTRA(CANAL, '; puxar assunto muito'),
    ]) assert.equal(reconhecerFraseDeCanal(t).formatoInvalido, true, t);
  });
  await test('listar, mostrar, revogar, apagar, perfil e sair: cada frase tem o seu alvo (código ou ID do canal)', () => {
    assert.equal(reconhecerFraseDeCanal('lista os canais da live').acao, 'canal_listar');
    assert.equal(reconhecerFraseDeCanal('mostra os canais da live').acao, 'canal_listar');
    assert.deepEqual([reconhecerFraseDeCanal('mostra o canal da live amigo-abcdefghjkmnpqrs').acao, reconhecerFraseDeCanal('mostra o canal da live amigo-abcdefghjkmnpqrs').codigo], ['canal_mostrar', 'amigo-abcdefghjkmnpqrs']);
    assert.equal(reconhecerFraseDeCanal(`revoga o canal da live ${CANAL}`).canalId, CANAL);
    const a = reconhecerFraseDeCanal('apaga o canal da live amigo-abcdefghjkmnpqrs confirmo');
    assert.deepEqual([a.acao, a.confirmo], ['canal_apagar', true]);
    assert.equal(reconhecerFraseDeCanal('apaga o canal da live amigo-abcdefghjkmnpqrs').confirmo, false);
    const p = reconhecerFraseDeCanal('muda o perfil do canal da live amigo-abcdefghjkmnpqrs: puxar assunto desligado; evitar nada');
    assert.deepEqual([p.acao, p.mudancas], ['canal_perfil', { puxarAssunto: 'desligado', evitar: [] }]);
    assert.equal(reconhecerFraseDeCanal('sai da live do canal amigo-abcdefghjkmnpqrs').acao, 'canal_sair');
    assert.equal(reconhecerFraseDeCanal('sai das lives dos canais').acao, 'canal_sair_todas');
    assert.equal(reconhecerFraseDeCanal('revoga o canal da live xyz').formatoInvalido, true);
  });
  await test('conversa comum e as frases das etapas 1 e 2 NÃO viram frase do registro (e o contrário também)', () => {
    for (const t of ['oi Yui', 'sai da live', 'entra na live https://youtube.com/live/abcdefghijk', 'como está a live', 'lista os amigos da live', 'revoga o amigo amigo-abcdefghjkmnpqrs', 'apagar meus dados da live']) assert.equal(reconhecerFraseDeCanal(t), null, t);
    assert.equal(reconhecerFrase(REGISTRA()), null);
    assert.equal(reconhecerFrase('lista os canais da live'), null);
    for (const acao of ['canal_registrar', 'canal_listar', 'canal_mostrar', 'canal_revogar', 'canal_apagar', 'canal_perfil', 'canal_sair', 'canal_sair_todas']) assert.equal(FRASES_DE_AMIGO.has(acao), false, `${acao} é só do dono`);
  });

  console.log('Registrar (todos os campos obrigatórios; sem confirmação, recusa)');
  await test('registrar com tudo: grava o arquivo com os campos do plano, política 1.1, status de moderação "desconhecido" e perfil padrão; nada de Discord, nome de canal ou título', async () => {
    const m = montar();
    const codigo = await registrar(m);
    const d = lerArquivo(m);
    assert.equal(d.versao, 1);
    assert.equal(d.canais.length, 1);
    const c = d.canais[0];
    assert.deepEqual(Object.keys(c).sort(), ['aceitoEm', 'autorizacaoConfirmada', 'canalId', 'codigo', 'estado', 'moderacao', 'perfil', 'politicaVersao', 'prova', 'provedor', 'registradoEm', 'responsavel']);
    assert.deepEqual([c.codigo, c.canalId, c.responsavel, c.politicaVersao, c.autorizacaoConfirmada, c.estado], [codigo, CANAL, 'Ana Souza', '1.1', true, 'ativo']);
    assert.deepEqual(c.moderacao, { status: 'desconhecido', em: null });
    assert.deepEqual(c.perfil, { puxarAssunto: 'pouco', soChamado: false, evitar: [] });
    assert.equal(c.registradoEm, new Date(relogio).toISOString());
    assert.ok(!/discord|titulo|channelTitle/i.test(JSON.stringify(d)));
  });
  await test('registrar com o perfil na mesma frase', async () => {
    const m = montar();
    await dono(m, REGISTRA(CANAL, '; puxar assunto desligado; só responder quando me chamam sim; evitar religião'));
    assert.deepEqual(lerArquivo(m).canais[0].perfil, { puxarAssunto: 'desligado', soChamado: true, evitar: ['religiao'] });
  });
  await test('SEM a confirmação da autorização ("autorização não") nada é registrado, e o motivo vai para a auditoria', async () => {
    const m = montar();
    const r = await dono(m, `registra o canal da live ${CANAL} responsável Ana política 1.1 autorização não`);
    assert.match(r.texto, /NÃO registrei: falta a confirmação/);
    assert.equal(fs.existsSync(m.arquivo), false, 'o arquivo nem nasce');
    const neg = linhasDaAuditoria().filter((e) => e.event === 'live_amigos.canal_negado' && e.motivo === 'sem-confirmacao');
    assert.ok(neg.length >= 1);
  });
  await test('política que não é a vigente (1.0 ou 1.2) é recusada', async () => {
    const m = montar();
    for (const v of ['1.0', '1.2', '2.0']) {
      const r = await dono(m, `registra o canal da live ${CANAL} responsável Ana política ${v} autorização sim`);
      assert.match(r.texto, /NÃO registrei: a política aceita precisa ser a versão 1\.1/, v);
    }
    assert.equal(fs.existsSync(m.arquivo), false);
  });
  await test('só o dono registra (outra pessoa recebe a recusa e nada é gravado); responsável inválido é recusado', async () => {
    const m = montar();
    const r = await m.s.comando({ userId: OUTRO, texto: REGISTRA() });
    assert.match(r.texto, /Só o dono/);
    assert.equal(fs.existsSync(m.arquivo), false);
    for (const nome of ['A', 'Ana <script>', 'x'.repeat(41)]) {
      const q = await dono(m, `registra o canal da live ${CANAL} responsável ${nome} política 1.1 autorização sim`);
      assert.match(q.texto, /responsável precisa ser um nome curto|Não entendi/, nome);
    }
    assert.equal(fs.existsSync(m.arquivo), false);
  });
  await test('com YUI_LIVE_ENTRADA_AUTO desligada não registra canal novo; listar, mostrar, revogar e apagar continuam valendo; sem YUI_LIVE_AMIGOS mas com a entrada automática, REGISTRA', async () => {
    const aberto = montar();
    const codigo = await registrar(aberto);
    const m = { ...montar({ ligado: false }), fechado: true };
    const r = await dono(m, REGISTRA());
    assert.match(r.texto, /desligada \(YUI_LIVE_ENTRADA_AUTO\)/);
    assert.equal(fs.existsSync(m.arquivo), false);
    const solto = montar({ ligado: false, entradaAuto: 'observar' });
    assert.match((await dono(solto, REGISTRA())).texto, /^Registrei o canal /, 'o vínculo (YUI_LIVE_AMIGOS) não é mais exigido');
    // um arquivo que já existia (de quando estava ligado) ainda pode ser listado e revogado com a chave desligada
    fs.copyFileSync(aberto.arquivo, m.arquivo);
    assert.match((await dono(m, 'lista os canais da live')).texto, new RegExp(codigo));
    assert.match((await dono(m, `revoga o canal da live ${codigo}`)).texto, /^Revoguei/);
    assert.match((await dono(m, `apaga o canal da live ${codigo} confirmo`)).texto, /^Apaguei/);
  });
  await test('o mesmo canal ativo não registra duas vezes; o limite de canais ativos vale', async () => {
    const m = montar();
    await registrar(m);
    assert.match((await dono(m, REGISTRA())).texto, /já está registrado e ativo/);
    const reg = criarRegistroDeCanais({ env: m.env, agora, auditFn: () => {} });
    for (let i = 1; i < MAX_CANAIS_REGISTRADOS; i++) assert.equal(reg.registrar({ canalId: `UC${String(i).padStart(22, 'x')}`, responsavel: `R${i}x`, politicaVersao: '1.1', autorizacao: true }).ok, true);
    assert.equal(reg.registrar({ canalId: CANAL3, responsavel: 'Zé', politicaVersao: '1.1', autorizacao: true }).motivo, 'limite');
  });

  console.log('Listar, mostrar e perfil (nunca o ID inteiro do canal)');
  await test('listar e mostrar dão o código, o responsável, a moderação e o canal ABREVIADO; o ID cru não aparece em nenhuma resposta', async () => {
    const m = montar();
    const codigo = await registrar(m);
    const lista = (await dono(m, 'lista os canais da live')).texto;
    assert.match(lista, new RegExp(`${codigo}: canal ${canalAbreviado(CANAL).replace('…', '…')}`));
    assert.match(lista, /Ana Souza, verificado e valendo, moderação: desconhecido/);
    const um = (await dono(m, `mostra o canal da live ${codigo}`)).texto;
    assert.match(um, /Política aceita: 1\.1/);
    assert.match(um, /autorização confirmada: sim/);
    assert.match(um, /ainda não verificada/);
    for (const t of [lista, um]) assert.ok(!t.includes(CANAL), 'sem o ID cru');
    assert.match((await dono(montar(), 'lista os canais da live')).texto, /Nenhum canal registrado/);
  });
  await test('mudar o perfil do canal: só a lista fechada, e a resposta lembra que nenhuma preferência desliga avisos, filtros, orçamento ou privacidade', async () => {
    const m = montar();
    const codigo = await registrar(m);
    const r = (await dono(m, `muda o perfil do canal da live ${codigo}: puxar assunto desligado; evitar spoilers, política`)).texto;
    assert.match(r, /Puxar assunto: não puxar assunto/);
    assert.match(r, /Nenhuma preferência desliga avisos, filtros, orçamento ou privacidade/);
    assert.deepEqual(lerArquivo(m).canais[0].perfil, { puxarAssunto: 'desligado', soChamado: false, evitar: ['politica', 'spoilers'] });
    assert.match((await dono(m, `muda o perfil do canal da live ${codigo}: desligar avisos`)).texto, /Só vale a lista/);
    assert.deepEqual(lerArquivo(m).canais[0].perfil.evitar, ['politica', 'spoilers'], 'a frase inválida não muda nada');
    assert.equal(Object.keys(lerArquivo(m).canais[0].perfil).sort().join(), 'evitar,puxarAssunto,soChamado', 'nenhuma chave nova no perfil');
  });

  console.log('Revogar, apagar e trocar o dono do canal');
  await test('revogar: para de valer na hora, o registro fica marcado e o canal sai da lista do avisador; revogar de novo é igual', async () => {
    const m = montar();
    const codigo = await registrar(m);
    const reg = m.s.registroDeCanais();
    assert.deepEqual(reg.canaisParaOAvisador(), [CANAL]);
    assert.match((await dono(m, `revoga o canal da live ${CANAL}`)).texto, new RegExp(`^Revoguei o canal ${codigo}`));
    const c = lerArquivo(m).canais[0];
    assert.equal(c.estado, 'revogado');
    assert.ok(c.revogadoEm);
    assert.deepEqual(reg.canaisParaOAvisador(), []);
    assert.equal(reg.valido(codigo), null);
    assert.match((await dono(m, `revoga o canal da live ${codigo}`)).texto, /^Revoguei/);
    assert.match((await dono(m, 'revoga o canal da live amigo-zzzzzzzzzzzzzzzz')).texto, /Não achei esse canal/);
  });
  await test('apagar pede "confirmo"; apagando, o registro, a linha do orçamento e o canal do avisador somem, e a varredura não acha o código nem o ID em nenhum arquivo', async () => {
    const m = montar();
    const codigo = await registrar(m);
    await registrar(m, CANAL2);
    m.orcamento.gastarAmigo(codigo, 120);
    m.orcamento.salvar();
    assert.ok(fs.readFileSync(path.join(m.dir, 'orcamento-live.json'), 'utf8').includes(codigo), 'o orçamento tem a linha do código');
    const sem = (await dono(m, `apaga o canal da live ${codigo}`)).texto;
    assert.match(sem, /repita a frase terminando com "confirmo"/);
    assert.equal(lerArquivo(m).canais.length, 2, 'sem confirmo nada some');
    const ok = (await dono(m, `apaga o canal da live ${codigo} confirmo`)).texto;
    assert.match(ok, /^Apaguei o canal .*nada sobrou/);
    assert.deepEqual(lerArquivo(m).canais.map((c) => c.canalId), [CANAL2]);
    assert.equal(m.orcamento.retrato().amigos[codigo], undefined);
    assert.deepEqual(m.s.registroDeCanais().varrer({ codigo, canalId: CANAL }), []);
    assert.ok(!fs.readFileSync(path.join(m.dir, 'orcamento-live.json'), 'utf8').includes(codigo));
    assert.deepEqual(m.s.registroDeCanais().canaisParaOAvisador(), [CANAL2]);
    assert.equal(m.orcamento.saldoDoAmigo(codigo), 0, 'um código apagado não volta a ter saldo');
  });
  await test('apagar que deixa resto (o orçamento não conseguiu) NÃO diz "nada sobrou"', async () => {
    const m = montar();
    const codigo = await registrar(m);
    const reg = criarRegistroDeCanais({ env: m.env, agora, auditFn: () => {}, orcamento: { apagarCodigo: () => false } });
    const r = reg.apagar({ codigo });
    assert.equal(r.ok, false);
    assert.match(r.texto, /ainda resta algo em: .*orcamento/);
  });
  await test('troca de dono: revogar e registrar de novo gera outro código, o registro antigo sai do arquivo e a linha dele sai do orçamento', async () => {
    const m = montar();
    const antigo = await registrar(m);
    m.orcamento.gastarAmigo(antigo, 80);
    m.orcamento.salvar();
    await dono(m, `revoga o canal da live ${antigo}`);
    const r = await dono(m, `registra o canal da live ${CANAL} responsável Carlos Lima política 1.1 autorização sim`);
    const novo = /amigo-[a-z2-9]{16}/.exec(r.texto)[0];
    assert.notEqual(novo, antigo);
    const d = lerArquivo(m);
    assert.equal(d.canais.length, 1);
    assert.deepEqual([d.canais[0].codigo, d.canais[0].responsavel, d.canais[0].estado], [novo, 'Carlos Lima', 'ativo']);
    assert.ok(!JSON.stringify(d).includes(antigo) && !JSON.stringify(d).includes('Ana Souza'), 'nada do dono anterior');
    assert.equal(m.orcamento.retrato().amigos[antigo], undefined);
    assert.ok(!fs.readFileSync(path.join(m.dir, 'orcamento-live.json'), 'utf8').includes(antigo));
    assert.ok(linhasDaAuditoria().some((e) => e.event === 'live_amigos.canal_registrar' && e.canal === novo && e.trocaDeDono === true));
  });
  await test('uma política nova (versão vigente diferente) tira os registros antigos da lista do avisador até serem refeitos', async () => {
    const m = montar();
    await registrar(m);
    const f = lerArquivo(m);
    f.canais[0].politicaVersao = '1.0';
    fs.writeFileSync(m.arquivo, JSON.stringify(f));
    const reg = m.s.registroDeCanais();
    assert.deepEqual(reg.canaisParaOAvisador(), []);
    assert.match((await dono(m, 'lista os canais da live')).texto, /sem valer \(política desatualizada\)/);
  });

  console.log('Dados: fora do backup, sem ID cru na auditoria, falha fechada');
  await test('o arquivo não está em nenhuma lista do backup (excluir já é excluir de tudo)', () => {
    const b = fs.readFileSync(path.join(RAIZ, 'src/core/memory/backup.js'), 'utf8');
    assert.ok(!b.includes(NOME_CANAIS) && !b.includes('canais-live') && !b.includes('canaisAutorizados'));
  });
  await test('a auditoria leva só o CÓDIGO do canal: nunca o ID, o nome do responsável nem o ID de quem pediu', async () => {
    const m = montar();
    const n0 = linhasDaAuditoria().length;
    const codigo = await registrar(m);
    await dono(m, 'lista os canais da live');
    await dono(m, `mostra o canal da live ${codigo}`);
    await dono(m, `muda o perfil do canal da live ${codigo}: evitar spoilers`);
    await dono(m, `revoga o canal da live ${codigo}`);
    await dono(m, `apaga o canal da live ${codigo} confirmo`);
    const novos = linhasDaAuditoria().slice(n0).filter((e) => String(e.event).startsWith('live_amigos.canal_'));
    for (const nome of ['canal_registrar', 'canal_listar', 'canal_mostrar', 'canal_perfil', 'canal_revogar', 'canal_apagar']) assert.ok(novos.some((e) => e.event === `live_amigos.${nome}`), nome);
    for (const e of novos) {
      const t = JSON.stringify(e);
      for (const proibido of [CANAL, 'Ana Souza', OWNER, 'UCaaaa']) assert.ok(!t.includes(proibido), `${e.event} não leva ${proibido}`);
      assert.equal(e.userId, null);
    }
    assert.equal(novos.find((e) => e.event === 'live_amigos.canal_registrar').canal, codigo);
    const dic = fs.readFileSync(path.join(RAIZ, 'apps/yui-app/src/auditoriaLogic.ts'), 'utf8');
    for (const nome of ['canal_registrar', 'canal_listar', 'canal_mostrar', 'canal_revogar', 'canal_apagar', 'canal_perfil', 'canal_moderacao', 'canal_negado']) assert.ok(dic.includes(`'live_amigos.${nome}'`), `${nome} no dicionário do painel`);
  });
  await test('arquivo ilegível: nenhum canal vale (falha fechada), nenhuma frase cai na IA e nenhuma cópia ".corrompido" é guardada', async () => {
    const m = montar();
    await registrar(m);
    fs.writeFileSync(m.arquivo, '{ isto não é json');
    assert.deepEqual(m.s.registroDeCanais().canaisParaOAvisador(), []);
    assert.match((await dono(m, 'lista os canais da live')).texto, /ilegível ou indisponível/);
    assert.match((await dono(m, REGISTRA(CANAL2))).texto, /ilegível ou indisponível/);
    assert.match((await dono(m, `revoga o canal da live ${CANAL}`)).texto, /ilegível ou indisponível/);
    assert.ok(fs.readFileSync(m.arquivo, 'utf8').startsWith('{ isto'), 'o arquivo não foi reescrito');
    assert.deepEqual(fs.readdirSync(m.dir).filter((n) => /corromp|bak|copia/i.test(n)), []);
    fs.writeFileSync(m.arquivo, JSON.stringify({ versao: 1, canais: [{ codigo: 'amigo-abcdefghjkmnpqrs', canalId: 'curto' }] }));
    assert.deepEqual(m.s.registroDeCanais().canaisParaOAvisador(), [], 'formato errado também é ilegível');
  });
  await test('o bot separado nunca abre o registro (YUI_DB_OWNER_ROLE=bot)', () => {
    assert.throws(() => criarRegistroDeCanais({ env: { ...process.env, YUI_DB_OWNER_ROLE: 'bot' } }), (e) => e.code === 'PAPEL_ERRADO');
  });
  await test('sem uso, nada nasce: o serviço da live dos amigos não cria o arquivo nem o registro só por existir', () => {
    const m = montar();
    assert.equal(fs.existsSync(m.arquivo), false);
  });

  console.log('Pela conversa (DM e app) e pela API do painel: as mesmas operações');
  await test('Porta A (DM): o dono tem a resposta do registro; outra pessoa NÃO é tratada (a mensagem segue o fluxo normal)', async () => {
    const m = montar({ entradaAuto: 'observar' });
    const enviadas = [];
    const msg = (autor, content) => ({ guildId: null, author: { id: autor, bot: false }, content, attachments: { size: 0 }, reference: null, id: '1', channelId: '2', channel: { send: async (x) => { enviadas.push(x.content); return { id: '9', channelId: '2' }; } } });
    assert.equal(await portaA(msg(OWNER, REGISTRA()), null, { porta: m.s, ehDono }), true);
    assert.match(enviadas.at(-1), /^Registrei o canal /);
    assert.equal(await portaA(msg(OUTRO, REGISTRA(CANAL2)), null, { porta: m.s, ehDono }), false);
    assert.equal(enviadas.length, 1);
    assert.equal(lerArquivo(m).canais.length, 1);
  });
  await test('app: a pré-rota entrega a frase ao serviço (mesma resposta) e NUNCA cai na IA; sem o serviço, frase fixa', async () => {
    const m = montar({ entradaAuto: 'observar' });
    definirServicoLiveAmigos(m.s);
    const ctx = { userId: OWNER, role: 'OWNER', memoryScope: 'personal', platform: 'api' };
    const r = await preRotaDoApp({ ctx, message: REGISTRA(CANAL2), histories: new Map() }, { env: { ...process.env }, logger: quiet });
    assert.equal(r.kind, 'live.canais');
    assert.match(r.reply, /^Registrei o canal /);
    assert.ok(linhasDaAuditoria().some((e) => e.event === 'live_amigos.canal_registrar' && e.platform === 'api'));
    const l = await preRotaDoApp({ ctx, message: 'lista os canais da live', histories: new Map() }, { env: { ...process.env }, logger: quiet });
    assert.match(l.reply, /Canais da live \(1\)/);
    definirServicoLiveAmigos(null);
    const sem = await preRotaDoApp({ ctx, message: 'lista os canais da live', histories: new Map() }, { env: { ...process.env }, logger: quiet });
    assert.match(sem.reply, /indisponível agora/);
    const naoDono = await preRotaDoApp({ ctx: { ...ctx, role: 'MEMBER' }, message: 'lista os canais da live', histories: new Map() }, { env: { ...process.env }, logger: quiet });
    assert.equal(naoDono, null);
  });
  await test('API do painel: listar, registrar (confirmação obrigatória), mostrar, perfil, revogar e apagar; só o dono; erros com frase fixa', async () => {
    const m = montar();
    definirServicoLiveAmigos(m.s);
    const admin = createAdmin({ deps: { integrationData: async () => ({}) } });
    const ctx = { role: 'OWNER', userId: OWNER, platform: 'api' };
    const membro = { role: 'MEMBER', userId: OUTRO, platform: 'api' };
    const antes = process.env.YUI_LIVE_AMIGOS;
    const antesAuto = process.env.YUI_LIVE_ENTRADA_AUTO;
    process.env.YUI_LIVE_AMIGOS = 'true';
    process.env.YUI_LIVE_ENTRADA_AUTO = 'observar';
    try {
      assert.deepEqual(await admin.canaisDaLive(ctx), { politicaVigente: '1.1', canais: [] });
      await assert.rejects(admin.canaisDaLive(membro), (e) => e instanceof AdminError && [401, 403].includes(e.status));
      await assert.rejects(admin.registrarCanalDaLive(ctx, { canalId: CANAL, responsavel: 'Ana', politicaVersao: '1.1' }), (e) => e.status === 400 && /falta a confirmação/.test(e.message), 'sem "autorizacao: true" não registra');
      await assert.rejects(admin.registrarCanalDaLive(ctx, { canalId: CANAL, responsavel: 'Ana', politicaVersao: '1.0', autorizacao: true }), (e) => e.status === 400 && /versão 1\.1/.test(e.message));
      await assert.rejects(admin.registrarCanalDaLive(ctx, { canalId: '@alguem', responsavel: 'Ana', politicaVersao: '1.1', autorizacao: true }), (e) => e.status === 400);
      await assert.rejects(admin.registrarCanalDaLive(ctx, { canalId: CANAL, responsavel: 'Ana', politicaVersao: '1.1', autorizacao: 'sim' }), (e) => e.status === 400, 'só o booleano true vale');
      const ok = await admin.registrarCanalDaLive(ctx, { canalId: `https://youtube.com/channel/${CANAL}`, responsavel: 'Ana Souza', politicaVersao: '1.1', autorizacao: true, perfil: { puxarAssunto: 'desligado' } });
      assert.equal(ok.ok, true);
      assert.equal(ok.canal.perfil.puxarAssunto, 'desligado');
      assert.ok(!JSON.stringify(ok).includes(CANAL), 'a resposta não leva o ID inteiro');
      const codigo = ok.canal.codigo;
      await assert.rejects(admin.registrarCanalDaLive(ctx, { canalId: CANAL, responsavel: 'Ana', politicaVersao: '1.1', autorizacao: true }), (e) => e.status === 409);
      assert.equal((await admin.canaisDaLive(ctx)).canais.length, 1);
      assert.equal((await admin.mostrarCanalDaLive(ctx, codigo)).canal.codigo, codigo);
      await assert.rejects(admin.mostrarCanalDaLive(ctx, 'amigo-zzzzzzzzzzzzzzzz'), (e) => e.status === 404);
      assert.equal((await admin.perfilDoCanalDaLive(ctx, codigo, { soChamado: true })).canal.perfil.soChamado, true);
      await assert.rejects(admin.perfilDoCanalDaLive(ctx, codigo, { soChamado: 'sim' }), (e) => e.status === 400);
      await assert.rejects(admin.perfilDoCanalDaLive(ctx, codigo, { evitar: 5 }), (e) => e.status === 400);
      await assert.rejects(admin.perfilDoCanalDaLive(ctx, codigo, {}), (e) => e.status === 400);
      assert.equal((await admin.revogarCanalDaLive(ctx, codigo)).ok, true);
      assert.equal((await admin.apagarCanalDaLive(ctx, codigo)).ok, true);
      assert.deepEqual((await admin.canaisDaLive(ctx)).canais, []);
      await assert.rejects(admin.apagarCanalDaLive(membro, codigo), (e) => e instanceof AdminError);
      // o bot separado não serve esta rota
      await assert.rejects(createAdmin({ processo: 'bot', deps: { integrationData: async () => ({}) } }).canaisDaLive(ctx), (e) => e.status === 503);
      process.env.YUI_LIVE_AMIGOS = 'false';
      assert.equal((await admin.registrarCanalDaLive(ctx, { canalId: CANAL2, responsavel: 'Ana', politicaVersao: '1.1', autorizacao: true })).ok, true, 'sem o vínculo, com a entrada automática, registra');
      process.env.YUI_LIVE_ENTRADA_AUTO = 'off';
      await assert.rejects(admin.registrarCanalDaLive(ctx, { canalId: CANAL, responsavel: 'Ana', politicaVersao: '1.1', autorizacao: true }), (e) => e.status === 409);
    } finally {
      if (antes === undefined) delete process.env.YUI_LIVE_AMIGOS; else process.env.YUI_LIVE_AMIGOS = antes;
      if (antesAuto === undefined) delete process.env.YUI_LIVE_ENTRADA_AUTO; else process.env.YUI_LIVE_ENTRADA_AUTO = antesAuto;
      definirServicoLiveAmigos(null);
    }
  });
  await test('as rotas novas passam pelo guarda da API (mesma ação da entrada e saída da live: só o dono, no PC ou pelo app)', () => {
    const cod = 'amigo-abcdefghjkmnpqrs';
    assert.equal(actionForRoute('POST', '/v1/admin/live/canais'), 'admin.live_control');
    assert.equal(actionForRoute('POST', `/v1/admin/live/canais/${cod}/revogar`), 'admin.live_control');
    assert.equal(actionForRoute('POST', `/v1/admin/live/canais/${cod}/perfil`), 'admin.live_control');
    assert.equal(actionForRoute('DELETE', `/v1/admin/live/canais/${cod}`), 'admin.live_control');
    assert.equal(actionForRoute('GET', '/v1/admin/live/canais'), null, 'leitura como as outras leituras do painel');
    assert.equal(actionForRoute('DELETE', '/v1/admin/live/canais/qualquer'), null);
  });

  console.log('Descoberta: os canais do avisador vêm do registro (com a chave ligada) ou dos vínculos (desligada)');
  const POLITICA_URL = 'https://exemplo.github.io/yui/privacidade';
  const PROVEDOR = 'Provedor Teste';
  const VIDEO = 'abcdefghijk';
  const CHAT = 'Cg0KC2FiY2RlZmdoaWpr';
  function montarComVinculo(entradaAuto) {
    const m = montar({ entradaAuto });
    m.env.YUI_LIVE_AMIGOS_POLITICA_URL = POLITICA_URL;
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = PROVEDOR;
    const store = criarStoreLiveAmigos({ env: m.env });
    store.gravarVinculos([{ codigo: 'amigo-vvvvvvvvvvvvvvvv', discordId: '222222222222222222', canalId: CANAL3, estado: 'ativo', criadoEm: new Date(relogio).toISOString(), consentimento: { versao: 1, aceitoEm: new Date(relogio - 60_000).toISOString(), provedor: PROVEDOR } }]);
    const publicadas = [];
    m.s = criarServicoLiveAmigos({ env: m.env, store, ehDono, agora, logger: quiet, orcamento: m.orcamento, publicarCanais: async (c) => { publicadas.push([...c]); return true; }, lerDescricaoDoCanal: async ({ canalId }) => (m.descricoes.has(canalId) ? { ok: true, existe: true, canalId, descricao: m.descricoes.get(canalId) } : { ok: true, existe: false }) });
    m.publicadas = publicadas;
    return m;
  }
  await test('chave desligada (padrão) ou valor desconhecido: os canais do avisador são os dos vínculos, como hoje; o registro NÃO entra', async () => {
    for (const valor of [undefined, 'off', 'talvez', 'true', '']) {
      const m = montarComVinculo(valor);
      assert.equal(m.s.registroDeCanais().registrar({ canalId: CANAL, responsavel: 'Ana Souza', politicaVersao: '1.1', autorizacao: true }).ok, true); // direto no registro (a frase do dono exige a chave)
      assert.deepEqual(m.s.canaisParaOAvisador(), [CANAL3], `YUI_LIVE_ENTRADA_AUTO=${String(valor)}`);
      assert.equal(modoDaEntradaAuto(m.env), 'off');
    }
  });
  await test('chave "observar" ou "ligado": os canais vêm SÓ do registro (ativos, com a confirmação e a política vigente); os vínculos do Discord saem', async () => {
    for (const valor of ['observar', 'ligado', ' Ligado ']) {
      const m = montarComVinculo(valor);
      await registrar(m, CANAL);
      const segundo = await registrar(m, CANAL2);
      assert.deepEqual(m.s.canaisParaOAvisador().sort(), [CANAL, CANAL2].sort(), valor);
      await dono(m, `revoga o canal da live ${segundo}`);
      assert.deepEqual(m.s.canaisParaOAvisador(), [CANAL], 'revogado sai');
      assert.ok(!m.s.canaisParaOAvisador().includes(CANAL3), 'o vínculo do Discord não entra');
    }
  });
  await test('sem YUI_LIVE_AMIGOS=true a chave vale mesmo assim (desde 01/12/2026): a lista do avisador é a do registro', async () => {
    const m = montar({ ligado: false, entradaAuto: 'ligado' });
    assert.equal(modoDaEntradaAuto(m.env), 'ligado');
    assert.equal(modoPedidoDaEntradaAuto(m.env), 'ligado');
    assert.deepEqual(m.s.canaisParaOAvisador(), []);
    await registrar(m);
    assert.deepEqual(m.s.canaisParaOAvisador(), [CANAL]);
    const fora = montar({ ligado: false });
    assert.deepEqual(fora.s.canaisParaOAvisador(), [], 'sem nenhuma das duas chaves, nada');
  });
  await test('a lista chega ao avisador na hora: registrar, revogar e apagar mudam o que foi publicado', async () => {
    const m = montar({ entradaAuto: 'observar' });
    const codigo = await registrar(m);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(m.publicadas.at(-1), [CANAL]);
    await dono(m, `revoga o canal da live ${codigo}`);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(m.publicadas.at(-1), []);
    await registrar(m, CANAL2);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(m.publicadas.at(-1), [CANAL2]);
    await dono(m, `apaga o canal da live ${CANAL2} confirmo`);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(m.publicadas.at(-1), [], 'apagar tira o canal da lista interna do avisador');
  });
  await test('registro ilegível: a lista do avisador fica vazia (falha fechada)', async () => {
    const m = montar({ entradaAuto: 'ligado' });
    await registrar(m);
    fs.writeFileSync(m.arquivo, 'não é json');
    assert.deepEqual(m.s.canaisParaOAvisador(), []);
  });
  await test('evento do avisador: live_started de canal do registro fica só em memória; live_ended tira; canal fora do registro ou revogado é ignorado; com a chave desligada o registro não conta', async () => {
    const m = montar({ entradaAuto: 'observar' });
    const codigo = await registrar(m);
    const ev = (tipo, canalId = CANAL, videoId = VIDEO) => m.s.liveEvento({ tipo, canalId, videoId, chatId: tipo === 'live_started' ? CHAT : null, emMs: relogio });
    assert.deepEqual(ev('live_started', CANAL2), { ok: false, motivo: 'sem-canal' });
    assert.deepEqual(ev('live_started'), { ok: true });
    assert.deepEqual(m.s.livesNoAr().map((l) => l.codigo), [codigo]);
    assert.equal(m.s.liveNoAr(codigo).videoId, VIDEO);
    assert.deepEqual(ev('live_ended'), { ok: true });
    assert.deepEqual(m.s.livesNoAr(), []);
    ev('live_started');
    await dono(m, `revoga o canal da live ${codigo}`);
    assert.equal(m.s.liveNoAr(codigo), null, 'revogou: a marca de "no ar" some na hora');
    assert.deepEqual(ev('live_started'), { ok: false, motivo: 'sem-canal' });
    assert.deepEqual(ev('live_started', CANAL, 'curto'), { ok: false, motivo: 'formato' });
    const desligada = montar();
    await registrar(desligada);
    assert.deepEqual(desligada.s.liveEvento({ tipo: 'live_started', canalId: CANAL, videoId: VIDEO, chatId: CHAT, emMs: relogio }), { ok: false, motivo: 'sem-vinculo' }, 'sem a chave nova o registro é ignorado');
  });
  await test('o caminho do avisador até o serviço (porta): só evento marcado como de amigo, só com YUI_LIVE_AMIGOS=true; nada de título nem nome vai junto', async () => {
    const m = montar({ entradaAuto: 'observar' });
    const codigo = await registrar(m);
    const { definirPortaLiveAmigos, relatarLiveEvento } = await import('../src/core/liveAmigos/porta.js');
    const recebidos = [];
    definirPortaLiveAmigos({ liveEvento: async (p) => { recebidos.push(p); return m.s.liveEvento(p); } });
    try {
      const evento = { type: 'live_started', amigo: true, channelId: CANAL, videoId: VIDEO, activeLiveChatId: CHAT, title: 'TÍTULO SECRETO', channelName: 'NOME DO CANAL' };
      assert.equal(await relatarLiveEvento({ ...evento, amigo: false }, m.env), false);
      assert.equal(await relatarLiveEvento(evento, { ...m.env, YUI_LIVE_AMIGOS: 'false', YUI_LIVE_ENTRADA_AUTO: 'off' }), false);
      assert.equal(await relatarLiveEvento(evento, { ...m.env, YUI_LIVE_AMIGOS: 'false' }), true, 'só com a entrada automática (sem o vínculo) o evento segue');
      assert.equal(await relatarLiveEvento(evento, m.env), true);
      assert.deepEqual(Object.keys(recebidos[0]).sort(), ['canalId', 'chatId', 'emMs', 'tipo', 'videoId']);
      assert.ok(!JSON.stringify(recebidos).includes('SECRETO'));
      assert.deepEqual(m.s.livesNoAr().map((l) => l.codigo), [codigo]);
    } finally { definirPortaLiveAmigos(null); }
  });
  await test('o painel conhece a chave e o prazo (padrão off e 10 min), e o prazo fora de 1 a 30 minutos volta ao padrão', async () => {
    const cfg = await import('../src/core/painelConfig.js');
    const a = cfg.CATALOGO.find((c) => c.chave === 'YUI_LIVE_ENTRADA_AUTO');
    assert.deepEqual([a.padrao, a.reinicio, a.confirmar], ['off', false, ['observar', 'ligado']]);
    assert.equal(cfg.CATALOGO.find((c) => c.chave === 'YUI_LIVE_ENTRADA_AUTO_PRAZO_MS').padrao, '600000');
    assert.equal(prazoDaVerificacaoMs({}), 600_000);
    assert.equal(prazoDaVerificacaoMs({ YUI_LIVE_ENTRADA_AUTO_PRAZO_MS: '120000' }), 120_000);
    for (const ruim of ['1000', '99999999', 'abc', '1.5']) assert.equal(prazoDaVerificacaoMs({ YUI_LIVE_ENTRADA_AUTO_PRAZO_MS: ruim }), 600_000, ruim);
  });

  console.log('Nada muda sem a chave nova (estado atual de produção)');
  await test('sem registro nenhum, as frases das etapas 1 e 2 e a lista dos canais internos funcionam exatamente como antes', async () => {
    const m = montar();
    const r = await m.s.comando({ userId: OWNER, texto: 'lista os amigos da live' });
    assert.equal(r.texto, 'Nenhum amigo autorizado na live.');
    assert.deepEqual(m.s.canaisParaOAvisador(), []);
    assert.equal(fs.existsSync(m.arquivo), false);
    assert.equal(await m.s.comando({ userId: OWNER, texto: 'oi Yui' }), null);
  });
  await test('o código novo não importa o YouTube, a IA nem a rede, e a live do dono não o conhece', () => {
    for (const f of ['src/core/liveAmigos/canaisAutorizados.js', 'src/core/liveAmigos/canaisFrases.js']) {
      const t = fs.readFileSync(path.join(RAIZ, f), 'utf8');
      assert.ok(!/adaptadores\/youtube|googleapis|youtubei|llmHandler|(^|[^.\w])fetch\(|node:https?'/m.test(t), `${f} não fala com o YouTube, a IA nem a rede`);
      assert.ok(!/search\.list/.test(t));
    }
    for (const f of ['src/core/live/servico.js', 'src/core/live/fluxo.js']) assert.ok(!/canaisAutorizados|canaisFrases|verificacaoModeracao/.test(fs.readFileSync(path.join(RAIZ, f), 'utf8')), `${f} (a live do dono) não usa o registro`);
  });

  console.log('Liz: validade de 365 dias, provedor gravado e confirmação do canal achado pelo nome');
  const DIA = 86_400_000;
  /** Registro com relógio próprio e provedor mutável no ambiente (o `env` é lido a cada chamada, como em produção). */
  const montarLiz = (provedor = 'Groq') => {
    const dir = fs.mkdtempSync(path.join(isolated.dir, `liz-${++contador}-`));
    const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_ENTRADA_AUTO: 'observar', YUI_LIVE_AMIGOS_PROVEDOR: provedor };
    const rel = { t: Date.parse('2026-12-01T12:00:00Z') };
    const desc = new Map(); // canalId -> descrição pública devolvida pelo "YouTube" de mentira
    const abrir = () => criarRegistroDeCanais({ env, agora: () => rel.t, ehDono, logger: quiet, lerDescricaoDoCanal: async ({ canalId }) => (desc.has(canalId) ? { ok: true, existe: true, canalId, descricao: desc.get(canalId) } : { ok: true, existe: false }) });
    return { dir, env, rel, desc, abrir, arquivo: path.join(dir, NOME_CANAIS) };
  };
  /** Registra e PROVA (o código na descrição + "confere"): é assim que um canal passa a valer. */
  const registrarProvado = async (m, reg, dados) => {
    const r = reg.registrar(dados);
    if (!r.ok || !r.codigoDeProva) return r;
    m.desc.set(dados.canalId, `oi! ${r.codigoDeProva}`);
    const v = await reg.conferir({ codigo: r.canal.codigo });
    assert.equal(v.ok, true, v.texto);
    return r;
  };
  const REG = { canalId: CANAL, responsavel: 'Ana Souza', politicaVersao: '1.1', autorizacao: true };
  await test('Liz: 365 dias: vale no dia 364, não vale no 366, sai da lista do avisador e valido() devolve null; registrar de novo renova (mesmo código)', async () => {
    const m = montarLiz();
    const reg = m.abrir();
    const r = (await registrarProvado(m, reg, REG));
    assert.equal(r.ok, true);
    const codigo = r.canal.codigo;
    assert.equal(typeof JSON.parse(fs.readFileSync(m.arquivo, 'utf8')).canais[0].aceitoEm, 'number');
    m.rel.t += 364 * DIA;
    assert.deepEqual(reg.canaisParaOAvisador(), [CANAL]);
    assert.ok(reg.valido(CANAL));
    m.rel.t += 2 * DIA; // dia 366
    assert.deepEqual(reg.canaisParaOAvisador(), []);
    assert.equal(reg.valido(CANAL), null);
    assert.equal(reg.valido(codigo), null);
    const p = reg.listar({ auditar: false })[0];
    assert.deepEqual([p.vale, p.vencido, p.provedorDiferente, p.motivoNaoVale, p.estado], [false, true, false, 'vencido', 'ativo']);
    const nova = (await registrarProvado(m, reg, REG)); // renova o MESMO canal, sem revogar
    assert.equal(nova.ok, true, nova.texto);
    assert.match(nova.texto, /^Renovei o aceite/);
    assert.equal(nova.canal.codigo, codigo);
    assert.equal(reg.listar({ auditar: false }).length, 1);
    assert.ok(reg.valido(CANAL), 'renovado, vale de novo');
    m.rel.t += 364 * DIA;
    assert.ok(reg.valido(CANAL));
    assert.equal((await registrarProvado(m, reg, { ...REG, responsavel: 'Outra Pessoa' })).motivo, 'ja-registrado', 'outro responsável continua exigindo revogar e registrar');
  });
  await test('Liz: provedor: trocar YUI_LIVE_AMIGOS_PROVEDOR derruba o vale(); voltar ao mesmo (maiúsculas e espaços não contam) volta a valer; sem provedor nada registra nem vale', async () => {
    const m = montarLiz('Groq');
    const reg = m.abrir();
    assert.equal((await registrarProvado(m, reg, REG)).ok, true);
    assert.equal(JSON.parse(fs.readFileSync(m.arquivo, 'utf8')).canais[0].provedor, 'groq', 'gravado normalizado');
    assert.ok(reg.valido(CANAL));
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = 'OpenAI';
    assert.equal(reg.valido(CANAL), null);
    assert.deepEqual(reg.canaisParaOAvisador(), []);
    const p = reg.listar({ auditar: false })[0];
    assert.deepEqual([p.vale, p.provedorDiferente, p.vencido, p.motivoNaoVale], [false, true, false, 'provedor-diferente']);
    assert.ok(!JSON.stringify(p).toLowerCase().includes('groq') && !JSON.stringify(p).includes('OpenAI'), 'o nome do provedor não sai na visão pública');
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = '  GROQ ';
    assert.ok(reg.valido(CANAL), 'mesmo provedor, normalizado');
    delete m.env.YUI_LIVE_AMIGOS_PROVEDOR;
    assert.equal(reg.valido(CANAL), null, 'sem provedor configurado nada vale');
    assert.equal((await registrarProvado(m, reg, { ...REG, canalId: CANAL2 })).motivo, 'sem-provedor');
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = 'OpenAI';
    assert.equal((await registrarProvado(m, reg, REG)).ok, true, 'registrar de novo com o provedor novo renova');
    assert.ok(reg.valido(CANAL));
  });
  await test('Liz: registro antigo, sem aceitoEm ou sem provedor, continua legível (lista, mostra, revoga, apaga) mas NÃO vale até ser registrado de novo', async () => {
    const m = montarLiz();
    const reg = m.abrir();
    assert.equal((await registrarProvado(m, reg, REG)).ok, true);
    assert.equal((await registrarProvado(m, reg, { ...REG, canalId: CANAL2, responsavel: 'Beto Lima' })).ok, true);
    const f = JSON.parse(fs.readFileSync(m.arquivo, 'utf8'));
    delete f.canais[0].aceitoEm; delete f.canais[0].provedor; // como o arquivo de antes desta mudança
    delete f.canais[1].provedor;
    fs.writeFileSync(m.arquivo, JSON.stringify(f));
    assert.deepEqual(reg.canaisParaOAvisador(), []);
    assert.equal(reg.valido(CANAL), null);
    assert.equal(reg.valido(CANAL2), null);
    const lista = reg.listar({ auditar: false });
    assert.equal(lista.length, 2, 'o arquivo antigo não quebra a leitura nem apaga nada');
    assert.deepEqual(lista.map((c) => c.motivoNaoVale), ['sem-aceite', 'sem-aceite']);
    assert.equal(JSON.parse(fs.readFileSync(m.arquivo, 'utf8')).canais.length, 2, 'ler não reescreve o arquivo');
    assert.equal((await registrarProvado(m, reg, REG)).ok, true);
    assert.ok(reg.valido(CANAL), 'registrar de novo renova o antigo');
    assert.equal(reg.valido(CANAL2), null);
    assert.equal(reg.revogar({ canalId: CANAL2 }).ok, true);
  });
  await test('Liz: teste 10: revogado continua revogado depois do "reinício" (segunda instância no mesmo arquivo); vencido também; valido() devolve null', async () => {
    const m = montarLiz();
    const a = m.abrir();
    const r1 = (await registrarProvado(m, a, REG));
    const r2 = (await registrarProvado(m, a, { ...REG, canalId: CANAL2, responsavel: 'Beto Lima' }));
    assert.equal(a.revogar({ codigo: r1.canal.codigo }).ok, true);
    const b = m.abrir(); // "reinício": outra instância lê o mesmo arquivo
    assert.equal(b.valido(CANAL), null);
    assert.equal(b.valido(r1.canal.codigo), null);
    assert.equal(b.listar({ auditar: false }).find((c) => c.codigo === r1.canal.codigo).estado, 'revogado');
    assert.deepEqual(b.canaisParaOAvisador(), [CANAL2]);
    assert.equal((await registrarProvado(m, b, { ...REG, responsavel: 'Ana Souza' })).ok, true, 'só um novo registro (novo código) volta a valer');
    assert.notEqual(b.valido(CANAL).codigo, r1.canal.codigo);
    m.rel.t += 400 * DIA;
    const c = m.abrir();
    assert.equal(c.valido(CANAL2), null, 'vencido continua vencido depois do reinício');
    assert.deepEqual(c.canaisParaOAvisador(), []);
    assert.ok(r2.ok);
  });
  // O serviço com monitor de YouTube de mentira: "autoriza o canal <nome> na live" só pede a confirmação.
  const montarNome = () => {
    const dir = fs.mkdtempSync(path.join(isolated.dir, `liz-nome-${++contador}-`));
    const env = { ...process.env, DATABASE_DIR: dir, YUI_LIVE_ENTRADA_AUTO: 'observar', YUI_LIVE_AMIGOS_PROVEDOR: 'Groq' };
    delete env.YUI_LIVE_AMIGOS;
    const rel = { t: Date.parse('2026-12-01T12:00:00Z') };
    const s = criarServicoLiveAmigos({ env, ehDono, logger: quiet, agora: () => rel.t, listarCanaisDoMonitor: async () => [{ canalId: CANAL, nome: 'Canal da Ana' }] });
    return { s, rel, arquivo: path.join(dir, NOME_CANAIS) };
  };
  const PEDIDO = 'autoriza o canal Canal da Ana na live responsavel Ana Souza politica 1.1 autorizacao sim';
  const codigoDe = (r) => /confirmo o canal (\S+)/.exec(r.texto)?.[1];
  await test('Liz: nome do monitor: o pedido mostra o nome e o UC abreviado e NÃO grava; só a confirmação certa, do dono, dentro de 10 min, grava (uma vez)', async () => {
    const m = montarNome();
    const r = await m.s.comando({ userId: OWNER, texto: PEDIDO });
    assert.match(r.texto, /Canal da Ana/);
    assert.ok(r.texto.includes(canalAbreviado(CANAL)) && !r.texto.includes(CANAL), 'UC só abreviado');
    assert.match(r.texto, /NÃO registrei ainda/);
    assert.equal(fs.existsSync(m.arquivo), false, 'nada gravado sem a confirmação');
    const cod = codigoDe(r);
    assert.ok(cod);
    const ok = await m.s.comando({ userId: OWNER, texto: `confirmo o canal ${cod}` });
    assert.match(ok.texto, /^Registrei o canal /, ok.texto);
    const d = JSON.parse(fs.readFileSync(m.arquivo, 'utf8'));
    assert.deepEqual([d.canais.length, d.canais[0].canalId, d.canais[0].responsavel], [1, CANAL, 'Ana Souza']);
    assert.ok(!JSON.stringify(d).includes('Canal da Ana') && !JSON.stringify(d).includes(cod), 'nome e código de confirmação não ficam no arquivo');
    const de_novo = await m.s.comando({ userId: OWNER, texto: `confirmo o canal ${cod}` });
    assert.match(de_novo.texto, /Não há nenhum canal esperando confirmação/, 'repetida: recusada');
    assert.equal(JSON.parse(fs.readFileSync(m.arquivo, 'utf8')).canais.length, 1);
  });
  await test('Liz: nome do monitor: confirmação errada, vencida, repetida ou de quem não é o dono é recusada e nada é gravado', async () => {
    const m = montarNome();
    const cod = codigoDe(await m.s.comando({ userId: OWNER, texto: PEDIDO }));
    const intruso = await m.s.comando({ userId: OUTRO, texto: `confirmo o canal ${cod}` });
    assert.match(intruso.texto, /Só o dono/);
    assert.equal(fs.existsSync(m.arquivo), false);
    const errada = await m.s.comando({ userId: OWNER, texto: 'confirmo o canal zzzzz' });
    assert.match(errada.texto, /não confere/);
    assert.equal(fs.existsSync(m.arquivo), false);
    assert.match((await m.s.comando({ userId: OWNER, texto: `confirmo o canal ${cod}` })).texto, /Não há nenhum canal esperando/, 'errar cancela o pedido: nem o código certo vale depois');
    const cod2 = codigoDe(await m.s.comando({ userId: OWNER, texto: PEDIDO }));
    m.rel.t += 10 * 60_000 + 1;
    assert.match((await m.s.comando({ userId: OWNER, texto: `confirmo o canal ${cod2}` })).texto, /Não há nenhum canal esperando/, 'vencida (10 min)');
    assert.equal(fs.existsSync(m.arquivo), false, 'nada gravado em nenhum dos casos');
    const cod3 = codigoDe(await m.s.comando({ userId: OWNER, texto: PEDIDO }));
    m.rel.t += 10 * 60_000; // exatamente 10 min ainda vale
    assert.match((await m.s.comando({ userId: OWNER, texto: `confirmo o canal ${cod3}` })).texto, /^Registrei o canal /);
  });
  await test('Liz: o registro pelo UC digitado direto segue como antes (grava na hora, sem pedir confirmação do nome)', async () => {
    const m = montarNome();
    const r = await m.s.comando({ userId: OWNER, texto: REGISTRA(CANAL) });
    assert.match(r.texto, /^Registrei o canal /, r.texto);
  });

  console.log('Liz: prova de propriedade do canal (código na descrição, três situações)');
  const { lerDescricaoDoCanal } = await import('../src/handlers/youtubeApiHandler.js');
  const CODIGO_RE = /yui-[a-z2-9]{10}/;
  const DIAS7 = 7 * 86_400_000;
  /** Registro com leitor de descrição de mentira; `devolver` pode ser trocado por teste (resposta de outro canal, falha). */
  const montarProva = (provedor = 'Groq') => {
    const m = montarLiz(provedor);
    m.devolver = null;
    m.chamadas = 0;
    const reg = criarRegistroDeCanais({ env: m.env, agora: () => m.rel.t, ehDono, logger: quiet,
      lerDescricaoDoCanal: async ({ canalId }) => { m.chamadas++; if (m.devolver) return m.devolver(canalId); return m.desc.has(canalId) ? { ok: true, existe: true, canalId, descricao: m.desc.get(canalId) } : { ok: true, existe: false }; } });
    m.reg = reg;
    return m;
  };
  await test('Liz: pendente: recém-cadastrado não vale, não vai ao avisador; o código em texto aparece só na resposta e o arquivo guarda só o HASH e o vencimento (7 dias)', async () => {
    const m = montarProva();
    const r = m.reg.registrar(REG);
    assert.equal(r.ok, true);
    const cod = CODIGO_RE.exec(r.texto)[0];
    assert.equal(r.codigoDeProva, cod);
    assert.match(r.texto, /PENDENTE/);
    assert.match(r.texto, new RegExp(`confere o canal ${r.canal.codigo}`));
    assert.deepEqual([r.canal.vale, r.canal.situacao, r.canal.motivoNaoVale], [false, 'pendente', 'pendente']);
    assert.deepEqual(m.reg.canaisParaOAvisador(), []);
    assert.equal(m.reg.valido(CANAL), null);
    const bruto = fs.readFileSync(m.arquivo, 'utf8');
    assert.ok(!bruto.includes(cod), 'o código de prova em texto não está no disco');
    const prova = JSON.parse(bruto).canais[0].prova;
    assert.deepEqual(Object.keys(prova).sort(), ['estado', 'hash', 'venceEm']);
    assert.equal(prova.hash, crypto.createHash('sha256').update(cod).digest('hex'));
    assert.equal(prova.venceEm - m.rel.t, DIAS7);
    assert.ok(!JSON.stringify(r.canal).includes(cod) && !JSON.stringify(m.reg.listar({ auditar: false })).includes(cod));
    assert.ok(!JSON.stringify(linhasDaAuditoria()).includes(cod), 'a auditoria não leva o código');
    const outro = m.reg.registrar({ ...REG, canalId: CANAL2, responsavel: 'Beto Lima' });
    assert.notEqual(CODIGO_RE.exec(outro.texto)[0], cod, 'cada canal ganha o seu código');
    m.desc.set(CANAL, 'canal sem o código');
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).motivo, 'codigo-nao-encontrado', 'a descrição ainda não tem o código');
    assert.equal(m.reg.valido(CANAL), null);
  });
  await test('Liz: o código certo na descrição (no meio do texto, em maiúsculas) verifica; passa a valer; o código é de uso único e tirar da descrição depois não invalida', async () => {
    const m = montarProva();
    const r = m.reg.registrar(REG);
    m.desc.set(CANAL, `Canal oficial da Ana! ${r.codigoDeProva.toUpperCase()}, inscreva-se`);
    const v = await m.reg.conferir({ codigo: r.canal.codigo });
    assert.equal(v.ok, true, v.texto);
    assert.match(v.texto, /VERIFICADO/);
    assert.deepEqual([v.canal.situacao, v.canal.vale], ['verificado', true]);
    assert.deepEqual(m.reg.canaisParaOAvisador(), [CANAL]);
    const prova = JSON.parse(fs.readFileSync(m.arquivo, 'utf8')).canais[0].prova;
    assert.deepEqual(Object.keys(prova).sort(), ['estado', 'verificadaEm'], 'o hash some: uso único');
    m.desc.set(CANAL, 'descrição sem nenhum código');
    assert.ok(m.reg.valido(CANAL), 'tirar o código da descrição depois não invalida');
    assert.ok(m.abrir().valido(CANAL), 'nem depois do reinício');
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).ja, true, 'conferir de novo só diz que já está verificado');
  });
  await test('Liz: recusas: código errado, descrição sem código, código de OUTRO canal, vencido; nada é verificado', async () => {
    const m = montarProva();
    const a = m.reg.registrar(REG);
    const b = m.reg.registrar({ ...REG, canalId: CANAL2, responsavel: 'Beto Lima' });
    m.desc.set(CANAL, 'yui-aaaaaaaaaa yui-bbbbbbbbbb sem relação');
    assert.equal((await m.reg.conferir({ codigo: a.canal.codigo })).motivo, 'codigo-nao-encontrado', 'errado');
    m.desc.set(CANAL, 'só texto');
    assert.equal((await m.reg.conferir({ codigo: a.canal.codigo })).motivo, 'codigo-nao-encontrado', 'sem código');
    m.desc.set(CANAL, `o código do outro: ${b.codigoDeProva}`);
    const outro = await m.reg.conferir({ codigo: a.canal.codigo });
    assert.equal(outro.motivo, 'codigo-nao-encontrado', 'o código de outro canal não prova este');
    assert.match(outro.texto, /outro canal/);
    assert.equal(m.reg.valido(CANAL), null);
    m.desc.set(CANAL, a.codigoDeProva);
    m.rel.t += DIAS7 + 1;
    const venc = await m.reg.conferir({ codigo: a.canal.codigo });
    assert.equal(venc.motivo, 'codigo-vencido', 'vencido (7 dias)');
    assert.equal(m.reg.valido(CANAL), null);
    assert.equal(m.reg.listar({ auditar: false })[0].provaVencida, true);
    // novo código: o anterior deixa de valer, o novo prova
    const novo = m.reg.novoCodigoDeProva({ codigo: a.canal.codigo });
    assert.equal(novo.ok, true);
    assert.notEqual(novo.codigoDeProva, a.codigoDeProva);
    assert.equal((await m.reg.conferir({ codigo: a.canal.codigo })).motivo, 'codigo-nao-encontrado', 'a descrição ainda tem o código antigo');
    m.desc.set(CANAL, `${a.codigoDeProva} ${novo.codigoDeProva}`);
    assert.equal((await m.reg.conferir({ codigo: a.canal.codigo })).ok, true);
    // reutilizado: o mesmo código num canal já verificado não prova outro registro
    const c = m.reg.registrar({ ...REG, canalId: CANAL3, responsavel: 'Cátia Dias' });
    m.desc.set(CANAL3, `${a.codigoDeProva} ${novo.codigoDeProva}`);
    assert.equal((await m.reg.conferir({ codigo: c.canal.codigo })).motivo, 'codigo-nao-encontrado', 'código já usado não vale em outro canal');
  });
  await test('Liz: o YouTube responde com OUTRO UC, canal inexistente, falha, exceção ou sem leitura: não verifica (o ID devolvido é comparado, nunca o nome)', async () => {
    const m = montarProva();
    const r = m.reg.registrar(REG);
    m.devolver = () => ({ ok: true, existe: true, canalId: CANAL2, descricao: r.codigoDeProva });
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).motivo, 'outro-canal');
    m.devolver = () => ({ ok: true, existe: false });
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).motivo, 'canal-inexistente');
    m.devolver = () => ({ ok: false, motivo: 'sem-chave' });
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).motivo, 'leitura-falhou');
    m.devolver = () => { throw new Error('rede'); };
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).motivo, 'leitura-falhou');
    m.devolver = () => ({ ok: true, existe: true, canalId: CANAL, descricao: r.codigoDeProva, titulo: 'qualquer nome' });
    const semLeitura = criarRegistroDeCanais({ env: m.env, agora: () => m.rel.t, ehDono, logger: quiet });
    assert.equal((await semLeitura.conferir({ codigo: r.canal.codigo })).motivo, 'sem-leitura');
    assert.equal(m.reg.valido(CANAL), null, 'nenhuma das tentativas verificou');
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).ok, true, 'a leitura boa verifica');
  });
  await test('Liz: revogado não volta com o código antigo nem sozinho; reativar e trocar de responsável exigem NOVO código provado', async () => {
    const m = montarProva();
    const r = await registrarProvado(m, m.reg, REG);
    assert.ok(m.reg.valido(CANAL));
    m.reg.revogar({ codigo: r.canal.codigo });
    assert.equal(m.reg.valido(CANAL), null);
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).motivo, 'revogado-sem-prova');
    assert.equal(m.reg.novoCodigoDeProva({ codigo: r.canal.codigo }).motivo, 'revogado-sem-prova');
    assert.equal(await m.reg.conferirPendentes(), 0, 'a retomada não mexe em revogado');
    assert.equal(m.abrir().valido(CANAL), null, 'nem depois do reinício');
    // reativar = registrar de novo: canal PENDENTE, código novo; o código antigo (ainda na descrição) não prova
    const nova = m.reg.registrar(REG);
    assert.equal(nova.ok, true);
    assert.notEqual(nova.codigoDeProva, r.codigoDeProva);
    assert.equal(m.reg.valido(CANAL), null, 'registrar de novo não reativa sozinho');
    m.desc.set(CANAL, r.codigoDeProva);
    assert.equal((await m.reg.conferir({ codigo: nova.canal.codigo })).motivo, 'codigo-nao-encontrado', 'o código antigo não vale');
    m.desc.set(CANAL, nova.codigoDeProva);
    assert.equal((await m.reg.conferir({ codigo: nova.canal.codigo })).ok, true);
    assert.ok(m.reg.valido(CANAL));
    // troca de responsável: revoga e registra; novo código, novo pendente
    m.reg.revogar({ codigo: nova.canal.codigo });
    const troca = m.reg.registrar({ ...REG, responsavel: 'Outra Pessoa' });
    assert.equal(troca.ok, true);
    assert.equal(m.reg.valido(CANAL), null, 'novo responsável: pendente até provar');
    assert.equal(troca.canal.situacao, 'pendente');
  });
  await test('Liz: registro antigo, ativo e SEM prova, vale como pendente (falha fechada), segue legível, e um código novo o libera; renovar o aceite de um canal verificado mantém a prova', async () => {
    const m = montarProva();
    const r = await registrarProvado(m, m.reg, REG);
    const f = JSON.parse(fs.readFileSync(m.arquivo, 'utf8'));
    delete f.canais[0].prova; // como o arquivo de antes desta mudança
    fs.writeFileSync(m.arquivo, JSON.stringify(f));
    assert.equal(m.reg.valido(CANAL), null);
    assert.deepEqual(m.reg.canaisParaOAvisador(), []);
    const p = m.reg.listar({ auditar: false })[0];
    assert.deepEqual([p.situacao, p.vale, p.motivoNaoVale], ['pendente', false, 'pendente']);
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).motivo, 'sem-codigo');
    const novo = m.reg.novoCodigoDeProva({ codigo: r.canal.codigo });
    m.desc.set(CANAL, novo.codigoDeProva);
    assert.equal((await m.reg.conferir({ codigo: r.canal.codigo })).ok, true);
    assert.ok(m.reg.valido(CANAL));
    // aceite vencido de um canal verificado: registrar de novo renova o aceite SEM pedir nova prova
    m.rel.t += 400 * DIA;
    assert.equal(m.reg.valido(CANAL), null);
    const renov = m.reg.registrar(REG);
    assert.match(renov.texto, /^Renovei o aceite/);
    assert.equal(renov.codigoDeProva, undefined);
    assert.ok(m.reg.valido(CANAL), 'verificado + aceite renovado = vale');
  });
  await test('Liz: a prova e o aceite são coisas diferentes: verificado com aceite vencido ou provedor trocado não vale; aceite em dia sem prova também não', async () => {
    const m = montarProva();
    await registrarProvado(m, m.reg, REG);
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = 'Outro';
    const p = m.reg.listar({ auditar: false })[0];
    assert.deepEqual([p.situacao, p.vale, p.motivoNaoVale], ['verificado', false, 'provedor-diferente']);
    m.env.YUI_LIVE_AMIGOS_PROVEDOR = 'Groq';
    const sem = m.reg.registrar({ ...REG, canalId: CANAL2, responsavel: 'Beto Lima' });
    assert.equal(m.reg.listar({ auditar: false }).find((c) => c.codigo === sem.canal.codigo).vale, false, 'aceite em dia, mas sem prova');
  });
  await test('Liz: tentativa automática (retomada): prova sozinha os pendentes, no máximo 1 vez a cada 30 min por canal; falha não verifica; desligada não tenta', async () => {
    const m = montarProva();
    const avisos = [];
    const reg = criarRegistroDeCanais({ env: m.env, agora: () => m.rel.t, ehDono, logger: quiet, avisarDono: async (t) => { avisos.push(t); },
      lerDescricaoDoCanal: async ({ canalId }) => { m.chamadas++; return m.desc.has(canalId) ? { ok: true, existe: true, canalId, descricao: m.desc.get(canalId) } : { ok: true, existe: true, canalId, descricao: 'nada' }; } });
    const r = reg.registrar(REG);
    assert.equal(await reg.conferirPendentes(), 0);
    assert.equal(m.chamadas, 1);
    assert.equal(await reg.conferirPendentes(), 0);
    assert.equal(m.chamadas, 1, 'menos de 30 min: não pergunta de novo');
    m.rel.t += 31 * 60_000;
    m.desc.set(CANAL, r.codigoDeProva);
    assert.equal(await reg.conferirPendentes(), 1);
    assert.equal(m.chamadas, 2);
    assert.ok(reg.valido(CANAL));
    assert.equal(avisos.length, 1);
    assert.match(avisos[0], /VERIFICADO sozinho/);
    assert.equal(await reg.conferirPendentes(), 0, 'verificado não é perguntado de novo');
    assert.equal(m.chamadas, 2);
    const desl = criarRegistroDeCanais({ env: { ...m.env, YUI_LIVE_ENTRADA_AUTO: 'off' }, agora: () => m.rel.t, ehDono, logger: quiet, lerDescricaoDoCanal: async () => { m.chamadas++; return { ok: false }; } });
    desl.registrar(REG);
    assert.equal(await desl.conferirPendentes(), 0);
    assert.equal(m.chamadas, 2, 'com a entrada automática desligada nem pergunta');
  });
  await test('Liz: pela conversa: o dono manda "confere o canal <código>" e "gera novo código para o canal <código>"; outra pessoa não; a listagem mostra pendente, verificado e revogado', async () => {
    const m = montar();
    const r = await dono(m, REGISTRA(CANAL));
    const cod = /amigo-[a-z2-9]{16}/.exec(r.texto)[0];
    const prova = CODIGO_RE.exec(r.texto)[0];
    assert.match(r.texto, /Mande ao responsável/);
    assert.equal(reconhecerFraseDeCanal(`confere o canal ${cod}`).acao, 'canal_conferir');
    assert.equal(reconhecerFraseDeCanal(`confere o canal da live ${cod}`).codigo, cod);
    assert.equal(reconhecerFraseDeCanal(`gera novo código para o canal ${cod}`).acao, 'canal_prova_nova');
    assert.equal(reconhecerFraseDeCanal('confere o canal de pesca'), null, 'só frases com o código do registro ou o UC');
    assert.match((await dono(m, 'lista os canais da live')).texto, /PENDENTE \(código vale até 2026-12-08\)/);
    assert.match((await dono(m, `mostra o canal da live ${cod}`)).texto, /Estado: pendente \(não vale agora: pendente/);
    assert.match((await m.s.comando({ userId: OUTRO, texto: `confere o canal ${cod}` })).texto, /Só o dono/);
    m.descricoes.set(CANAL, 'sem código');
    assert.match((await dono(m, `confere o canal ${cod}`)).texto, /não achei na descrição/);
    m.descricoes.set(CANAL, `meu canal ${prova}`);
    assert.match((await dono(m, `confere o canal ${cod}`)).texto, /VERIFICADO/);
    assert.deepEqual(m.s.registroDeCanais().canaisParaOAvisador(), [CANAL]);
    assert.match((await dono(m, 'lista os canais da live')).texto, /verificado e valendo/);
    await dono(m, `revoga o canal da live ${cod}`);
    assert.match((await dono(m, 'lista os canais da live')).texto, /REVOGADO/);
    assert.match((await dono(m, `confere o canal ${cod}`)).texto, /REVOGADO e não volta sozinho/);
  });
  await test('Liz: lerDescricaoDoCanal (YouTube, fetch falso): devolve só o ID respondido e a descrição; sem chave, ID inválido, canal vazio, erro e exceção nunca lançam', async () => {
    const original = globalThis.fetch;
    const chamadas = [];
    const responder = (corpo, ok = true) => { globalThis.fetch = async (url) => { chamadas.push(String(url)); if (corpo instanceof Error) throw corpo; return { ok, status: ok ? 200 : 500, json: async () => corpo, text: async () => '' }; }; };
    try {
      responder({ items: [{ id: CANAL, snippet: { title: 'Nome', description: `Oi ${'x'.repeat(6000)}`, country: 'BR' } }] });
      const r = await lerDescricaoDoCanal(CANAL, { apiKey: 'chave-falsa' });
      assert.deepEqual(Object.keys(r).sort(), ['canalId', 'descricao', 'existe', 'ok']);
      assert.deepEqual([r.ok, r.existe, r.canalId], [true, true, CANAL]);
      assert.equal(r.descricao.length, 5000);
      assert.match(chamadas[0], /channels\?/);
      assert.match(chamadas[0], /part=snippet/);
      assert.match(chamadas[0], new RegExp(`id=${CANAL}`));
      responder({ items: [{ id: CANAL2, snippet: { description: 'de outro canal' } }] });
      assert.equal((await lerDescricaoDoCanal(CANAL, { apiKey: 'k' })).canalId, CANAL2, 'devolve o ID que o YouTube respondeu (o registro compara)');
      responder({ items: [] });
      assert.deepEqual(await lerDescricaoDoCanal(CANAL, { apiKey: 'k' }), { ok: true, existe: false });
      const n = chamadas.length;
      assert.deepEqual(await lerDescricaoDoCanal(CANAL, { apiKey: '' }), { ok: false, motivo: 'sem-chave' });
      assert.deepEqual(await lerDescricaoDoCanal('@alguem', { apiKey: 'k' }), { ok: true, existe: false });
      assert.equal(chamadas.length, n, 'sem chave ou com ID inválido nem chama o YouTube');
      responder({}, false);
      assert.deepEqual(await lerDescricaoDoCanal(CANAL, { apiKey: 'k' }), { ok: false, motivo: 'falhou' });
      responder(new Error('rede caiu'));
      assert.deepEqual(await lerDescricaoDoCanal(CANAL, { apiKey: 'k' }), { ok: false, motivo: 'falhou' });
    } finally { globalThis.fetch = original; }
  });

  finished = true;
} finally {
  try { (await import('../src/database/db.js')).closeAllDatabases(); } catch { /* */ }
  process.chdir(os.tmpdir());
  // o registrador de logs pode abrir o arquivo dele a qualquer momento dentro da pasta de trabalho: ela só sai quando o processo termina
  process.on('exit', () => { try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* */ } });
  isolated.cleanup();
}
console.log(`\n${passed} testes OK${finished ? '' : ', E O TESTE NÃO CHEGOU AO FIM'}`);
process.exitCode = finished ? 0 : 1;
setTimeout(() => { console.log('FALHA: o processo não terminou sozinho'); process.exit(3); }, 5000).unref();
