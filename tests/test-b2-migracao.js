// B2.4: migração das decisões do llmHandler para a fachada (src/core/orquestracao/portaoDoLlm.js).
// Sem rede, sem Discord, sem IA. Compara off x sombra x ativo para o mesmo conjunto de entradas:
//  - off e sombra: o portão devolve null sem avaliar nada (o llmHandler segue idêntico);
//  - ativo: casos permitidos devolvem null (mesma ação de hoje); sem permissão bloqueia; falha do portão nega;
//  - as ferramentas de risco existem no registro; o llmHandler chama o portão nos dois pontos e segue em CRLF.
// Execução: npm run test:b2migracao   (node tests/test-b2-migracao.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-b2-migracao-'));
Object.assign(process.env, {
  DATABASE_DIR: path.join(tmp, 'db'), YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: '111111111111111111', YUI_TRUSTED_IDS: '', YUI_PRIVATE_CHANNEL_IDS: '',
  YUI_MEMORY_ENABLED: 'false', YUI_ALERTS: 'false', LOG_LEVEL: 'error', YUI_POLICY_MODE: 'observe', YUI_READ_ONLY: 'false',
  YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl'),
});
delete process.env.YUI_FACHADA;
fs.mkdirSync(path.join(tmp, 'db'), { recursive: true });

const imp = (rel) => import(pathToFileURL(path.join(repoRoot, rel)).href);
const { portaoDaFerramenta, portaoDaMemoria, FERRAMENTAS_DE_RISCO } = await imp('src/core/orquestracao/portaoDoLlm.js');
const { registroPadrao } = await imp('src/core/runtime/registro.js');

let ok = 0;
const t = async (nome, fn) => { await fn(); ok++; console.log(`ok - ${nome}`); };
const env = (modo) => ({ YUI_FACHADA: modo, YUI_FACHADA_LOG: path.join(tmp, 'fachada.jsonl') });
const dono = { userId: '111111111111111111', role: 'OWNER', memoryScope: 'personal' };
const membro = { userId: '222222222222222222', role: 'MEMBER', memoryScope: 'guild' };
const bloqueado = { userId: '333333333333333333', role: 'BLOCKED', memoryScope: 'none' };
const ENTRADAS = [
  { tool: 'generate_reply', args: { content: 'oi' } },
  { tool: 'download_audio', args: { url: 'https://exemplo.invalid/a' }, fonte: 'regex.fallback' },
  { tool: 'generate_image', args: { prompt: 'gato' } },
  { tool: 'ia_automod', args: { severity: 3, reason: 'x' } },
  { tool: 'criar_lembrete', args: { texto: 'beber água', quando: 'amanhã 9h' } },
  { tool: 'join_voice_call', args: {} },
  { tool: 'search_game', args: { game_name: 'x', direct: true } },
];
const dubleQue = (decision) => { const chamadas = []; const f = (ctx, req) => { chamadas.push({ ctx, req }); return { decision, reason: decision, riskClass: 3 }; }; f.chamadas = chamadas; return f; };
const semRegistro = () => {};

await t('off (padrão e valor desconhecido) e sombra: portão devolve null e não avalia nada', () => {
  for (const modo of [undefined, 'off', 'xyz', 'sombra']) {
    const avaliar = dubleQue('deny');
    for (const e of ENTRADAS) for (const coreCtx of [dono, membro, bloqueado]) {
      assert.equal(portaoDaFerramenta({ ...e, coreCtx, guildId: 'g1' }, { env: modo === undefined ? {} : env(modo), avaliar, registrar: semRegistro }), null);
    }
    assert.equal(portaoDaMemoria('forget_all', { coreCtx: membro, texto: 'apaga tudo' }, { env: modo === undefined ? {} : env(modo), avaliar, registrar: semRegistro }), null);
    assert.equal(avaliar.chamadas.length, 0, `modo ${modo} não pode avaliar`);
  }
});

await t('ativo + allow: mesma ação de hoje (null) para todas as entradas', () => {
  const avaliar = dubleQue('allow');
  for (const e of ENTRADAS) assert.equal(portaoDaFerramenta({ ...e, coreCtx: dono, guildId: 'g1' }, { env: env('ativo'), avaliar, registrar: semRegistro }), null);
  assert.equal(avaliar.chamadas.length, ENTRADAS.length - 1, 'generate_reply (baixo risco) não passa pelo portão');
  const c = avaliar.chamadas.find(x => x.req.toolId === 'download_audio');
  assert.equal(c.ctx.principal.type, 'owner'); assert.equal(c.ctx.channel.type, 'discord'); assert.equal(c.ctx.channel.kind, 'public');
  assert.deepEqual(c.req.params, { url: 'https://exemplo.invalid/a' });
});

await t('ativo + deny: bloqueia todas as ferramentas de risco com recusa', () => {
  const avaliar = dubleQue('deny');
  for (const e of ENTRADAS.slice(1)) {
    const r = portaoDaFerramenta({ ...e, coreCtx: membro, guildId: 'g1' }, { env: env('ativo'), avaliar, registrar: semRegistro });
    assert.equal(r?.bloqueado, true); assert.equal(r.decision, 'deny'); assert.ok(r.message.length > 10);
  }
});

