/**
 * Quem é o destinatário: regras puras sobre a lista de contatos do adaptador.
 * Contato: { id, nome (salvo na agenda do dono), nomePublico (o que a própria pessoa escolheu), numero (só dígitos), lid, grupo, participantes }.
 */

const MAX_OPCOES = 8;

// invisíveis e "letras vazias" contam como letra ou partem o nome; o NFKD já transformou U+3164 e U+FFA0 em U+1160
const VAZIOS = /[\u200B-\u200F\u2060-\u2064\uFEFF\u3164\u115F\u1160\uFFA0\u00AD\u034F\uFE00-\uFE0F]/g;
// NFKD: nome com letra enfeitada vale como o escrito com letra comum
// símbolo que viraria letras ("™" vira "TM") só separa; letra dentro de círculo ou quadrado continua letra
const semSimbolo = (t) => t.replace(/\p{So}/gu, (c) => (/^[\p{L}\p{N}]$/u.test(c.normalize('NFKD')) ? c : ' '));
const palavras = (t) => semSimbolo(String(t ?? '')).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(VAZIOS, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const digitos = (t) => String(t ?? '').replace(/\D/g, '');

/** Junta a mesma pessoa (mesmo número ou mesmo lid) num item só; prefere o que tem `nome`. Grupo só se junta pelo id. */
export function juntarContatos(lista) {
  const itens = Array.isArray(lista) ? lista.filter(Boolean) : [];
  const pai = itens.map((_, i) => i);
  const raiz = (i) => { while (pai[i] !== i) { pai[i] = pai[pai[i]]; i = pai[i]; } return i; };
  const vistos = new Map();
  itens.forEach((c, i) => {
    const chaves = c.grupo ? [`g:${c.id}`] : [`i:${c.id}`, c.numero && `n:${digitos(c.numero)}`, c.lid && `l:${c.lid}`].filter(Boolean);
    for (const k of chaves) {
      if (vistos.has(k)) pai[raiz(i)] = raiz(vistos.get(k));
      else vistos.set(k, i);
    }
  });
  const grupos = new Map();
  itens.forEach((c, i) => {
    const r = raiz(i);
    if (!grupos.has(r)) grupos.set(r, []);
    grupos.get(r).push(c);
  });
  return [...grupos.values()].map((partes) => {
    if (partes.length === 1) return partes[0];
    const base = partes.find((p) => p.nome) ?? partes[0];
    const junto = { ...base };
    for (const campo of ['nome', 'nomePublico', 'numero', 'lid']) junto[campo] ||= partes.find((p) => p[campo])?.[campo] ?? null;
    return junto;
  });
}

// DDD só se compara com número do Brasil (55...) ou que já veio sem o código do país
const semPais = (d) => (d.length >= 12 && d.startsWith('55') ? d.slice(2) : d);

function porNumero(pessoas, pedido) {
  const d = semPais(digitos(pedido));
  return pessoas.filter((c) => {
    const n = semPais(digitos(c.numero));
    if (!c.nome || n.length < 8 || n.slice(-8) !== d.slice(-8)) return false;
    return d.length < 10 || n.slice(0, 2) === d.slice(0, 2);
  });
}

const resultado = (achados) => {
  if (achados.length === 1) return { tipo: 'um', contato: achados[0] };
  return achados.length ? { tipo: 'varios', contatos: achados.slice(0, MAX_OPCOES), total: achados.length } : { tipo: 'nenhum' };
};

/** O nome tem todas as palavras pedidas? */
export function temNoNome(nome, pedido) {
  const p = palavras(nome);
  const quer = palavras(pedido);
  return quer.length > 0 && quer.every((w) => p.includes(w));
}

/** `exato`: o nome igual por inteiro ganha mesmo com uma palavra só. Só para ler: no envio, "Ana" com "Ana Paula" na agenda ainda pergunta. */
export function procurarContato(lista, { para, grupo = false, exato = false } = {}) {
  const todos = juntarContatos(lista).filter((c) => Boolean(c.grupo) === Boolean(grupo));
  const texto = String(para ?? '').trim();
  if (/^[+\d\s().-]+$/.test(texto) && digitos(texto).length >= 8) return resultado(grupo ? [] : porNumero(todos, texto));
  const pedido = palavras(texto);
  if (!pedido.length) return { tipo: 'nenhum' };
  const contem = (nome) => { const p = palavras(nome); return pedido.every((w) => p.includes(w)); };
  // o nome do grupo é o assunto dele; o de PESSOA só vale o que o dono salvou
  const nomeDe = (c) => (grupo ? c.nome || c.nomePublico : c.nome);
  const achados = todos.filter((c) => nomeDe(c) && contem(nomeDe(c)));
  if (!achados.length) {
    return !grupo && todos.some((c) => !c.nome && c.nomePublico && contem(c.nomePublico)) ? { tipo: 'fora-da-agenda' } : { tipo: 'nenhum' };
  }
  if (exato || pedido.length >= 2) {
    const iguais = achados.filter((c) => palavras(nomeDe(c)).join(' ') === pedido.join(' '));
    if (iguais.length === 1) return { tipo: 'um', contato: iguais[0] };
  }
  return resultado(achados);
}
