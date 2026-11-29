// Painel v2, etapa 2 (base visual): bordas legíveis (3:1), uma escala de fonte, componentes únicos (diálogo de confirmação, campo,
// aviso, chip), rótulos acessíveis e recarga sem a lista piscar. Execução: npm test (dentro de apps/yui-app).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { abrirDialogo, fecharDialogo, haOuvinte, registrarOuvinte, tomDoVerbo } from '../src/confirmDialogLogic.ts';

const raiz = path.resolve(import.meta.dirname, '..');
const ler = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8').replace(/\r\n/g, '\n');
const arquivos = (dir) => fs.readdirSync(path.join(raiz, dir), { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join(dir, f).replace(/\\/g, '/'));
const fontes = ['App.tsx', ...arquivos('src')];

// ─── contraste ───
const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const bloco = (css, seletor) => css.slice(css.indexOf(seletor), css.indexOf('}', css.indexOf(seletor)));
const variaveis = (b) => Object.fromEntries([...b.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));

test('borda de controles (--line-strong) tem contraste de 3:1 com o fundo, o cartão e o campo, nos dois temas', () => {
  const css = ler('src/web.ts');
  for (const [nome, seletor] of [['escuro', ':root, [data-theme="dark"]'], ['claro', '[data-theme="light"] {']]) {
    const v = variaveis(bloco(css, seletor));
    for (const sobre of ['bg', 'card', 'input-bg']) {
      assert.ok(contraste(v['line-strong'], v[sobre]) >= 3, `${nome}: line-strong sobre ${sobre} = ${contraste(v['line-strong'], v[sobre]).toFixed(2)}`);
    }
    // A divisória discreta continua discreta (não é borda de controle).
    assert.ok(contraste(v.line, v.card) < 3, `${nome}: --line segue só para divisórias`);
    assert.ok(contraste(v['disabled-fg'], v['disabled-bg']) >= 4.5, `${nome}: texto desabilitado legível`);
  }
});

test('o tema tem os tokens novos e o botão/chip/campo usam a borda forte', () => {
  const tema = ler('src/theme.ts');
  for (const t of ['borderStrong', 'dangerFg', 'disabledBg', 'disabledFg']) assert.match(tema, new RegExp(`${t}:`));
  const ui = ler('src/components/ui.tsx');
  assert.match(ui, /variant === 'ghost' && \{[^}]*borderColor: colors\.borderStrong/);
  assert.match(ui, /chip: \{[^}]*borderColor: colors\.borderStrong/);
  assert.match(ler('src/components/Shell.tsx'), /color=\{ativo \? colors\.accentText : colors\.muted\}/, 'ícone ativo da barra de baixo legível (accentText)');
  assert.doesNotMatch(ui, /'#ffffff'/, 'sem branco fixo no componente');
});

// ─── tipografia ───
test('uma escala de fonte: nenhum tamanho literal fora de FONT_SIZES em todo o app', () => {
  // theme.ts importa react-native, então o teste lê o texto em vez de importar.
  const tema = ler('src/theme.ts');
  const FONT_SIZES = JSON.parse(/FONT_SIZES = (\[[^\]]*\])/.exec(tema)[1]);
  assert.deepEqual(FONT_SIZES, [12, 13, 14, 16, 22, 40]);
  for (const k of ['screen', 'section', 'body', 'label', 'caption', 'hint', 'input']) {
    const tam = Number(new RegExp(String.raw`  ${k}: \{ fontSize: (\d+)`).exec(tema)?.[1]);
    assert.ok(FONT_SIZES.includes(tam), k);
  }
  const fora = [];
  for (const f of fontes) for (const m of ler(f).matchAll(/fontSize: ?(\d+)\b/g)) if (!FONT_SIZES.includes(Number(m[1]))) fora.push(`${f}: ${m[0]}`);
  assert.deepEqual(fora, []);
});

test('ui.tsx liga a escala type.* (sem fontSize literal nos estilos dos componentes)', () => {
  const ui = ler('src/components/ui.tsx');
  assert.match(ui, /import \{ colors, fonts, radius, spacing, type \} from '..\/theme.ts'/);
  const literais = [...ui.matchAll(/fontSize: ?(\d+)/g)];
  assert.deepEqual(literais.map((m) => m[0]), [], 'só tamanhos calculados (ícones), nenhum número solto');
  for (const k of ['type.screen', 'type.section', 'type.body', 'type.label', 'type.caption', 'type.hint', 'type.input']) assert.ok(ui.includes(k), k);
});

