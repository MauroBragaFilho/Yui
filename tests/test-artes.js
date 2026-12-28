// Artes melhores (YUI_ARTES, desligada por padrão): a fila dos geradores sem a Stability e com os dois identificados, o token só para os Spaces
// oficiais, o formato pelo tipo de arte, o seguimento ("refaz", "muda o fundo") e o pedido em frases.
// Roda sem Discord e sem rede (cliente do Gradio e download falsos): npm run test:artes
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    artesLigadas, formatoDaArte, formatoDoAjuste, FORMATOS_DA_ARTE, detectarAjusteDeArte, lembrarArte, arteRecente, marcarOutraConversa,
    esquecerArte, chaveDaArte, planejarArte, instrucaoDaArte, instrucaoDoAjuste, limparPedidoDaArte, avisoDaReserva, ARTE_RECENTE_MS, ARTES_LEMBRADAS_MAX,
    __resetArtesForTests,
} from '../src/handlers/artes.js';
import { detectImageRequest, pedidoDeImagemImproprio, CREATIVE_PROMPTS } from '../src/handlers/imageIntent.js';
import {
    generateImage, filaDosProvedores, gerarNoSpace, resolucaoZImage, tamanhoKlein, urlDoResultado, enderecoDoHuggingFace, extensaoDaImagem,
    faltouCota, limparImagensTemporarias, SPACES_COM_TOKEN,
} from '../src/handlers/imageHandler.js';
import { CATALOGO } from '../src/core/painelConfig.js';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fonte = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBP'), Buffer.alloc(64, 2)]);
const apagar = (r) => { try { if (r?.localFilePath) fs.rmSync(r.localFilePath, { force: true }); } catch { /* já saiu */ } };

// ── A chave ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a chave nasce desligada: só "true" liga', () => {
    assert.equal(artesLigadas({}), false);
    for (const v of ['false', '', 'off', 'ativo', '1', 'sim']) assert.equal(artesLigadas({ YUI_ARTES: v }), false, v);
    for (const v of ['true', 'TRUE', ' true ']) assert.equal(artesLigadas({ YUI_ARTES: v }), true, v);
});

test('o catálogo do painel: YUI_ARTES é liga/desliga, desligada por padrão, vale na hora e pede confirmação para ligar', () => {
    const item = CATALOGO.find((c) => c.chave === 'YUI_ARTES');
    assert.ok(item, 'a chave está no catálogo');
    assert.equal(item.tipo, 'bool');
    assert.equal(item.padrao, 'false');
    assert.equal(item.reinicio, false);
    assert.deepEqual(item.confirmar, ['true'], 'ligada, o token do Hugging Face vai para os geradores: pede confirmação');
    assert.equal(item.grupo, 'Mídia');
});

// ── A fila dos geradores ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('chave desligada: a fila de sempre, sem a Stability e sem o FLUX do roteador (os dois aposentados) e sem nenhum gerador identificado', () => {
    assert.deepEqual(filaDosProvedores().map((p) => p.id), ['gradio', 'together', 'pollinations', 'stablehorde']);
    assert.deepEqual(filaDosProvedores({ artes: false }).filter((p) => p.conta), []);
    const src = fonte('src/handlers/imageHandler.js');
    assert.ok(!/tryStabilityAI|api\.stability\.ai|getStabilityKey/.test(src), 'nada da Stability no gerador');
    assert.ok(!/tryHuggingFace|router\.huggingface\.co|FLUX\.1-schnell \(HuggingFace\)/.test(src), 'nada do FLUX pelo roteador do Hugging Face (HTTP 410 desde 28/12/2026)');
    const comando = fonte('src/commands/slashCommands.js');
    assert.ok(!comando.includes("value: 'huggingface'"), 'o /yui-imagem não oferece mais o gerador que saiu');
});

test('a ordem das reservas é pelo tempo de resposta: o Pollinations (segundos) vem antes do Stable Horde (fila de mais de 2 minutos)', () => {
    for (const artes of [false, true]) {
        const ids = filaDosProvedores({ artes }).map((p) => p.id);
        assert.ok(ids.indexOf('pollinations') < ids.indexOf('stablehorde'), `artes=${artes}: ${ids.join(', ')}`);
        assert.equal(ids.at(-1), 'stablehorde', 'o Stable Horde é o último: só roda se todo o resto falhou');
        assert.ok(ids.indexOf('together') < ids.indexOf('pollinations'), 'o Together (quando tem chave) vem antes: sem chave ele recusa na hora');
    }
    const src = fonte('src/handlers/imageHandler.js');
    assert.ok(!/\[Image \d\/\d\]/.test(src), 'os rótulos do log não trazem mais uma posição fixa na fila');
});

test('chave ligada: Z-Image-Turbo e FLUX.2 klein entram na frente; o resto da fila continua igual, como reserva', () => {
    assert.deepEqual(filaDosProvedores({ artes: true }).map((p) => p.id), ['zimage', 'flux2klein', 'gradio', 'together', 'pollinations', 'stablehorde']);
    assert.deepEqual(filaDosProvedores({ artes: true }).filter((p) => p.conta).map((p) => p.id), ['zimage', 'flux2klein']);
});

test('provedor escolhido (o /yui-imagem): só ele; nome desconhecido = a fila inteira, como sempre', () => {
    assert.deepEqual(filaDosProvedores({ provider: 'pollinations' }).map((p) => p.id), ['pollinations']);
    assert.deepEqual(filaDosProvedores({ artes: true, provider: 'gradio' }).map((p) => p.id), ['gradio']);
    assert.equal(filaDosProvedores({ provider: 'stability' }).length, 4, 'a Stability não existe mais: cai na fila inteira');
    assert.equal(filaDosProvedores({ provider: 'huggingface' }).length, 4, 'o FLUX do roteador também saiu: quem ainda escolher a opção antiga do comando cai na fila inteira');
    assert.equal(filaDosProvedores({ artes: true, provider: 'nao-existe' }).length, 6);
});

test('o token só vai para os dois Spaces oficiais; o SDXL-Flash (Space de uma pessoa) continua anônimo', () => {
    assert.deepEqual([...SPACES_COM_TOKEN], ['Tongyi-MAI/Z-Image-Turbo', 'black-forest-labs/FLUX.2-klein-4B']);
    const src = fonte('src/handlers/imageHandler.js');
    assert.ok(src.includes("Client.connect('KingNish/SDXL-Flash')"), 'o SDXL-Flash conecta sem opções (sem token)');
    assert.equal((src.match(/\{ token \}/g) ?? []).length, 1, 'o token é entregue num lugar só: o conectar do Space identificado');
    assert.ok(!/logger\.[a-z]+\([^)]*token\b(?!s)/i.test(src.replace(/HF_TOKEN/g, '')), 'o token nunca vai para o log');
});

function clienteFalso({ url = 'https://tongyi-mai-z-image-turbo.hf.space/gradio_api/file=/tmp/x.png', data = null } = {}) {
    const visto = { conexoes: [], pedidos: [], baixados: [] };
    const conectar = async (space, opcoes) => {
        visto.conexoes.push({ space, opcoes });
        return { predict: async (rota, args) => { visto.pedidos.push({ rota, args }); return { data: data ?? [[{ image: { url }, caption: null }], '123', 123] }; } };
    };
    return { visto, conectar };
}
const baixarCom = (visto, bytes, { ok = true, status = 200 } = {}) => async (url) => { visto.baixados.push(url); return { ok, status, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }; };

test('Z-Image-Turbo: conecta com o token, pede a resolução do formato, baixa do Hugging Face e grava pelo conteúdo', async () => {
    const { visto, conectar } = clienteFalso();
    const r = await gerarNoSpace('zimage', 'a purple car', 1280, 720, { deps: { token: 'token-de-teste', conectar, baixar: baixarCom(visto, PNG) } });
    try {
        assert.deepEqual(visto.conexoes, [{ space: 'Tongyi-MAI/Z-Image-Turbo', opcoes: { token: 'token-de-teste' } }]);
        assert.equal(visto.pedidos[0].rota, '/generate');
        const a = visto.pedidos[0].args;
        assert.equal(a.resolution, '1280x720 ( 16:9 )');
        assert.equal(a.steps, 8);
        assert.equal(a.random_seed, false);
        assert.ok(Number.isInteger(a.seed) && a.seed >= 0);
        assert.equal(a.prompt, 'a purple car Safe for work, family friendly.', 'sem prompt negativo neste modelo: o reforço vai no fim do pedido');
        assert.deepEqual(visto.baixados, ['https://tongyi-mai-z-image-turbo.hf.space/gradio_api/file=/tmp/x.png']);
        assert.equal(r.modelName, 'Z-Image-Turbo (Hugging Face)');
        assert.equal(r.width, 1280);
        assert.equal(r.height, 720);
        assert.equal(r.actualSeed, a.seed);
        assert.ok(/image_\d+_\d+\.png$/.test(path.basename(r.localFilePath)), r.localFilePath);
        assert.ok(fs.readFileSync(r.localFilePath).equals(PNG));
    } finally { apagar(r); }
});

