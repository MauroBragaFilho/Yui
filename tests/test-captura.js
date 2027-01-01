// O QUE A FALA DELE MANDA GUARDAR (src/core/memory/captura.js): nome, gosto e pedido explícito, sem IA.
//  A. o que não pode virar lembrança (pergunta, negação, fala dos outros, gosto só daquela conversa);
//  B. o que deve virar, com o texto certo;
//  C. a ligação: o que é gravado, a credencial e o pedido explícito.
// Só frases inventadas, banco temporário, sem rede. Execução: npm run test:captura   (node tests/test-captura.js)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-captura-'));
process.env.DATABASE_DIR = tmp; process.env.NODE_ENV = 'test'; process.env.YUI_MEMORY_ENABLED = 'true'; process.env.DOTENV_CONFIG_PATH = path.join(tmp, 'sem.env');
let rede = 0; globalThis.fetch = async () => { rede++; throw new Error('rede bloqueada no teste'); };
const { itensDaFala } = await import('../src/core/memory/captura.js');
const adapter = await import('../src/core/discordAdapter.js');
const memory = await import('../src/core/memory/facade.js');
await memory.initMemory();

let ok = 0; const falhas = [];
const test = async (nome, fn) => { try { await fn(); ok++; console.log(`  ok  ${nome}`); } catch (e) { falhas.push(nome); console.log(`  FALHA ${nome}\n        ${String(e.stack ?? e).split('\n').slice(0, 4).join('\n        ')}`); } };
const nada = (L) => { for (const f of L) assert.deepEqual(itensDaFala(f).map((x) => x.content), [], String(f)); };
const um = (fala) => { const r = itensDaFala(fala); assert.equal(r.length, 1, `${fala} => ${JSON.stringify(r)}`); return r[0]; };

console.log('A. O que não vira lembrança');
await test('pergunta não é pedido nem gosto, com ou sem o sinal', () => nada([
  'você lembra que dia é hoje?', 'vc lembra que dia é hoje', 'lembra que horas é o jogo?', 'me lembra que dia é a prova?', 'não lembra que eu te falei?', 'lembra que eu te falei do carro', 'lembra quando a gente jogou aquilo?', 'você lembra o nome do filme?', 'lembra de mim?',
  'eu gosto disso?', 'será que eu gosto de jiló?', 'você sabe se eu gosto de café?', 'eu gosto mais desse ou daquele?', 'será que meu nome é comum?', 'qual é o meu nome?', 'a yui guarda tudo que eu falo?', 'como você guarda as memórias?']));
await test('pedido negado, e quem anota é outra pessoa', () => nada(['não guarda isso na memória', 'não precisa anotar isso', 'não quero que você guarde que eu falei isso', 'nem lembra mais de mim né', 'quem anota os recados é a Ana', 'ela lembra que a prova é amanhã', 'já anotou a receita?', 'guarda um pedaço de bolo pra mim',
  'não me lembra que eu tenho prova', 'nem me lembra que eu tenho dentista', 'não quero que anote que fui mal na prova', 'não quero que guarde isso: fui mal na prova', 'minha mãe lembra que eu era terrível', 'Ana anota que a prova mudou', 'isso me lembra que preciso lavar roupa', 'guarda isso no bolso', 'guarda meu coração nessa canção', 'não esquece o leite']));
await test('o que outra pessoa disse, e o texto encomendado', () => nada(['ela falou: meu nome é Zuleide', 'ele disse: eu gosto de sertanejo', 'minha chefe falou lembra que a reunião é às 9', 'o professor sempre diz: anota isso aí galera', 'escreve um email começando com: meu nome é Fulano', 'como se diz eu adoro chocolate em inglês']));
await test('pergunta e conversa sem o sinal', () => nada(['o que eu gosto de comer', 'sabe qual anime eu gosto mais', 'eu gosto de que tipo de música mesmo', 'faz do jeito que eu gosto de ler', 'pode lembrar que horas começa o jogo?', 'anota aí: quanto é 15% de 80?', 'lembra que ontem choveu pra caramba kkk', 'lembra que a gente tava falando de carro', 'lembra que vc é uma ia kkkk', 'se lembra que a gente jogou ontem', 'lembra que você travou ontem', 'nossa, lembra que esse jogo era bom', 'salva o arquivo: relatório final']));
await test('o gosto que é dos outros, da conversa ou de brincadeira', () => nada(['ele disse que eu odeio todo mundo', 'se eu gosto de alguém eu falo', 'eu gosto de você', 'eu adoro quando você erra', 'eu prefiro não falar disso', 'eu amo quando isso acontece', 'eu amo acordar cedo kkkk', 'meu nome é comum', 'meu nome é esse mesmo', 'meu nome é complicado de escrever', 'não me chamo Beto', 'meu nome é sujo na praça', 'eu gosto da ideia, mas vai dar trabalho', 'claro que eu adoro acordar às cinco', 'ah sim eu amo pagar boleto', 'faz uma redação com o tema eu amo meu país',
  'eu adoro o seu jeito de falar', 'eu gosto do que você fez', 'hoje eu prefiro ficar em casa', 'eu não gosto de pagode, quer dizer, nem sei', 'claro, eu AMO pagar boleto 🙄']));