await t('ativo + confirm: bloqueia, salvo confirmação do próprio domínio (ia_automod em proposta, memória)', () => {
  const avaliar = dubleQue('confirm');
  const o = { env: env('ativo'), avaliar, registrar: semRegistro };
  assert.equal(portaoDaFerramenta({ tool: 'criar_lembrete', args: {}, coreCtx: membro }, o)?.decision, 'confirm');
  assert.equal(portaoDaFerramenta({ tool: 'ia_automod', args: {}, coreCtx: membro, confirmacaoDoDominio: true }, o), null);
  assert.equal(portaoDaFerramenta({ tool: 'ia_automod', args: {}, coreCtx: membro, confirmacaoDoDominio: false }, o)?.bloqueado, true);
  assert.equal(portaoDaMemoria('forget_all', { coreCtx: membro, texto: 'apaga tudo' }, o), null);
});

await t('memória: ver/cancelar não passam pelo portão; apagar negado bloqueia', () => {
  const avaliar = dubleQue('deny');
  const o = { env: env('ativo'), avaliar, registrar: semRegistro };
  assert.equal(portaoDaMemoria('view', { coreCtx: membro }, o), null);
  assert.equal(portaoDaMemoria('cancel_forget_all', { coreCtx: membro }, o), null);
  for (const k of ['forget_all', 'confirm_forget_all', 'forget_id', 'forget_text']) assert.equal(portaoDaMemoria(k, { coreCtx: membro, texto: 'esquece' }, o)?.bloqueado, true);
  assert.equal(avaliar.chamadas[0].req.toolId, 'prerota.memoria_conversa');
});

await t('ativo: falha do avaliador nega (default-deny) e o registro leva só hash da pessoa', () => {
  const r = portaoDaFerramenta({ tool: 'download_video', args: {}, coreCtx: dono }, { env: env('ativo'), avaliar: () => { throw new Error('boom'); }, registrar: semRegistro });
  assert.equal(r?.bloqueado, true); assert.equal(r.decision, 'deny');
  const linhas = [];
  portaoDaFerramenta({ tool: 'generate_image', args: { prompt: 'segredo do texto' }, coreCtx: dono, fonte: 'regex.fallback' }, { env: env('ativo'), avaliar: dubleQue('allow'), registrar: (l) => linhas.push(l) });
  assert.equal(linhas.length, 1); const s = JSON.stringify(linhas[0]);
  assert.ok(!s.includes('segredo') && !s.includes(dono.userId)); assert.equal(linhas[0].fonte, 'regex.fallback'); assert.equal(linhas[0].passou, true);
});

await t('Security.evaluate real: toda ferramenta de risco está no registro; BLOCKED é negado; ferramenta inventada passa direto', () => {
  const reg = registroPadrao();
  for (const id of FERRAMENTAS_DE_RISCO) assert.ok(reg.consultar(id), `fora do registro: ${id}`);
  for (const e of ENTRADAS.slice(1)) assert.equal(portaoDaFerramenta({ ...e, coreCtx: bloqueado, guildId: 'g1' }, { env: env('ativo'), registrar: semRegistro })?.bloqueado, true, e.tool);
  assert.equal(portaoDaFerramenta({ tool: 'nao_existe', args: {}, coreCtx: bloqueado }, { env: env('ativo'), registrar: semRegistro }), null);
});

await t('llmHandler: portão ligado no despacho de toolData e na porta de memória, arquivo em CRLF', () => {
  const src = fs.readFileSync(path.join(repoRoot, 'src/handlers/llmHandler.js'), 'utf8');
  assert.ok(src.includes("from '../core/orquestracao/portaoDoLlm.js'"));
  assert.match(src, /const fachadaNega = portaoDaFerramenta\(\{ tool: toolData\.tool/);
  assert.match(src, /portaoDaMemoria\(memIntent\.kind/);
  assert.equal(src.replace(/\r\n/g, '').includes('\n'), false, 'LF solto no llmHandler');
  // o portão vem depois do guardToolCall (o motor de políticas atual continua valendo antes)
  assert.ok(src.indexOf('const fachadaNega = ') > src.indexOf('const blockedTool = guardToolCall'));
});

await t('ativo + confirm: só "apagar tudo" tem confirmação do domínio; esquecer um item/texto fica bloqueado', () => {
  const o = { env: env('ativo'), avaliar: dubleQue('confirm'), registrar: semRegistro };
  assert.equal(portaoDaMemoria('confirm_forget_all', { coreCtx: membro, texto: 'sim' }, o), null);
  for (const k of ['forget_id', 'forget_text']) assert.equal(portaoDaMemoria(k, { coreCtx: membro, texto: 'esquece X' }, o)?.bloqueado, true, k);
});

console.log(`\n${ok} verificações passaram (test:b2migracao).`);
fs.rmSync(tmp, { recursive: true, force: true });
