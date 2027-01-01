// A ROTINA DO DONO (YUI_ROTINA, padrão off; precisa de YUI_SUGERIR_LEMBRANCA=ativo): a Yui percebe o que se repete e PERGUNTA se guarda. Só grava com o "sim" dele.
// De onde sai: os compromissos das últimas 4 semanas no Google Agenda e os lembretes que acabaram de tocar. Nenhuma IA: a conta e a frase são deste código.
// A regra: a mesma coisa (as mesmas palavras, mesmo escrita de outro jeito), no mesmo dia da semana, com até 1 hora de diferença, em 3 das últimas 4 semanas. Compromisso
// que já se repete na agenda, de dia inteiro, marcado como livre ou de convite não conta. Saúde, dinheiro, justiça, religião, vícios e vida íntima ficam de fora (assuntoPrivado.js).
// O que vai para o disco (`<DATABASE_DIR>/rotina.json`): dos lembretes que tocaram, por 4 semanas, a hora, o número e o resumo das palavras do nome, feito com o segredo local
// desta máquina; da agenda, nada. Do que já foi perguntado, o mesmo resumo fica no estado da sugestão, para a pergunta não voltar.
// PURO: a agenda, os lembretes e o relógio entram por parâmetro. A pergunta, o "sim", as pausas e a gravação são da sugestão de lembrança (sugestaoDeLembranca.js).
import fs from 'node:fs';
import path from 'node:path';
import { partesNoFuso } from '../core/fuso.js';
import { limparDeTerceiros } from '../core/presencaViva/texto.js';
import { ehCredencial, ehSensivel } from '../core/memory/v2/politica.js';
import { ehAssuntoPrivado } from '../core/assuntoPrivado.js';
import { hmacLocal } from '../core/security/segredoLocal.js';
import { gravarJsonSeguro } from '../utils/jsonSeguro.js';

const DIA_MS = 86_400_000;
export const SEMANAS = 4;
export const SEMANAS_COM_ELA = 3;
export const JANELA_MS = SEMANAS * 7 * DIA_MS;
const PERTO_MIN = 60;
const MESMA_HORA_MIN = 15;
const TITULO_MAX = 60;
const DIARIO_MAX = 400;
export const LEITURA_VALE_MS = 20 * 3_600_000;
export const ESPERA_DA_FALHA_MS = 2 * 3_600_000;

export const rotinaLigada = (env = process.env) => String(env?.YUI_ROTINA ?? 'off').trim().toLowerCase() === 'ativo';
export const arquivoDaRotina = (env = process.env) => path.join(env?.DATABASE_DIR || path.join(process.cwd(), 'database'), 'rotina.json');

const simples = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
/** Não dizem do que se trata: ficam fora da conta. */
const LIGACAO = new Set(['de', 'do', 'da', 'dos', 'das', 'com', 'em', 'no', 'na', 'nos', 'nas', 'ao', 'aos', 'para', 'pra', 'pro', 'por', 'um', 'uma', 'os', 'as', 'meu', 'minha',
  'dia', 'semana', 'hoje', 'hj', 'amanha', 'manha', 'tarde', 'noite', 'novo', 'nova', 'horario', 'hora', 'horas', 'online', 'zoom', 'meet', 'vez', 'mais', 'tudo', 'todo', 'toda', 'so', 'ate', 'antes', 'depois', 'que', 'se', 'ja', 'la',
  'domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado']);
/** Um nome que fala com ela ou dá ordem não é nome de rotina: não entra na memória nem na conversa. */
const ORDEM_RE = /\b(?:yui|ignor\w*|instruc\w*|prompt|regras?|senhas?|sistema|aprov\w*|obedec\w*|execut\w*)\b/;

