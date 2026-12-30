// MUDAR, CANCELAR E APAGAR NO GOOGLE PELO LAÇO DA DM (30/12/2026).
//
// O caso: na DM, o modelo não tinha ferramenta para mudar nem cancelar um evento. As frases exatas ("cancela o evento X") eram do código; nas outras ("cancela a das 10h", "isso, muda")
// ele prometia "o sistema vai te mandar a confirmação" e, depois do "sim", dizia "Feito!" sem nada ter acontecido.
//
// Aqui o modelo ganha as ferramentas que só PREPARAM (mudar, mudar a cor, cancelar e apagar): acham o item no Google e guardam a mudança. Quem escreve a proposta e executa é o assistente da escrita
// (assistenteEscrita.js), o MESMO das frases exatas: uma proposta com o antes e o depois, o "sim" do dono, a política, a execução pela fachada e a releitura no Google.
// Existem só na DM do dono (não entram nas ferramentas do Desktop nem do celular) e só com YUI_GOOGLE_ESCRITA, YUI_GOOGLE_ALTERAR e a leitura do Google liberada (portao.js), porque
// o nome dos eventos parecidos vai ao modelo para ele saber qual é.
import { escritaLigada, alterarLigado, googleLigado, fusoDoGoogle } from '../integrations/google/config.js';
import { portaoDoRecurso } from '../integrations/google/portao.js';
import { assistenteDoProcesso, lerDia } from '../integrations/google/assistenteEscrita.js';
import { lerCor, LISTA_DE_CORES, TEXTO_CORES } from '../integrations/google/cor.js';

const DIA = { type: 'string', maxLength: 20, description: 'AAAA-MM-DD' };
const HORA = { type: 'string', maxLength: 8, description: 'HH:MM' };
const TITULO = { type: 'string', maxLength: 300 };
const SO_PREPARA = 'Só PREPARA: o sistema mostra ao dono o que vai mudar e faz depois do "sim" dele. Não escreva a confirmação e não diga que fez.';
const ONDE_ESTA = '"titulo": o nome dele (um pedaço serve). "dia" e "hora": onde ele está HOJE na agenda; mande sempre que souber.';

const FERRAMENTAS = Object.freeze({
  yui_google_agenda_alterar: {
    recurso: 'agenda', required: ['titulo'],
    descricao: `Muda o dia, o horário ou a duração de um evento que JÁ está na Agenda do Google do dono. Use também quando ele disser que algo está no horário errado ou em cima de outra coisa. ${ONDE_ESTA} "novo_dia", "nova_hora" e "nova_duracao_min": para onde vai (mande só o que muda). ${SO_PREPARA}`,
    props: { titulo: TITULO, dia: DIA, hora: HORA, novo_dia: DIA, nova_hora: HORA, nova_duracao_min: { type: 'integer', minimum: 5, maximum: 1440 } },
  },
  yui_google_agenda_cor: {
    recurso: 'agenda', required: ['titulo', 'cor'],
    descricao: `Muda a cor de um evento que JÁ está na Agenda do Google do dono. "cor": ${LISTA_DE_CORES}, ou "padrão" para tirar a cor. ${ONDE_ESTA} Num evento que se repete, a cor vale só para o "dia" mandado; para mudar todas as repetições, mande "repeticoes" = "todas". ${SO_PREPARA}`,
    props: { titulo: TITULO, cor: { type: 'string', maxLength: 40 }, dia: DIA, hora: HORA, repeticoes: { type: 'string', enum: ['so_esta', 'todas'], sinonimos: { 'so esta': 'so_esta', toda: 'todas', todos: 'todas', serie: 'todas' } } },
  },
  yui_google_agenda_cancelar: {
    recurso: 'agenda', required: [],
    descricao: `Cancela um evento da Agenda do Google do dono. ${ONDE_ESTA} Sem saber o nome, mande "dia" e "hora". ${SO_PREPARA}`,
    props: { titulo: TITULO, dia: DIA, hora: HORA },
  },
  yui_google_tarefas_apagar: {
    recurso: 'tarefas', required: ['titulo'],
    descricao: `Apaga uma tarefa pendente do Google Tarefas do dono (para marcar como feita, use yui_google_tarefas_concluir). "titulo": o nome dela (um pedaço serve). ${SO_PREPARA}`,
    props: { titulo: TITULO },
  },
});
export const FERRAMENTAS_DE_MUDANCA = Object.freeze(Object.keys(FERRAMENTAS));

