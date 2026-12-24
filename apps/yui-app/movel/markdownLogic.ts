// Markdown simples das respostas da Yui, sem React: vira blocos e trechos para a tela, e uma versão limpa para o leitor de tela.
// Regra de ouro: marcação que não fecha fica literal; nenhum texto some e nada lança exceção.

export type Trecho = { texto: string; negrito: boolean; italico: boolean; codigo: boolean; url?: string };

export type Bloco =
  | { tipo: 'paragrafo' | 'titulo' | 'citacao'; trechos: Trecho[] }
  | { tipo: 'item' | 'numerado'; marcador: string; trechos: Trecho[] }
  | { tipo: 'codigo'; texto: string };

/** Acima deste tamanho o texto não é analisado por dentro (evita custo alto com texto enorme). */
const MAX_INLINE = 20000;

const ehLetraOuNumero = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const ehEspaco = (c: string | undefined): boolean => c === undefined || /\s/.test(c);

function trecho(texto: string, negrito: boolean, italico: boolean, extra: Partial<Trecho> = {}): Trecho {
  return { texto, negrito, italico, codigo: false, ...extra };
}

function juntar(trechos: Trecho[]): Trecho[] {
  const saida: Trecho[] = [];
  for (const t of trechos) {
    if (!t.texto) continue;
    const ult = saida[saida.length - 1];
    if (ult && !ult.codigo && !t.codigo && !ult.url && !t.url && ult.negrito === t.negrito && ult.italico === t.italico) ult.texto += t.texto;
    else saida.push({ ...t });
  }
  return saida;
}

function acharFecho(s: string, de: number, marca: string): number {
  return s.indexOf(marca, de);
}

function analisarInline(s: string, negrito: boolean, italico: boolean, fundo = 0): Trecho[] {
  if (fundo > 6) return [trecho(s, negrito, italico)];
  const saida: Trecho[] = [];
  let lit = '';
  const soltar = () => { if (lit) { saida.push(trecho(lit, negrito, italico)); lit = ''; } };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    // código inline: conteúdo literal
    if (c === '`') {
      const f = s.indexOf('`', i + 1);
      if (f > i + 1) {
        soltar();
        saida.push({ texto: s.slice(i + 1, f), negrito, italico, codigo: true });
        i = f + 1;
        continue;
      }
    }
    // link [texto](url)
    if (c === '[') {
      const m = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(s.slice(i));
      if (m) {
        soltar();
        for (const t of analisarInline(m[1], negrito, italico, fundo + 1)) saida.push({ ...t, url: m[2] });
        i += m[0].length;
        continue;
      }
    }
    // negrito + itálico ***x***
    if (s.startsWith('***', i) && !ehEspaco(s[i + 3])) {
      const f = acharFecho(s, i + 3, '***');
      if (f > i + 3 && !ehEspaco(s[f - 1])) {
        soltar();
        saida.push(...analisarInline(s.slice(i + 3, f), true, true, fundo + 1));
        i = f + 3;
        continue;
      }
    }
    // negrito **x** ou __x__
    if ((s.startsWith('**', i) || s.startsWith('__', i)) && !ehEspaco(s[i + 2])) {
      const marca = s.slice(i, i + 2);
      const borda = marca === '__';
      if (!borda || !ehLetraOuNumero(s[i - 1])) {
        const f = acharFecho(s, i + 2, marca);
        if (f > i + 2 && !ehEspaco(s[f - 1]) && (!borda || !ehLetraOuNumero(s[f + 2]))) {
          soltar();
          saida.push(...analisarInline(s.slice(i + 2, f), true, italico, fundo + 1));
          i = f + 2;
          continue;
        }
      }
    }
    // "**" ou "__" que não fechou fica literal inteiro (senão o 2º caractere abriria um itálico)
    if (s.startsWith('**', i) || s.startsWith('__', i)) {
      lit += s.slice(i, i + 2);
      i += 2;
      continue;
    }
    // itálico *x*
    if (c === '*' && !ehEspaco(s[i + 1]) && s[i + 1] !== '*') {
      let j = i + 1;
      let f = -1;
      while (j < s.length) {
        if (s[j] === '*') {
          if (s[j + 1] === '*') { j += 2; continue; }
          if (!ehEspaco(s[j - 1])) { f = j; break; }
        }
        j++;
      }
      if (f > i + 1) {
        soltar();
        saida.push(...analisarInline(s.slice(i + 1, f), negrito, true, fundo + 1));
        i = f + 1;
        continue;
      }
    }
    // itálico _x_ (só em borda de palavra; nunca dentro de snake_case)
    if (c === '_' && !ehLetraOuNumero(s[i - 1]) && !ehEspaco(s[i + 1]) && s[i + 1] !== '_') {
      let f = -1;
      for (let j = i + 1; j < s.length; j++) {
        if (s[j] === '_' && !ehEspaco(s[j - 1]) && s[j - 1] !== '_' && !ehLetraOuNumero(s[j + 1])) { f = j; break; }
      }
      if (f > i + 1) {
        soltar();
        saida.push(...analisarInline(s.slice(i + 1, f), negrito, true, fundo + 1));
        i = f + 1;
        continue;
      }
    }
    lit += c;
    i++;
  }
  soltar();
  return saida;
}