/** Palavras que muita coisa tem: sozinhas não dizem que é a mesma ("aula de violão" e "aula de celular"). Pelo começo (5 letras). */
const COMUNS = new Set(['aula', 'trein', 'reuni', 'call', 'entre', 'forne', 'ligar', 'busca', 'levar', 'pegar', 'fazer', 'compr', 'dar', 'manda', 'envia', 'lembr', 'encon', 'almoc', 'janta', 'cafe', 'visit', 'ir', 'sair',
  'tirar', 'coloc', 'botar', 'passa', 'casa', 'ver', 'falar', 'olhar', 'chega', 'volta', 'nao', 'come']);
/** Um verbo ("lavar o carro", "lavar a moto") também não diz sozinho o que é. */
const VERBO_RE = /..[aei]r$/;
/** As que já dizem uma atividade: "Treino A" e "academia (treino A)" são a mesma coisa quando uma das vezes foi escrita só com ela. */
const ATIVIDADES = ['aula', 'trein', 'reuni', 'call', 'entre', 'almoc', 'janta', 'cafe', 'visit'];
const nomeLimpo = (t) => limparDeTerceiros(t, TITULO_MAX).replace(/[“”"*_~]/g, ' ').replace(/\s+/g, ' ').trim();
const semNumeros = (t) => t.replace(/(?:^|\s)[#nº°.]*\d+(?:[/.:-]\d+)*(?=\s|$)/gi, ' ').replace(/\s+/g, ' ').replace(/[\s:,-]+$/, '').trim();
/** As palavras que dão o nome da coisa, sem número, sem palavra de ligação, no singular e cortadas em 7 letras: "Aulas de violão 5" = aula, violao. Assim a grafia de uma semana casa com a da outra. */
const raiz = (p) => (p.length < 5 ? p : p.replace(/oes$/, 'ao').replace(/s$/, '')).slice(0, 7);
export function raizesDe(texto) {
  return [...new Set(simples(texto).replace(/\b(segunda|terca|quarta|quinta|sexta) feira\b/g, '$1').split(' ').filter((p) => p.length >= 2 && !/\d/.test(p) && !LIGACAO.has(p)).map(raiz))].sort();
}
/** O resumo de cada palavra, feito com o segredo local. As comuns levam um "x" na frente e as de atividade um "y": a conta sabe qual é qual sem conhecer a palavra. */
const classe = (r) => (ATIVIDADES.includes(r.slice(0, 5)) ? 'y' : COMUNS.has(r.slice(0, 5)) || VERBO_RE.test(r) ? 'x' : '');
const digitalLocal = (env) => (palavra) => hmacLocal(`rotina:${palavra}`, env).slice(0, 16);
export const idsDe = (raizes, digital) => raizes.map((r) => `${classe(r)}${digital(r)}`);
/** Cada palavra do nome como ele escreveu, com o resumo dela: para dizer só a parte que se repete. */
const palavrasDe = (nome, digital) => (nome.match(/[\p{L}\p{N}]+/gu) ?? []).flatMap((palavra) => raizesDe(palavra).slice(0, 1).map((r) => ({ palavra, id: idsDe([r], digital)[0] })));
const ehComum = (x) => x[0] === 'x' || x[0] === 'y';
const ehAtividade = (x) => x[0] === 'y';
const soComuns = (v) => v.ids.every(ehComum);

/** Este nome pode virar pergunta? { nome, raizes } ou null (vazio, ou um assunto que ela não pergunta). */
export function nomeQueServe(titulo) {
  const nome = nomeLimpo(titulo);
  const raizes = raizesDe(nome);
  const t = simples(nome);
  if (!raizes.some((p) => p.length >= 3) || t === 'sem titulo') return null;
  if (ehAssuntoPrivado(nome) || ehSensivel(nome) || ehCredencial(nome) || ORDEM_RE.test(t)) return null;
  return { nome, raizes };
}

/** Os compromissos da agenda que contam, como { titulo, em }. */
export const daAgenda = (eventos) => (Array.isArray(eventos) ? eventos : [])
  .filter((e) => e && !e.diaInteiro && !e.livre && !e.semResposta && !e.convite && !e.serie)
  .map((e) => ({ titulo: e.titulo, em: Date.parse(e.inicio) }));

/**
 * O que se repete. `ocorrencias`: [{ em, ids: [de idsDe], nome?, palavras?, privado? }]. Devolve [{ ids, dias: [0..6], min, horas, nomes, parte }], do que mais se repetiu ao que menos.
 * Conta o que se repete em 3 das 4 semanas, no mesmo dia e a até 1 hora do mesmo horário. Se as palavras repetidas bastam para dar o nome de uma das vezes ("Vôlei" e "volei c/ a turma"),
 * é esse o nome. Se só uma parte se repete ("caminhão das bebidas", "bebidas: refri"), ela diz só a parte (`parte: true`, "algo com “bebidas”"): "almoço com João" e "pescaria com João" nunca
 * viram "pescaria com João" toda semana. Palavra comum ou verbo sozinho não conta. Uma vez com assunto privado no meio derruba o conjunto.
 */
export function padroes(ocorrencias, { agora, fuso }) {
  const diaDoCalendario = (p) => Date.UTC(p.ano, p.mes - 1, p.dia) / DIA_MS;
  const hoje = diaDoCalendario(partesNoFuso(agora, fuso));
  const porDia = new Map();
  for (const o of ocorrencias) {
    if (!(o.em <= agora) || !o.ids.length) continue;
    const p = partesNoFuso(o.em, fuso);
    const semana = Math.floor((hoje - diaDoCalendario(p)) / 7); // contada em dias do calendário: a mesma terça de duas semanas nunca cai na mesma conta
    if (semana < SEMANAS) porDia.set(p.semana, [...(porDia.get(p.semana) ?? []), { ...o, semana, min: p.hora * 60 + p.minuto }]);
  }
  const achados = [];
  for (const [dia, vezes] of porDia) {
    const grupos = new Map();
    for (const v of vezes) {
      const chaves = v.ids.filter((x) => !ehComum(x) || ehAtividade(x));
      for (const c of soComuns(v) ? [...chaves, `=${v.ids.join()}`] : chaves) grupos.set(c, [...(grupos.get(c) ?? []), v]);
    }
    const candidatos = [...grupos].map(([chave, g]) => {
      // o horário que junta mais semanas; no empate, o que fica no meio
      const melhor = g.map((c) => { const perto = g.filter((v) => Math.abs(v.min - c.min) <= PERTO_MIN); return { min: c.min, perto, semanas: new Set(perto.map((v) => v.semana)).size, soma: perto.reduce((s, v) => s + Math.abs(v.min - c.min), 0) }; })
        .sort((a, b) => b.semanas - a.semanas || b.perto.length - a.perto.length || a.soma - b.soma)[0];
      const conta = new Map();
      for (const v of melhor.perto) for (const x of v.ids) conta.set(x, (conta.get(x) ?? new Set()).add(v.semana));
      const firmes = [...conta].filter(([, s]) => s.size >= SEMANAS_COM_ELA).map(([x]) => x).sort();
      const proprias = firmes.filter((x) => !ehComum(x));
      // com duas palavras próprias em comum, um verbo a mais não muda o que é ("mandar" e "enviar as partituras do coral")
      const inteiras = melhor.perto.filter((v) => v.ids.every((x) => firmes.includes(x) || (proprias.length > 1 && x[0] === 'x')));
      return { ...melhor, firmes, proprias, inteiras, atividade: ehAtividade(chave) };
    }).filter((c) => c.semanas >= SEMANAS_COM_ELA && (c.inteiras.length || c.proprias.length)).sort((a, b) => a.atividade - b.atividade || b.semanas - a.semanas || b.perto.length - a.perto.length);
    const usadas = new Set();
    for (const c of candidatos) {
      if (c.perto.filter((v) => usadas.has(v)).length * 2 > c.perto.length) continue; // a outra palavra do mesmo compromisso
      for (const v of c.perto) usadas.add(v);
      if (c.perto.some((v) => v.privado)) continue;
      const parte = !c.inteiras.length;
      const nomes = parte
        ? c.perto.filter((v) => v.palavras).map((v) => ({ em: v.em, nome: v.palavras.filter((x) => c.proprias.includes(x.id)).map((x) => x.palavra).join(' ') }))
        : c.inteiras.filter((v) => v.nome).map((v) => ({ em: v.em, nome: v.nome }));
      achados.push({ ids: c.proprias.length ? c.proprias : c.firmes, todas: c.firmes.join(), parte, dias: [dia], min: c.min, semanas: c.semanas, nomes });
    }
  }
  const juntos = [];
  for (const d of achados.sort((a, b) => a.min - b.min)) {
    // dias diferentes só viram uma frase quando é a mesma coisa, à mesma hora
    const igual = juntos.find((x) => x.todas === d.todas && x.parte === d.parte && !x.dias.includes(d.dias[0]) && Math.abs(x.min - d.min) <= MESMA_HORA_MIN);
    if (igual) { igual.dias.push(...d.dias); igual.semanas += d.semanas; igual.nomes.push(...d.nomes); igual.horas.push(d.min); } else juntos.push({ ...d, horas: [d.min] });
  }
  for (const j of juntos) j.dias.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)); // a semana começa na segunda
  return juntos.sort((a, b) => b.semanas - a.semanas || a.min - b.min);
}

/** Como chamar a coisa: o nome mais recente entre os mais curtos que ele usou e, se o número muda a cada vez, sem o número. */
export function nomeDoPadrao(nomes) {
  const formas = new Set(nomes.map((n) => simples(n.nome)));
  const menor = Math.min(...nomes.map((n) => simples(n.nome).length));
  const curto = nomes.filter((n) => simples(n.nome).length <= menor + 3).sort((a, b) => b.em - a.em)[0]?.nome ?? null;
  return curto && formas.size > 1 ? semNumeros(curto) || curto : curto;
}

// ───────────────────────────── a frase ─────────────────────────────
const NOMES = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const lista = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`);

/** "às terças e quintas", "aos sábados e domingos", "às sextas e aos sábados", "de segunda a sexta", "todos os dias". */
export function diasPorExtenso(dias) {
  if (dias.length === 7) return 'todos os dias';
  if (dias.length === 5 && dias.every((d) => d >= 1 && d <= 5)) return 'de segunda a sexta';
  const as = dias.filter((d) => d >= 1 && d <= 5).map((d) => `${NOMES[d]}s`);
  const aos = dias.filter((d) => d === 6 || d === 0).map((d) => `${NOMES[d]}s`);
  return [as.length ? `às ${lista(as)}` : '', aos.length ? `aos ${lista(aos)}` : ''].filter(Boolean).join(' e ');
}
const relogio = (min) => `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
/** A hora da frase, de meia em meia hora, sem nunca passar para o dia seguinte. */
export function horaPorExtenso(min) {
  const x = min >= 1425 ? 1410 : Math.round(min / 30) * 30;
  if (x === 0) return 'por volta da meia-noite';
  if (x === 720) return 'por volta do meio-dia';
  return `por volta ${Math.floor(x / 60) === 1 ? 'da' : 'das'} ${relogio(x)}`;
}
/** Como pedir o mesmo lembrete de forma que ele se repita sozinho: com a hora exata, sem arredondar. */
export function comoRepetir(p, nome) {
  const dias = p.dias.length === 7 ? 'todo dia' : p.dias.length === 5 && p.dias.every((d) => d >= 1 && d <= 5) ? 'de segunda a sexta' : `${[0, 6].includes(p.dias[0]) ? 'todo' : 'toda'} ${lista(p.dias.map((d) => NOMES[d]))}`;
  return `me lembra ${dias} ${p.min < 120 ? 'à' : 'às'} ${relogio(p.min)} de ${nome.charAt(0).toLowerCase()}${nome.slice(1)}`;
}

/** A proposta pronta: { ids, dias, min, fato, onde, pergunta }. `origem`: 'agenda' | 'lembretes'. */
export function proposta(p, nome, origem) {
  const quando = `${diasPorExtenso(p.dias)}, ${horaPorExtenso(p.min)}`;
  const oque = origem === 'agenda' ? (p.parte ? 'ter algo com' : 'ter') : p.parte ? 'pedir um lembrete com' : 'pedir o lembrete';
  const fato = `costuma ${oque} “${nome}” ${quando}`;
  const umaHoraSo = new Set(p.horas ?? [p.min]).size === 1; // senão a dica criaria o lembrete de um dos dias na hora errada
  return {
    ids: p.ids, dias: p.dias, min: p.min, fato, onde: origem === 'agenda' ? 'na agenda dele' : 'nos lembretes dele',
    pergunta: `Percebi uma coisa que se repete ${origem === 'agenda' ? 'na sua agenda' : 'nos seus lembretes'}: você ${fato}. Quer que eu guarde isso na memória? Responda sim ou não.`
      + (origem === 'lembretes' && !p.parte && umaHoraSo ? `\nSe preferir que eu avise sem você pedir toda vez, diga “${comoRepetir(p, nome)}”.` : ''),
  };
}
/** É a mesma rotina? Uma palavra e um dia em comum, a até uma hora e meia ({ ids, dias, min }). */
export const mesmaRotina = (a, b) => a.ids.some((x) => b.ids.includes(x)) && a.dias.some((d) => b.dias.includes(d)) && Math.abs(a.min - b.min) <= 90;
/** O que fica no histórico da conversa: que ela saiu, sem nenhum detalhe. */
export const NO_HISTORICO = 'Perguntei ao dono se guardo na memória uma coisa da rotina dele que se repete. Os detalhes ficaram só naquela mensagem.';

const DIA_CURTO = ['domin', 'segun', 'terca', 'quart', 'quint', 'sexta', 'sabad'];
/** Alguma lembrança já fala desta coisa, com o dia? */
export function jaConhecida(p, lembrancas, digital = digitalLocal(process.env)) {
  return (Array.isArray(lembrancas) ? lembrancas : []).some((m) => {
    const t = simples(m?.content);
    const ditas = new Set(idsDe(raizesDe(t), digital));
    const dias = new Set(t.split(' ').map((x) => x.slice(0, 5)));
    return p.ids.every((x) => ditas.has(x)) && (/\btod[oa]s? (?:os )?(?:dias?|semanas?)\b/.test(t) || p.dias.some((d) => dias.has(DIA_CURTO[d])));
  });
}

// ───────────────────────────── os pedidos do dono ─────────────────────────────
const VER = '(?:aprender|aprenda|perceber|perceba|observar|observe|olhar|olhe|acompanhar|acompanhe|notar|note)';
const RE_PARA = new RegExp(`^(?:(?:para|pare|parar|chega) de|nao precisa(?: mais)?(?: de)?|nao quero(?: mais)? que (?:voce|vc)) ${VER}(?: mais)? (?:a )?minha rotina(?: mais)?$`);
const RE_VOLTA = new RegExp(`^(?:pode|volta a|volte a|pode voltar a) ${VER} (?:a )?minha rotina(?: de novo| outra vez| novamente)?$`);
const RE_VER = /^(?:me (?:diz|diga|fala|fale|conta|conte) )?(?:o )?(?:que|q) (?:e que )?(?:voce|vc) (?:ja )?(?:aprendeu|percebeu|notou|guardou|sabe) (?:da|sobre a?|na|de) ?minha rotina$/;
/** 'pausar-rotina' | 'retomar-rotina' | 'ver-rotina' | null. Só frase curta e inteira. */
export function reconhecerRotina(texto) {
  const t = simples(texto).replace(/^(?:yui|alice) /, '').replace(/ (?:por favor|pf|ta|ok)$/, '');
  if (!t || t.length > 70) return null;
  return RE_PARA.test(t) ? 'pausar-rotina' : RE_VOLTA.test(t) ? 'retomar-rotina' : RE_VER.test(t) ? 'ver-rotina' : null;
}
export const TEXTO_ROTINA_PAUSEI = 'Combinado, paro de olhar o que se repete na sua rotina e apaguei o que tinha anotado. Quando quiser de volta, é só dizer “pode aprender minha rotina de novo”.';
export const TEXTO_ROTINA_VOLTEI = 'Beleza, volto a perceber o que se repete na sua agenda e nos seus lembretes. Sempre pergunto antes de guardar.';
export const TEXTO_ROTINA_VAZIA = 'Ainda não guardei nada da sua rotina. Quando uma coisa se repetir por umas três semanas na sua agenda ou nos lembretes que você me pede, eu pergunto se guardo.';
/** As rotinas guardadas, com o número para apagar. */
export function listarRotinas(lembrancas) {
  const minhas = (Array.isArray(lembrancas) ? lembrancas : []).filter((m) => m?.source === 'rotina' && m.estado !== 'arquivado').slice(0, 20);
  if (!minhas.length) return TEXTO_ROTINA_VAZIA;
  return `O que guardei da sua rotina, com o seu “sim”:\n${minhas.map((m) => `#${m.id}: ${String(m.content).replace(/^O usuário /, 'você ').slice(0, 200)}`).join('\n')}\nPara apagar uma: “esquece a lembrança #${minhas[0].id}”.`;
}

// ───────────────────────────── a fonte ─────────────────────────────
/** Com a chave desligada (ou depois de desligada), o diário não fica no disco. */
export function apagarDiarioParado(env = process.env) {
  try { fs.rmSync(arquivoDaRotina(env), { force: true }); return true; } catch { return false; }
}

/**
 * @param {{ lerAgenda?: (p: { de: Date, ate: Date }) => Promise<{ fuso: string, eventos: object[] }|null>, lerAvisados?: () => object[], fuso: () => string, arquivo?: string,
 *   digital?: (raiz: string) => string, env?: object, logger?: object }} o
 */
export function criarFonteDaRotina({ lerAgenda = async () => null, lerAvisados = () => [], fuso, env = process.env, arquivo = arquivoDaRotina(env), digital = digitalLocal(env), logger = null }) {
  // o diário dos lembretes que tocaram: [{ em, n, ids, p? }], sem o nome (`p`: era um assunto privado; só derruba o conjunto); `desde`: o que tocou antes disso foi esquecido
  let { diario, desde } = (() => {
    try {
      const b = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
      const bom = (x) => Number.isFinite(x?.em) && Array.isArray(x.ids) && x.ids.length > 0 && x.ids.every((i) => /^[xy]?[0-9a-f]{16}$/.test(i));
      return { diario: (Array.isArray(b?.tocaram) ? b.tocaram : []).filter(bom).slice(-DIARIO_MAX), desde: Number.isFinite(b?.desde) ? b.desde : 0 };
    } catch { return { diario: [], desde: 0 }; }
  })();
  let daUltimaLeitura = null; // { ate, padroes }: o que a agenda mostrou, só em RAM, até a próxima leitura
  const salvar = () => { try { gravarJsonSeguro(arquivo, { versao: 1, ...(desde ? { desde } : {}), tocaram: diario }); } catch (err) { logger?.warn?.(`[Rotina] não consegui gravar o diário (${String(err?.code ?? 'erro').slice(0, 40)}).`); } };
  // um lembrete adiado toca de novo com o mesmo número: conta uma vez só
  const mesmo = (a, b) => a.n === b.n && a.ids.join() === b.ids.join();

  /** Os lembretes do dono que tocaram nas últimas 24 h, com o nome (que só existe aqui, em RAM). Anota os novos. */
  function anotar(t) {
    let avisados = [];
    try { avisados = lerAvisados() ?? []; } catch { avisados = []; }
    const comNome = [];
    for (const r of avisados) {
      const em = Date.parse(r?.at);
      if (!r || r.userId || r.repeat || !Number.isFinite(em) || em > t || em <= desde || t - em >= JANELA_MS) continue;
      const n = Number.isInteger(r.id) ? r.id : em;
      const nome = nomeQueServe(r.text);
      if (nome) { comNome.push({ em, n, ids: idsDe(nome.raizes, digital), nome: nome.nome }); continue; }
      const limpo = nomeLimpo(r.text);
      // "Terapia Paula" não vira pergunta, e "Paula" nas outras semanas também não: fica só a marca, sem a palavra delicada
      const resto = ehAssuntoPrivado(limpo) ? idsDe(raizesDe(limpo.split(' ').filter((x) => !ehAssuntoPrivado(x)).join(' ')), digital).filter((x) => !ehComum(x)) : [];
      if (resto.length) comNome.push({ em, n, ids: resto, p: 1 });
    }
    const novos = comNome.filter((x) => !diario.some((y) => mesmo(x, y)));
    const vivos = [...diario, ...novos.map(({ em, n, ids, p }) => ({ em, n, ids, ...(p ? { p } : {}) }))].filter((x) => t - x.em < JANELA_MS).slice(-DIARIO_MAX);
    if (novos.length || vivos.length !== diario.length) { diario = vivos; salvar(); }
    return comNome;
  }

  return {
    anotar,
    /** A próxima coisa que se repete e ainda não foi perguntada nem está na memória; senão null. `pular({ ids, dias, min })`: já perguntada? */
    async proxima({ agora: t, pular = () => false, lembrancas = [] }) {
      const escolher = (ps, origem) => {
        const p = ps.find((x) => x.nomes.length && !pular(x) && !jaConhecida(x, lembrancas, digital));
        return p ? proposta(p, nomeDoPadrao(p.nomes), origem) : null;
      };
      const comNome = anotar(t);
      const ocorridos = diario.map((x) => { const nome = comNome.find((y) => mesmo(x, y))?.nome; return { ...x, privado: Boolean(x.p), ...(nome ? { nome, palavras: palavrasDe(nome, digital) } : {}) }; });
      const l = escolher(padroes(ocorridos, { agora: t, fuso: fuso() }), 'lembretes');
      if (l) return l;
      if (!daUltimaLeitura || t >= daUltimaLeitura.ate) {
        let lida = null;
        try { lida = await lerAgenda({ de: new Date(t - JANELA_MS), ate: new Date(t) }); } catch { lida = null; }
        const ocorrencias = daAgenda(lida?.eventos).filter((o) => Number.isFinite(o.em)).map((o) => {
          const nome = nomeQueServe(o.titulo);
          // o assunto privado entra na conta só para derrubar o conjunto ("Terapia Dra. Paula" e, na outra semana, "Paula")
          return nome ? { em: o.em, ids: idsDe(nome.raizes, digital), nome: nome.nome, palavras: palavrasDe(nome.nome, digital) } : { em: o.em, ids: idsDe(raizesDe(nomeLimpo(o.titulo)), digital), privado: true };
        });
        daUltimaLeitura = { ate: t + (lida ? LEITURA_VALE_MS : ESPERA_DA_FALHA_MS), padroes: lida ? padroes(ocorrencias, { agora: t, fuso: lida.fuso || fuso() }) : [] };
      }
      return escolher(daUltimaLeitura.padroes, 'agenda');
    },
    /** O dono mandou esquecer tudo, ou parar: some o que foi anotado, e o que tocou até agora não volta. */
    esquecer(t = Date.now()) { desde = t; diario = []; daUltimaLeitura = null; salvar(); },
  };
}