await test('entrada vazia ou estranha', () => nada(['', '   ', null, undefined, 42, {}]));

console.log('B. O que vira');
await test('o pedido explícito, com o texto certo', () => {
  for (const [fala, conteudo] of [['lembra que minha filha se chama Lia', 'minha filha se chama Lia'], ['Yui, guarda isso: o portão abre às 6h', 'o portão abre às 6h'], ['anota: tamanho do tênis 42', 'tamanho do tênis 42'], ['lembra que sou canhoto, tá?', 'sou canhoto'], ['pode anotar que minha vaga é a 12?', 'minha vaga é a 12'],
    ['quero que você lembre que eu sou canhoto', 'eu sou canhoto'], ['Lembra que dia 12 é aniversário da Ana', 'dia 12 é aniversário da Ana'], ['anota aí: o código do portão mudou. agora é o do prédio novo', 'o código do portão mudou. agora é o do prédio novo'], ['lembra que eu tomo café sem açúcar. vai chover amanhã?', 'eu tomo café sem açúcar.']]) {
    const i = um(fala); assert.equal(i.content, conteudo); assert.equal(i.type, 'note'); assert.equal(i.pedidoExplicito, true);
  }
});
await test('as formas comuns do pedido', () => {
  for (const [fala, conteudo] of [['lembra q eu moro no bairro azul', 'eu moro no bairro azul'], ['guarda na sua memória: sou canhoto', 'sou canhoto'], ['não esquece que eu tenho medo de cachorro', 'eu tenho medo de cachorro'], ['não esquece de anotar que o cachorro toma banho sexta', 'o cachorro toma banho sexta'],
    ['yui anota ai pra mim q eu parei de fumar', 'eu parei de fumar'], ['anota meu endereço: Rua A, 10', 'meu endereço: Rua A, 10'], ['grava isso: a chave fica no vaso', 'a chave fica no vaso'], ['pode, por favor, anotar que sou canhoto', 'sou canhoto'], ['anota aí, o portão abre às 6h', 'o portão abre às 6h'],
    ['lembre-se que eu não como carne', 'eu não como carne'], ['não se esqueça: a prima não come glúten', 'a prima não come glúten'], ['nao esquece q minha consulta é de manhã', 'minha consulta é de manhã'], ['guarda essa informação: uso óculos pra longe', 'uso óculos pra longe'],
    ['grava que meu pai se chama Aurélio', 'meu pai se chama Aurélio'], ['lembra sempre que a cozinha não tem forno', 'a cozinha não tem forno'],
    ['lembra que\nminha filha se chama Lia', 'minha filha se chama Lia'], ['vc anota aí: comprar pão', 'comprar pão'], ['hoje descobri uma coisa, anota que sou diabético', 'sou diabético']]) assert.equal(um(fala).content, conteudo);
});
await test('o texto vai inteiro: abreviação, "deu certo" no fim, pergunta no título, pedido com gosto dentro', () => {
  for (const [fala, conteudo] of [['eu gosto do Dr. Estranho', 'eu gosto do Dr. Estranho'], ['eu prefiro morar na Av. Central', 'eu prefiro morar na Av. Central'], ['pode anotar que o consultório é na R. Central, tá?', 'o consultório é na R. Central'], ['lembra que o resultado do exame deu certo', 'o resultado do exame deu certo'],
    ['lembra que o relatório ficou ok', 'o relatório ficou ok'], ['anota: o filme Quem Matou? é o meu favorito', 'o filme Quem Matou? é o meu favorito'], ['anota: o aniversário da Ana é dia 12 e eu gosto de levar bolo', 'o aniversário da Ana é dia 12 e eu gosto de levar bolo'],
    ['lembra que eu gosto de café. minha filha se chama Lia', 'eu gosto de café. minha filha se chama Lia'], ['eu gosto de... pizza', 'eu gosto de... pizza']]) assert.equal(um(fala).content, conteudo);
  assert.deepEqual(itensDaFala('eu gosto de pizza. anota meu endereço: Rua A, 10').map((x) => x.content), ['eu gosto de pizza.', 'meu endereço: Rua A, 10']);
});
await test('texto comprido é cortado numa palavra inteira, sem partir emoji', () => {
  const c = um('lembra que ' + 'palavra '.repeat(70)).content; assert.ok(c.length <= 300 && c.endsWith('palavra'), c.slice(-12));
  const e = um('lembra que ' + '😀'.repeat(290)).content; assert.ok(e.isWellFormed());
});
await test('o gosto e o nome', () => {
  for (const f of ['eu gosto de pizza de calabresa', 'eu prefiro café sem açúcar', 'eu odeio jiló', 'eu não gosto de jiló', 'eu detesto fila']) { const i = um(f); assert.equal(i.content, f); assert.equal(i.type, 'preference'); assert.equal(i.pedidoExplicito, undefined); }
  assert.equal(um('eu prefiro respostas curtas, sem enrolação, combinado?').content, 'eu prefiro respostas curtas, sem enrolação'); assert.equal(um('eu realmente gosto de cozinhar').content, 'eu realmente gosto de cozinhar');
  assert.equal(um('meu nome é Beto').content, 'O nome do usuário é Beto.'); assert.equal(um('oi! Meu nome é Ana Souza e eu moro longe').content, 'O nome do usuário é Ana Souza.');
  assert.equal(um('meu nome é o Beto').content, 'O nome do usuário é Beto.'); assert.equal(um('eu me chamo Otávio, prazer').content, 'O nome do usuário é Otávio.');
  assert.equal(um('hoje tá frio. eu adoro sopa! o que tem pra hoje?').content, 'eu adoro sopa!', 'só a frase dele, sem o resto');
});
await test('gosto e pedido na mesma fala: uma lembrança só, e continua sendo pedido', () => {
  const i = um('lembra que eu gosto de Sultan RS'); assert.equal(i.content, 'eu gosto de Sultan RS'); assert.equal(i.pedidoExplicito, true);
});
await test('texto repetitivo não trava', () => {
  for (const p of ['lembra que ', 'eu gosto ', 'meu nome é ', 'guarda isso ', '? ', 'ok ', 'a.', '"']) { const t0 = performance.now(); itensDaFala(p.repeat(400)); assert.ok(performance.now() - t0 < 200, p); }
});

