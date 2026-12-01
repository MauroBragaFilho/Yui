// AS FRASES DO DONO para o registro de canais autorizados (docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13). PURA: só reconhece o texto, não decide nada.
// Todas são SÓ DO DONO (nenhuma está em FRASES_DE_AMIGO) e valem na DM e no app ("funções também pelo chat", pré-rota por código, sem IA):
//   registra o canal da live <UC... ou link /channel/UC...> responsavel <nome curto> politica <1.1> autorizacao <sim|nao> [; puxar assunto pouco; so responder quando me chamam sim; evitar politica, spoilers]
//   lista os canais da live
//   mostra o canal da live <código ou UC...>
//   revoga o canal da live <código ou UC...>
//   apaga o canal da live <código ou UC...> confirmo
//   muda o perfil do canal da live <código ou UC...>: puxar assunto pouco; evitar spoilers
//   sai da live do canal <código ou UC...>        (a Yui sai da verificação daquele canal e não volta naquela live)
//   confirmo o canal <código curto>               (confirma o registro pedido pelo NOME do canal no monitor; o servidor mostra o código, vale 10 min, uma vez)
//   confere o canal <código do registro>          (a PROVA: lê a descrição do canal no YouTube e confere o código de propriedade)
//   gera novo código para o canal <código>        (novo código de prova de um canal pendente)
//   sai das lives dos canais                       (todas as verificações em andamento)
// O ID do canal só é aceito no formato imutável (UC + 22, ou o link /channel/UC...). @handle e link de vídeo são recusados (resolvê-los exigiria chamar o YouTube).
import { lerMudancasDePerfil, idDoCanal, RE_CODIGO } from './frases.js';

