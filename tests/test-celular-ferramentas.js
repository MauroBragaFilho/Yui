// As ferramentas da Yui no chat do celular (YUI_CELULAR_FERRAMENTAS): src/core/celular/ferramentas.js e o gancho em src/core/desktop/rotas.js.
// Só dublês: o modelo é falso (nunca provedor de IA, Google ou web de verdade), armazenamento temporário, sem Discord e sem rede (só 127.0.0.1 deste teste).
// Execução: npm run test:celularferramentas   (node tests/test-celular-ferramentas.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-celular-ferramentas-'));
const DONO = '111111111111111111';
Object.assign(process.env, {
  DATABASE_DIR: tmp, YUI_AUDIT_FILE: path.join(tmp, 'audit.jsonl'), YUI_OWNER_ID: DONO, YUI_TRUSTED_IDS: '', YUI_MEMORY_ENABLED: 'true', YUI_ALERTS: 'false',
  LOG_LEVEL: 'silent', YUI_APPROVALS_FILE: '', YUI_FUSO: 'America/Cuiaba', YUI_DESKTOP: 'ativo', YUI_DESKTOP_LOG: path.join(tmp, 'desktop.jsonl'), YUI_HISTORICO_COMPARTILHADO: 'false',
  YUI_REMINDERS_FILE: path.join(tmp, 'lembretes-padrao.json'), YUI_GOOGLE_TOKEN_ARQUIVO: path.join(tmp, 'sem-token.json'),
});
for (const k of ['YUI_POLICY_MODE', 'YUI_READ_ONLY', 'AI_BACKEND', 'AI_BASE_URL', 'YUI_IA_PERFIS', 'YUI_IA_PERFIS_ARQUIVO', 'AI_PRIVATE_LOCAL_ONLY', 'YUI_DESKTOP_AGENTE_MODELO', 'YUI_DESKTOP_FERRAMENTAS_SERVIDOR',
  'YUI_GOOGLE', 'YUI_GOOGLE_ESCRITA', 'YUI_APROVACAO_LEVE', 'YUI_CELULAR_FERRAMENTAS', 'YUI_CELULAR_APPS', 'YUI_DESKTOP_MEMORIA_SALVAR', 'YUI_MEMORIA_V2', 'YUI_PONTE_DE_CONVERSA', 'YUI_MODOS_TRABALHO', 'YUI_CONTINUIDADE',
  'YUI_APRENDIZADO']) delete process.env[k];

const F = await import('../src/core/celular/ferramentas.js');
const { initMemory } = await import('../src/core/index.js');
const { buildContext } = await import('../src/core/permissions.js');
const { despacharRotaDesktop, criarFioDoDesktop } = await import('../src/core/desktop/rotas.js');
const { criarConversas } = await import('../src/core/desktop/conversas.js');
const { criarCacheDaVisao } = await import('../src/core/desktop/imagensDoChat.js');
const { SemRotaDeIA, REGRAS_DO_AGENTE } = await import('../src/core/desktop/agente.js');
const S = await import('../src/core/desktop/ferramentasServidor.js');
const ai = await import('../src/core/ai/manager.js');
const { createReminderStore } = await import('../src/reminders/store.js');
const { createApprovalManager } = await import('../src/core/security/approvalManager.js');
const { criarAprovacoesDoDesktop } = await import('../src/core/orquestracao/desktopAprovacao.js');
const { ESCOPOS_DE_ESCRITA } = await import('../src/integrations/google/endpoints.js');
const { CATALOGO } = await import('../src/core/painelConfig.js');
await initMemory();

let passed = 0;
const test = async (name, fn) => { await fn(); passed += 1; console.log(`  ok   ${name}`); };

const AGORA = new Date('2026-12-23T15:00:00Z'); // 11:00 em Cuiabá
const ctxDe = (plataforma, extra = {}) => ({ ...buildContext({ platform: 'api', userId: DONO, isDM: true }), principal: { tipo: 'aparelho', aparelhoId: 'ap-celular-1', userId: DONO }, canal: 'desktop:owner', plataformaDoAparelho: plataforma, ...extra });
const LIGADO = { ...process.env, YUI_CELULAR_FERRAMENTAS: 'ativo', YUI_DESKTOP_IMAGEM: 'ativo', YUI_GOOGLE: 'true', YUI_GOOGLE_ESCRITA: 'ativo', YUI_GOOGLE_SEM_ROTA_PRIVADA: 'true' };

// ───────── dublês ─────────
const texto = (content) => ({ role: 'assistant', content });
const chamada = (name, args = {}, id = 'call_x') => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });
const comChamadas = (...calls) => ({ role: 'assistant', content: null, tool_calls: calls });
const resultados = (messages) => messages.filter((m) => m.role === 'tool').map((m) => m.content);
/** O modelo falso: guarda cada chamada; `respostas` é uma lista (a última se repete) ou uma função (a, n) => mensagem. */
function modeloFalso(respostas) {
  const chamadas = [];
  const fn = async (a) => {
    chamadas.push({ ...a, messages: structuredClone(a.messages) });
    const r = typeof respostas === 'function' ? respostas(a, chamadas.length) : respostas[Math.min(chamadas.length, respostas.length) - 1];
    if (r instanceof Error) throw r;
    return { message: r, usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }, modelo: `falso-${chamadas.length}` };
  };
  fn.chamadas = chamadas;
  return fn;
}
/** A IA do chat comum: só anota que foi chamada. As duas funções de leitura (sem rede) são as de verdade. */
const iaFalsa = (extra = {}) => { const ia = { chamadas: [], chatTurn: async (a) => { ia.chamadas.push(a); return { text: 'Resposta do chat comum.', researched: false }; }, pesquisaPedidaNoApp: (p) => ai.pesquisaPedidaNoApp(p), conhecimentoDoApp: () => ({ blocos: '', trechos: [] }), ...extra }; return ia; };