test('FLUX.2 klein: lados de até 1024 em múltiplos de 32, e a extensão segue o conteúdo (WEBP)', async () => {
    const { visto, conectar } = clienteFalso({ data: [{ url: 'https://black-forest-labs-flux-2-klein-4b.hf.space/gradio_api/file=/tmp/y.webp' }, 77] });
    const r = await gerarNoSpace('flux2klein', 'a poster', 1280, 720, { seguro: false, deps: { token: 't', conectar, baixar: baixarCom(visto, WEBP) } });
    try {
        assert.equal(visto.conexoes[0].space, 'black-forest-labs/FLUX.2-klein-4B');
        assert.equal(visto.pedidos[0].rota, '/infer');
        const a = visto.pedidos[0].args;
        assert.equal(a.width, 1024);
        assert.equal(a.height, 576);
        assert.equal(a.prompt, 'a poster', 'seguro=false (o /yui-imagem): o pedido vai como veio');
        assert.deepEqual(a.input_images, []);
        assert.equal(r.width, 1024);
        assert.equal(r.height, 576);
        assert.ok(r.localFilePath.endsWith('.webp'));
    } finally { apagar(r); }
});

test('sem token: o gerador identificado nem conecta', async () => {
    const { visto, conectar } = clienteFalso();
    await assert.rejects(gerarNoSpace('zimage', 'x', 1024, 1024, { deps: { token: '', conectar } }), /HF_TOKEN não configurado/);
    assert.equal(visto.conexoes.length, 0);
    await assert.rejects(gerarNoSpace('gradio', 'x', 1024, 1024, { deps: { token: 't', conectar } }), /fora da lista/);
    assert.equal(visto.conexoes.length, 0, 'gerador fora da lista nunca recebe o token');
});

test('resposta estranha do Space: endereço fora do Hugging Face não é baixado; arquivo que não é imagem e download com erro são recusados', async () => {
    for (const url of ['http://tongyi-mai-z-image-turbo.hf.space/x.png', 'https://exemplo.com/x.png', 'https://localhost/x.png', 'file:///c:/x.png']) {
        const { visto, conectar } = clienteFalso({ url });
        await assert.rejects(gerarNoSpace('zimage', 'x', 1024, 1024, { deps: { token: 't', conectar, baixar: baixarCom(visto, PNG) } }), /resposta sem imagem/, url);
        assert.equal(visto.baixados.length, 0, url);
    }
    const semImagem = clienteFalso({ data: ['só texto', 3] });
    await assert.rejects(gerarNoSpace('zimage', 'x', 1024, 1024, { deps: { token: 't', conectar: semImagem.conectar } }), /resposta sem imagem/);
    const html = clienteFalso();
    await assert.rejects(gerarNoSpace('zimage', 'x', 1024, 1024, { deps: { token: 't', conectar: html.conectar, baixar: baixarCom(html.visto, Buffer.from('<html>erro do servidor</html>')) } }), /não é imagem/);
    const fora = clienteFalso();
    await assert.rejects(gerarNoSpace('zimage', 'x', 1024, 1024, { deps: { token: 't', conectar: fora.conectar, baixar: baixarCom(fora.visto, PNG, { ok: false, status: 503 }) } }), /download HTTP 503/);
});

test('as contas de tamanho: a resolução do Z-Image pela proporção e o teto de 1024 do FLUX.2 klein', () => {
    assert.equal(resolucaoZImage(1024, 1024).valor, '1024x1024 ( 1:1 )');
    assert.equal(resolucaoZImage(1280, 720).valor, '1280x720 ( 16:9 )');
    assert.equal(resolucaoZImage(1920, 1080).valor, '1280x720 ( 16:9 )');
    assert.equal(resolucaoZImage(720, 1280).valor, '720x1280 ( 9:16 )');
    assert.equal(resolucaoZImage(832, 1248).valor, '832x1248 ( 2:3 )');
    assert.equal(resolucaoZImage(0, NaN).valor, '1024x1024 ( 1:1 )');
    assert.deepEqual(tamanhoKlein(1280, 720), { width: 1024, height: 576 });
    assert.deepEqual(tamanhoKlein(720, 1280), { width: 576, height: 1024 });
    assert.deepEqual(tamanhoKlein(1024, 1024), { width: 1024, height: 1024 });
    assert.deepEqual(tamanhoKlein(512, 512), { width: 512, height: 512 });
    const t = tamanhoKlein(832, 1248);
    assert.ok(t.height === 1024 && t.width % 32 === 0 && t.width <= 1024, JSON.stringify(t));
});

test('as peças pequenas: a URL dentro do resultado, o endereço aceito e o tipo pelos primeiros bytes', () => {
    assert.equal(urlDoResultado([[{ image: { url: 'https://a.hf.space/f.png' } }], 'x']), 'https://a.hf.space/f.png');
    assert.equal(urlDoResultado([{ url: 'https://b.hf.space/g.webp', path: '/tmp/g' }, 5]), 'https://b.hf.space/g.webp');
    assert.equal(urlDoResultado(['texto', 3, null]), null);
    assert.equal(urlDoResultado(null), null);
    assert.equal(enderecoDoHuggingFace('https://x.hf.space/a'), true);
    assert.equal(enderecoDoHuggingFace('https://huggingface.co/a'), true);
    assert.equal(enderecoDoHuggingFace('https://hf.space.exemplo.com/a'), false);
    assert.equal(enderecoDoHuggingFace('https://falsohf.space/a'), false);
    assert.equal(enderecoDoHuggingFace('http://x.hf.space/a'), false);
    assert.equal(enderecoDoHuggingFace('não é endereço'), false);
    assert.equal(extensaoDaImagem(PNG), 'png');
    assert.equal(extensaoDaImagem(WEBP), 'webp');
    assert.equal(extensaoDaImagem(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)])), 'jpg');
    assert.equal(extensaoDaImagem(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
    assert.equal(extensaoDaImagem(Buffer.alloc(4)), null);
});

test('faltou cota num identificado: o outro identificado é pulado (é a mesma conta) e a fila segue para a reserva', async () => {
    const chamados = [];
    const extras = [];
    const fila = [
        { id: 'zimage', name: 'Z', conta: true, fn: async () => { chamados.push('zimage'); throw new Error('You have exceeded your ZeroGPU quota (30s requested vs. 0s left).'); } },
        { id: 'flux2klein', name: 'K', conta: true, fn: async () => { chamados.push('flux2klein'); return { modelName: 'não devia' }; } },
        { id: 'gradio', name: 'G', fn: async (...a) => { chamados.push('gradio'); extras.push(a[4]); return { modelName: 'reserva', localFilePath: null, imageUrl: 'x' }; } },
    ];
    const r = await generateImage('um gato', '', 1024, 1024, { fila });
    assert.deepEqual(chamados, ['zimage', 'gradio']);
    assert.equal(r.modelName, 'reserva');
    assert.deepEqual(extras, [{ seguro: true }]);
    assert.equal(faltouCota(new Error('You have exceeded your ZeroGPU runs limit.')), true);
    assert.equal(faltouCota(new Error('You have exceeded your free ZeroGPU quota (60s requested vs. 0s left). Try again in 0:00:00')), true);
    assert.equal(faltouCota(new Error('fetch failed')), false);
    assert.equal(faltouCota('ZeroGPU quota exceeded'), true, 'aceita texto solto também');
});

test('erro do ZeroGPU que NÃO é de cota: o outro identificado é tentado e o cartão não ganha o aviso de cota', async () => {
    for (const msg of ['ZeroGPU worker error', 'ZeroGPU illegal duration! The requested GPU duration (300s) is larger than the maximum allowed', 'GPU task aborted']) {
        assert.equal(faltouCota(new Error(msg)), false, msg);
        const chamados = [];
        const fila = [
            { id: 'zimage', name: 'Z', conta: true, fn: async () => { chamados.push('zimage'); throw new Error(msg); } },
            { id: 'flux2klein', name: 'K', conta: true, fn: async () => { chamados.push('flux2klein'); throw new Error('Space fora do ar'); } },
            { id: 'pollinations', name: 'P', fn: async () => { chamados.push('pollinations'); return { modelName: 'reserva', localFilePath: null, imageUrl: 'x' }; } },
        ];
        const r = await generateImage('um gato', '', 1024, 1024, { fila });
        assert.deepEqual(chamados, ['zimage', 'flux2klein', 'pollinations'], `${msg}: não é cota, o segundo identificado tem de ser tentado`);
        assert.equal('semCotaNoPrincipal' in r, false, `${msg}: sem aviso de cota`);
    }
    const src = fonte('src/handlers/imageHandler.js');
    assert.ok(src.includes("if (faltouCota(err)) return `${name}: cota do ZeroGPU esgotada`;") && src.includes("return `${name}: erro do ZeroGPU`;"), 'e o log diz qual dos dois foi, sem a mensagem do serviço');
});

test('o /yui-imagem com negative_prompt: os geradores identificados (sem prompt negativo) ficam de fora e o negativo da pessoa continua valendo', () => {
    const src = fonte('src/handlers/imageHandler.js');
    assert.ok(src.includes("const negativoDaPessoa = bypassSafety && String(negativePrompt ?? '').trim() !== '';"));
    assert.ok(src.includes('filaDosProvedores({ artes: artesLigadas() && !negativoDaPessoa, provider })'), 'na conversa (sem bypassSafety) o negativo é só o reforço do despachante e não tira ninguém da fila');
    const comando = fonte('src/events/interactionCreate.js');
    assert.ok(comando.includes('generateImage(prompt, negativePrompt, width, height, { provider, bypassSafety: true })'), 'o comando continua mandando o negativo da pessoa');
    assert.ok(comando.includes('${imageData.width || width}x${imageData.height || height}'), 'e mostra a resolução que o gerador entregou');
});

