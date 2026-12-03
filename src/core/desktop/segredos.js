// Yui Desktop: SEGREDOS OCULTOS antes de ir para a IA (decisão do dono, 30/11/2026).
// Os modelos são de provedores gratuitos (FreeLLMAPI, OmniRoute), que podem guardar o que recebem. Tudo que VEM DE FERRAMENTA (arquivo lido, saída de comando, página,
// resposta de MCP, resultado das yui_*) passa por aqui antes de entrar nas mensagens do modelo e antes de ficar na conversa guardada. As falas do dono (role 'user') NÃO passam.
// O valor do segredo vira `[segredo oculto: <tipo>]`; só a CONTAGEM e o TIPO são registrados, nunca o valor. Função pura, sem rede e sem disco.

const NA_FRENTE = '(?<![A-Za-z0-9_-])'; // evita achar "AIza..." no meio de um base64 grande (imagem) ou de um hash
const NOME_COM_SEGREDO = 'SECRET|TOKEN|PASSWORD|PASSWD|PWD|API_?KEY|PRIVATE|CLIENT_SECRET|SENHA|CHAVE|ACCESS_KEY';

/** Padrões de formato conhecido: [tipo, regex]. A ordem importa (sk-ant- antes de sk-). Cada um troca o MATCH inteiro. */
const PADROES = [
  ['chave-privada', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g],
  ['chave-privada', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*$/g], // sem o END (resultado cortado no limite): esconde até o fim
  ['aws', new RegExp(`${NA_FRENTE}(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])`, 'g')],
  ['github', new RegExp(`${NA_FRENTE}(?:github_pat_[A-Za-z0-9_]{22,}|gh[pousr]_[A-Za-z0-9]{30,})`, 'g')],
  ['anthropic', new RegExp(`${NA_FRENTE}sk-ant-[A-Za-z0-9_-]{20,}`, 'g')],
  ['openai', new RegExp(`${NA_FRENTE}sk-(?:proj-)?[A-Za-z0-9_-]{20,}`, 'g')],
  ['google', new RegExp(`${NA_FRENTE}AIza[0-9A-Za-z_-]{35}`, 'g')],
  ['groq', new RegExp(`${NA_FRENTE}gsk_[A-Za-z0-9]{20,}`, 'g')],
  ['huggingface', new RegExp(`${NA_FRENTE}hf_[A-Za-z0-9]{30,}`, 'g')],
  ['slack', new RegExp(`${NA_FRENTE}xox[abprs]-[A-Za-z0-9-]{10,}`, 'g')],
  ['stripe', new RegExp(`${NA_FRENTE}[sr]k_live_[A-Za-z0-9]{16,}`, 'g')],
  ['yui', new RegExp(`${NA_FRENTE}ydk_[ar]_[A-Za-z0-9_-]{20,}`, 'g')],
  ['jwt', new RegExp(`${NA_FRENTE}eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+`, 'g')],
  ['discord', new RegExp(`${NA_FRENTE}[MNO][A-Za-z0-9_-]{23,25}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}(?![A-Za-z0-9_-])`, 'g')],
  ['bearer', /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{24,}/gi],
];