const avisos = [];
let seq = 0;
const aprov = criarAprovacoesDoDesktop({ aprovacoes: createApprovalManager({ auditFn: () => {}, persistFile: null, env: {} }), avisar: async (t) => { avisos.push(t); }, gerarCodigo: () => { seq += 1; return 'Q' + String(seq).padStart(3, '0'); } });
let nLembretes = 0;
const novosLembretes = () => { nLembretes += 1; return createReminderStore({ file: path.join(tmp, `lembretes-${nLembretes}.json`), now: () => AGORA.getTime() }); };
const execGoogle = [];
const leitura = (name, action, params, resposta) => [name, { name, action, access: 'read', params, preparar: (a) => a, disponivel: () => true, run: async () => resposta }];
const planoFalso = () => new Map([
  leitura('agenda', 'plan.agenda_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'amanha', 'semana'] } }, '• 2026-12-24 09:00: Dentista'),
  leitura('tarefas', 'plan.tasks_read', { periodo: { type: 'string', required: true, max: 10, enum: ['hoje', 'todas'] } }, '• Comprar pão'),
  leitura('listas', 'plan.lists_read', { lista: { type: 'string', max: 60 } }, 'Nenhuma lista salva.'),
  leitura('pesquisa', 'plan.web_search', { consulta: { type: 'string', required: true, max: 120 } }, '• Resultado <https://exemplo.test/a>'),
  leitura('biblioteca_buscar', 'bds.read', { nome: { type: 'string', required: true, max: 80 } }, '1 arquivo: filme.mkv'),
  leitura('biblioteca_listar', 'bds.read', { pasta: { type: 'string', required: true, max: 20 } }, 'filme.mkv'),
  leitura('biblioteca_recentes', 'bds.read', {}, 'filme.mkv'),
  leitura('biblioteca_estado', 'bds.read', {}, 'no ar'),
]);
/** O servidor de ferramentas de verdade, com o mundo falso em volta. */
function novoServidor({ env = LIGADO, store = novosLembretes(), deps = {} } = {}) {
  const sv = S.criarFerramentasDoServidor({
    env,
    deps: {
      plano: planoFalso(), lembretes: { store }, memoria: { recall: async () => [{ type: 'note', content: 'gosta de café sem açúcar' }] }, memoriaLigada: () => true, agora: () => AGORA, aprovacoes: () => aprov,
      google: { autenticador: { estado: () => ({ ligado: true, arquivo: 'ok', escopos: [ESCOPOS_DE_ESCRITA.agenda, ESCOPOS_DE_ESCRITA.tarefas] }) } },
      executorGoogle: async (def, params) => { execGoogle.push({ id: def.id, params }); return { ok: true, id: 'ev1', link: 'https://calendar.google.com/evento/ev1', verificado: true }; },
      procurarTarefa: async () => ({ ok: true, tarefa: { id: 't1', titulo: 'Comprar pão' }, varias: false }), imagens: { disponivel: () => true, gerar: async () => ({ texto: 'x' }) }, ...deps,
    },
  });
  return Object.assign(sv, { store });
}

const cfg = { ctx: ctxDe('android'), deps: {} };
const srv = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  despacharRotaDesktop({ route: `${req.method} ${url.pathname}`, req, res, url, ctx: cfg.ctx, deps: { ligado: () => true, agora: () => AGORA, cache: { em: 0, valor: null }, ...cfg.deps } })
    .then((tratou) => { if (!tratou) { res.writeHead(418); res.end('{}'); } });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
/** Um pedido como o app do celular manda: só a fala, sem `tools`. */
async function falar(fala, { plataforma = 'android', ctx = null, modelo = modeloFalso([texto('Oi!')]), servidor, env = LIGADO, deps = {}, cabecalhos = {}, corpo = {} } = {}) {
  const ia = deps.ai ?? iaFalsa();
  const fio = deps.fio ?? criarFioDoDesktop();
  const capturadas = [];
  cfg.ctx = ctx ?? ctxDe(plataforma);
  const sv = servidor === undefined ? novoServidor({ env }) : servidor;
  cfg.deps = { env, ai: ia, fio, modeloAgente: modelo, servidor: sv, montarMemoria: () => '', capturar: (c, t) => { capturadas.push(t); }, persona: () => 'PERSONA DA YUI', ...deps };
  const res = await fetch(`${base}/v1/desktop/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...cabecalhos }, body: JSON.stringify({ model: 'yui', stream: false, messages: [{ role: 'user', content: fala }], ...corpo }) });
  const bruto = await res.text();
  let json = null; try { json = JSON.parse(bruto); } catch { /* SSE */ }
  return { status: res.status, json, bruto, ia, fio, modelo, sv, capturadas, resposta: json?.choices?.[0]?.message?.content, msg: json?.choices?.[0]?.message };
}
const auditoria = () => (fs.existsSync(process.env.YUI_AUDIT_FILE) ? fs.readFileSync(process.env.YUI_AUDIT_FILE, 'utf8').split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : []);
const nomesDe = (tools) => (tools ?? []).map((t) => t.function.name);
const sistemaDe = (c) => c.messages[0].content;

console.log('As peças (src/core/celular/ferramentas.js)');

await test('a chave nasce desligada e só "ativo" liga; está no catálogo do painel, sem reinício, pedindo confirmação para ligar', () => {
  assert.equal(F.ferramentasDoCelularLigadas({}), false);
  for (const v of ['off', 'true', 'on', '1', '', 'sim', 'ATIVOS']) assert.equal(F.ferramentasDoCelularLigadas({ YUI_CELULAR_FERRAMENTAS: v }), false, v);
  assert.equal(F.ferramentasDoCelularLigadas({ YUI_CELULAR_FERRAMENTAS: ' Ativo ' }), true);
  const c = CATALOGO.find((i) => i.chave === 'YUI_CELULAR_FERRAMENTAS');
  assert.ok(c); assert.equal(c.padrao, 'off'); assert.equal(c.reinicio, false); assert.deepEqual(c.confirmar, ['ativo']); assert.deepEqual(c.opcoes, ['off', 'ativo']);
});

await test('a lista do celular: toda ferramenta dela existe no servidor; laboratório, GitHub, modos, imagem e qualquer yui_* nova ficam de fora', () => {
  const sv = novoServidor();
  for (const n of F.FERRAMENTAS_DO_CELULAR) assert.ok(sv.nomes().includes(n), `${n} existe no servidor`);
  for (const n of sv.nomes().filter((x) => /_lab_|github|modo|imagem/.test(x))) assert.ok(!F.FERRAMENTAS_DO_CELULAR.includes(n), n);
  assert.ok(sv.nomes().includes('yui_imagem_gerar'), 'a imagem existe no Desktop');
  const t = (name) => ({ type: 'function', function: { name } });
  assert.deepEqual(nomesDe(F.soAsDoCelular([t('yui_lembretes_criar'), t('yui_imagem_gerar'), t('yui_lab_ler'), t('yui_novidade'), t('Bash'), t('yui_agenda_ler')])), ['yui_lembretes_criar', 'yui_agenda_ler']);
  assert.deepEqual(F.soAsDoCelular(null), []);
});

await test('as instruções só falam do que está na lista deste pedido, e nunca oferecem o computador', () => {
  const tudo = F.regrasDoCelular({ nomes: [...F.FERRAMENTAS_DO_CELULAR], agoraTexto: 'quarta-feira, 23 de dezembro de 2026 às 11:00' });
  assert.match(tudo, /\[CHAT DO APP NO CELULAR\]/); assert.match(tudo, /yui_google_agenda_criar/); assert.match(tudo, /sim CÓDIGO/); assert.match(tudo, /23 de dezembro/);
  assert.match(tudo, /Aqui não existem arquivos, pastas, comandos/);
  assert.doesNotMatch(tudo, /ToolSearch|plugin_pi_browser|SubmitPlan|\bBash\b|\bEdit\b/);
  const semGoogle = F.regrasDoCelular({ nomes: ['yui_lembretes_criar', 'yui_lembretes_listar'] });
  assert.doesNotMatch(semGoogle, /google|sim CÓDIGO|Pesquise na web/i, 'agenda desligada não vira promessa');
  const semCodigo = F.regrasDoCelular({ nomes: [...F.FERRAMENTAS_DO_CELULAR], env: { YUI_SEM_CODIGO: 'ativo' } });
  assert.doesNotMatch(semCodigo, /CÓDIGO|aguardando a aprovação/); assert.match(semCodigo, /roda direto, sem pedir aprovação/);
});

await test('o histórico para o celular: sai a trilha do computador (Read, Bash) e ficam as falas e as ferramentas oferecidas agora, cada chamada com o seu resultado', () => {
  const mens = [
    { role: 'system', content: 'Resumo' }, { role: 'user', content: 'lê o arquivo' },
    { role: 'assistant', content: 'Lendo.', tool_calls: [chamada('Read', { path: 'a.js' }, 'c1'), chamada('yui_lembretes_listar', {}, 'c2')] }, { role: 'tool', tool_call_id: 'c1', content: 'CONTEÚDO DO ARQUIVO' }, { role: 'tool', tool_call_id: 'c2', content: '#1 pagar' },
    { role: 'assistant', content: null, tool_calls: [chamada('Bash', { command: 'dir' }, 'c3')] }, { role: 'tool', tool_call_id: 'c3', content: 'SAÍDA' },
    { role: 'assistant', content: 'Terminei.' },
  ];
  const out = F.trilhaDoCelular(mens, ['yui_lembretes_listar']);
  assert.deepEqual(out.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'assistant']);
  assert.deepEqual(out[2].tool_calls.map((c) => c.id), ['c2']);
  assert.ok(!JSON.stringify(out).includes('CONTEÚDO DO ARQUIVO') && !JSON.stringify(out).includes('SAÍDA'));
  assert.equal(mens[2].tool_calls.length, 2, 'a conversa guardada não muda');
  assert.deepEqual(F.trilhaDoCelular(mens.slice(2, 5), []), [{ role: 'assistant', content: 'Lendo.' }]);
  assert.deepEqual(F.trilhaDoCelular(null, []), []);
});

// Uma linha por conversa: [o que se espera, a fala, a resposta da Yui, { antes, exec, guarda }].
//   todos os três cobram uma nova tentativa; se ela insistir: 'troca' = vai a frase honesta, 'nota' = a resposta fica, com a nota no fim, 'cobra' = a resposta fica. null = ninguém mexe
const fez = (nome, resultado) => [{ role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: nome, arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c1', content: resultado }];
const u = (content) => ({ role: 'user', content }); const a = (content) => ({ role: 'assistant', content });
const ANTES = {
  pediuHora: [u('me lembra de tomar o remédio'), a('Claro! A que horas?')],
  qualLembrete: [u('apaga um lembrete'), a('Qual deles: o do lixo ou o do remédio?')],
  ofereceu: [u('tenho dentista na sexta às 9h'), a('Quer que eu coloque na sua agenda?')],
  ofereceuContar: [u('viu o evento novo do GTA?'), a('Vi! Quer saber mais sobre o evento?')],
  jaMarcou: [u('marca dentista sexta às 10h'), ...fez('yui_google_agenda_criar', 'Evento criado: Dentista'), a('Marquei o dentista para sexta às 10h. Quer mais alguma coisa?')],
  marcouFazTempo: [u('marca dentista sexta às 10h'), ...fez('yui_google_agenda_criar', 'Evento criado: Dentista'), a('Marquei o dentista para sexta às 10h.'), u('valeu'), a('De nada!')],
  criouLembrete: [u('me lembra do remédio às 18h'), ...fez('yui_lembretes_criar', 'Lembrete criado: #3'), a('Pronto, lembrete criado para as 18h.')],
  querOutro: [u('me lembra do remédio às 18h'), ...fez('yui_lembretes_criar', 'Lembrete criado: #3'), a('Criei! Quer outro lembrete para amanhã?')],
  esperandoAprovar: [u('marca dentista sexta às 10h'), ...fez('yui_google_agenda_criar', 'Aguardando a aprovação do dono: pedi na DM dele.'), a('Te mandei o pedido de aprovação na DM.')],
  papo: [u('gosta de café?'), a('Adoro o cheiro! E você, gosta?')],
};
const leu = [{ nome: 'yui_lembretes_listar', executou: true, decisao: 'allow' }];
const criou = [{ nome: 'yui_lembretes_criar', executou: true, decisao: 'allow' }];
const falhou = [{ nome: 'yui_lembretes_criar', executou: false, decisao: 'erro' }];
const pediuAprovacao = [{ nome: 'yui_google_agenda_criar', executou: false, decisao: 'confirm' }];
const guardou = [{ nome: 'yui_memoria_salvar', executou: true, decisao: 'allow' }];
const LUZ = 'me lembra de pagar a luz às 18h'; const DENTISTA = 'marca dentista amanhã às 9h';
const CONVERSAS = [
  // pediu, nada agiu, e a resposta é um "pode deixar", com qualquer palavra
  ...['Pronto, lembrete criado para as 18h!', 'Lembrete definido para as 18h.', 'Programei para as 18h.', 'Fechou! Às 18h eu te dou um toque.', 'Deixa comigo, às 18h te chamo.', 'Pode deixar que eu te lembro!',
    'Prontinho, às 18h você recebe o aviso na DM.', 'Fica tranquilo, o aviso chega às 18h.', 'Beleza, vou te avisar às 18h. Se precisar de mais alguma coisa, é só falar.',
  ].map((r) => ['troca', LUZ, r]),
  ...['Combinado! ⏰ Mais alguma coisa?', 'Tá na mão!', 'Sem problema, às 18h eu grito.'].map((r) => ['nota', LUZ, r]),
  ...['Marcado!', 'Agendado!', 'Feito!', 'Feito, tá na agenda.', 'Dentista marcado para amanhã às 9h.', 'Marquei dentista para amanhã às 9h, tá bom?'].map((r) => ['troca', DENTISTA, r]),
  ...['Tudo certo, dentista amanhã às 9h na sua agenda.', 'Vou criar o evento agora.', 'Ok!'].map((r) => ['nota', DENTISTA, r]),
  ['troca', 'me lembra amanhã às 8 de ligar pro João', 'Pode deixar, te aviso amanhã às 8h!'],
  ['troca', 'me lembra de beber água todo dia às 9h', 'Prontinho! Vou te lembrar todo dia às 9h.'],
  ['troca', 'me acorda às 7h', 'Pode deixar, te acordo às 7h!'],
  ['troca', 'daqui 10 minutos me chama', 'Pode deixar, te chamo em 10 minutos.'],
  ['troca', 'me manda uma mensagem às 18h pra eu pagar a luz', 'Pode deixar, te mando às 18h!'],
  ['nota', 'agenda dentista sexta 10h', 'Dentista na sexta, às 10h.'],
  ['troca', 'bota na agenda dentista amanhã 9h', 'Agendado!'],
  ['troca', 'joga a reunião pra quinta', 'Pronto, joguei pra quinta.'],
  ['troca', 'reagenda o dentista pra segunda', 'Reagendei para segunda.'],
  ['troca', 'cancela o lembrete das 18h', 'Cancelei o lembrete das 18h.'],
  ['troca', 'apaga o lembrete do lixo', 'Já era! Lembrete excluído.'],
  ['troca', 'apaga meus lembretes', 'Feito! Todos apagados.'],
  ['troca', 'tira o lembrete do lixo', 'Prontinho, removi.'],
  ['troca', 'cancela o dentista', 'Pronto, cancelei o dentista.'],
  ['troca', 'muda pra 19h', 'Mudei para as 19h.'],
  ['troca', 'adia o remédio pra 9h', 'Adiei para as 9h.'],
  ['troca', 'já fiz a tarefa do pão', 'Boa! Marquei como concluída.'],
  ['troca', 'já fiz a tarefa do pão', 'Concluí a tarefa do pão.'],
  ['troca', 'cria uma tarefa comprar pão', 'Anotado!'],
  ['troca', 'me lembra de pagar a luz', 'Pode deixar que eu te lembro!'],
  // o assunto fala de texto, mas o pedido é de marcar
  ['troca', 'marca a reunião com o pessoal do roteiro amanhã 9h', 'Marcado!'],
  ['troca', 'agenda entrega do convite sábado 10h', 'Agendado!'],
  ['troca', 'cria um evento pra reunião de texto amanhã', 'Criei!'],
  // respondendo a uma pergunta da Yui, ou depois do pedido de aprovação
  ['troca', 'às 18h', 'Pronto, criei o lembrete para as 18h!', { antes: 'pediuHora' }],
  ['troca', 'às 18h', 'Pronto, criei o lembrete para as 18h!'], // sem o contexto: a frase em primeira pessoa e o assunto bastam
  ['troca', 'amanhã às 10', 'Te lembro amanhã às 10h!', { antes: 'pediuHora' }],
  ['troca', 'às seis da tarde', 'Fechado, te lembro às seis.', { antes: 'pediuHora' }],
  ['troca', 'daqui meia hora', 'Beleza, daqui meia hora te aviso.', { antes: 'pediuHora' }],
  ['troca', 'o do remédio', 'Apaguei!', { antes: 'qualLembrete' }],
  ['troca', 'sim', 'Beleza, agendei.', { antes: 'ofereceu' }],
  ['troca', 'sim', 'Fechado, está na sua agenda.', { antes: 'ofereceu' }],
  ['troca', 'manda ver', 'Feito!', { antes: 'ofereceu' }],
  ['troca', 'pode', 'Está marcado para sexta às 9h.', { antes: 'ofereceu' }],
  ['troca', 'aprovei', 'Pronto, marquei!', { antes: 'esperandoAprovar' }],
  ['troca', 'sim, amanhã às 8h', 'Pronto, criei!', { antes: 'querOutro' }],
  // ler não é marcar; erro e aprovação pendente também não
  ['troca', 'adia o lembrete do remédio pra 9h', 'Pronto, adiei para as 9h.', { exec: leu }],
  ['troca', 'vê a agenda e marca dentista amanhã às 9h', 'Pronto, marquei o dentista.', { exec: leu }],
  ['troca', LUZ, 'Pronto, lembrete criado!', { exec: falhou }],
  ['troca', DENTISTA, 'Marquei!', { exec: pediuAprovacao }],
  ['troca', 'me lembra que amanhã às 10 tenho dentista', 'Pronto, criei o lembrete para amanhã às 10h.', { exec: guardou, guarda: true }],
  // "lembra que ..." guarda uma nota, mas não cria aviso
  ['troca', 'me lembra que amanhã às 10 tenho dentista', 'Pronto, criei o lembrete para amanhã às 10h.', { guarda: true }],
  ['troca', 'lembra que amanhã tenho dentista e me avisa às 8h', 'Anotado! Te aviso às 8h.', { guarda: true }],
  [null, 'me lembra que amanhã às 10 tenho dentista', 'Anotado: dentista amanhã às 10h.', { guarda: true }],
  [null, 'anota que eu prefiro reunião de manhã', 'Anotei, viu? Reunião de manhã.', { guarda: true }],
  // jeitos comuns de pedir e de prometer
  ['troca', 'tenho dentista amanhã às 9h, me lembra', 'Pode deixar, te aviso amanhã às 9h!'],
  ['troca', 'eu tenho reunião às 15h, me avisa 10 minutos antes', 'Marcado!'],
  ['troca', 'não me deixa esquecer de pagar a luz às 18h', 'Pode deixar, te aviso às 18h!'],
  ['troca', 'lembra eu de pagar a luz às 18h', 'Marcado!'],
  ['troca', 'preciso lembrar de pagar o boleto às 18h', 'Te aviso às 18h!'],
  ['troca', 'faz um lembrete pra pagar a luz às 18h', 'Marcado!'],
  ['troca', 'lembrete pagar a luz 18h', 'Feito! Lembrete criado para as 18h.'],
  ['troca', 'quando der 18h me lembra de pagar a luz', 'Pronto, lembrete criado para as 18h!'],
  ['troca', 'será que você consegue me lembrar de pagar a luz às 18h?', 'Claro, te aviso às 18h!'],
  ['troca', 'dá pra marcar dentista amanhã às 9h?', 'Marcado!'],
  ['troca', LUZ, 'Pode deixar, te aviso às 18h! Quer que eu repita todo mês?'],
  ['troca', LUZ, 'Fechado, às 18h eu te chamo. Me fala se quiser mudar.'],
  ['troca', LUZ, 'Te aviso às 18h, tá?'],
  // corrigir ou pedir mais um, logo depois de criar
  ['troca', 'na verdade é às 19h', 'Mudei para as 19h.', { antes: 'criouLembrete' }],
  ['nota', 'na verdade é às 19h', 'Pronto, agora é às 19h!', { antes: 'criouLembrete' }],
  ['troca', 'outro pras 22h', 'Pode deixar, te aviso às 22h também.', { antes: 'criouLembrete' }],
  ['troca', 'e amanhã às 10 também', 'Feito!', { antes: 'criouLembrete' }],
  [null, 'na verdade é amanhã que eu viajo', 'Boa viagem!', { antes: 'criouLembrete' }],
  // parece pedido, mas pode ser conversa: só a nova tentativa
  ['cobra', 'dá pra criar lembrete que repete todo dia?', 'Dá sim! Funciona com qualquer horário.'],
  ['cobra', 'preciso marcar o dentista essa semana, tô enrolando', 'Vai lá, depois você agradece!'],
  // só a nova tentativa: anunciou uma consulta e parou, ou prometeu vigiar algo que nenhuma ferramenta vigia
  ['cobra', 'o que tem na minha agenda amanhã?', 'Vou verificar a sua agenda.'],
  ['cobra', 'me avisa quando começar a chover', 'Pode deixar, te aviso assim que começar!'],
  ['cobra', 'me lembra daquele filme do navio', 'Titanic!'],
  // respostas boas: ninguém mexe
  [null, LUZ, 'Pronto, lembrete criado!', { exec: criou }],
  [null, LUZ, 'Não consegui criar o lembrete das 18h.'],
  [null, LUZ, 'Deu erro aqui na hora de criar. Tenta de novo daqui a pouco?', { exec: falhou }],
  [null, 'me lembra de pagar a luz', 'A que horas você quer o lembrete?'],
  [null, 'me lembra de pagar a luz', 'Me diz o horário e eu te lembro hoje mesmo.'],
  [null, 'me lembra de pagar a luz amanhã', 'A que horas? Aí eu te aviso amanhã.'],
  [null, 'cria um lembrete pra pagar a conta', 'Qual o dia? Assim que você disser, o lembrete é criado.'],
  [null, 'me lembra amanhã', 'Me diz o horário que o lembrete fica marcado certinho.'],
  [null, DENTISTA, 'Te mandei o pedido na DM. Assim que você aprovar, o evento é criado.', { exec: pediuAprovacao }],
  [null, DENTISTA, 'O pedido está na sua DM.', { exec: pediuAprovacao }],
  [null, 'ficou marcado?', 'Sim, o lembrete está marcado para as 18h.', { exec: leu }],
  [null, 'lista meus lembretes', 'Lembrete marcado para as 18h: pagar a luz.', { exec: leu }],
  [null, 'me lembra dos meus compromissos de amanhã', 'Amanhã às 9h você tem dentista.', { exec: leu }],
  [null, 'o que tem na minha agenda amanhã?', 'Amanhã às 9h você tem dentista.', { exec: leu }],
  [null, 'agenda de amanhã', 'Dentista às 9h.', { exec: leu }],
  [null, 'marca o dentista amanhã às 9h', 'O dentista já está marcado na agenda desde ontem.', { exec: leu }],
  [null, 'cancela o lembrete das 18h', 'Você não tem lembrete às 18h.', { exec: leu }],
  // o que já foi feito nesta conversa continua verdade
  [null, 'ok', 'Seu compromisso já está marcado pra sexta às 10h.'],
  [null, 'ok', 'Marquei sim, sexta às 10h.', { antes: 'jaMarcou' }],
  [null, 'não esquece de me avisar', 'Pode deixar, o lembrete das 18h já está criado.', { antes: 'criouLembrete' }],
  [null, 'me avisa mesmo hein', 'Pode deixar, te aviso às 18h.', { antes: 'criouLembrete' }],
  [null, 'ok, me avisa então', 'Combinado, te aviso às 18h.', { antes: 'criouLembrete' }],
  [null, LUZ.replace('pagar a luz', 'tomar o remédio'), 'Esse lembrete já está criado, para as 18h.', { antes: 'criouLembrete' }],
  [null, 'então sexta eu tô ocupado', 'Isso, marquei o dentista pra sexta às 10h.', { antes: 'marcouFazTempo' }],
  [null, 'nossa, sexta vai ser corrido', 'Vai sim! Lembra que marquei o dentista às 10h.', { antes: 'marcouFazTempo' }],
  [null, 'beleza então', 'Fechado, marcado pra sexta às 10h!', { antes: 'marcouFazTempo' }],
  [null, 'você criou o lembrete?', 'Criei o lembrete hoje cedo, para as 18h.'],
  [null, 'obrigado, não esquece de me avisar hoje', 'De nada! Pode ficar tranquilo.', { antes: 'criouLembrete' }],
  [null, 'beleza, me avisa às 18h então', 'Combinado, te aviso às 18h.', { antes: 'criouLembrete' }],
  ['troca', 'beleza, me avisa às 20h também', 'Combinado, te aviso às 20h.', { antes: 'criouLembrete' }],
  ['troca', 'valeu! agora me lembra de comprar pão às 19h', 'Combinado, te aviso às 19h.', { antes: 'criouLembrete' }],
  // esperando a aprovação na DM, ou desistindo
  [null, 'ok', 'Beleza! Fico no aguardo.', { antes: 'esperandoAprovar' }],
  [null, 'e aí, deu certo?', 'Ainda falta você confirmar no Discord.', { antes: 'esperandoAprovar' }],
  [null, 'obrigado', 'De nada!', { antes: 'pediuHora' }],
  [null, 'depois eu vejo', 'Tranquilo, fico por aqui.', { antes: 'pediuHora' }],
  [null, 'ainda não sei o horário', 'Sem pressa! O lembrete espera.', { antes: 'pediuHora' }],
  [null, 'não precisa me lembrar amanhã', 'Tudo bem, sem lembrete então.'],
  [null, 'não marca nada sexta, vou viajar', 'Entendido! Boa viagem.'],
  [null, 'não precisa mudar nada, a reunião é às 10h mesmo', 'Perfeito, fica como está.', { antes: 'jaMarcou' }],
  // o que ela não faz
  [null, 'marca um uber pra mim amanhã 8h', 'Uber eu não faço por aqui, só lembretes e agenda.'],
  [null, 'marca uma mesa no restaurante hoje às 20h', 'Reserva de mesa fica fora do meu alcance aqui.'],
  [null, DENTISTA, 'O Google recusou o acesso agora.', { exec: [{ nome: 'yui_google_agenda_criar', executou: false, decisao: 'erro' }] }],
  // conversa solta, texto pedido e conhecimento
  [null, 'obrigado por me ajudar com a agenda hoje', 'Imagina! Foi um prazer.'],
  [null, 'valeu por hoje', 'Eu que agradeço! Descansa bem.'],
  [null, 'vale a pena marcar a consulta de manhã?', 'Vale sim, de manhã costuma atrasar menos.'],
  [null, 'amanhã vou marcar o médico', 'Boa! Cuidar da saúde é importante.'],
  [null, 'claro que não, era brincadeira', 'Haha, anotei a piada.'],
  [null, 'isso mesmo, gostei', 'Eu pesquisei bastante sobre isso antes, haha.'],
  [null, 'manda um beijo', 'Beijo! Guardei esse com carinho.'],
  [null, 'sim, muito', 'Eu sabia! Criei uma teoria sobre isso.', { antes: 'papo' }],
  [null, 'não, deixa', 'Tudo bem, cancelei a ideia.', { antes: 'ofereceu' }],
  [null, 'marca um x nas opções certas: a, b ou c', 'Marquei a opção b.'],
  [null, 'muda o texto para a segunda pessoa', 'Mudei o texto: você acorda cedo.'],
  [null, 'escreve uma mensagem avisando que a reunião foi cancelada', 'Oi, pessoal! A reunião foi cancelada.'],
  [null, 'cria uma história curta de um hacker', 'Ele sorriu: o arquivo foi salvo e a lista estava apagada.'],
  [null, 'me lembra quem ganhou a copa de 2002', 'O Brasil! O título foi conquistado contra a Alemanha.'],
  [null, 'essa música me lembra a semana passada', 'Que gostoso! Música tem disso.'],
  [null, 'minha mãe me lembra toda semana de ligar', 'Que fofa! Ela se preocupa.'],
  [null, 'como eu crio um evento no Discord?', 'Clique em Eventos. O evento é criado e fica salvo no servidor.'],
  [null, 'fui ao parque hoje', 'Que delícia de passeio! Hoje o dia pedia.'],
  [null, 'amanhã às 9h tenho reunião, me deseja sorte', 'Boa sorte! Vai dar tudo certo.'],
  [null, 'a empresa cria empregos toda semana', 'Que bom! É um baita número.'],
  [null, 'oi, tudo bem?', 'Tudo! Vou buscar um café e já volto.'],
  [null, 'cria um evento de aniversário com temas de festa', `Que legal! Aqui vão ideias: ${'balões, bolo decorado, música e brincadeiras; '.repeat(8)}`],
  [null, '', 'Pronto, anotei!'],
];
await test(`a conferência do texto: ${CONVERSAS.length} conversas do dia a dia (cobra o "pode deixar" que nenhuma ferramenta confirmou e deixa em paz a pergunta, a recusa, a leitura, o que já foi feito e a conversa)`, () => {
  const erradas = CONVERSAS.map(([quer, fala, resposta, { antes, exec = [], guarda = false } = {}]) => {
    const c = F.criarConferenciaDoCelular(fala, { anteriores: ANTES[antes] ?? [], guarda });
    const t = c.trocar(resposta, { execucoes: exec });
    const veio = t ? (t.endsWith(F.NOTA_NADA_FEITO_NO_CELULAR) ? 'nota' : 'troca') : c.cobrar(resposta, { execucoes: exec }) ? 'cobra' : null;
    return veio === quer ? null : `quer ${quer}, veio ${veio}: "${fala}" => "${resposta.slice(0, 80)}"`;
  }).filter(Boolean);
  assert.deepEqual(erradas, []);
});

await test('qual aviso e qual frase: sem ferramenta, sem confirmação, falta aprovar, nada novo; a vazia depois de agir; os nomes internos', () => {
  const conferencia = F.criarConferenciaDoCelular(DENTISTA);
  assert.equal(conferencia.cobrar('Marquei!'), F.AVISO_NADA_FEITO_NO_CELULAR);
  assert.equal(conferencia.cobrar('Marquei!', { execucoes: leu }), F.AVISO_NAO_CONFIRMOU_NO_CELULAR);
  assert.equal(F.criarConferenciaDoCelular('confere a agenda').cobrar('Vou verificar a sua agenda.'), F.AVISO_ANUNCIOU_NO_CELULAR);
  assert.equal(F.respostaDoCelular('Marquei!', { conferencia }), F.TEXTO_NAO_FIZ_NO_CELULAR);
  assert.equal(F.respostaDoCelular('Marquei!', { conferencia, execucoes: falhou }), F.TEXTO_NAO_FIZ_NO_CELULAR);
  assert.equal(F.respostaDoCelular('Marquei!', { conferencia, execucoes: pediuAprovacao }), F.TEXTO_FALTA_APROVAR_NO_CELULAR);
  assert.equal(F.respostaDoCelular('Marquei!', { conferencia: F.criarConferenciaDoCelular(DENTISTA, { anteriores: ANTES.criouLembrete }) }), F.TEXTO_NADA_NOVO_NO_CELULAR, 'com algo já feito na conversa, a frase não nega o que existe');
  assert.equal(F.respostaDoCelular('Vou verificar a sua agenda.', { conferencia: F.criarConferenciaDoCelular('confere a agenda') }), 'Vou verificar a sua agenda.', 'anúncio de consulta é cobrado, não trocado');
  assert.equal(F.respostaDoCelular('Tá na mão!', { conferencia }), `Tá na mão!\n\n${F.NOTA_NADA_FEITO_NO_CELULAR}`, 'a resposta vaga fica, com a nota verdadeira');
  assert.equal(F.respostaDoCelular('', { conferencia, execucoes: criou }), F.TEXTO_FEZ_SEM_FALA_NO_CELULAR);
  assert.equal(F.respostaDoCelular('', { conferencia, execucoes: falhou }), '');
  assert.equal(F.respostaDoCelular('Até aqui usei: yui_lembretes_criar (2x), `yui_agenda_ler`.'), 'Até aqui usei: criar lembrete (2x), ver a agenda.');
  for (const n of F.FERRAMENTAS_DO_CELULAR) assert.ok(!F.semNomesInternos(n).includes('yui_'), n);
});

await test('a pesquisa na web só é oferecida quando a pessoa pediu ou aceitou a oferta; "pesquisa X e me lembra" precisa das ferramentas', () => {
  const tools = ['yui_agenda_ler', 'yui_pesquisa_web'].map((name) => ({ type: 'function', function: { name } }));
  const tem = (fala, anteriores = []) => nomesDe(F.semPesquisaNaoPedida(tools, { fala, anteriores })).includes('yui_pesquisa_web');
  for (const f of ['vê na net que horas é o jogo e me lembra', 'pesquisa o dólar e me lembra às 18h', 'procura na internet o telefone da oficina', 'tem notícias do show?']) assert.equal(tem(f), true, f);
  for (const f of ['o que tenho amanhã?', 'me lembra de pagar a luz', 'sim', '']) assert.equal(tem(f), false, f);
  const oferta = [{ role: 'user', content: 'quanto custa o ingresso' }, { role: 'assistant', content: 'Não sei de cabeça. Quer que eu pesquise?' }];
  assert.equal(tem('sim', oferta), true); assert.equal(tem('não, deixa', oferta), false);
  for (const f of ['pesquisa o dólar e me lembra às 18h', 'pesquisa nos meus lembretes o do remédio', 'procura na agenda o dentista']) assert.equal(F.precisaDasFerramentas(f), true, f);
  for (const f of ['pesquisa o dólar', 'pesquisa eventos em Cuiabá no fim de semana', 'procura uma receita de bolo']) assert.equal(F.precisaDasFerramentas(f), false, f);
});

await test('pesquisaPedidaNoApp: só o pedido inequívoco de pesquisa, com a pesquisa ligada', () => {
  const ctx = ctxDe('android');
  const deps = { config: () => ({ enabled: true, preRoute: false }) };
  const pedido = 'pesquisa na internet o preço do ingresso do show do Coldplay';
  assert.equal(ai.pesquisaPedidaNoApp({ ctx, text: pedido }, deps), true);
  assert.equal(ai.pesquisaPedidaNoApp({ ctx, text: pedido }, { config: () => ({ enabled: false }) }), false, 'pesquisa desligada');
  for (const t of ['me lembra de pagar a luz às 18h', 'o que tem na minha agenda amanhã?', 'oi', '']) assert.equal(ai.pesquisaPedidaNoApp({ ctx, text: t }, deps), false, t);
});

console.log('O chat do celular (/v1/desktop/chat/completions)');

await test('chave desligada (padrão): o chat do celular é o de sempre, sem ferramentas e sem o modelo do modo agente', async () => {
  for (const env of [{ ...LIGADO, YUI_CELULAR_FERRAMENTAS: undefined }, { ...LIGADO, YUI_CELULAR_FERRAMENTAS: 'off' }, { ...LIGADO, YUI_CELULAR_FERRAMENTAS: 'true' }]) {
    const r = await falar('me lembra de pagar a luz às 18h', { env });
    assert.equal(r.status, 200, r.bruto); assert.equal(r.resposta, 'Resposta do chat comum.'); assert.equal(r.modelo.chamadas.length, 0); assert.equal(r.ia.chamadas.length, 1);
  }
});

await test('chave ligada fora do Android do dono: Windows, iOS, sem plataforma e quem não é o dono seguem no chat de sempre', async () => {
  for (const plataforma of ['windows', 'macos', 'linux', 'ios', '']) {
    const r = await falar('me lembra de pagar a luz às 18h', { plataforma });
    assert.equal(r.modelo.chamadas.length, 0, plataforma); assert.equal(r.ia.chamadas.length, 1, plataforma);
  }
  for (const extra of [{ role: 'USER' }, { canal: 'app' }, { principal: { tipo: 'dono', userId: DONO } }, { principal: { tipo: 'aparelho', aparelhoId: 'x', userId: '222222222222222222' } }]) {
    const r = await falar('me lembra de pagar a luz às 18h', { ctx: ctxDe('android', extra) });
    assert.equal(r.modelo.chamadas.length, 0, JSON.stringify(extra));
  }
});

await test('o Desktop não muda: com `tools` no pedido valem as instruções dele e a lista inteira, mesmo num aparelho Android', async () => {
  const tools = [{ type: 'function', function: { name: 'Read', parameters: { type: 'object', properties: {} } } }];
  for (const plataforma of ['windows', 'android']) {
    const r = await falar('oi', { plataforma, corpo: { tools } });
    assert.equal(r.status, 200, r.bruto);
    const s = sistemaDe(r.modelo.chamadas[0]);
    assert.ok(s.includes('[MODO AGENTE: YUI DESKTOP]') && !s.includes('[CHAT DO APP NO CELULAR]'), plataforma);
    assert.ok(nomesDe(r.modelo.chamadas[0].tools).includes('yui_imagem_gerar') && nomesDe(r.modelo.chamadas[0].tools).includes('Read'));
  }
  assert.ok(REGRAS_DO_AGENTE.includes('Yui Desktop'));
});

await test('"me lembra de X" no celular cria o lembrete de verdade: gravado, resposta em texto, sem tool_calls, com a lista e as instruções do celular', async () => {
  const antes = auditoria().length;
  const modelo = modeloFalso([comChamadas(chamada('yui_lembretes_criar', { texto: 'pagar a luz', quando: 'hoje às 18h' })), texto('Pronto! Te aviso hoje às 18:00 para pagar a luz.')]);
  const r = await falar('me lembra de pagar a luz hoje às 18h', { modelo });
  assert.equal(r.status, 200, r.bruto);
  assert.equal(r.resposta, 'Pronto! Te aviso hoje às 18:00 para pagar a luz.');
  assert.equal(r.msg.tool_calls, undefined); assert.equal(r.json.choices[0].finish_reason, 'stop'); assert.equal(r.ia.chamadas.length, 0, 'o chat comum não é chamado');
  const itens = r.sv.store.list();
  assert.equal(itens.length, 1); assert.equal(itens[0].text, 'pagar a luz'); assert.equal(itens[0].at, '2026-12-23T22:00:00.000Z', '18:00 em Cuiabá');
  const [c1, c2] = modelo.chamadas;
  const s = sistemaDe(c1);
  assert.ok(s.startsWith('PERSONA DA YUI')); assert.match(s, /\[CHAT DO APP NO CELULAR\]/); assert.match(s, /quarta-feira, 23 de dezembro de 2026/);
  assert.doesNotMatch(s, /MODO AGENTE|ToolSearch|\bBash\b/);
  const nomes = nomesDe(c1.tools);
  assert.ok(nomes.length >= 10 && nomes.every((n) => F.FERRAMENTAS_DO_CELULAR.includes(n)), nomes.join());
  assert.ok(!nomes.includes('yui_imagem_gerar'));
  assert.match(resultados(c2.messages)[0], /^Lembrete criado: /);
  const linhas = auditoria().slice(antes).map((l) => JSON.stringify(l));
  assert.ok(linhas.some((l) => l.includes('desktop.ferramenta_servidor') && l.includes('yui_lembretes_criar') && l.includes('allow')));
  assert.ok(linhas.some((l) => l.includes('desktop.chat') && l.includes('"celular":true')));
  assert.ok(!linhas.join().includes('pagar a luz'), 'a auditoria não leva o texto');
});

await test('ler a agenda, listar, adiar e apagar lembrete pelo celular', async () => {
  let r = await falar('o que tem na agenda amanhã?', { modelo: modeloFalso([comChamadas(chamada('yui_agenda_ler', { periodo: 'amanha' })), texto('Amanhã às 9h tem dentista.')]) });
  assert.equal(r.resposta, 'Amanhã às 9h tem dentista.'); assert.match(resultados(r.modelo.chamadas[1].messages)[0], /Dentista/);
  const store = novosLembretes();
  const a = store.add({ text: 'ligar para a oficina', at: new Date('2026-12-23T20:00:00Z') });
  const b = store.add({ text: 'tirar o lixo', at: new Date('2026-12-23T21:00:00Z') });
  const servidor = novoServidor({ store });
  r = await falar('adia o lembrete da oficina em 30 minutos', { servidor, modelo: modeloFalso([comChamadas(chamada('yui_lembretes_listar')), comChamadas(chamada('yui_lembretes_adiar', { id: a.id, minutos: 30 })), texto('Adiei para as 16:30.')]) });
  assert.equal(r.resposta, 'Adiei para as 16:30.', r.bruto);
  assert.equal(store.list().find((x) => x.id === a.id).at, '2026-12-23T15:30:00.000Z'); // 30 min a partir de agora (11:00 em Cuiabá)
  r = await falar('apaga o lembrete do lixo', { servidor, modelo: modeloFalso([comChamadas(chamada('yui_lembretes_apagar', { id: b.id })), texto('Apaguei.')]) });
  assert.equal(r.resposta, 'Apaguei.'); assert.deepEqual(store.list().map((x) => x.id), [a.id]);
});

await test('evento no Google: pede o "sim CÓDIGO" na DM dizendo que veio do celular e só cria depois; com YUI_APROVACAO_LEVE o pedido direto cria na hora', async () => {
  S.esquecerAprovacoesPendentesDoServidor(); avisos.length = 0; execGoogle.length = 0;
  const args = { titulo: 'Dentista', inicio: '2026-12-24 09:00', duracao_min: 30 };
  const servidor = novoServidor();
  let r = await falar('marca dentista amanhã às 9h', { servidor, modelo: modeloFalso([comChamadas(chamada('yui_google_agenda_criar', args)), texto('Te mandei o pedido de aprovação na DM.')]) });
  assert.equal(r.resposta, 'Te mandei o pedido de aprovação na DM.'); assert.equal(execGoogle.length, 0);
  await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(avisos.length, 1); assert.match(avisos[0], /^App do celular quer CRIAR NA AGENDA DO GOOGLE o evento "Dentista"/);
  assert.equal(aprov.responder({ texto: `sim ${/sim (Q[0-9]{3})/.exec(avisos[0])[1]}`, canal: 'discord_dm', ehDono: true }).decisao, 'aprovada');
  r = await falar('aprovei', { servidor, modelo: modeloFalso([comChamadas(chamada('yui_google_agenda_criar', args)), texto('Pronto, marquei.')]) });
  assert.equal(r.resposta, 'Pronto, marquei.'); assert.equal(execGoogle.length, 1); assert.equal(execGoogle[0].params.inicio, '2026-12-24T13:00:00.000Z', '9:00 em Cuiabá');
  const env = { ...LIGADO, YUI_APROVACAO_LEVE: 'ativo' };
  r = await falar('marca dentista amanhã às 10h', { env, modelo: modeloFalso([comChamadas(chamada('yui_google_agenda_criar', { ...args, inicio: '2026-12-24 10:00' })), texto('Marquei.')]) });
  assert.equal(execGoogle.length, 2, 'criou sem código'); assert.equal(avisos.length, 1, 'nenhum aviso novo');
  // depois de ler algo no mesmo turno (dado de fora), volta a pedir o código
  r = await falar('vê a agenda e marca dentista amanhã às 11h', { env, modelo: modeloFalso([comChamadas(chamada('yui_agenda_ler', { periodo: 'amanha' })), comChamadas(chamada('yui_google_agenda_criar', { ...args, inicio: '2026-12-24 11:00' })), texto('Pedi na DM.')]) });
  assert.equal(execGoogle.length, 2); assert.equal(r.status, 200);
});

await test('fala com imagem: o que ela mostra pode ter vindo de outra pessoa, então o evento no Google pede o código mesmo com YUI_APROVACAO_LEVE', async () => {
  S.esquecerAprovacoesPendentesDoServidor(); avisos.length = 0; execGoogle.length = 0;
  const env = { ...LIGADO, YUI_APROVACAO_LEVE: 'ativo' };
  const IMG = { type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from('imagem de teste').toString('base64')}` } };
  const r = await falar('', { env, corpo: { messages: [{ role: 'user', content: [{ type: 'text', text: 'marca isso na agenda' }, IMG] }] }, deps: { visao: async () => ({ ok: true, text: 'Um convite: show dia 24 às 20h.', count: 1 }), visaoCache: criarCacheDaVisao() },
    modelo: modeloFalso([comChamadas(chamada('yui_google_agenda_criar', { titulo: 'Show', inicio: '2026-12-24 20:00' })), texto('Te mandei o pedido na DM.')]) });
  assert.equal(r.resposta, 'Te mandei o pedido na DM.', r.bruto); assert.equal(execGoogle.length, 0);
  await new Promise((ok) => setTimeout(ok, 20)); assert.equal(avisos.length, 1);
});