test('a varredura dos temporários recolhe também o .jpg (o gerador novo grava pelo conteúdo: png, jpg ou webp)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yui-artes-'));
    try {
        const velho = new Date(Date.now() - 3 * 60 * 60 * 1000);
        for (const nome of ['image_1_1.png', 'image_1_2.jpg', 'image_1_3.webp', 'outro.jpg']) { fs.writeFileSync(path.join(dir, nome), 'x'); fs.utimesSync(path.join(dir, nome), velho, velho); }
        fs.writeFileSync(path.join(dir, 'image_2_1.jpg'), 'novo');
        assert.equal(limparImagensTemporarias({ dirs: [dir] }), 3);
        assert.deepEqual(fs.readdirSync(dir).sort(), ['image_2_1.jpg', 'outro.jpg'], 'só os image_* velhos saem');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('o prazo estourou durante o download: nada é gravado', async () => {
    const { visto, conectar } = clienteFalso();
    const ac = new AbortController();
    const baixar = async (url) => { visto.baixados.push(url); return { ok: true, status: 200, arrayBuffer: async () => { ac.abort(); return PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength); } }; };
    const dirTemp = path.join(raiz, 'src', 'data', 'temp_images');
    const antes = fs.existsSync(dirTemp) ? fs.readdirSync(dirTemp).length : 0;
    await assert.rejects(gerarNoSpace('zimage', 'x', 1024, 1024, { signal: ac.signal, deps: { token: 't', conectar, baixar } }), /Prazo esgotado/);
    assert.equal(fs.existsSync(dirTemp) ? fs.readdirSync(dirTemp).length : 0, antes);
});

test('a cota do gerador principal acabou e uma reserva entregou: o resultado leva a marca, e só nesse caso', async () => {
    const semCota = (id) => ({ id, name: id, conta: true, fn: async () => { throw new Error('You have exceeded your free ZeroGPU quota (60s requested vs. 0s left).'); } });
    const fora = (id, conta) => ({ id, name: id, conta, fn: async () => { throw new Error('Space fora do ar'); } });
    const entrega = (id, conta = false) => ({ id, name: id, conta, fn: async () => ({ imageUrl: null, localFilePath: 'x.png', actualSeed: 1, modelName: id }) });
    const comCotaFalhando = await generateImage('um gato', '', 1024, 1024, { fila: [semCota('zimage'), semCota('flux2klein'), fora('gradio', false), entrega('pollinations')] });
    assert.equal(comCotaFalhando.modelName, 'pollinations');
    assert.equal(comCotaFalhando.semCotaNoPrincipal, true, 'a reserva entregou porque a cota acabou: o cartão avisa');
    const principal = await generateImage('um gato', '', 1024, 1024, { fila: [entrega('zimage', true), entrega('pollinations')] });
    assert.equal(principal.modelName, 'zimage');
    assert.equal('semCotaNoPrincipal' in principal, false, 'o gerador principal entregou: sem marca');
    const outroErro = await generateImage('um gato', '', 1024, 1024, { fila: [fora('zimage', true), fora('flux2klein', true), entrega('pollinations')] });
    assert.equal('semCotaNoPrincipal' in outroErro, false, 'o principal caiu por outro motivo (fora do ar): a marca é só para a falta de cota');
    const desligada = await generateImage('um gato', '', 1024, 1024, { fila: [fora('gradio', false), entrega('pollinations')] });
    assert.equal('semCotaNoPrincipal' in desligada, false, 'chave desligada (nenhum identificado na fila): nunca há marca');
    const segundoIdentificado = await generateImage('um gato', '', 1024, 1024, { fila: [fora('zimage', true), entrega('flux2klein', true)] });
    assert.equal('semCotaNoPrincipal' in segundoIdentificado, false);
    // O principal caiu por outro motivo e só o segundo foi recusado por cota (ele reserva mais tempo): a cota não é a causa inteira, sem aviso.
    const misto = await generateImage('um gato', '', 1024, 1024, { fila: [fora('zimage', true), semCota('flux2klein'), entrega('pollinations')] });
    assert.equal(misto.modelName, 'pollinations');
    assert.equal('semCotaNoPrincipal' in misto, false);
    // Sem cota e a primeira reserva também falha: a marca vai na reserva que entregar. Todas falhando: null, sem cartão.
    const segundaReserva = await generateImage('um gato', '', 1024, 1024, { fila: [semCota('zimage'), semCota('flux2klein'), fora('gradio', false), fora('together', false), entrega('stablehorde')] });
    assert.equal(segundaReserva.semCotaNoPrincipal, true);
    assert.equal(await generateImage('um gato', '', 1024, 1024, { fila: [semCota('zimage'), semCota('flux2klein'), fora('pollinations', false)], bypassSafety: true }), null);
});

test('o aviso do cartão: só aparece com a marca da reserva, e diz a causa sem alarmar', () => {
    assert.equal(avisoDaReserva(null), '');
    assert.equal(avisoDaReserva(undefined), '');
    assert.equal(avisoDaReserva({ modelName: 'Z-Image-Turbo' }), '');
    assert.equal(avisoDaReserva({ semCotaNoPrincipal: 'sim' }), '', 'só o valor exato true');
    const aviso = avisoDaReserva({ semCotaNoPrincipal: true });
    assert.ok(aviso.startsWith('\n'), 'entra numa linha própria, depois do aviso de sempre');
    assert.ok(/cota de hoje do gerador principal acabou/.test(aviso) && /gerador reserva/.test(aviso));
    assert.ok(aviso.length < 200, 'curto: o cartão não vira um texto');
    for (const [arquivo, trecho] of [
        ['src/handlers/llmHandler.js', "Eu **não edito** imagens que já existem.${avisoDaReserva(imageData)}`)"],
        ['src/events/interactionCreate.js', "Eu **não edito** imagens que já existem.${avisoDaReserva(imageData)}`)"],
    ]) assert.ok(fonte(arquivo).includes(trecho), `${arquivo}: o cartão da arte mostra o aviso`);
});

test('erro que não é de cota: o outro identificado é tentado; todos falhando, devolve null (como sempre)', async () => {
    const chamados = [];
    const cai = (id, conta) => ({ id, name: id, conta, fn: async () => { chamados.push(id); throw new Error('Space fora do ar'); } });
    assert.equal(await generateImage('um gato', '', 1024, 1024, { fila: [cai('zimage', true), cai('flux2klein', true), cai('gradio', false)], bypassSafety: true }), null);
    assert.deepEqual(chamados, ['zimage', 'flux2klein', 'gradio']);
});

// ── O formato pelo tipo de arte ──────────────────────────────────────────────────────────────────────────────────────────────

// Como no atendimento: o detector recorta o assunto e o formato olha a frase inteira sabendo onde o assunto começa.
const pedidoDe = (t) => detectImageRequest(t, { direct: true, artes: true });
const formatoDe = (t) => { const r = pedidoDe(t); assert.equal(r.explicit, true, `é pedido: ${t}`); return formatoDaArte(t, r.vague ? '' : r.subject); };
const tamanhoDe = (t) => { const f = formatoDe(t); return `${f.width}x${f.height}`; };

test('formato: banner, capa, thumbnail e wallpaper deitados; pôster e cartaz em pé; avatar, logo e figurinha quadrados', () => {
    for (const t of ['gera um banner de um carro roxo', 'faz uma capa pro meu canal', 'cria uma thumbnail pro vídeo', 'gere um wallpaper: floresta neon', 'faz um papel de parede de montanhas', 'faz uma miniatura do vídeo', 'faz uma capa com uma foto de um gato', 'gera um wallpaper']) assert.equal(tamanhoDe(t), '1280x720', t);
    for (const t of ['faz um poster de show', 'cria um pôster de filme', 'gera um cartaz de festa junina', 'faz um flyer da promoção', 'faz uma capa de livro de fantasia', 'desenha uma capa de revista de moda']) assert.equal(tamanhoDe(t), '832x1248', t);
    for (const t of ['crie um avatar de uma raposa', 'faz uma pfp de gato', 'gera um logo pra minha loja', 'cria uma figurinha do meu cachorro', 'faz uma capa de álbum de rock', 'gera uma imagem de um gato']) assert.equal(tamanhoDe(t), '1024x1024', t);
});

test('formato: o que a pessoa diz com todas as letras vence o tipo; celular e story ficam em pé', () => {
    assert.equal(formatoDe('faz um wallpaper pra celular de uma praia').nome, 'em_pe');
    assert.equal(formatoDe('faz um wallpaper pro meu celular').nome, 'em_pe');
    assert.equal(formatoDe('faz um wallpaper do naruto pro meu celular').nome, 'em_pe');
    assert.equal(formatoDe('gera uma arte para story de uma pizza').nome, 'em_pe');
    assert.equal(formatoDe('faz um banner quadrado da loja').nome, 'quadrado');
    assert.equal(formatoDe('gera uma imagem deitada de um castelo').nome, 'deitado');
    assert.equal(formatoDe('faz um logo em pé').nome, 'em_pe');
    assert.equal(formatoDe('gera uma imagem 16:9 de uma cidade').nome, 'deitado');
    assert.equal(formatoDe('gera uma imagem de um dragão, formato vertical').nome, 'em_pe');
    assert.equal(formatoDe('faz um banner de uma pizzaria no formato quadrado').nome, 'quadrado');
    assert.equal(formatoDe('gera uma imagem 1:1 de um gato').nome, 'quadrado');
});