function trechosDe(linha: string): Trecho[] {
  if (linha.length > MAX_INLINE) return [trecho(linha, false, false)];
  try {
    return juntar(analisarInline(linha, false, false));
  } catch {
    return [trecho(linha, false, false)];
  }
}

const RE_ITEM = /^\s*[-*+•]\s+(.*)$/;
const RE_NUMERADO = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const RE_TITULO = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const RE_CITACAO = /^\s{0,3}>\s?(.*)$/;
const RE_SEPARADOR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;

/** Lê o texto e devolve os blocos. Nunca lança exceção. */
export function analisarMarkdown(texto: string): Bloco[] {
  try {
    const linhas = String(texto ?? '').split(/\r?\n/);
    const blocos: Bloco[] = [];
    let para: string[] = [];
    let cita: string[] = [];
    const fecharPara = () => {
      if (para.length) blocos.push({ tipo: 'paragrafo', trechos: trechosDe(para.join('\n')) });
      para = [];
      if (cita.length) blocos.push({ tipo: 'citacao', trechos: trechosDe(cita.join('\n')) });
      cita = [];
    };
    for (let n = 0; n < linhas.length; n++) {
      const linha = linhas[n];
      if (/^\s*```/.test(linha)) {
        fecharPara();
        const corpo: string[] = [];
        n++;
        while (n < linhas.length && !/^\s*```\s*$/.test(linhas[n])) { corpo.push(linhas[n]); n++; }
        blocos.push({ tipo: 'codigo', texto: corpo.join('\n') });
        continue;
      }
      if (!linha.trim()) { fecharPara(); continue; }
      if (RE_SEPARADOR.test(linha)) { fecharPara(); continue; }
      const titulo = RE_TITULO.exec(linha);
      if (titulo) { fecharPara(); blocos.push({ tipo: 'titulo', trechos: trechosDe(titulo[1]) }); continue; }
      const cit = RE_CITACAO.exec(linha);
      if (cit) {
        if (para.length) fecharPara();
        cita.push(cit[1]);
        continue;
      }
      if (cita.length) fecharPara();
      const item = RE_ITEM.exec(linha);
      if (item) { fecharPara(); blocos.push({ tipo: 'item', marcador: '•', trechos: trechosDe(item[1]) }); continue; }
      const num = RE_NUMERADO.exec(linha);
      if (num) { fecharPara(); blocos.push({ tipo: 'numerado', marcador: `${num[1]}.`, trechos: trechosDe(num[2]) }); continue; }
      para.push(linha);
    }
    fecharPara();
    return blocos;
  } catch {
    return [{ tipo: 'paragrafo', trechos: [trecho(String(texto ?? ''), false, false)] }];
  }
}

/**
 * O endereço que o toque pode abrir: só http ou https com servidor, sem espaço nem caractere de controle.
 * Qualquer outro esquema (javascript:, intent:, file:, tel:, data:...) devolve null e o trecho fica texto comum.
 */
export function linkQueAbre(url: string | undefined): string | null {
  if (typeof url !== 'string') return null;
  if (/[\u0000-\u001f\u007f\s]/.test(url)) return null;
  return /^https?:\/\/[^/?#]+/i.test(url) ? url : null;
}

const textoDe = (t: Trecho[]) => t.map((x) => x.texto).join('');

/** Versão para o leitor de tela: sem marcas, cada item na sua linha, link vira só o texto. `semCodigo` tira os blocos de código (leitura em voz alta). */
export function tirarMarcas(texto: string, { semCodigo = false }: { semCodigo?: boolean } = {}): string {
  try {
    return analisarMarkdown(texto)
      .filter((b) => !semCodigo || b.tipo !== 'codigo')
      .map((b) => {
        if (b.tipo === 'codigo') return b.texto;
        if (b.tipo === 'numerado') return `${b.marcador} ${textoDe(b.trechos)}`;
        return textoDe(b.trechos);
      })
      .join('\n');
  } catch {
    return String(texto ?? '');
  }
}