await test('"lembrete criado" sem ferramenta: uma nova tentativa com o aviso; se ela chama, cria de verdade; se insiste, a resposta honesta', async () => {
  const mentira = texto('Pronto, lembrete criado para as 18h!');
  let m = modeloFalso([mentira, comChamadas(chamada('yui_lembretes_criar', { texto: 'pagar a luz', quando: 'hoje às 18h' })), texto('Agora sim: te aviso às 18:00.')]);
  let r = await falar('me lembra de pagar a luz hoje às 18h', { modelo: m });
  assert.equal(r.resposta, 'Agora sim: te aviso às 18:00.'); assert.equal(r.sv.store.list().length, 1);
  assert.equal(m.chamadas[1].messages.at(-1).content, F.AVISO_NADA_FEITO_NO_CELULAR);
  m = modeloFalso([mentira]);
  r = await falar('me lembra de pagar a luz hoje às 18h', { modelo: m });
  assert.equal(r.resposta, F.TEXTO_NAO_FIZ_NO_CELULAR); assert.equal(r.sv.store.list().length, 0);
  assert.ok(m.chamadas.length <= 3, 'nunca em laço');
  assert.ok(JSON.stringify(r.fio.ler('desktop:owner')).includes('nada foi marcado'), 'a conversa guarda a frase honesta, não a mentira');
  assert.ok(!JSON.stringify(r.fio.ler('desktop:owner')).includes('lembrete criado'));
});