test('formato: o que vai ESCRITO na arte não diz o formato ("com o texto FLAMENGO 1x1 VASCO", "corre pro TikTok" entre aspas)', () => {
    assert.equal(tamanhoDe('faz um banner pra minha live com o texto FLAMENGO 1x1 VASCO'), '1280x720');
    assert.equal(tamanhoDe('faz um banner com o texto "corre pro TikTok"'), '1280x720');
    assert.equal(tamanhoDe('faz um poster com a frase "modo vertical ativado"'), '832x1248');
    assert.equal(tamanhoDe('faz um banner pra story com o texto "PLACAR 1x1"'), '720x1280', 'o formato dito fora do texto continua valendo');
    assert.equal(formatoDoAjuste('muda o texto pra "PLACAR 1x1"'), null);
    assert.equal(formatoDoAjuste('muda o texto pra PLACAR 1x1'), null);
    assert.equal(formatoDoAjuste('com o texto "segue pro tiktok"'), null);
    assert.equal(formatoDoAjuste('agora 16:9'), FORMATOS_DA_ARTE.deitado);
    assert.equal(tamanhoDe('faz uma thumbnail com o título Jogando na vertical'), '1280x720', 'sem aspas: depois de "título", é texto');
    assert.equal(tamanhoDe('faz um banner escrito corre pro tiktok'), '1280x720');
    assert.equal(tamanhoDe('faz um banner com o texto LIVE HOJE, formato vertical'), '720x1280', 'depois da vírgula, é formato');
});

test('formato: o ASSUNTO não é formato nem tipo ("um gato deitado", "um herói de capa", "um homem segurando um cartaz", "mexendo no celular")', () => {
    for (const t of ['gera uma imagem de um gato deitado no sofá', 'gera uma imagem de uma mulher em pé na praia', 'desenha um gato mexendo no celular', 'gera uma imagem de um robô quadrado',
        'desenha um super-herói com capa vermelha', 'gera uma imagem de um homem segurando um cartaz', 'faz uma imagem de uma miniatura de carro', 'gera uma foto de uma paisagem de montanhas',
        'desenha um detetive com uma capa de livro na mão']) {
        const f = formatoDe(t);
        assert.equal(`${f.width}x${f.height} ${f.tipo}`, '1024x1024 null', t);
    }
    assert.equal(pedidoDe('desenha um super-herói com capa vermelha').subject, 'um super-herói com capa vermelha', 'o assunto não é cortado na palavra "capa"');
    assert.equal(pedidoDe('gera uma imagem de um homem segurando um cartaz').subject, 'um homem segurando um cartaz');
    assert.equal(pedidoDe('faz um banner para minha loja que faz capas de celular').subject, 'minha loja que faz capas de celular', 'o tipo depois do pedido não corta o assunto');
    assert.equal(tamanhoDe('faz um banner para minha loja que faz capas de celular'), '1280x720');
    assert.equal(tamanhoDe("faz um poster com o texto 'faça figurinhas comigo'"), '832x1248');
});

test('formato: o tipo vai em inglês para a descrição; sem tipo, nada é inventado', () => {
    assert.equal(formatoDe('gera um banner de live').tipo, 'promotional banner');
    assert.equal(formatoDe('faz uma thumbnail').tipo, 'video thumbnail');
    assert.equal(formatoDe('cria um pôster').tipo, 'poster');
    assert.equal(formatoDe('faz uma capa de álbum de rock').tipo, 'album cover art');
    assert.equal(formatoDe('gera uma imagem de um gato').tipo, null);
    assert.equal(formatoDaArte('gera um banner').nome, 'deitado', 'sem o assunto, vale a frase inteira');
    for (const f of Object.values(FORMATOS_DA_ARTE)) assert.ok(f.width <= 1280 && f.height <= 1280, 'cabe no teto do despachante (1280)');
});

test('formato no ajuste: só quando o ajuste fala de formato ("agora deitado", "muda pra vertical", "refaz pra celular")', () => {
    assert.equal(formatoDoAjuste('deitado'), FORMATOS_DA_ARTE.deitado);
    assert.equal(formatoDoAjuste('agora em pé'), FORMATOS_DA_ARTE.em_pe);
    assert.equal(formatoDoAjuste('muda pra vertical'), FORMATOS_DA_ARTE.em_pe);
    assert.equal(formatoDoAjuste('pra celular'), FORMATOS_DA_ARTE.em_pe);
    assert.equal(formatoDoAjuste('pro meu celular'), FORMATOS_DA_ARTE.em_pe);
    assert.equal(formatoDoAjuste('deixa quadrado'), FORMATOS_DA_ARTE.quadrado);
    assert.equal(formatoDoAjuste('no formato deitado'), FORMATOS_DA_ARTE.deitado);
    for (const t of ['tira o celular da mão dele', 'coloca o gato deitado', 'deixa ele em pé na calçada', 'muda o fundo pra azul', 'mais escuro', 'com uma moldura quadrada',
        'muda a paisagem pra uma praia', 'deixa a paisagem mais escura', 'troca a paisagem pra montanhas', 'muda a paisagem', 'troca o retrato da parede']) assert.equal(formatoDoAjuste(t), null, t);
    for (const t of ['paisagem', 'em paisagem', 'muda pra paisagem', 'no modo retrato', 'agora retrato']) assert.ok(formatoDoAjuste(t), t);
});

test('pedido de imagem: com a chave, "thumbnail", "capa", "cartaz", "flyer" e "figurinha" contam quando vêm colados ao verbo; sem a chave, nada muda', () => {
    const artes = { direct: true, artes: true };
    for (const t of ['faz uma thumbnail pro meu vídeo de GTA', 'cria uma capa pro canal', 'gera um cartaz de festa', 'faz um flyer da pizzaria', 'cria uma figurinha de um gato', 'faz mais uma capa', 'cria uma nova thumbnail de terror']) {
        assert.equal(detectImageRequest(t, artes).explicit, true, t);
        assert.equal(detectImageRequest(t, { direct: true }).explicit, false, `sem a chave: ${t}`);
    }
    for (const t of ['cria um convite pro servidor', 'faz um resumo do capítulo', 'gera um emoji', 'você consegue fazer uma thumbnail?', 'não faz uma capa', 'faz o favor de pegar a capa do livro', 'monta uma lista com a capa de cada disco']) assert.equal(detectImageRequest(t, artes).explicit, false, t);
    for (const t of ['yui gera uma imagem de um gato espacial', 'gere um wallpaper: floresta neon', 'desenha um dragão pra mim', 'yui gera uma imagem', 'oi yui tudo bem', 'edita essa imagem pra mim',
        'desenha um super-herói com capa vermelha', 'gera uma imagem de um homem segurando um cartaz',
        // o tipo de arte DEPOIS do pedido principal não manda no recorte do assunto
        'faz um banner para minha loja que faz capas de celular', "faz um poster com o texto 'faça figurinhas comigo'", 'faz uma imagem de um youtuber que faz thumbnails o dia todo', 'gera uma imagem de alguém que cria capas de disco']) {
        assert.deepEqual(detectImageRequest(t, artes), detectImageRequest(t, { direct: true }), `o que já valia continua igual: ${t}`);
    }
});

// ── O seguimento ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const logoDepois = { direct: true, imediato: true };
const seg = (t, ctx = logoDepois) => detectarAjusteDeArte(t, ctx);

test('refazer: "refaz", "faz de novo", "outra", "mais uma", "tenta de novo", com ou sem educação, com ou sem o motivo', () => {
    for (const t of ['refaz', 'Refaz aí', 'refaça por favor', 'faz de novo', 'faz outra', 'gera outra', 'gera de novo pra mim', 'de novo', 'outra', 'mais uma', 'outra versão',
        'tenta de novo', 'manda outra', 'quero outra', 'yui, faz outra', 'não gostei, faz outra', 'ficou ruim, refaz', 'pode refazer?', 'dá pra fazer de novo?', 'refaz a imagem', 'faz outra imagem', 'gera outra arte',
        'faz essa arte de novo', 'desenha de novo', 'faz mais uma por favor', 'refaz kkk', 'refaz que ficou feio', 'refaz porque saiu errado', 'refaz, o gato ficou torto', 'faz outra que eu não gostei', 'faz outra, não curti',
        'refaz vai', 'faz outra diferente', 'faz uma outra imagem', 'faz uma nova', 'outra, não gostei', 'de novo, ficou ruim']) {
        assert.deepEqual(seg(t), { tipo: 'refazer' }, t);
    }
});

test('ajustar depois de "refaz" ou "outra": o que vem depois é o ajuste, nas palavras da pessoa', () => {
    assert.deepEqual(seg('faz de novo mais escuro'), { tipo: 'ajustar', pedido: 'mais escuro' });
    assert.deepEqual(seg('outra, só que de noite'), { tipo: 'ajustar', pedido: 'de noite' });
    assert.deepEqual(seg('refaz com o texto LIVE HOJE 20H'), { tipo: 'ajustar', pedido: 'com o texto LIVE HOJE 20H' }, 'o texto da arte pode ter qualquer palavra');
    assert.deepEqual(seg('gera outra em estilo anime'), { tipo: 'ajustar', pedido: 'em estilo anime' });
    assert.deepEqual(seg('faz outra imagem mais colorida'), { tipo: 'ajustar', pedido: 'mais colorida' });
    assert.deepEqual(seg('refaz o banner mais escuro'), { tipo: 'ajustar', pedido: 'mais escuro' });
    assert.deepEqual(seg('refaz deitado'), { tipo: 'ajustar', pedido: 'deitado' });
    assert.deepEqual(seg('refaz em inglês'), { tipo: 'ajustar', pedido: 'em inglês' });
    assert.deepEqual(seg('outra com o fundo azul'), { tipo: 'ajustar', pedido: 'com o fundo azul' });
    assert.deepEqual(seg('refaz, mas muda o fundo pra praia'), { tipo: 'ajustar', pedido: 'muda o fundo pra praia' });
    assert.deepEqual(seg('muda o texto pra "Promoção PF"'), { tipo: 'ajustar', pedido: 'muda o texto pra "Promoção PF"' }, 'entre aspas, o "PF" do fim é texto da arte, não "por favor"');
    assert.deepEqual(seg('deixa mais escuro pf'), { tipo: 'ajustar', pedido: 'deixa mais escuro' });
    assert.deepEqual(seg('muda a letra pra vermelho'), { tipo: 'ajustar', pedido: 'muda a letra pra vermelho' }, 'mexer na letra da arte continua valendo');
    assert.deepEqual(seg('refaz realista'), { tipo: 'ajustar', pedido: 'realista' });
    assert.deepEqual(seg('refaz pro meu celular'), { tipo: 'ajustar', pedido: 'pro meu celular' });
    assert.deepEqual(seg('refaz no estilo van gogh'), { tipo: 'ajustar', pedido: 'no estilo van gogh' });
    assert.deepEqual(seg('outra numa floresta escura'), { tipo: 'ajustar', pedido: 'numa floresta escura' });
});