console.log('C. A ligação');
const dm = { userId: 'dono-1', memoryScope: 'personal', role: 'OWNER' };
await test('grava só o que é lembrança; senha e código ficam de fora', async () => {
  assert.equal(await adapter.captureFromUserText(dm, 'você lembra que dia é hoje?'), 0); assert.equal(await adapter.captureFromUserText(dm, 'não guarda isso na memória'), 0); assert.equal(memory.listMemories(dm).length, 0);
  assert.equal(await adapter.captureFromUserText(dm, 'lembra que minha senha do banco é 482913'), 0);
  assert.equal(await adapter.captureFromUserText(dm, 'lembra que minha filha se chama Lia'), 1); assert.deepEqual(memory.listMemories(dm).map((m) => m.content), ['minha filha se chama Lia']);
});
await test('pedeParaGuardar: só o pedido de verdade', () => {
  for (const f of ['lembra que sou canhoto', 'anota: pneu 185', 'lembra que eu gosto de jazz']) assert.equal(adapter.pedeParaGuardar(f), true, f);
  for (const f of ['você lembra que dia é hoje?', 'eu gosto de jazz', 'não guarda isso na memória', '', null]) assert.equal(adapter.pedeParaGuardar(f), false, String(f));
});
await test('nenhum teste tentou a rede', () => assert.equal(rede, 0));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${ok} testes OK${falhas.length ? `, ${falhas.length} falha(s): ${falhas.join('; ')}` : ''}`);
process.exit(falhas.length ? 1 : 0);