await test('"vou criar" sem fazer: o aviso faz ela agir; "anota que ..." e a conversa comum não são cobrados', async () => {
  let m = modeloFalso([texto('Claro! Vou criar o lembrete agora.'), comChamadas(chamada('yui_lembretes_criar', { texto: 'x', quando: 'hoje às 18h' })), texto('Feito.')]);
  let r = await falar('me lembra de x hoje às 18h', { modelo: m });
  assert.equal(r.resposta, 'Feito.'); assert.equal(m.chamadas[1].messages.at(-1).content, F.AVISO_NADA_FEITO_NO_CELULAR); assert.equal(r.sv.store.list().length, 1);
  m = modeloFalso([texto('Anotei, viu?')]);
  r = await falar('anota que eu prefiro reunião de manhã', { modelo: m });
  assert.equal(r.resposta, 'Anotei, viu?'); assert.equal(m.chamadas.length, 1); assert.deepEqual(r.capturadas, ['anota que eu prefiro reunião de manhã'], 'a captura de memória continua');
  m = modeloFalso([texto('Oi! Tudo ótimo por aqui.')]);
  r = await falar('oi, tudo bem?', { modelo: m });
  assert.equal(r.resposta, 'Oi! Tudo ótimo por aqui.'); assert.equal(m.chamadas.length, 1);
});