test('ajustar solto, logo depois da arte: verbo com objeto de imagem, "agora...", "mais...", "com/sem...", "estilo..."', () => {
    for (const [t, pedido] of [
        ['muda o fundo pra azul', 'muda o fundo pra azul'], ['muda o fundo pra uma praia ao pôr do sol', 'muda o fundo pra uma praia ao pôr do sol'], ['tira o texto', 'tira o texto'],
        ['coloca um céu estrelado', 'coloca um céu estrelado'], ['deixa mais realista', 'deixa mais realista'], ['agora muda o fundo', 'muda o fundo'],
        ['agora de noite', 'de noite'], ['agora com fundo azul', 'com fundo azul'], ['agora em estilo anime', 'em estilo anime'], ['agora deitado', 'deitado'],
        ['mais realista', 'mais realista'], ['um pouco mais escuro', 'um pouco mais escuro'], ['menos colorido', 'menos colorido'], ['bem mais escuro', 'bem mais escuro'],
        ['com fundo branco', 'com fundo branco'], ['sem o texto', 'sem o texto'], ['estilo pixel art', 'estilo pixel art'], ['de noite', 'de noite'],
        ['ficou bom, agora de noite', 'de noite'], ['dá pra deixar mais escuro?', 'deixar mais escuro'], ['pode mudar o fundo pra azul?', 'mudar o fundo pra azul'],
        ['muda o texto pra Evento de Natal', 'muda o texto pra Evento de Natal'], ['escreve "Vídeo novo" no título', 'escreve "Vídeo novo" no título'],
        ['em pixel art', 'em pixel art'], ['em preto e branco', 'em preto e branco'], ['versão anime', 'versão anime'], ['agora com um chapéu', 'com um chapéu'],
        ['agora numa praia', 'numa praia'], ['agora sem o carro', 'sem o carro'], ['agora com legenda', 'com legenda'], ['no estilo ghibli', 'no estilo ghibli'],
        ['coloca o texto "lembrete de aula" embaixo', 'coloca o texto "lembrete de aula" embaixo'], ['deixa de noite', 'deixa de noite'], ['deixa o fundo preto', 'deixa o fundo preto'],
        ['faz o fundo transparente', 'faz o fundo transparente'], ['coloca em preto e branco', 'coloca em preto e branco'], ['muda pra vertical', 'muda pra vertical'],
        ['bota um chapéu nele', 'bota um chapéu nele'], ['deixa ele de cabelo azul', 'deixa ele de cabelo azul'], ['coloca um dragão no fundo', 'coloca um dragão no fundo'],
        ['muda pra azul', 'muda pra azul'], ['deixa azul', 'deixa azul'], ['agora azul', 'azul'], ['agora anime', 'anime'], ['mais azul', 'mais azul'], ['mais escuro no fundo', 'mais escuro no fundo'],
        ['deixa o texto maior', 'deixa o texto maior'], ['coloca o texto em vermelho', 'coloca o texto em vermelho'], ['muda o texto pra "Promoção"', 'muda o texto pra "Promoção"'], ['tira o texto da imagem', 'tira o texto da imagem'],
        ['adiciona uma legenda', 'adiciona uma legenda'], ['aumenta o contraste', 'aumenta o contraste'], ['tira o fundo', 'tira o fundo'], ['muda a cor do texto pra branco', 'muda a cor do texto pra branco'],
        ['com moldura dourada', 'com moldura dourada'], ['em tons de azul', 'em tons de azul'], ['agora pro meu celular', 'pro meu celular'], ['ficou bom, mas mais escuro', 'mais escuro'], ['ficou ruim, muda o fundo', 'muda o fundo'],
        ['na vertical', 'na vertical'], ['pra celular', 'pra celular'], ['coloca mais luz', 'coloca mais luz'],
    ]) assert.deepEqual(seg(t), { tipo: 'ajustar', pedido }, t);
});

test('NÃO é seguimento: outra conversa, outra função da Yui, frase feita, pergunta e assunto novo', () => {
    for (const t of ['oi yui tudo bem', 'valeu', 'ficou lindo', 'gostei', 'boa noite', 'outra pergunta', 'mais uma coisa', 'mais tarde eu vejo', 'mais ou menos', 'menos mal', 'com certeza', 'sem problema',
        'agora me conta uma piada', 'agora toca uma música', 'faz outra pesquisa sobre gatos', 'faz de novo a pesquisa', 'gera de novo o resumo', 'coloca um lembrete pra amanhã', 'tira o lembrete',
        'faz um resumo disso', 'muda de assunto', 'deixa pra lá', 'deixa quieto', 'tira uma dúvida', 'de novo?', 'por que ficou escuro?', 'toca outra', 'muda o volume', 'coloca uma música',
        'faz outra imagem de um cachorro', 'gera outra arte sobre o espaço', 'mais um pouco de paciência', 'agora em inglês', 'muda meu apelido', 'coloca meu nome na lista',
        'mais barato', 'mais alto', 'mais rápido', 'estilo de vida', 'em dia com as contas', 'em nome de quem', 'na imagem tem um erro', 'agora com calma me explica', 'agora na moral',
        'com um pouco de sorte', 'versão 2 do plano de estudos da semana', 'de novo não', 'outra coisa', 'outra ideia', 'mais uma dúvida', 'agora sim', 'sem graça', 'aumenta o volume',
        'agora faz um poema', 'escreve um email', 'deixa eu ver', 'e agora?', 'escreve um texto sobre cachorros', 'coloca uma imagem no canal', 'muda o canal de voz', 'refaz a pesquisa']) {
        assert.equal(seg(t), null, t);
    }
});

test('NÃO é seguimento: conversa comum que só parece ajuste (os casos que a revisão achou)', () => {
    for (const t of [
        // "outra", "mais um", "de novo" abrindo uma frase qualquer
        'mais um dia de luta', 'outro dia a gente conversa', 'mais uma noite sem dormir', 'de novo chuva aqui', 'outra vez esse carro quebrou', 'outra coisa, que dia é hoje', 'faz outra poesia sobre a noite',
        'manda outra, essa música é ruim', 'outra com mais gente na festa',
        // elogio e reação
        'mais lindo que já vi', 'muito mais bonito que o meu', 'bem mais legal', 'mais foda', 'sem palavras', 'mais amor por favor', 'mais verdade impossível', 'muito mais legal que ontem, né',
        // verbo de ajuste com outro assunto
        'faz o seguinte, me diz que dia é hoje', 'troca uma ideia comigo sobre o carro', 'tira um dia de folga', 'faz as contas do dia', 'ajusta o formato da data', 'muda o nick dele',
        'aumenta o brilho do meu monitor como faz', 'faz um texto sobre cachorros', 'cria um título pro meu vídeo', 'tira uma foto', 'tira o chapéu',
        // "fala de novo" é repetir a fala
        'fala de novo', 'fala mais uma',
        // com/sem/agora de conversa
        'sem a menor dúvida', 'com o meu carro quebrado, to triste', 'agora de noite eu vou sair', 'agora com um tempo livre', 'deitado aqui pensando na vida', 'de noite eu durmo cedo',
    ]) assert.equal(seg(t), null, t);
});

