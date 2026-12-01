// Laboratório da Yui: a DECISÃO de excluir um arquivo da cópia por segredo (parecer da Liz, 01/12/2026). Função pura: sem rede, sem disco.
// NÃO substitui o `ocultarSegredos` (src/core/desktop/segredos.js), que continua escondendo TUDO no que vai para o modelo (lá esconder demais não faz mal).
// Aqui o custo de um falso positivo é um arquivo a menos na cópia, então a regra é mais fina:
//  1. FORMATOS CONHECIDOS (chave privada, AWS, GitHub, Anthropic, OpenAI, Google, Groq, HuggingFace, Slack, Stripe, Yui, JWT, Discord, Bearer, senha em URL) excluem em QUALQUER arquivo
//     (são todos os tipos do `ocultarSegredos` menos `configuracao`);
//  2. a heurística genérica `configuracao` (NOME_SECRETO = valor) só vale em ARQUIVO DE CONFIGURAÇÃO (.json .yaml .yml .toml .ini .conf .cfg .properties .xml);
//  3. em CÓDIGO e DOCUMENTAÇÃO (todo o resto) a detecção complementar `credencial-generica` pega a atribuição de um nome ESTRITO de credencial a um literal de string suspeito
//     (`const senha = "minha-senha-real"`). Em dúvida o arquivo fica fora e aparece no relatório (nome da variável e tamanho do valor, nunca o valor).
// Falso positivo aceito e documentado: nome de cabeçalho como `'x-yui-token': 'nome-do-cabecalho'` (nome estrito + literal de 8+ caracteres) tira o arquivo da cópia; vai para o relatório para revisão.
import { ocultarSegredos } from '../desktop/segredos.js';

export const TIPO_GENERICO = 'credencial-generica';
const EXTENSOES_DE_CONFIGURACAO = new Set(['.json', '.yaml', '.yml', '.toml', '.ini', '.conf', '.cfg', '.properties', '.xml']);
const ENTROPIA_ALTA = 3.5;
const TAMANHO_ALTA_ENTROPIA = 16;
const TAMANHO_MINIMO = 8;
const MAX_ACHADOS_GENERICOS = 20;

const extensaoDe = (rel) => {
  const nome = String(rel ?? '').replace(/\\/g, '/').split('/').pop().toLowerCase();
  const i = nome.lastIndexOf('.');
  return i > 0 ? nome.slice(i) : '';
};
/** O arquivo é de configuração (a heurística `configuracao` vale)? `.env*` já sai pela regra de nome. */
export const ehArquivoDeConfiguracao = (rel) => {
  const nome = String(rel ?? '').replace(/\\/g, '/').split('/').pop().toLowerCase();
  return nome.startsWith('.env') || EXTENSOES_DE_CONFIGURACAO.has(extensaoDe(rel));
};

/** Entropia de Shannon em bits por caractere. */
export function entropia(s) {
  if (!s) return 0;
  const n = new Map();
  for (const c of s) n.set(c, (n.get(c) ?? 0) + 1);
  let h = 0;
  for (const v of n.values()) { const p = v / s.length; h -= p * Math.log2(p); }
  return h;
}

// ───────────────────────── nome da variável ─────────────────────────
/** Quebra `apiToken`, `API_KEY`, `x-yui-token`, `a.b.senha` em palavras minúsculas. */
function palavrasDoNome(nome) {
  return nome
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}
const PALAVRAS_ESTRITAS = new Set(['senha', 'password', 'passwd', 'pwd', 'secret', 'token', 'apikey', 'credential', 'bearer']);
const PARES_ESTRITOS = new Set(['api key', 'access key', 'client secret', 'private key', 'secret key', 'auth token']);
const SUFIXOS_COLADOS = /(?:senha|password|passwd|secret|token|apikey|accesskey|privatekey)$/; // `authtoken`, `mypassword` (palavra única em minúsculas)
// nomes FRACOS: sozinhos não excluem, mas um literal de ALTA entropia (letras e dígitos misturados, 16+ caracteres) atribuído a eles conta. `chave`, `private` e `tokens` NÃO estão aqui de propósito (código em português).
const PALAVRAS_FRACAS = new Set(['key', 'auth', 'authorization', 'pass', 'passphrase', 'cred', 'creds']);
// o nome fala SOBRE a credencial, não é a credencial (`apiKeyEnv`, `TOKEN_RE`, `modoToken`, `DEFAULT_TOKEN_NOTE`, `tokenPath`): fora
const PALAVRAS_DE_METADADO = new Set(['env', 'var', 'vars', 'name', 'nome', 'header', 'cabecalho', 'note', 'nota', 'mode', 'modo', 'type', 'tipo', 'path', 'caminho', 'file', 'arquivo', 'url', 'label', 'rotulo', 'field', 'campo', 'prefix', 'prefixo', 'length', 'tamanho', 'ttl', 'regex', 're', 'hint', 'dica', 'message', 'msg', 'status', 'event', 'evento']);