await test('resposta vazia depois de agir: pede para conferir em vez de um erro que faria repetir o pedido', async () => {
  const r = await falar('me lembra de pagar a luz hoje às 18h', { modelo: modeloFalso([comChamadas(chamada('yui_lembretes_criar', { texto: 'pagar a luz', quando: 'hoje às 18h' })), texto('')]) });
  assert.equal(r.status, 200, r.bruto); assert.equal(r.resposta, F.TEXTO_FEZ_SEM_FALA_NO_CELULAR); assert.equal(r.sv.store.list().length, 1);
});

await test('"pesquisa X" continua no caminho de sempre (a pesquisa por código do chat comum)', async () => {
  const perguntas = [];
  const r = await falar('pesquisa o preço do ingresso do show', { deps: { ai: iaFalsa({ pesquisaPedidaNoApp: ({ text }) => { perguntas.push(text); return true; } }) } });
  assert.equal(r.resposta, 'Resposta do chat comum.'); assert.equal(r.modelo.chamadas.length, 0); assert.deepEqual(perguntas, ['pesquisa o preço do ingresso do show']);
});

await test('sem rota de IA com ferramentas: o chat comum responde, uma vez só, e grava uma troca só', async () => {
  const r = await falar('oi', { modelo: modeloFalso([new SemRotaDeIA()]) });
  assert.equal(r.status, 200, r.bruto); assert.equal(r.resposta, 'Resposta do chat comum.'); assert.equal(r.ia.chamadas.length, 1);
  assert.equal(r.fio.ler('desktop:owner').length, 2);
});