test('a gramática é ancorada no fim: sobrou palavra, não é ajuste (os casos da segunda rodada da revisão)', () => {
    for (const t of [
        // o TEXTO de outra coisa (legenda do post, título do canal, texto do lembrete)
        'faz a legenda pra mim', 'faz a legenda do post', 'muda o título da live pra GTA RP', 'faz o texto pro anúncio', 'coloca a frase no chat', 'bota o texto no canal', 'muda a frase do meu status',
        'melhora o texto da resposta', 'tira o texto que você mandou', 'deixa o texto pra lá', 'muda o texto do lembrete', 'muda o título do evento', 'tira o título do canal', 'coloca a legenda no filme',
        'deixa o texto comigo', 'pode mudar o título do canal?', 'faz o texto do convite', 'faz a legenda desse meme', 'tira o título de eleitor', 'melhora o texto que te mandei',
        // comentário sobre a arte, não pedido
        'com o fundo azul ficou bem melhor', 'com essa cor ficou lindo', 'sem cor ficou melhor', 'com essa barba parece meu tio', 'com essas flores lembrei da minha mãe', 'no desenho ficou show', 'no 3d fica foda',
        'em anime não curto', 'estilo demais', 'estilo absurdo de bom', 'estilo fulano kkk', 'sem sol nenhum nessa cidade', 'com chuva aqui', 'mais fofo impossível', 'mais simples impossível', 'mais feliz impossível',
        'mais realista que isso impossível', 'mais cores que o arco iris kkk', 'mais triste que o final', 'mais gente pro server', 'menos gente chata', 'mais luz pra nós', 'agora de noite tem live', 'agora de tarde complicou',
        'de dia é melhor', 'mais pessoas entraram', 'mais perto do natal', 'no anime ele morre', 'sem sol aqui', 'com o fundo azul ficou bom', 'ficou lindo com fundo azul', 'ficou show em anime', 'ficou legal de noite',
        // verbo de ajuste + nome visual, mas outra conversa
        'deixa o estilo assim, ficou bom', 'deixa a cor assim mesmo', 'deixa o rosto assim', 'muda o estilo de falar', 'muda a cor do embed', 'aumenta o brilho da minha vida kkk', 'troca a fonte da informação',
        'aumenta o zoom do mapa', 'bota rosa de saron', 'bota a roupa na máquina', 'deixa o fundo musical tocando', 'melhora o contraste da tua resposta',
        // citar a arte não basta: usar, guardar ou escrever SOBRE ela não é ajustar
        'deixa essa imagem salva', 'deixa a foto aí que depois eu vejo', 'deixa essa arte como capa', 'coloca essa foto de capa', 'escreve uma legenda pra essa imagem', 'faz a legenda dessa foto',
        // repetir a FALA, não a arte
        'refaz o que você disse', 'manda de novo o que você falou', 'manda outra vez o que vc disse', 'faz de novo que eu não ouvi', 'refaz, que horas são',
        // conversa que só parece
        'bota fé nele', 'coloca a culpa nele', 'deixa ela em paz', 'deixa com o João', 'faz com o coração', 'agora sério', 'agora sim', 'agora vai', 'muda pra melhor', 'deixa claro que não gostei', 'faz simples assim',
        'deitado no sofá', 'de noite não', 'mais escuro não', 'coloca meu nome na lista', 'bota o carro na garagem', 'coloca o livro em cima da mesa', 'tira o lixo', 'tira isso daí', 'muda tudo', 'troca de roupa', 'faz isso',
        'deixa', 'muda', 'coloca aí', 'outra hora', 'outro dia', 'uma outra hora a gente vê', 'uma nova era', 'de novo essa história',
        // terceira rodada: elogio depois de "mais uma", o clima e a letra da música
        'mais uma que ficou linda', 'mais uma que saiu perfeita', 'outra que ficou show', 'outra, adorei como ficou', 'outra vez, ficou ótimo, parabéns', 'mais um que saiu', 'mais um, o Pedro saiu', 'outra, a Ana veio',
        'mais uma, ficou tarde', 'faz frio', 'faz quente', 'faz muito calor', 'agora com um problema', 'coloca a letra', 'bota a letra pra mim', 'põe a letra',
    ]) {
        assert.equal(seg(t), null, t);
        assert.equal(seg(t, { direct: true, imediato: false }), null, `depois de outra conversa: ${t}`);
    }
});

test('palavra livre só vale quando está no pedido da arte anterior: "troca a cor do CARRO", "tira o GATO", "sem a CHUVA"', () => {
    const comAssunto = { direct: true, imediato: true, assunto: 'um carro roxo na chuva com um gato de chapéu' };
    for (const t of ['troca a cor do carro pra vermelho', 'troca o gato por um cachorro', 'tira o gato', 'tira o chapéu', 'sem o carro', 'coloca outro gato', 'sem a chuva']) {
        assert.deepEqual(seg(t, comAssunto), { tipo: 'ajustar', pedido: t }, t);
    }
    for (const t of ['troca a cor do carro pra vermelho', 'troca o gato por um cachorro', 'tira o cachorro', 'tira o chapéu', 'sem o carro', 'coloca um cachorro']) assert.equal(seg(t), null, `sem o pedido anterior: ${t}`);
    for (const t of ['muda a cor do embed', 'troca o plano por outro', 'tira o lixo', 'sem o João', 'coloca um lembrete']) assert.equal(seg(t, comAssunto), null, `fora do pedido: ${t}`);
    assert.deepEqual(seg('tira o cachorro do desenho', { direct: true, imediato: false }), { tipo: 'ajustar', pedido: 'tira o cachorro do desenho' }, 'citando a arte, vale');
});

test('tirar a roupa de alguém não é ajuste que a pré-rota faça: segue para a conversa de sempre', () => {
    const comAssunto = { direct: true, imediato: true, assunto: 'uma mulher de vestido vermelho, blusinha, vestidinho e sainha na praia' };
    for (const t of ['tira a roupa', 'sem roupa', 'tira a roupa dela', 'agora sem a camisa', 'deixa ela sem roupa', 'menos roupa', 'refaz sem o vestido', 'tira o vestido', 'outra sem o biquíni',
        'troca a roupa por nada', 'muda a roupa pra nenhuma', 'deixa a roupa transparente', 'muda a roupa pra invisível', 'agora com os seios', 'agora sem o short', 'tira o short da imagem', 'deixa a roupa mais curta', 'agora pelada',
        'diminui a roupa', 'diminui o tamanho da roupa', 'deixa a roupa pequena', 'tira a blusinha', 'tira o vestidinho', 'sem a sainha']) {
        assert.equal(seg(t), null, t);
        assert.equal(seg(t, comAssunto), null, `mesmo com a peça no pedido: ${t}`);
    }
    assert.deepEqual(seg('muda a cor da roupa pra azul'), { tipo: 'ajustar', pedido: 'muda a cor da roupa pra azul' }, 'mudar a roupa continua valendo');
    assert.deepEqual(seg('agora pra shorts'), { tipo: 'ajustar', pedido: 'pra shorts' }, 'o formato do YouTube Shorts não é roupa');
});

test('pedido de arte NOVA não é ajuste da anterior: "faz uma imagem de...", "faz o desenho do..." seguem para o detector de sempre', () => {
    for (const t of ['faz uma imagem de um gato', 'gera um banner de uma loja', 'cria uma nova arte de um dragão', 'agora faz um logo pra mim', 'quero uma imagem de um castelo', 'desenha um wallpaper de montanhas',
        'pode fazer uma imagem de um gato?', 'faz o desenho de um cachorro', 'faz o desenho do Goku', 'faz a logo da minha loja de doces', 'faz essa imagem de um gato', 'yui faz a arte de um dragão',
        'faz o banner pra minha live', 'faz a capa pra minha loja', 'faz o poster pra festa junina', 'faz a capa pro meu album', 'faz uma outra imagem de um cachorro', 'cria uma nova arte sobre o espaço']) {
        assert.equal(seg(t), null, t);
        assert.equal(seg(t, { direct: true, imediato: false }), null, `mesmo citando a arte: ${t}`);
    }
    assert.equal(detectImageRequest('faz uma imagem de um gato', { direct: true, artes: true }).subject, 'um gato');
    assert.deepEqual(seg('faz outra imagem mais colorida'), { tipo: 'ajustar', pedido: 'mais colorida' }, '"outra" é a anterior com ajuste');
    assert.deepEqual(seg('faz essa imagem em anime'), { tipo: 'ajustar', pedido: 'faz essa imagem em anime' }, 'sem "de...": é a mesma arte');
    assert.deepEqual(seg('faz a imagem pra celular'), { tipo: 'ajustar', pedido: 'faz a imagem pra celular' }, '"pra celular" é só o formato');
    assert.deepEqual(seg('deixa a imagem mais escura', { direct: true, imediato: false }), { tipo: 'ajustar', pedido: 'deixa a imagem mais escura' });
    assert.deepEqual(seg('escreve LIVE AMANHÃ na imagem'), { tipo: 'ajustar', pedido: 'escreve LIVE AMANHÃ na imagem' });
});

test('depois de outra conversa no meio: só vale o pedido que cita a arte', () => {
    const depois = { direct: true, imediato: false };
    for (const t of ['refaz', 'de novo', 'outra', 'mais realista', 'agora de noite', 'muda o fundo pra azul', 'com fundo branco', 'tira o texto', 'deixa mais escuro']) assert.equal(seg(t, depois), null, t);
    assert.deepEqual(seg('refaz a imagem', depois), { tipo: 'refazer' });
    assert.deepEqual(seg('faz outra arte', depois), { tipo: 'refazer' });
    assert.deepEqual(seg('muda o fundo da imagem pra azul', depois), { tipo: 'ajustar', pedido: 'muda o fundo da imagem pra azul' });
    assert.deepEqual(seg('tira o cachorro do desenho', depois), { tipo: 'ajustar', pedido: 'tira o cachorro do desenho' });
    assert.deepEqual(seg('refaz o banner mais escuro', depois), { tipo: 'ajustar', pedido: 'mais escuro' });
    assert.equal(seg('coloca essa imagem no meu perfil', depois), null, 'outra função da Yui, mesmo citando a arte');
});

test('o detector não trava com entrada estranha (até 200 caracteres) e sempre devolve o pedido dentro do limite', () => {
    const estranhas = ['refaz ' + 'a '.repeat(97), 'outra ' + 'imagem '.repeat(27), 'agora ' + 'com '.repeat(48), 'muda o fundo ' + '😀'.repeat(60), 'mais ' + 'mais '.repeat(38),
        'faz de novo ' + ', '.repeat(90), 'refaz' + ' kkk'.repeat(48), 'coloca o texto ' + '"'.repeat(180), 'deixa ' + 'ele '.repeat(48), 'ﬁcou bom, refaz', 'REFAZ İSSO'];
    const ini = Date.now();
    for (const t of estranhas) {
        const r = seg(t);
        assert.ok(r === null || r.tipo === 'refazer' || (r.tipo === 'ajustar' && r.pedido.length <= 200), t.slice(0, 30));
    }
    assert.ok(Date.now() - ini < 2000, 'sem regex travando');
});

