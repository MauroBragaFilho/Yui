// Plugin do Expo (roda no `expo prebuild`): o app da Yui é sempre escuro, mesmo com o Android no modo claro.
// Sem isto o tema gerado é "DayNight": no modo claro os avisos ("Apagar esta conversa?") saem brancos e a barra de botões do Android também.
//  - tema pai sempre escuro: avisos, seleção de texto e abertura do app ficam escuros;
//  - sem o contraste forçado da barra de botões: ela fica transparente e mostra a cor do próprio app, com os botões claros.
// O expo-system-ui não resolve a barra: ele só age depois que o React Native já a pintou.
// Limite conhecido: no Android 8 e 9 o React Native pinta a barra por código, e no modo claro ela continua clara.
const { withAndroidStyles } = require('expo/config-plugins');

const TEMA = 'AppTheme';
const PAI_ESCURO = 'Theme.AppCompat.NoActionBar';
const ITENS = [
  { nome: 'android:enforceNavigationBarContrast', valor: 'false', api: '29' },
  { nome: 'android:windowLightNavigationBar', valor: 'false', api: '27' },
];

/** Muda o styles.xml já lido (objeto do xml2js). Falha alto se o modelo do Expo mudar o nome do tema. */
function aplicarTemaEscuro(xml) {
  const tema = (xml?.resources?.style ?? []).find((s) => s.$?.name === TEMA);
  if (!tema) throw new Error(`tema-escuro-android: não achei o tema "${TEMA}" no styles.xml`);
  tema.$.parent = PAI_ESCURO;
  xml.resources.$ = { 'xmlns:tools': 'http://schemas.android.com/tools', ...xml.resources.$ };
  const nomes = ITENS.map((i) => i.nome);
  tema.item = [
    ...(tema.item ?? []).filter((i) => !nomes.includes(i.$?.name)),
    ...ITENS.map((i) => ({ $: { name: i.nome, 'tools:targetApi': i.api }, _: i.valor })),
  ];
  return xml;
}

module.exports = (config) => withAndroidStyles(config, (c) => { c.modResults = aplicarTemaEscuro(c.modResults); return c; });
module.exports.aplicarTemaEscuro = aplicarTemaEscuro;