// ─── componentes únicos ───
test('ConfirmDialog, Feedback, TextField e Chip (com disabled) existem em ui.tsx', () => {
  const ui = ler('src/components/ui.tsx');
  for (const n of ['export function ConfirmDialog', 'export const Feedback', 'export function TextField', 'export function Chip']) assert.ok(ui.includes(n), n);
  assert.match(ui, /<Button testID="confirm-cancelar" label="Cancelar"/);
  assert.match(ui, /variant=\{tom === 'perigo' \? 'danger' : 'primary'\}/, 'o tom pinta o botão do verbo');
  assert.match(ui, /label=\{sim\}/, 'o botão de confirmar mostra o verbo');
  assert.match(ui, /disabled=\{off\}/, 'Chip desabilitável');
  assert.match(ui, /accessibilityRole="alert"[\s\S]{0,80}\{erro\}/, 'erro do campo fica embaixo, como alerta');
});

test('confirmAction usa o diálogo do tema (sem window.confirm quando o host está montado) e o App monta o host', () => {
  const c = ler('src/components/confirm.ts');
  assert.match(c, /abrirDialogo\(\{ titulo: title, mensagem: message, sim: yesLabel, tom, aoConfirmar: onYes \}\)/);
  assert.ok(c.indexOf('abrirDialogo') < c.indexOf('window.confirm'), 'window.confirm só como plano B');
  assert.match(c, /export function confirmAction\(title: string, message: string, onYes: \(\) => void, yesLabel = 'Confirmar', tom\?: TomDoDialogo\)/, 'assinatura compatível');
  const app = ler('App.tsx');
  assert.match(app, /import \{ ConfirmHost \} from '\.\/src\/components\/ConfirmHost\.tsx'/);
  assert.match(app, /<ConfirmHost \/>/);
  assert.match(ler('src/components/ConfirmHost.tsx'), /registrarOuvinte\(setPedido\)/);
});

test('diálogo: tom vem do verbo; abre só com host; confirmar entrega o pedido; fechar limpa', () => {
  for (const v of ['Apagar', 'Bloquear', 'Banir', 'Recusar', 'Reiniciar', 'Parar a música', 'Tirar da call', 'Excluir provedor', 'Remover bloqueio', 'Sair da live', 'Cancelar monitor', 'Revogar']) assert.equal(tomDoVerbo(v), 'perigo', v);
  for (const v of ['Confirmar', 'Aprovar', 'Aceitar', 'Ligar', 'Republicar', 'Salvar', '']) assert.equal(tomDoVerbo(v), 'normal', v);
  assert.equal(haOuvinte(), false);
  assert.equal(abrirDialogo({ titulo: 't', mensagem: 'm', sim: 'Apagar', aoConfirmar: () => {} }), false, 'sem host: plano B');
  const vistos = [];
  const sair = registrarOuvinte((p) => vistos.push(p));
  assert.equal(abrirDialogo({ titulo: 'Apagar?', mensagem: 'Não dá para desfazer.', sim: 'Apagar', aoConfirmar: () => {} }), true);
  assert.equal(vistos[0].tom, 'perigo');
  assert.equal(abrirDialogo({ titulo: 'x', mensagem: 'y', sim: 'Aprovar', tom: 'perigo', aoConfirmar: () => {} }), true);
  assert.equal(vistos[1].tom, 'perigo', 'o chamador pode forçar o tom');
  fecharDialogo();
  assert.equal(vistos.at(-1), null);
  sair();
  assert.equal(haOuvinte(), false);
});

// ─── rótulos acessíveis ───
test('nenhum <TextInput> solto nas telas: todos passam pelo TextField, e todo campo tem nome acessível', () => {
  const soltos = fontes.filter((f) => f !== 'src/components/ui.tsx' && /<TextInput\b/.test(ler(f)));
  assert.deepEqual(soltos, []);
  const semNome = [];
  for (const f of fontes) for (const m of ler(f).matchAll(/<TextField\b([\s\S]*?)\/>/g)) if (!/accessibilityLabel=|label=|placeholder=/.test(m[1])) semNome.push(f);
  assert.deepEqual(semNome, []);
  const ui = ler('src/components/ui.tsx');
  assert.match(ui, /rest\.accessibilityLabel \?\? label \?\? rest\.placeholder/);
});

test('o painel não esconde a lista numa recarga: Admin (useLoad), Arquivos e Memória', () => {
  const admin = ler('src/screens/AdminScreen.tsx');
  assert.match(admin, /loading: carregando && data === null, refreshing: carregando && data !== null/);
  assert.match(admin, /loading=\{refreshing\}/);
  const arq = ler('src/screens/FilesScreen.tsx');
  assert.match(arq, /async function refresh\(\) \{\s+setSilencioso\(true\);/);
  assert.match(arq, /\(!loading \|\| silencioso\)/);
  assert.match(ler('src/screens/MemoryScreen.tsx'), /loading && items\.length === 0 \? null/);
});

test('barra de baixo respeita a área segura e a página liga viewport-fit=cover', () => {
  assert.match(ler('src/components/Shell.tsx'), /env\(safe-area-inset-bottom\)/);
  assert.match(ler('src/web.ts'), /viewport-fit=cover/);
});