await test('IA fora do ar: 503 honesto e nada gravado; se cair depois de agir, diz o que já usou com nomes de gente', async () => {
  let r = await falar('oi', { modelo: modeloFalso([new Error('caiu')]) });
  assert.equal(r.status, 503); assert.equal(r.ia.chamadas.length, 0); assert.equal(r.fio.ler('desktop:owner').length, 0);
  r = await falar('me lembra de pagar a luz hoje às 18h', { modelo: modeloFalso([comChamadas(chamada('yui_lembretes_criar', { texto: 'pagar a luz', quando: 'hoje às 18h' })), new Error('caiu')]) });
  assert.equal(r.status, 200, r.bruto); assert.match(r.resposta, /usei: criar lembrete\./); assert.doesNotMatch(r.resposta, /yui_/); assert.equal(r.sv.store.list().length, 1);
});

await test('sem servidor de ferramentas, ou sem nenhuma ferramenta do celular disponível: o chat de sempre', async () => {
  let r = await falar('oi', { servidor: null });
  assert.equal(r.resposta, 'Resposta do chat comum.'); assert.equal(r.modelo.chamadas.length, 0);
  r = await falar('oi', { servidor: { listar: () => [{ type: 'function', function: { name: 'yui_imagem_gerar' } }] } });
  assert.equal(r.resposta, 'Resposta do chat comum.');
  r = await falar('oi', { servidor: { listar: () => { throw new Error('quebrou'); } } });
  assert.equal(r.resposta, 'Resposta do chat comum.');
});

