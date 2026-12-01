// Laboratório da Yui: a conferência SINTÁTICA de projeto e caminho que o SERVIDOR faz antes de mandar qualquer pedido ao YuiLab Worker (condição da revisora de segurança, 01/12/2026).
// Função pura: não toca em disco (o YuiBot não lê a raiz do laboratório, então não há realpath aqui). O worker continua conferindo tudo de novo, com realpath (servico.js); esta é a SEGUNDA
// barreira: um caminho que tenta sair do projeto (ou alcançar arquivos da Yui) nem vira pedido na fila. Pelo menos tão estrita quanto a do worker.
import { NOME_DE_PROJETO } from './servico.js';

export const MAX_CAMINHO = 300;
// Nomes reservados do Windows, com ou sem extensão (inclui COM¹ ² ³ e LPT¹ ² ³).
const RESERVADO = /^(con|conin\$|conout\$|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\..*)?$/i;

const recusa = (m) => ({ ok: false, erro: m });

/**
 * Confere um caminho relativo ao projeto.
 * @param {unknown} valor
 * @param {{ obrigatorio?: boolean, curingas?: boolean, campo?: string }} [o]  `curingas`: aceita * e ? (filtro de busca); `obrigatorio`: vazio não vale
 * @returns {{ ok: true, valor: string } | { ok: false, erro: string }}
 */
export function conferirCaminho(valor, { obrigatorio = true, curingas = false, campo = 'caminho' } = {}) {
  if (valor === undefined || valor === null) valor = '';
  if (typeof valor !== 'string') return recusa(`O ${campo} tem de ser um texto.`);
  if (valor.length > MAX_CAMINHO) return recusa(`O ${campo} é longo demais (máximo ${MAX_CAMINHO} caracteres).`);
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(valor)) return recusa(`O ${campo} tem caractere de controle ou nulo.`);
  if (valor.trim() === '') return obrigatorio ? recusa(`O ${campo} é obrigatório.`) : { ok: true, valor };
  if (/^[\\/]/.test(valor)) return recusa(`O ${campo} não pode ser absoluto nem de rede (começa com barra): use um caminho relativo à pasta do projeto.`);
  if (/^[A-Za-z]:/.test(valor)) return recusa(`O ${campo} não pode ter unidade (X:): use um caminho relativo à pasta do projeto.`);
  if (valor.includes(':')) return recusa(`O ${campo} não pode ter ":" (unidade ou fluxo NTFS).`);
  const proibidos = curingas ? /[<>"|]/ : /[<>"|?*]/;
  const segs = valor.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  if (segs.length === 0 && obrigatorio) return recusa(`O ${campo} é obrigatório.`);
  for (const s of segs) {
    if (/^\.{2,}[. ]*$/.test(s)) return recusa(`O ${campo} não pode ter ".." (fique dentro da pasta do projeto).`);
    if (proibidos.test(s)) return recusa(`O ${campo} tem caractere inválido.`);
    if (/[. ]$/.test(s)) return recusa(`O ${campo} tem nome terminado em ponto ou espaço.`);
    if (/~[0-9]/.test(s)) return recusa(`O ${campo} tem nome curto do Windows (~1).`);
    if (RESERVADO.test(s)) return recusa(`O ${campo} tem nome reservado do sistema (${s.slice(0, 20)}).`);
    if (s.toLowerCase() === '.git') return recusa(`O ${campo} não pode passar pela pasta .git (é interna do laboratório).`);
  }
  return { ok: true, valor };
}

/** O nome do projeto, já normalizado por `normalizarNomeDoProjeto` (ferramentas.js), tem de bater com o formato das cópias do laboratório. */
export function conferirProjeto(valor) {
  if (typeof valor !== 'string' || !NOME_DE_PROJETO.test(valor)) return recusa('Projeto inválido. Chame a listagem sem argumentos para ver os projetos do laboratório.');
  return { ok: true, valor };
}

/** O texto da busca (`padrao`) não é caminho; só não pode ter nulo nem controle (a quebra de linha e o TAB não valem numa busca de uma linha). */
export function conferirPadrao(valor) {
  if (typeof valor !== 'string' || valor === '') return recusa('O padrão da busca é obrigatório.');
  if (/[\u0000-\u001f\u007f]/.test(valor)) return recusa('O padrão da busca tem caractere de controle ou nulo.');
  return { ok: true, valor };
}