/** `esquema://usuario:SENHA@host`: só a senha sai. */
const SENHA_EM_URL = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/[^\s:/@"'<>`]+:)([^\s@/"'<>`]+)(@)/gi;

/**
 * Linha de .env/config: `NOME=valor` ou `"nome": "valor"` com NOME contendo SECRET, TOKEN, PASSWORD etc. Só o valor sai; o nome fica.
 * O nome é limitado (40 + palavra + 40) e começa só no início de uma palavra: sem retrocesso quadrático em texto grande.
 */
const LINHA_DE_CONFIG = new RegExp(
  String.raw`(?<![A-Za-z0-9_.-])(["']?)([A-Za-z0-9_.-]{0,40}(?:${NOME_COM_SEGREDO})[A-Za-z0-9_.-]{0,40})\1([ \t]*[:=][ \t]*)(?!\[segredo oculto)(?:"([^"\r\n]{4,300})"|'([^'\r\n]{4,300})'|([^\s"'#,;)}\]]{6,300}))`,
  'gi',
);

const PLACEHOLDER = (tipo) => `[segredo oculto: ${tipo}]`;
const JA_OCULTO = /^\[segredo oculto/i;
// valores que são referência, não segredo: variável, expressão de código, marcador de exemplo, booleano/número
const SO_REFERENCIA = /^(?:\$|%|\{\{|<|\*{3,}|x{4,}$|\.{3}|process\.|env\.|os\.environ|import\.meta|your[-_ ]|change[-_ ]?me|exemplo|example|placeholder|todo|null$|none$|undefined$|true$|false$|string$|number$)/i;

// caminho, não segredo: chave do registro do Windows, disco, rede (UNC), relativo ou pasta pessoal. "CHAVE" na lista de nomes pegava `$ChaveGpu = 'HKCU:\...'`
// e a Yui copiou o marcador para dentro de um script (03/12/2026, Braga Boost).
const CAMINHO = /^(?:HK(?:CU|LM|CR|U|CC)(?::|\\)|HKEY_[A-Z_]+(?:\\|$)|Registry::|[A-Za-z]:[\\/]|\\\\[\w.$-]+\\|\.{1,2}[\\/]|~[\\/])/i;

function valorDeConfigEhSegredo(valor, entreAspas) {
  const v = valor.trim();
  if (!v || JA_OCULTO.test(v) || SO_REFERENCIA.test(v) || CAMINHO.test(v)) return false;
  if (/^[\d.,:-]+$/.test(v)) return false; // número (max_tokens: 8192, versão)
  if (!entreAspas) {
    if (/^[A-Za-z_$][\w$.]*(?:\(|\[)/.test(v)) return false; // chamada ou índice de código: getToken(), cfg["x"]
    if (/^[A-Za-z_$][A-Za-z_$.]*$/.test(v)) return false; // identificador de código sem dígito (apiKey: string, token: tokenAtual)
  }
  return true;
}

/**
 * Troca os segredos do texto por `[segredo oculto: <tipo>]`.
 * @param {unknown} texto
 * @returns {{ texto: string, ocultos: Array<{ tipo: string, quantidade: number }> }}  `ocultos` vazio = nada mudou (o mesmo texto volta)
 */
export function ocultarSegredos(texto) {
  if (typeof texto !== 'string' || texto.length < 8) return { texto, ocultos: [] };
  const contagem = new Map();
  const contar = (tipo) => contagem.set(tipo, (contagem.get(tipo) ?? 0) + 1);
  let t = texto;
  for (const [tipo, re] of PADROES) {
    t = t.replace(re, (m, g1) => {
      if (JA_OCULTO.test(m)) return m;
      contar(tipo);
      return tipo === 'bearer' ? `${g1}${PLACEHOLDER(tipo)}` : PLACEHOLDER(tipo);
    });
  }
  t = t.replace(SENHA_EM_URL, (m, ini, senha, arroba) => {
    if (JA_OCULTO.test(senha) || /^[[$<{%*]/.test(senha)) return m;
    contar('senha-em-url');
    return `${ini}${PLACEHOLDER('senha-em-url')}${arroba}`;
  });
  t = t.replace(LINHA_DE_CONFIG, (m, aspaNome, nome, sep, duplas, simples, solto) => {
    const valor = duplas ?? simples ?? solto;
    if (!valorDeConfigEhSegredo(valor, solto === undefined)) return m;
    contar('configuracao');
    const q = duplas !== undefined ? '"' : simples !== undefined ? "'" : '';
    return `${aspaNome}${nome}${aspaNome}${sep}${q}${PLACEHOLDER('configuracao')}${q}`;
  });
  return { texto: contagem.size ? t : texto, ocultos: [...contagem].map(([tipo, quantidade]) => ({ tipo, quantidade })) };
}

/** Junta listas de `ocultos` (soma por tipo). */
export function somarOcultos(...listas) {
  const m = new Map();
  for (const l of listas) for (const o of l ?? []) m.set(o.tipo, (m.get(o.tipo) ?? 0) + o.quantidade);
  return [...m].map(([tipo, quantidade]) => ({ tipo, quantidade }));
}

/** Total de segredos de uma lista de `ocultos`. */
export const totalDeOcultos = (ocultos) => (ocultos ?? []).reduce((n, o) => n + o.quantidade, 0);

/** "aws=1, github=2" (só tipo e contagem, para o log). */
export const resumoDeOcultos = (ocultos) => (ocultos ?? []).map((o) => `${o.tipo}=${o.quantidade}`).join(', ');

/** A regra do prompt do agente sobre o marcador. */
export const REGRA_DO_SEGREDO_OCULTO = '- "[segredo oculto: tipo]" num resultado de ferramenta significa que o valor EXISTE no arquivo, no comando ou na página e foi escondido de você de propósito. Use a variável de ambiente ou o arquivo pelo nome (process.env.X, --env-file, ler a chave no próprio programa), e nunca tente adivinhar nem peça o valor ao dono. Nunca escreva o marcador num arquivo, comando ou parâmetro: se precisar do valor num arquivo novo, faça o programa ler de onde ele já está (a mesma variável, a mesma configuração) ou deixe o trecho como está no original.';