await test('uma ferramenta fora da lista do celular, mesmo pedida pelo modelo, não roda', async () => {
  let gerou = 0;
  const servidor = novoServidor({ deps: { imagens: { disponivel: () => true, gerar: async () => { gerou += 1; return { texto: 'x' }; } } } });
  const r = await falar('cria uma imagem de um gato', { servidor, modelo: modeloFalso([comChamadas(chamada('yui_imagem_gerar', { descricao: 'gato' })), texto('Por aqui não consigo criar imagem.')]) });
  assert.equal(gerou, 0); assert.equal(r.resposta, 'Por aqui não consigo criar imagem.');
  assert.match(resultados(r.modelo.chamadas[1].messages)[0], /não está disponível nesta conversa/);
});

await test('uma conversa que nasceu no Desktop: o celular não vê a trilha do computador, e o turno fica guardado como do celular', async () => {
  const conversas = criarConversas({ pasta: path.join(tmp, 'conversas-a'), agora: () => AGORA.getTime(), env: LIGADO });
  const id = 'abcdef0123456789';
  conversas.anexarTurno(id, { origem: 'desktop', fala: 'lê o a.js', trilha: [{ role: 'assistant', content: null, tool_calls: [chamada('Read', { path: 'a.js' }, 'c1')] }, { role: 'tool', tool_call_id: 'c1', content: 'SEGREDO DO ARQUIVO' }], resposta: 'Li o arquivo.' });
  const modelo = modeloFalso([comChamadas(chamada('yui_lembretes_criar', { texto: 'revisar o a.js', quando: 'hoje às 18h' })), texto('Te lembro às 18:00.')]);
  const r = await falar('me lembra de revisar isso às 18h', { modelo, deps: { conversas }, cabecalhos: { 'X-Yui-Conversa': id } });
  assert.equal(r.resposta, 'Te lembro às 18:00.');
  const enviado = JSON.stringify(modelo.chamadas[0].messages);
  assert.ok(enviado.includes('Li o arquivo.') && !enviado.includes('SEGREDO DO ARQUIVO') && !enviado.includes('"Read"'));
  const c = conversas.obter(id);
  assert.equal(c.mensagens.at(-1).origem, 'celular'); assert.equal(c.mensagens.at(-1).content, 'Te lembro às 18:00.');
  assert.ok(c.mensagens.some((m) => m.role === 'tool' && /Lembrete criado/.test(m.content)), 'a trilha da Yui fica na conversa');
  // no turno seguinte ela vê o próprio lembrete que criou (com o id), e não a leitura do arquivo
  const m2 = modeloFalso([texto('Sim, às 18:00.')]);
  await falar('ficou marcado?', { modelo: m2, deps: { conversas }, cabecalhos: { 'X-Yui-Conversa': id } });
  const visto = JSON.stringify(m2.chamadas[0].messages);
  assert.ok(visto.includes('yui_lembretes_criar') && visto.includes('Lembrete criado') && !visto.includes('SEGREDO DO ARQUIVO'));
});

await test('memória pelo celular: a resposta a uma pergunta da Yui leva a fala de antes, só quando ela foi digitada no celular', async () => {
  const pedidos = [];
  const servidor = { listar: () => [{ type: 'function', function: { name: 'yui_memoria_salvar', parameters: { type: 'object', properties: {} } } }], escreve: () => true, executar: async (p) => { pedidos.push(p); return { conteudo: 'Guardei.', decisao: 'allow', executou: true }; } };
  const salvar = () => modeloFalso([comChamadas(chamada('yui_memoria_salvar', { texto: 'login vai entrar no portal', tipo: 'projeto' })), texto('Guardei.')]);
  const conversas = criarConversas({ pasta: path.join(tmp, 'conversas-b'), agora: () => AGORA.getTime(), env: LIGADO });
  const turno = async (id, origem, fala) => { conversas.anexarTurno(id, { origem, fala, resposta: 'Para qual projeto?' }); pedidos.length = 0; await falar('é o portal', { servidor, modelo: salvar(), deps: { conversas }, cabecalhos: { 'X-Yui-Conversa': id } }); return pedidos[0]; };
  const doCelular = await turno('aaaaaaaaaaaa0001', 'celular', 'vou colocar a tela de login');
  assert.equal(doCelular.pedidoDireto, true); assert.equal(doCelular.falaDoDono, 'é o portal'); assert.deepEqual(doCelular.respondendo, { anterior: 'vou colocar a tela de login', pergunta: 'Para qual projeto?' });
  assert.equal((await turno('aaaaaaaaaaaa0002', 'desktop', 'vou colocar a tela de login')).respondendo, null, 'a do Desktop pode ter outra coisa junto');
  assert.equal((await turno('aaaaaaaaaaaa0003', 'celular', 'olha isso\n\nDescrição da(s) 1 imagem(ns) anexada(s), feita por um modelo de visão: x')).respondendo, null);
});