const falha = (texto) => ({ ok: false, conteudo: `Nada foi preparado. ${texto}`, texto });
const normal = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Alguns modelos mandam "repeticoes": true, e o esquema só tem texto. */
const repeticoesEmTexto = (argumentos) => {
  let a = argumentos;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return argumentos; } }
  return typeof a?.repeticoes === 'boolean' ? { ...a, repeticoes: a.repeticoes ? 'todas' : 'so_esta' } : argumentos;
};
/** "10:00", "10h", "10h30", "10" -> { h, m }; null = não é uma hora. */
export function lerHora(texto) {
  const m = /^(\d{1,2})(?:(?::|h)(\d{2})?)?(?:\s*h(?:oras?)?)?$/.exec(normal(texto));
  if (!m) return null;
  const [h, min] = [Number(m[1]), Number(m[2] ?? 0)];
  return h <= 23 && min <= 59 ? { h, m: min } : null;
}

/**
 * @param {{ lerArgumentos: Function, env?: object, assistente?: object, agora?: () => Date, portao?: Function }} deps  `lerArgumentos`: o das ferramentas do servidor, entregue pelo laço
 *   (no cérebro só ele importa aquele arquivo); `assistente`: o de criarAssistenteDeEscrita (padrão: o do processo)
 */
export function criarMudancasDoGoogle({ lerArgumentos, env = process.env, assistente = null, agora = () => new Date(), portao = portaoDoRecurso } = {}) {
  const pegar = async () => assistente ?? assistenteDoProcesso(env);
  const liberado = (recurso) => escritaLigada(env) && googleLigado(env) && portao({ recurso, env }).liberado === true;

  /** O dia que o modelo mandou (AAAA-MM-DD, ou "hoje", "sexta", "31/12") em AAAA-MM-DD. @returns {{ dia: string|null } | { erro: string }} */
  function lerDiaDoModelo(texto, fuso) {
    if (!texto) return { dia: null };
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto) && !Number.isNaN(Date.parse(texto))) return { dia: texto };
    const d = lerDia(normal(texto), agora(), fuso);
    if (d?.erro) return { erro: `O dia "${texto.slice(0, 20)}" já passou.` };
    return d?.dia ? { dia: d.dia } : { erro: `Não entendi o dia "${texto.slice(0, 20)}": use AAAA-MM-DD.` };
  }

  function pedidoDe(nome, a) {
    if (nome === 'yui_google_tarefas_apagar') return { tipo: 'apagar-tarefa', titulo: a.titulo };
    const fuso = fusoDoGoogle(env);
    const horas = {};
    for (const k of ['hora', 'nova_hora']) if (a[k]) { horas[k] = lerHora(a[k]); if (!horas[k]) return { erro: `Não entendi a hora "${a[k]}": use HH:MM.` }; }
    const dia = lerDiaDoModelo(a.dia, fuso);
    if (dia.erro) return dia;
    const onde = { titulo: a.titulo ?? '', dia: dia.dia, ...(horas.hora ? { hora: horas.hora } : {}) };
    if (nome === 'yui_google_agenda_cancelar') {
      if (!a.titulo && !horas.hora) return { erro: 'Falta o nome do evento, ou o dia e a hora em que ele começa.' };
      return { tipo: 'cancelar-evento', ...onde, ...(a.titulo ? {} : { semTitulo: true }) };
    }
    if (nome === 'yui_google_agenda_cor') {
      const cor = lerCor(a.cor);
      return cor?.id ? { tipo: 'cor', ...onde, cor, ...(a.repeticoes ? { serie: a.repeticoes === 'todas' } : {}) } : { erro: `O Google Agenda não tem a cor "${a.cor.slice(0, 40)}". ${TEXTO_CORES}` };
    }
    const novo = lerDiaDoModelo(a.novo_dia, fuso);
    if (novo.erro) return novo;
    if (!novo.dia && !horas.nova_hora && !a.nova_duracao_min) return { erro: 'Falta para onde mudar: mande "novo_dia", "nova_hora" ou "nova_duracao_min".' };
    return { tipo: 'remarcar', ...onde, destino: { dia: novo.dia, hora: horas.nova_hora ?? null }, ...(a.nova_duracao_min ? { duracaoMin: a.nova_duracao_min } : {}) };
  }

  return {
    /** As ferramentas disponíveis AGORA, no formato OpenAI. */
    async definicoes() {
      if (!escritaLigada(env) || !alterarLigado(env) || !googleLigado(env)) return [];
      let a;
      try { a = await pegar(); } catch { return []; }
      return Object.entries(FERRAMENTAS).filter(([, f]) => liberado(f.recurso) && a.podeEscrever(f.recurso))
        .map(([name, f]) => ({ type: 'function', function: { name, description: f.descricao, parameters: { type: 'object', properties: f.props, ...(f.required.length ? { required: f.required } : {}), additionalProperties: false } } }));
    },
    /**
     * Acha o item e prepara a mudança. Nada é escrito nem proposto. Nunca lança.
     * @returns {Promise<{ ok: true, conteudo: string, chave: string, mudanca: object } | { ok: false, conteudo: string, texto: string }>}  `texto`: o motivo, para o dono
     */
    async preparar(nome, argumentos) {
      const f = FERRAMENTAS[nome];
      if (!f) return falha('Essa ferramenta não existe.');
      let alt;
      try { alt = pedidoDe(nome, lerArgumentos(f.props, f.required, repeticoesEmTexto(argumentos))); } catch (err) { return falha(err?.expor ? err.message : 'Os argumentos não servem.'); }
      if (alt.erro) return falha(alt.erro);
      try {
        const r = await (await pegar()).prepararMudanca(alt, agora());
        if (!r.ok) return { ...falha(r.texto), conteudo: `Nada foi preparado. ${r.texto}\nSe a lista acima mostra o certo, chame de novo com o nome, o dia e a hora dele; se não der para saber, pergunte ao dono.` };
        const { item, rotulo } = r.mudanca;
        return { ok: true, chave: `${item.params.eventoId ?? item.params.tarefaId}${nome === 'yui_google_agenda_cor' ? '#cor' : ''}`, mudanca: r.mudanca, conteudo: `Preparado, ainda NÃO feito. ${rotulo}: ${item.linha.replace(/\*\*/g, '"')}. O sistema mostra a confirmação ao dono junto da sua resposta. Falta outra mudança? Prepare agora.` };
      } catch { return falha('Não consegui ler o Google agora.'); }
    },
    /** A proposta única das mudanças preparadas (confirma com "sim"). @returns {Promise<{ text: string, proposta?: object[] }>} */
    async propor(userId, mudancas, canal) { return (await pegar()).proporMudancas(userId, mudancas, canal); },
    /** Já existe evento com esse nome no mesmo dia? O aviso para o modelo, ou null (não existe, ou não deu para ler). */
    async repetido(argumentos) {
      if (!alterarLigado(env)) return null; // sem a ferramenta de mudar, não há outra coisa a sugerir
      if (!liberado('agenda')) return null;
      try {
        const a = typeof argumentos === 'string' ? JSON.parse(argumentos) : argumentos;
        const dia = /^(\d{4}-\d{2}-\d{2})[ T]/.exec(String(a?.inicio ?? ''))?.[1];
        const titulo = String(a?.titulo ?? '').trim();
        if (!dia || !titulo) return null;
        const assist = await pegar();
        if (!assist.podeEscrever('agenda')) return null;
        const iguais = await assist.mesmoNomeNoDia(titulo, dia, agora());
        if (!iguais.length) return null;
        return `Não criei ainda: nesse dia já existe ${iguais.slice(0, 3).map((e) => `"${e.titulo}"${e.hora ? ` às ${e.hora}` : ' (dia inteiro)'}`).join(', ')}. Se é o mesmo compromisso em outro horário, use yui_google_agenda_alterar. Se o dono quer mesmo mais um, repita esta mesma chamada que eu crio.`;
      } catch { return null; }
    },
    /** O que o dono pediu e a Yui respondeu por código nesta conversa, nos últimos 10 min (não entra no histórico da IA). */
    async trocas(userId, canal) { try { return escritaLigada(env) ? (await pegar()).trocas(userId, canal) : []; } catch { return []; } },
  };
}