const limpar = (texto) => String(texto ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const PADROES = [
  ['canal_registrar', /^(?:registra|registrar|registre|cadastra|cadastrar|cadastre)\s+(?:o\s+)?canal\s+da\s+live\b\s*(.*)$/],
  // "autoriza o canal <nome do monitor> na live [responsavel <nome> politica <1.1> autorizacao <sim|nao>]": o canal é achado pelo NOME na lista do monitor de YouTube.
  ['canal_autorizar', /^autoriz(?:a|ar|e)\s+(?:o\s+)?canal\s+(.+?)\s+na\s+live\b\s*(.*)$/d],
  ['canal_listar',/^(?:lista|listar|liste|mostra|mostrar|mostre)\s+(?:os\s+)?canais\s+da\s+live$/],
  ['canal_mostrar', /^(?:mostra|mostrar|mostre|ver|veja)\s+(?:o\s+)?canal\s+da\s+live\b\s*(.*)$/],
  ['canal_revogar', /^revog(?:a|ar|ue)\s+(?:o\s+)?canal\s+da\s+live\b\s*(.*)$/],
  ['canal_apagar', /^(?:apag(?:a|ar|ue)|exclu(?:i|ir|a))\s+(?:o\s+)?canal\s+da\s+live\b\s*(.*)$/],
  ['canal_perfil', /^(?:muda|mudar|mude|ajusta|ajustar|ajuste|altera|alterar|altere)\s+(?:o\s+)?perfil\s+do\s+canal\s+da\s+live\b\s*(.*)$/],
  ['canal_sair', /^(?:sai|sair|saia|tira|tirar|tire)\s+(?:a\s+yui\s+)?d[ao]s?\s+live\s+do\s+canal\b\s*(.*)$/],
  ['canal_confirmar', /^confirmo\s+(?:o\s+)?canal\s+([a-z2-9]{4,8})$/],
  ['canal_conferir', /^(?:confere|conferir|confira)\s+(?:o\s+)?canal\s+(?:da\s+live\s+)?((?:amigo-|uc)\S+)$/],
  ['canal_prova_nova', /^(?:gera|gerar|gere)\s+(?:um\s+)?novo\s+codigo\s+(?:de\s+prova\s+)?(?:do|para\s+o)\s+canal\s+(?:da\s+live\s+)?((?:amigo-|uc)\S+)$/],
  ['canal_sair_todas', /^(?:sai|sair|saia)\s+das\s+lives\s+dos\s+canais$/],
];

const nomeValido = (n) => typeof n === 'string' && n.length >= 2 && n.length <= 80 && !/[\u0000-\u001f<>@\\/]/.test(n) && !/https?:|www\./i.test(n);

/**
 * `[<canal>] responsavel <nome> politica <versão> autorizacao <sim|nao> [; perfil]`. Com `comCanal`, o texto começa pelo canal (UC..., link ou nome).
 * @returns {null | { erro: true, perfilInvalido?: boolean } | { canalTexto?: string, dados: object } & object}
 */
function lerConfirmacoes(texto, { comCanal = false } = {}) {
  const [principal, ...perfilPartes] = String(texto ?? '').split(/\s*;\s*/);
  const base = 'respons[aá]vel\\s+(.+?)\\s+pol[ií]tica\\s+v?(\\d{1,2}\\.\\d{1,2})\\s+autoriza(?:[cç][aã]o|do|da)\\s+(sim|n[aã]o)$';
  const p = new RegExp(comCanal ? `^(.+?)\\s+${base}` : `^${base}`, 'i').exec(principal ?? '');
  if (!p) return null;
  const g = comCanal ? p.slice(2) : p.slice(1);
  let mudancas = null;
  if (perfilPartes.length) {
    const lido = lerMudancasDePerfil(semAcento(perfilPartes.join('; ')));
    if (lido.formatoInvalido) return { erro: true, perfilInvalido: true };
    mudancas = lido.mudancas;
  }
  const dados = { responsavel: g[0], politicaVersao: g[1], autorizacao: semAcento(g[2]) === 'sim', mudancas };
  return { canalTexto: comCanal ? p[1].trim() : undefined, dados };
}

/** O alvo de um comando: o código (`amigo-...`) ou o ID do canal (UC... ou link). */
export function alvoDoCanal(trecho) {
  const t = String(trecho ?? '').trim();
  const codigo = t.toLowerCase();
  if (RE_CODIGO.test(codigo)) return { codigo };
  const canalId = idDoCanal(t);
  return canalId ? { canalId } : null;
}

/**
 * Reconhece uma frase do registro. null quando o texto não é uma frase dele (a conversa segue normal).
 * @returns {null | { acao: string, codigo?: string, canalId?: string, formatoInvalido?: boolean, responsavel?: string, politicaVersao?: string, autorizacao?: boolean|null, mudancas?: object, confirmo?: boolean }}
 */
export function reconhecerFraseDeCanal(texto) {
  const original = limpar(texto);
  if (!original || original.length > 400) return null;
  const chave = semAcento(original);
  for (const [acao, re] of PADROES) {
    const m = re.exec(chave);
    if (!m) continue;
    // O resto é lido do ORIGINAL (o ID do canal diferencia maiúsculas), na mesma posição.
    const resto = m[1] !== undefined ? original.slice(original.length - m[1].length).trim() : '';
    if (acao === 'canal_autorizar') {
      const nome = original.slice(m.indices[1][0], m.indices[1][1]).trim();
      const cauda = original.slice(m.indices[2][0], m.indices[2][1]).trim();
      if (!nomeValido(nome)) return { acao, formatoInvalido: true };
      if (!cauda) return { acao, nomeDoCanal: nome, semConfirmacoes: true, formatoInvalido: false };
      const c = lerConfirmacoes(cauda);
      if (!c || c.erro) return { acao, formatoInvalido: true, ...(c?.perfilInvalido ? { perfilInvalido: true } : {}) };
      return { acao, nomeDoCanal: nome, ...c.dados, formatoInvalido: false };
    }
    if (acao === 'canal_registrar') {
      // <canal: UC..., link /channel/UC... ou NOME do canal no monitor> responsavel <nome> politica <versão> autorizacao <sim|nao> [; perfil]
      const c = lerConfirmacoes(resto, { comCanal: true });
      if (!c || c.erro) return { acao, formatoInvalido: true, ...(c?.perfilInvalido ? { perfilInvalido: true } : {}) };
      const alvo = alvoDoCanal(c.canalTexto);
      if (alvo?.canalId) return { acao, canalId: alvo.canalId, ...c.dados, formatoInvalido: false };
      if (!alvo && nomeValido(c.canalTexto)) return { acao, nomeDoCanal: c.canalTexto, ...c.dados, formatoInvalido: false };
      return { acao, formatoInvalido: true };
    }
    if (acao === 'canal_listar' || acao === 'canal_sair_todas') return { acao };
    if (acao === 'canal_confirmar') return { acao, codigoCurto: m[1], formatoInvalido: false };
    if (acao === 'canal_perfil') {
      const p = /^(\S+)\s*[:\-]\s*(.*)$/.exec(resto);
      const alvo = p ? alvoDoCanal(p[1]) : null;
      if (!alvo) return { acao, formatoInvalido: true };
      const lido = lerMudancasDePerfil(semAcento(p[2]));
      return { acao, ...alvo, mudancas: lido.mudancas, formatoInvalido: lido.formatoInvalido, perfilInvalido: lido.formatoInvalido };
    }
    if (acao === 'canal_apagar') {
      const p = /^(\S+)(?:\s+(confirmo))?$/i.exec(resto);
      const alvo = p ? alvoDoCanal(p[1]) : null;
      return alvo ? { acao, ...alvo, confirmo: Boolean(p[2]), formatoInvalido: false } : { acao, formatoInvalido: true };
    }
    // mostrar, revogar, sair: só o alvo
    const alvo = alvoDoCanal(resto);
    return alvo ? { acao, ...alvo, formatoInvalido: false } : { acao, formatoInvalido: true };
  }
  return null;
}