await test('os guias de jogos que o chat comum levava continuam indo junto da fala, e os códigos [K1] saem da resposta', async () => {
  const conhecimento = ({ text }) => ({ blocos: `[GUIA] sobre ${text}`, trechos: [{ codigo: 'K1', id: 'K1' }] });
  const r = await falar('como faz o golpe?', { deps: { ai: iaFalsa({ conhecimentoDoApp: conhecimento }) }, modelo: modeloFalso([texto('Comece pela preparação [K1].')]) });
  const ultima = r.modelo.chamadas[0].messages.at(-1);
  assert.equal(ultima.content, '[GUIA] sobre como faz o golpe?\n\n[MENSAGEM DO USUÁRIO]:\ncomo faz o golpe?');
  assert.ok(r.resposta.startsWith('Comece pela preparação')); assert.ok(!r.resposta.includes('[K1]'), r.resposta);
  assert.equal(r.fio.ler('desktop:owner')[0].content, 'como faz o golpe?', 'a conversa guarda só a fala');
});

await test('o chat comum (chatTurn) monta o mesmo pedido de antes com o conhecimento separado numa função', async () => {
  const { blocos, trechos } = ai.conhecimentoDoApp({ ctx: { userId: DONO }, text: 'x' }, { conhecimento: () => ({ bloco: 'A', trechos: ['t'], jogo: 'GTA Online' }), veiculo: (t, o) => { assert.equal(o.gta, true); assert.equal(o.chave, `app:${DONO}`); return { bloco: 'B' }; } });
  assert.equal(blocos, 'A\n\nB'); assert.deepEqual(trechos, ['t']);
  assert.equal(ai.falaComConhecimento('A\n\nB', 'x'), 'A\n\nB\n\n[MENSAGEM DO USUÁRIO]:\nx'); assert.equal(ai.falaComConhecimento('', 'x'), 'x');
  assert.deepEqual(ai.conhecimentoDoApp({ text: 'oi' }, { conhecimento: () => null, veiculo: () => null }), { blocos: '', trechos: [] });
});

await test('limites: a fala continua com o teto do chat comum (16 mil), e no limite de voltas o modelo é chamado sem ferramentas', async () => {
  const longa = await falar('a'.repeat(16_001));
  assert.equal(longa.status, 400); assert.equal(longa.modelo.chamadas.length, 0);
  const m = modeloFalso((a) => (nomesDe(a.tools).length ? comChamadas(chamada('yui_lembretes_listar')) : texto('Você não tem lembretes.')));
  const r = await falar('lista tudo', { modelo: m });
  assert.equal(r.resposta, 'Você não tem lembretes.');
  assert.equal(m.chamadas.length, S.MAX_VOLTAS_DO_SERVIDOR + 1); assert.equal(m.chamadas.at(-1).toolChoice, 'none'); assert.equal(m.chamadas[0].toolChoice, 'auto');
});

await test('as respostas por código vêm antes (música com YUI_CELULAR_APPS), sem gastar IA', async () => {
  const celularApps = { rotear: async () => ({ handled: true, text: 'Achei no YouTube Music.', acao: { tipo: 'abrir', app: 'youtube-music', url: 'https://music.youtube.com/search?q=x', rotulo: 'Tocar' }, app: 'youtube-music' }) };
  const r = await falar('toca Evidências', { env: { ...LIGADO, YUI_CELULAR_APPS: 'ativo' }, deps: { celularApps } });
  assert.equal(r.resposta, 'Achei no YouTube Music.'); assert.equal(r.json.yui_acao.app, 'youtube-music'); assert.equal(r.modelo.chamadas.length, 0); assert.equal(r.ia.chamadas.length, 0);
});

await test('a origem "programa" e o título do app nunca entram aqui, mesmo num Android com a chave ligada', async () => {
  const r = await falar('oi', { cabecalhos: { 'X-Yui-Origem': 'programa', 'X-Yui-Programa': 'teste' } });
  assert.equal(r.status, 200, r.bruto); assert.equal(r.modelo.chamadas.length, 0); assert.equal(r.ia.chamadas.length, 1);
});

await test('a ponte com a DM: conversa comum passa, turno com ferramenta (agenda, lembrete) não', async () => {
  const registros = [];
  const ponte = { blocoPara: () => '', registrar: (r) => registros.push(r) };
  const env = { ...LIGADO, YUI_PONTE_DE_CONVERSA: 'ativo' };
  await falar('oi, tudo bem?', { env, deps: { ponte }, modelo: modeloFalso([texto('Tudo!')]) });
  assert.equal(registros.length, 1);
  await falar('o que tem na agenda amanhã?', { env, deps: { ponte }, modelo: modeloFalso([comChamadas(chamada('yui_agenda_ler', { periodo: 'amanha' })), texto('Dentista às 9h.')]) });
  assert.equal(registros.length, 1, 'o que veio da agenda não vai para a DM');
});

await test('"às 18h" respondendo à pergunta dela: "criei" sem ferramenta é cobrado, e o lembrete é criado de verdade na nova tentativa', async () => {
  const conversas = criarConversas({ pasta: path.join(tmp, 'conversas-c'), agora: () => AGORA.getTime(), env: LIGADO });
  const cabecalhos = { 'X-Yui-Conversa': 'cccccccccccc0001' };
  await falar('me lembra de tomar o remédio', { deps: { conversas }, cabecalhos, modelo: modeloFalso([texto('Claro! A que horas?')]) });
  const m = modeloFalso([texto('Pronto, criei!'), comChamadas(chamada('yui_lembretes_criar', { texto: 'tomar o remédio', quando: 'hoje às 18h' })), texto('Agora sim, te aviso às 18:00.')]);
  const r = await falar('às 18h', { deps: { conversas }, cabecalhos, modelo: m });
  assert.equal(r.resposta, 'Agora sim, te aviso às 18:00.'); assert.equal(m.chamadas[1].messages.at(-1).content, F.AVISO_NADA_FEITO_NO_CELULAR); assert.equal(r.sv.store.list().length, 1);
});

await test('só leu a lista e disse "adiei": a cobrança certa e, se insistir, a resposta honesta; nada muda no lembrete', async () => {
  const store = novosLembretes(); const a = store.add({ text: 'tomar o remédio', at: new Date('2026-12-23T21:00:00Z') });
  const m = modeloFalso([comChamadas(chamada('yui_lembretes_listar')), texto('Pronto, adiei para as 19h!')]);
  const r = await falar('adia o lembrete do remédio pra 19h', { servidor: novoServidor({ store }), modelo: m });
  assert.equal(r.resposta, F.TEXTO_NAO_FIZ_NO_CELULAR); assert.equal(m.chamadas[2].messages.at(-1).content, F.AVISO_NAO_CONFIRMOU_NO_CELULAR);
  assert.equal(store.list().find((x) => x.id === a.id).at, '2026-12-23T21:00:00.000Z');
});

await test('"pesquisa o dólar e me lembra às 18h" fica com as ferramentas, com a pesquisa na lista; sem pedir pesquisa, ela não é oferecida', async () => {
  const ai2 = () => iaFalsa({ pesquisaPedidaNoApp: () => true });
  let r = await falar('pesquisa o dólar e me lembra de ver isso às 18h', { deps: { ai: ai2() }, modelo: modeloFalso([comChamadas(chamada('yui_lembretes_criar', { texto: 'ver o dólar', quando: 'hoje às 18h' })), texto('Feito.')]) });
  assert.equal(r.resposta, 'Feito.'); assert.equal(r.ia.chamadas.length, 0); assert.equal(r.sv.store.list().length, 1);
  assert.ok(nomesDe(r.modelo.chamadas[0].tools).includes('yui_pesquisa_web')); assert.match(sistemaDe(r.modelo.chamadas[0]), /pesquis/i);
  r = await falar('o que tenho na agenda amanhã?');
  assert.ok(!nomesDe(r.modelo.chamadas[0].tools).includes('yui_pesquisa_web')); assert.doesNotMatch(sistemaDe(r.modelo.chamadas[0]), /Pesquise na web/);
});

await test('a ponte com a DM também não leva a resposta tirada de uma consulta de um turno anterior', async () => {
  const conversas = criarConversas({ pasta: path.join(tmp, 'conversas-d'), agora: () => AGORA.getTime(), env: LIGADO });
  const registros = []; const ponte = { blocoPara: () => '', registrar: (r) => registros.push(r) };
  const o = { env: { ...LIGADO, YUI_PONTE_DE_CONVERSA: 'ativo' }, deps: { ponte, conversas }, cabecalhos: { 'X-Yui-Conversa': 'dddddddddddd0001' } };
  await falar('oi', { ...o, modelo: modeloFalso([texto('Oi!')]) });
  assert.equal(registros.length, 1);
  await falar('o que tem na agenda amanhã?', { ...o, modelo: modeloFalso([comChamadas(chamada('yui_agenda_ler', { periodo: 'amanha' })), texto('Dentista às 9h.')]) });
  await falar('e a que horas é mesmo?', { ...o, modelo: modeloFalso([texto('Às 9h.')]) });
  assert.equal(registros.length, 1);
});

await test('o módulo do celular não importa Discord, não loga e não lê configuração', () => {
  const fonte = fs.readFileSync(path.join(raiz, 'src/core/celular/ferramentas.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(!/logger|console\.|from\s+['"][^'"]*discord|readFile|dotenv/i.test(fonte));
});

srv.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} testes passaram.`);