/** @returns {'estrito'|'fraco'|null} */
export function classificarNome(nome) {
  const p = palavrasDoNome(nome);
  if (!p.length || p.some((w) => PALAVRAS_DE_METADADO.has(w))) return null;
  if (p.some((w) => PALAVRAS_ESTRITAS.has(w))) return 'estrito';
  for (let i = 0; i < p.length - 1; i += 1) if (PARES_ESTRITOS.has(`${p[i]} ${p[i + 1]}`)) return 'estrito';
  if (p.length === 1 && SUFIXOS_COLADOS.test(p[0]) && !p[0].endsWith('tokens')) return 'estrito';
  if (p.some((w) => PALAVRAS_FRACAS.has(w))) return 'fraco';
  return null;
}

// ───────────────────────── valor ─────────────────────────
// referência ou marcador de exemplo (a mesma ideia do SO_REFERENCIA do ocultarSegredos, mais larga: aqui vale em qualquer posição do valor)
const REFERENCIA_NO_VALOR = /\$\{|\{\{|%\{|^<.*>$|<[A-Za-z_-]+>|process\.env|import\.meta|os\.environ|your[-_ ]|change[-_ ]?me|exemplo|example|placeholder|x{4,}|\*{3,}|\.{3}|^todo|^null$|^none$|^undefined$|^true$|^false$/i;
const COMECA_COMO_REFERENCIA = /^[$%@]/; // $env:X, $TOKEN, %TOKEN%, @params
const CAMINHO_OU_URL = /^(?:\.{0,2}[\\/]|~[\\/]|[A-Za-z]:[\\/]|[A-Za-z][A-Za-z0-9+.-]*:\/\/)/;
const NOME_DE_VARIAVEL_DE_AMBIENTE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const SO_NUMERO = /^[\d.,:_-]+$/;

/** O literal (já sem aspas) parece um segredo? Considera comprimento, tipo de valor e entropia. */
export function valorSuspeito(valor, forca) {
  const v = String(valor);
  if (v.length < TAMANHO_MINIMO || /\s/.test(v)) return false;
  if (REFERENCIA_NO_VALOR.test(v) || COMECA_COMO_REFERENCIA.test(v)) return false;
  if (SO_NUMERO.test(v)) return false;
  if (CAMINHO_OU_URL.test(v)) return false; // caminho ou URL (a senha DENTRO de URL é o tipo `senha-em-url`, do formato conhecido)
  if (NOME_DE_VARIAVEL_DE_AMBIENTE.test(v)) return false; // `'GROQ_API_KEY'` é o NOME da variável, não o segredo
  const alta = v.length >= TAMANHO_ALTA_ENTROPIA && entropia(v) >= ENTROPIA_ALTA;
  if (forca === 'estrito') return true; // nome estrito + literal de 8+ caracteres: entropia alta OU baixa conta (`"valor-secreto-aqui"`)
  return alta && /^[A-Za-z0-9+/=_-]+$/.test(v) && /[A-Za-z]/.test(v) && /[0-9]/.test(v); // nome fraco: só alta entropia, no formato de chave (sem ponto nem símbolo), com letras e dígitos
}

// nome (opcionalmente entre aspas) + `=`, `:=` ou `:` + literal entre aspas SEM interpolação. `==`/`===` (comparação) e `=>` ficam de fora.
const ATRIBUICAO = /(?<![\w$])(["']?)([A-Za-z_$][\w$.-]{0,80})\1[ \t]*(?::=|=(?![=>])|:(?!:))[ \t]*(["'`])((?:(?!\3)[^\r\n\\]|\\.){1,400})\3/g;

/** Atribuições suspeitas de credencial no texto: `[{ nome, tamanho, linha }]` (NUNCA o valor). */
export function achadosGenericos(texto) {
  const out = [];
  if (typeof texto !== 'string' || texto.length < TAMANHO_MINIMO) return out;
  for (const m of texto.matchAll(ATRIBUICAO)) {
    const [, , nome, , valor] = m;
    const forca = classificarNome(nome);
    if (!forca || !valorSuspeito(valor, forca)) continue;
    if (/\?\s*$/.test(texto.slice(Math.max(0, m.index - 4), m.index))) continue; // ternário: `ok ? 'token-recusado' : 'outro'` (o literal não é atribuído a nada)
    if (valor.toLowerCase() === nome.toLowerCase() || palavrasDoNome(nome).includes(valor.toLowerCase())) continue; // rótulo: `"password": "Password"`
    out.push({ nome: nome.slice(0, 60), tamanho: valor.length, linha: texto.slice(0, m.index).split('\n').length });
    if (out.length >= MAX_ACHADOS_GENERICOS) break;
  }
  return out;
}

/**
 * A decisão de exclusão da cópia para UM arquivo de texto.
 * @param {string} texto
 * @param {string} rel  caminho relativo (a extensão decide se a heurística `configuracao` vale)
 * @returns {{ excluir: boolean, tipos: string[], genericos: Array<{nome: string, tamanho: number, linha: number}> }}
 */
export function decidirSegredoParaCopia(texto, rel) {
  const config = ehArquivoDeConfiguracao(rel);
  const tipos = new Set(ocultarSegredos(texto).ocultos.map((o) => o.tipo));
  if (!config) tipos.delete('configuracao'); // em código e documentação a heurística genérica larga dá falso positivo em massa
  const genericos = achadosGenericos(texto);
  if (genericos.length) tipos.add(TIPO_GENERICO);
  return { excluir: tipos.size > 0, tipos: [...tipos], genericos };
}