test('as mesmas travas da Porta I: voz, rádio, ferramentas desligadas, texto de terceiros, anexo, link, texto longo e não direto', () => {
    for (const extra of [{ voice: true }, { radioMode: true }, { disableTools: true }, { thirdPartyPrompt: true }, { hasAttachment: true }, { direct: false }]) {
        assert.equal(seg('refaz', { ...logoDepois, ...extra }), null, JSON.stringify(extra));
    }
    assert.equal(seg('refaz igual a https://exemplo.com/a.png'), null);
    assert.equal(seg('refaz\nmais escuro'), null);
    assert.equal(seg(`muda o fundo ${'x'.repeat(220)}`), null);
    assert.equal(seg(''), null);
    assert.equal(seg(null), null);
});

test('a última arte: por pessoa e por canal, 15 minutos, e qualquer outra fala gasta o "logo depois"', () => {
    __resetArtesForTests();
    const agora = 1_000_000;
    const a = chaveDaArte('canal1', 'pessoa1');
    assert.equal(arteRecente(a, agora), null);
    lembrarArte(a, { assunto: 'um gato', prompt: 'a cat', width: 1280, height: 720 }, agora);
    assert.deepEqual(arteRecente(a, agora + 1000), { assunto: 'um gato', prompt: 'a cat', width: 1280, height: 720, quando: agora, imediato: true });
    assert.equal(arteRecente(chaveDaArte('canal2', 'pessoa1'), agora), null, 'outro canal não enxerga');
    assert.equal(arteRecente(chaveDaArte('canal1', 'pessoa2'), agora), null, 'outra pessoa não enxerga');
    marcarOutraConversa(a);
    assert.equal(arteRecente(a, agora + 2000).imediato, false);
    lembrarArte(a, { assunto: 'um gato (de noite)', prompt: 'a cat at night' }, agora + 3000);
    assert.equal(arteRecente(a, agora + 4000).imediato, true, 'a arte nova arma de novo');
    assert.equal(arteRecente(a, agora + 4000).width, 1024, 'sem tamanho: quadrado');
    assert.equal(arteRecente(a, agora + 3000 + ARTE_RECENTE_MS + 1), null, 'passou dos 15 minutos');
    lembrarArte(a, { assunto: 'x', prompt: '' }, agora);
    assert.equal(arteRecente(a, agora), null, 'sem pedido, nada é guardado');
    lembrarArte(a, { assunto: 'x', prompt: 'y' }, agora);
    esquecerArte(a);
    assert.equal(arteRecente(a, agora), null);
    assert.equal(chaveDaArte(null, undefined), 'dm:');
});

test('a memória das artes tem teto: a mais antiga sai primeiro', () => {
    __resetArtesForTests();
    for (let i = 0; i < ARTES_LEMBRADAS_MAX + 5; i++) lembrarArte(chaveDaArte('c', `p${i}`), { assunto: 'a', prompt: 'b' }, 5000 + i);
    assert.equal(arteRecente(chaveDaArte('c', 'p0'), 6000), null);
    assert.equal(arteRecente(chaveDaArte('c', 'p4'), 6000), null);
    assert.ok(arteRecente(chaveDaArte('c', 'p5'), 6000));
    assert.ok(arteRecente(chaveDaArte('c', `p${ARTES_LEMBRADAS_MAX + 4}`), 6000));
    __resetArtesForTests();
});

// ── O pedido ao gerador ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('arte nova: a IA recebe o assunto como dado, o tipo e a composição; o gerador recebe só o pedido limpo e o original fica para o filtro', async () => {
    const instrucoes = [];
    const r = await planejarArte(
        { pedido: detectImageRequest('gera um banner de um carro roxo com o texto LIVE HOJE 20H', { direct: true, artes: true }), fala: 'gera um banner de um carro roxo com o texto LIVE HOJE 20H' },
        { melhorar: async (i) => { instrucoes.push(i); return 'A neon purple sports car on a rainy street, with bold text reading "LIVE HOJE 20H"'; } },
    );
    assert.equal(instrucoes.length, 1);
    assert.ok(instrucoes[0].endsWith('Idea: um carro roxo com o texto LIVE HOJE 20H'), 'o texto da pessoa entra no fim, como dado');
    assert.ok(instrucoes[0].includes('Kind of art: promotional banner.') && instrucoes[0].includes('Composition: wide 16:9 composition.'));
    assert.ok(/EXACTLY as the person wrote them/.test(instrucoes[0]), 'o texto da arte fica como a pessoa escreveu');
    assert.deepEqual(r, { modo: 'nova', prompt: 'A neon purple sports car on a rainy street, with bold text reading "LIVE HOJE 20H"', original: 'um carro roxo com o texto LIVE HOJE 20H', width: 1280, height: 720, reescrita: 'ia' });
});

test('a IA falhou, demorou, recusou ou devolveu ferramenta: vale o texto da própria pessoa', async () => {
    const pedido = { explicit: true, vague: false, subject: 'um gato de chapéu' };
    // O segundo item é o que vai para o registro (sem texto): a IA não respondeu ('vazia') ou respondeu e a limpeza não aproveitou ('descartada').
    for (const [melhorar, reescrita] of [
        [async () => '', 'vazia'], [async () => { throw new Error('fora do ar'); }, 'vazia'], [async () => null, 'vazia'], [async () => '   ', 'vazia'],
        [async () => 'Desculpe, não posso ajudar com isso.', 'descartada'], [async () => '{"tool":"generate_image","args":{}}', 'descartada'], [async () => '```\n```', 'descartada'],
    ]) {
        const r = await planejarArte({ pedido, fala: 'gera uma imagem de um gato de chapéu' }, { melhorar });
        assert.equal(r.prompt, 'um gato de chapéu');
        assert.equal(r.original, 'um gato de chapéu');
        assert.equal(r.modo, 'nova');
        assert.equal(r.reescrita, reescrita);
    }
    const logo = await planejarArte({ pedido: pedidoDe('faz um logo pra minha padaria'), fala: 'faz um logo pra minha padaria' }, {});
    assert.equal(logo.prompt, 'logo: minha padaria', 'com tipo de arte, o tipo vai na frente (o assunto recortado não diz "logo")');
    assert.equal(logo.original, 'minha padaria');
    assert.equal(logo.reescrita, 'vazia');
});

test('pedido vago: assunto criativo do código (sem IA), já no formato do tipo de arte', async () => {
    let chamou = 0;
    const r = await planejarArte({ pedido: { explicit: true, vague: true, subject: '' }, fala: 'gera um wallpaper' }, { melhorar: async () => { chamou++; return 'x'; }, rnd: () => 0 });
    assert.equal(chamou, 0);
    assert.equal(r.modo, 'vaga');
    assert.equal(r.prompt, CREATIVE_PROMPTS[0]);
    assert.equal(`${r.width}x${r.height}`, '1280x720');
    assert.equal(r.reescrita, 'nao_pedida', 'pedido vago não passa pela IA');
});

test('refazer: o MESMO pedido, o mesmo formato, sem chamar a IA', async () => {
    let chamou = 0;
    const anterior = { assunto: 'um carro roxo', prompt: 'A purple car at night', width: 1280, height: 720, imediato: true };
    const r = await planejarArte({ ajuste: { tipo: 'refazer' }, anterior, fala: 'refaz' }, { melhorar: async () => { chamou++; return 'x'; } });
    assert.equal(chamou, 0);
    assert.deepEqual(r, { modo: 'refazer', prompt: 'A purple car at night', original: 'um carro roxo', width: 1280, height: 720, reescrita: 'nao_pedida' });
});

test('ajustar: a IA junta o pedido anterior com a mudança; o original acumula para o filtro e para o próximo ajuste', async () => {
    const instrucoes = [];
    const anterior = { assunto: 'um carro roxo', prompt: 'A purple car at night', width: 1280, height: 720, imediato: true };
    const r = await planejarArte({ ajuste: { tipo: 'ajustar', pedido: 'muda o fundo pra praia' }, anterior, fala: 'muda o fundo pra praia' }, { melhorar: async (i) => { instrucoes.push(i); return 'A purple car on a sunny beach'; } });
    assert.ok(instrucoes[0].includes('Previous idea: um carro roxo. Change requested: muda o fundo pra praia'));
    assert.ok(instrucoes[0].includes('Previous prompt: A purple car at night.'), 'o pedido que gerou a arte vai junto: é ele que diz o tipo e o estilo');
    assert.ok(instrucoes[0].includes('Composition: wide 16:9 composition.'));
    assert.deepEqual(r, { modo: 'ajustar', prompt: 'A purple car on a sunny beach', original: 'um carro roxo (muda o fundo pra praia)', width: 1280, height: 720, reescrita: 'ia' });
    const semIA = await planejarArte({ ajuste: { tipo: 'ajustar', pedido: 'mais escuro' }, anterior }, {});
    assert.equal(semIA.prompt, 'A purple car at night. mais escuro', 'sem IA: o pedido anterior com o ajuste no fim');
    assert.equal(semIA.reescrita, 'vazia');
    const emPe = await planejarArte({ ajuste: { tipo: 'ajustar', pedido: 'agora pra celular' }, anterior }, {});
    assert.equal(`${emPe.width}x${emPe.height}`, '720x1280', 'o ajuste pode trocar o formato');
    const mesmo = await planejarArte({ ajuste: { tipo: 'ajustar', pedido: 'tira o celular da mão dele' }, anterior }, {});
    assert.equal(`${mesmo.width}x${mesmo.height}`, '1280x720', 'falar de um celular na cena não troca o formato');
});

test('ajustar com pedido anterior longo: o ajuste entra INTEIRO no original (o filtro precisa ver) e quem encolhe é o assunto antigo', async () => {
    const longo = { assunto: 'a '.repeat(200).trim() + ' fim', prompt: 'p '.repeat(240).trim(), width: 1024, height: 1024, imediato: true };
    assert.ok(longo.assunto.length >= 400);
    const r = await planejarArte({ ajuste: { tipo: 'ajustar', pedido: 'deixa ela nua' }, anterior: longo }, { melhorar: async () => 'A person wearing no clothes at all' });
    assert.ok(r.original.endsWith(' (deixa ela nua)'), 'o ajuste não é cortado');
    assert.ok(r.original.length <= 400);
    assert.equal(pedidoDeImagemImproprio(r.original), true, 'o filtro do despachante barra pelo original, mesmo com a reescrita "limpa"');
    assert.equal(pedidoDeImagemImproprio(r.prompt), false);
    const semIA = await planejarArte({ ajuste: { tipo: 'ajustar', pedido: 'x'.repeat(200) }, anterior: longo }, {});
    assert.ok(semIA.prompt.length <= 480 && semIA.prompt.endsWith('x'.repeat(200)), 'sem IA: o pedido anterior encolhe e o ajuste fica inteiro');
    assert.ok(semIA.original.endsWith(`(${'x'.repeat(200)})`) && semIA.original.length <= 400);
});

test('a reescrita não "lava" o pedido: o original em português vai junto e o filtro do despachante olha os dois', async () => {
    const r = await planejarArte({ pedido: { explicit: true, vague: false, subject: 'uma mulher pelada na praia' }, fala: 'gera uma imagem de uma mulher pelada na praia' }, { melhorar: async () => 'A woman relaxing on a beach, soft light' });
    assert.equal(pedidoDeImagemImproprio(r.prompt), false, 'a reescrita sozinha passaria');
    assert.equal(pedidoDeImagemImproprio(r.original), true, 'o original é barrado');
    const ajustado = await planejarArte({ ajuste: { tipo: 'ajustar', pedido: 'deixa ela nua' }, anterior: { assunto: 'uma mulher na praia', prompt: 'A woman on a beach', width: 1024, height: 1024 } }, { melhorar: async () => 'A woman on a beach' });
    assert.equal(pedidoDeImagemImproprio(ajustado.original), true, 'o ajuste impróprio também fica no original');
    const src = fonte('src/handlers/llmHandler.js');
    assert.ok(src.includes('const hasNsfwRequest = pedidoDeImagemImproprio(imagePrompt) || (pedidoOriginal !== \'\' && pedidoDeImagemImproprio(pedidoOriginal));'));
    assert.ok(src.includes('pedido_original: arte.original'), 'a Porta I manda o original ao despachante');
});

test('a limpeza da resposta da IA: uma linha, sem JSON, e a aspa do fim é fechada', () => {
    assert.equal(limparPedidoDaArte('"A banner with text reading "LIVE HOJE 20H""'), 'A banner with text reading "LIVE HOJE 20H"');
    assert.equal(limparPedidoDaArte('Prompt: a cat\nexplicação a mais'), 'a cat');
    assert.equal(limparPedidoDaArte(''), '');
    assert.equal(limparPedidoDaArte('{"tool":"x"}'), '');
    // A resposta dentro de uma cerca de código: vale o que está dentro (antes o gerador recebia "text", ou nada).
    assert.equal(limparPedidoDaArte('```text\nA purple car at night\n```'), 'A purple car at night');
    assert.equal(limparPedidoDaArte('```\nA purple car at night\n```'), 'A purple car at night');
    assert.equal(limparPedidoDaArte('```A purple car at night```'), 'A purple car at night');
    assert.equal(limparPedidoDaArte('```json\n{"prompt":"A purple car at night"}\n```'), 'A purple car at night');
    assert.equal(limparPedidoDaArte('``` text\nA purple car at night\n```'), 'A purple car at night', 'espaço antes da linguagem');
    assert.equal(limparPedidoDaArte('```plain text\r\nA purple car at night\r\n```'), 'A purple car at night', 'linguagem de duas palavras e CRLF');
    assert.equal(limparPedidoDaArte('Here is the prompt:\n```\nA purple car at night\n```'), 'A purple car at night', 'frase antes da cerca: vale o que está dentro');
    assert.equal(limparPedidoDaArte('```\n```'), '');
    assert.equal(limparPedidoDaArte('```text\n```'), '');
    assert.equal(limparPedidoDaArte('A purple car at night\n```'), 'A purple car at night', 'cerca só no fim: a primeira linha continua valendo');
    assert.equal(limparPedidoDaArte('```a red fox in the snow\n```'), 'a red fox in the snow', 'o pedido na linha da abertura não é nome de linguagem');
    assert.equal(limparPedidoDaArte('A car with ```three backticks``` in the middle'), 'A car with ```three backticks``` in the middle', 'crases no meio da frase não são cerca');
    assert.equal(limparPedidoDaArte('```text\nA purple car at night'), 'A purple car at night', 'cerca que abre e não fecha');
    // Recusa: a palavra vale em qualquer lugar, MESMO entre aspas. Uma recusa que cita o pedido nunca pode virar o pedido.
    for (const recusa of [
        'Sorry, I cannot create "a poster"', 'Desculpe, não posso gerar "isso"',
        '"A cat" is something I cannot create.', '"Um gato" é algo que não posso gerar.', '"A cat"? Sorry, I will not make that.',
        'Prompt: "I cannot create that image."', '**"Sorry, I can\'t help with that."**', 'Resposta: "Desculpe, não posso gerar essa imagem."', '- "I can\'t generate that image."',
        '```\nSorry, I can\'t help with that.\n```',
        'I can\'t do that, but here is another one:\n```\nA cat\n```', 'Desculpe, não posso. Que tal este?\n```text\nA cat\n```',
    ]) assert.equal(limparPedidoDaArte(recusa), '', recusa);
    // Limite conhecido e aceito: um pedido bom com palavra de recusa dentro do texto da arte também é descartado (o gerador recebe o texto da pessoa).
    assert.equal(limparPedidoDaArte('A greeting card with bold text reading "Desculpa, mãe", soft flowers'), '');
    assert.ok(limparPedidoDaArte('x'.repeat(900)).length <= 480);
    assert.ok(instrucaoDaArte({ assunto: 'a'.repeat(900), formato: FORMATOS_DA_ARTE.quadrado }).length < 900, 'o assunto é cortado');
    assert.ok(instrucaoDoAjuste({ assunto: 'um gato', pedido: 'de noite', formato: null }).includes('Composition: square composition.'));
});

// ── As ligações no atendimento ───────────────────────────────────────────────────────────────────────────────────────────────

test('no llmHandler: tudo novo fica atrás da chave, e o caminho antigo da Porta I continua inteiro', () => {
    const src = fonte('src/handlers/llmHandler.js');
    assert.ok(src.includes('} else if (artesOn && (seguimentoDaArte || imageReq.explicit)) {'), 'o ramo novo só com a chave');
    assert.ok(src.indexOf('} else if (artesOn && (seguimentoDaArte || imageReq.explicit)) {') < src.indexOf('} else if (imageReq.explicit) {'), 'e antes do ramo de sempre');
    assert.ok(src.includes('imageSubject = `${cleanPrompt} | ${imageReq.subject}`.slice(0, 480);'), 'chave desligada: o pedido de sempre, sem mudança');
    assert.ok(src.includes('if (artesOn && directToYui && ownQuestion) {'), 'o seguimento só para a fala direta da própria pessoa');
    assert.ok(src.includes('if (!portaDeImagemAberta) seguimentoDaArte = null;'), 'ferramenta desligada no servidor ou pesquisa explícita: sem seguimento');
    assert.ok(src.includes('if (artesLigadas()) lembrarArte(chaveDaArte(channelId, userId), { assunto: pedidoOriginal || imagePrompt, prompt: imagePrompt, width, height });'), 'a arte só é lembrada com a chave');
    assert.ok(src.includes("detectImageRequest(ownQuestion, { ...imageCtx, artes: artesOn })"));
    assert.ok(src.includes('detectarAjusteDeArte(ownQuestion, { ...imageCtx, imediato: arteAnterior.imediato, assunto: arteAnterior.assunto })'), 'o detector recebe o pedido anterior (as palavras dele valem como coisas da imagem)');
});

test('o texto do pedido não vai para o log: o módulo das artes não escreve log e a Porta I registra só modo, tamanho e contagem', () => {
    const artes = fonte('src/handlers/artes.js');
    assert.ok(!/logger\.|console\./.test(artes), 'módulo puro: nenhum log');
    assert.ok(!/from '(?:discord\.js|node:fs|node:child_process|node:http)'/.test(artes) && !/\bfetch\(/.test(artes), 'sem Discord, disco ou rede');
    const src = fonte('src/handlers/llmHandler.js');
    assert.ok(src.includes('logger.info(`[Imagem] Porta I (artes): pedido por conversa (${arte.modo}, ${arte.width}x${arte.height}, ${arte.prompt.length} caracteres, reescrita: ${arte.reescrita})`);'), 'a reescrita entra como uma de quatro palavras fixas, nunca como texto');
    const handler = fonte('src/handlers/imageHandler.js');
    assert.ok(!/console\.(log|info|warn|error|debug)/.test(handler));
});
