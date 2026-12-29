/**
 * Ler e resumir o WhatsApp: escolhe o período e a conversa e monta a resposta. Cabeçalhos, nomes, contagens e ordem são daqui; a IA só
 * devolve o texto de cada conversa. O que veio de fora (e o que a IA escreveu) é neutralizado antes de aparecer.
 * As respostas saem SEM a marca: quem põe é o serviço. Nada daqui vai para log.
 */
import { fusoDoDono, partesNoFuso, inicioDoDia, somarDias, chaveDoDia } from '../fuso.js';
import { juntarContatos, procurarContato, temNoNome } from './contatos.js';
import { limparTexto, limparNome, rotuloDoContato, finalDoNumero } from './texto.js';

export const MAX_NA_DM = 1800;
export const MAX_NO_APP = 6000;
export const MAX_CONVERSAS = 12;
const MAX_MENSAGENS = 500;
const LITERAL = Object.freeze({ mensagens: 6, caracteres: 800 });
const MAX_AUDIOS = 5;
const DIA_MS = 24 * 60 * 60_000;
const FOLGA_MS = 10 * 60_000; // mensagem que chega atrasada, com hora de antes do último resumo
const ATE_DORMIR = 3; // antes das 3h, "amanhã" é depois de dormir
const chaveDe = (m) => `${m.conversa}|${m.id}`;

const MIDIA = Object.freeze({
  foto: 'foto', video: 'vídeo', audio: 'áudio', documento: 'documento', figurinha: 'figurinha', localizacao: 'localização', contato: 'contato', enquete: 'enquete',
});

const PERIODOS = Object.freeze({ hoje: 'de hoje', ontem: 'de ontem', dia: 'das últimas 24 horas', semana: 'dos últimos 7 dias' });

export const FRASES = Object.freeze({
  falha: 'Não consegui ler o WhatsApp agora. Tente de novo em um minuto.',
  semResumo: 'Não consegui resumir agora.',
  caiu: 'A conexão do WhatsApp caiu; isto é o que eu tinha.',
  cortado: '(Não coube tudo aqui.)',
});

/** Texto de fora numa linha: não abre bloco de código, não marca ninguém, não esconde link e não passa por aviso de progresso na DM. */
export function neutralizar(texto) {
  return limparTexto(texto)
    .replace(/\s+/g, ' ')
    .replace(/`{2,}/g, "'")
    .replace(/@(?=everyone|here)/gi, '@\u200B')
    .replace(/<(?=[@#:/!&a-z])/gi, '‹')
    .replace(/\]\s*\(/g, '] (')
    .replace(/Processando\.\.\./g, 'Processando…');
}

/** O resumo é texto de IA sobre texto de terceiros: nele não passa link nenhum. */
export function semLink(texto) {
  return neutralizar(String(texto ?? '')
    .replace(/!?\[([^\]]*)\]\s*\([^)]*\)/g, '$1')
    .replace(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)\S+/gi, '[link]')
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, '[e-mail]'))
    .replace(/^(?:-#|[#>])[#> -]*/, '')
    // no resumo da programadora "[User]:" no começo da linha abre outra fala, e o resto sairia sem a marca
    .replace(/^\[(?= *(?:user|assistant|tool))/i, '(');
}

// quem se chama "Você" passaria pelo dono, aqui e para a IA
const nomeSeguro = (n) => (String(n ?? '').normalize('NFKD').replace(/\P{L}/gu, '').toLowerCase() === 'voce' ? 'alguém de nome "Você"' : semLink(limparNome(n)));
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

/** O intervalo no fuso do dono. Sem período: uma conversa mostra tudo o que há; o geral, o último dia. */
function intervalo(periodo, comAlvo, agora, fuso) {
  const p = partesNoFuso(agora, fuso);
  const meiaNoite = ({ ano, mes, dia }) => inicioDoDia(ano, mes, dia, fuso).getTime();
  if (periodo === 'hoje') return { desde: meiaNoite(p), ate: agora, nome: PERIODOS.hoje };
  if (periodo === 'ontem') return { desde: meiaNoite(somarDias(p, -1)), ate: meiaNoite(p) - 1, nome: PERIODOS.ontem };
  if (periodo === 'novas' || !comAlvo) return { desde: agora - DIA_MS, ate: agora, nome: PERIODOS.dia };
  return { desde: agora - 7 * DIA_MS, ate: agora, nome: PERIODOS.semana };
}

/** Os contatos juntados, achados por qualquer endereço da pessoa. */
function indexar(lista) {
  const juntos = juntarContatos(lista);
  const porId = new Map();
  const chaves = (c) => [c.id, c.lid, c.numero && !c.grupo ? `${c.numero}@s.whatsapp.net` : null].filter(Boolean);
  for (const c of juntos) for (const k of chaves(c)) porId.set(k, c);
  for (const c of lista) {
    const junto = chaves(c).map((k) => porId.get(k)).find(Boolean);
    if (junto) porId.set(c.id, junto);
  }
  return { juntos, porId };
}

/** Para LER vale também quem não está na agenda, pelo nome que a própria pessoa escolheu; o da agenda tem a vez. */
function procurar(juntos, alvo, grupo) {
  const pedido = { para: alvo, grupo, exato: true };
  const naAgenda = procurarContato(juntos, pedido);
  if (naAgenda.tipo === 'um' || naAgenda.tipo === 'varios') return naAgenda;
  return procurarContato(juntos.map((c) => ({ ...c, nome: c.nome || c.nomePublico })), pedido);
}

/**
 * @param {{ adaptador: object, resumir?: Function, agora?: () => number, env?: object, fraseDoEstado?: (estado: object) => string }} deps
 * @returns async ({ pedido, superficie }) => ({ tratado: boolean, texto: string })
 */
export function criarLeitor({ adaptador, resumir = null, agora = Date.now, env = process.env, fraseDoEstado = () => 'O WhatsApp não está conectado.' }) {
  const NAO = Object.freeze({ tratado: false, texto: '' });

  const buscar = async (p) => {
    const r = await adaptador.mensagens(p);
    return { mensagens: [...r.mensagens].sort((a, b) => a.quando - b.quando), mais: r.mais === true };
  };

  /** Corta em linha inteira e avisa. */
  function caber(linhas, max) {
    const tudo = linhas.join('\n');
    if (tudo.length <= max) return tudo;
    const sobram = [];
    let usado = FRASES.cortado.length;
    for (const l of linhas) {
      if (usado + l.length + 1 > max) break;
      sobram.push(l);
      usado += l.length + 1;
    }
    return [...sobram, FRASES.cortado].join('\n');
  }

  function quando(ms, fuso, comDia) {
    const p = partesNoFuso(ms, fuso);
    const dois = (n) => String(n).padStart(2, '0');
    const hora = `${dois(p.hora)}:${dois(p.minuto)}`;
    return comDia ? `${dois(p.dia)}/${dois(p.mes)} ${hora}` : hora;
  }

  const corpo = (m) => [m.midia ? `[${MIDIA[m.midia] ?? 'anexo'}]` : '', m.texto ?? ''].filter(Boolean).join(' ');

  function quemEscreveu(m, porId) {
    if (m.minha) return 'Você';
    const c = porId.get(m.autor);
    const fim = finalDoNumero(c?.numero ?? String(m.autor).split('@')[0]);
    return nomeSeguro(c?.nome || m.autorNome || c?.nomePublico || (fim && !String(m.autor).endsWith('@lid') ? `final ${fim}` : 'alguém'));
  }

  /** Uma conversa com o que o código sabe dela: o contato (ou o que as mensagens dizem) e as contagens. */
  function conversaDe(id, mensagens, porId) {
    const grupo = String(id).endsWith('@g.us');
    const contato = porId.get(id) ?? {
      id, grupo, nome: null, numero: grupo || String(id).endsWith('@lid') ? null : String(id).split('@')[0],
      nomePublico: grupo ? null : mensagens.find((m) => !m.minha && m.autorNome)?.autorNome ?? null,
    };
    const nome = nomeSeguro(contato.nome || contato.nomePublico);
    return {
      contato, grupo, mensagens, nome,
      titulo: grupo ? `grupo ${nome}` : nome,
      recebidas: mensagens.filter((m) => !m.minha).length,
      ultima: mensagens[mensagens.length - 1].quando,
    };
  }

  const contagem = (c) => plural(c.recebidas || c.mensagens.length, 'mensagem', 'mensagens');

  async function paraIa(conversas, porId, fuso, t) {
    if (!resumir) return null;
    try {
      const r = await resumir(conversas.map((c, i) => ({
        n: i + 1, tipo: c.grupo ? 'grupo' : 'pessoa', nome: c.nome, hoje: chaveDoDia(t, fuso),
        mensagens: c.mensagens.map((m) => ({ quem: quemEscreveu(m, porId), quando: quando(m.quando, fuso, true), dia: chaveDoDia(m.quando, fuso), madrugada: partesNoFuso(m.quando, fuso).hora < ATE_DORMIR, texto: corpo(m), ...(m.midia === 'audio' && m.texto ? { audio: true } : {}) })),
      })));
      return r?.ok === true && Array.isArray(r.itens) ? r : null;
    } catch {
      return null;
    }
  }

  /**
   * O resumo pronto: pessoas antes de grupos e, dentro, primeiro o que pede resposta. `todas` já vem na ordem de leitura.
   * `feito` diz se a IA respondeu; `fora` são as conversas que não entraram.
   */
  async function resumo(todas, { cabeca, porId, fuso, max, mais, t }) {
    const lidas = todas.slice(0, MAX_CONVERSAS);
    const r = await paraIa(lidas, porId, fuso, t);
    if (!r) {
      const linhas = [...cabeca, FRASES.semResumo, ...todas.map((c) => `${c.titulo}: ${contagem(c)}`)];
      return { texto: caber(linhas, max), feito: false, fora: [] };
    }
    const porNumero = new Map(r.itens.map((it) => [it.n, it]));
    const cortadas = new Set(r.cortadas ?? []);
    const itens = lidas.map((c, i) => ({ c, it: porNumero.get(i + 1), cortada: cortadas.has(i + 1) }))
      .sort((a, b) => Number(a.c.grupo) - Number(b.c.grupo) || Number(b.it?.pedeResposta === true) - Number(a.it?.pedeResposta === true));
    const blocos = itens.map(({ c, it, cortada }) => ({
      c,
      linhas: [
        `**${c.titulo}** (${contagem(c)}${it?.pedeResposta ? ', pede resposta' : ''})`,
        (it && semLink(it.resumo)) || 'Sem resumo desta.',
        ...(cortada || (mais && todas.length === 1) ? ['Li só as mensagens mais recentes desta.'] : []),
      ],
    }));

    const avisoDeMais = mais && todas.length > 1 ? ['Há mais mensagens do que eu leio de uma vez; li as mais recentes.'] : [];
    // a frase sugerida tem de ser reconhecida por pedido.js
    const rodape = (dentro, fora) => (fora.length ? [`Li ${dentro} de ${plural(todas.length, 'conversa', 'conversas')}. Para o resto, peça: mais do zap`] : []);
    let cabem = blocos.length;
    let linhas;
    let fora;
    do {
      const dentro = blocos.slice(0, cabem);
      fora = [...blocos.slice(cabem).map((b) => b.c), ...todas.slice(MAX_CONVERSAS)];
      linhas = [...cabeca];
      let secao = null;
      for (const b of dentro) {
        const nova = b.c.grupo ? '**Grupos**' : '**Pessoas**';
        if (todas.length > 1 && nova !== secao) linhas.push('', nova);
        secao = nova;
        linhas.push(...b.linhas);
      }
      linhas.push(...avisoDeMais, ...rodape(dentro.length, fora));
      cabem -= 1;
    } while (linhas.join('\n').length > max && cabem > 0);
    return { texto: caber(linhas, max), feito: true, fora };
  }

  /** "transcreve o áudio da Ana": o que foi dito, sem IA. O texto que não cabe é cortado, nunca a mensagem inteira. null = não há áudio. */
  function osAudios(mensagens, { quantos, cabeca, porId, fuso, max, t, geral, de = null }) {
    const audios = mensagens.filter((m) => m.midia === 'audio' && !m.minha && (!de || temNoNome(quemEscreveu(m, porId), de))).slice(-quantos);
    if (!audios.length) return null;
    const comDia = chaveDoDia(audios[0].quando, fuso) !== chaveDoDia(t, fuso);
    const inicios = audios.map((m) => {
      const grupo = geral && String(m.conversa).endsWith('@g.us') ? porId.get(m.conversa) : null;
      const onde = grupo ? ` (grupo ${nomeSeguro(grupo.nome || grupo.nomePublico)})` : '';
      return `[${quando(m.quando, fuso, comDia)}] ${quemEscreveu(m, porId)}${onde}: `;
    });
    // cada áudio com a mesma parte do que sobra; os 2 são a reticência e a quebra de linha
    const espaco = Math.floor((max - [...cabeca, FRASES.cortado, ...inicios].join('\n').length) / audios.length) - 2;
    let cortou = false;
    const linhas = audios.map((m, i) => {
      const dito = m.texto ? neutralizar(m.texto) : '(áudio ainda sem texto)';
      const cabe = dito.length <= espaco;
      cortou ||= !cabe || m.cortado;
      return `${inicios[i]}${cabe ? dito : `${dito.slice(0, espaco).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…`}`;
    });
    return caber([...cabeca, ...linhas, ...(cortou ? [FRASES.cortado] : [])], max);
  }

  /** As conversas com algo recebido, na ordem de leitura: pessoas antes de grupos, a mais recente primeiro. */
  function agrupar(mensagens, porId) {
    const porConversa = new Map();
    for (const m of mensagens) {
      const chave = porId.get(m.conversa)?.id ?? m.conversa;
      if (!porConversa.has(chave)) porConversa.set(chave, []);
      porConversa.get(chave).push(m);
    }
    return [...porConversa].map(([id, lista]) => conversaDe(id, lista, porId)).filter((c) => c.recebidas > 0)
      .sort((a, b) => Number(a.grupo) - Number(b.grupo) || b.ultima - a.ultima);
  }

  const contarTudo = (todas) => {
    const total = todas.reduce((s, c) => s + c.recebidas, 0);
    return `${plural(todas.length, 'conversa', 'conversas')}, ${plural(total, 'mensagem recebida', 'mensagens recebidas')}.`;
  };

  // só horas e ids de conversa, só em RAM: nada de conteúdo, e um reinício esquece
  let marca = null; // o último resumo geral que vale para o "desde então"
  let vistas = new Set(); // as mensagens dos minutos finais dele: a que chegou atrasada, com hora de antes, não está aqui e ainda entra nas novas
  let ultimoGeral = null;
  const pendentes = new Map(); // id da conversa -> { chaves, desde, ate, primeira, em } do que ficou de fora (`primeira`: a hora da mensagem mais antiga)

  /** Junta o que ficou de fora ao que já esperava; sai só o que este resumo cobriu por inteiro. */
  function anotarFora(todas, fora, desde, ate, t) {
    const deFora = new Set(fora);
    for (const c of todas) {
      const id = c.contato.id;
      const p = pendentes.get(id);
      if (deFora.has(c)) {
        pendentes.set(id, {
          chaves: new Set([...(p?.chaves ?? []), ...c.mensagens.map((m) => m.conversa)]),
          desde: Math.min(desde, p?.desde ?? desde), ate: Math.max(ate, p?.ate ?? ate),
          primeira: Math.min(c.mensagens[0].quando, p?.primeira ?? Infinity), em: t,
        });
      } else if (p && desde <= p.primeira && ate >= p.ate) pendentes.delete(id);
    }
  }

  /** "mais do zap": só o que o último resumo geral deixou de fora. */
  async function resto({ porId, fuso, max, cabeca, t }) {
    const mensagens = [];
    let mais = false;
    for (const p of pendentes.values()) {
      for (const conversa of p.chaves) {
        const r = await buscar({ conversa, desde: p.desde, ate: p.ate, limite: MAX_MENSAGENS });
        mensagens.push(...r.mensagens);
        mais ||= r.mais;
      }
    }
    const todas = agrupar(mensagens.sort((a, b) => a.quando - b.quando), porId);
    if (!todas.length) {
      pendentes.clear();
      return null;
    }
    cabeca.push(`WhatsApp, o que tinha ficado de fora: ${contarTudo(todas)}`);
    const r = await resumo(todas, { cabeca, porId, fuso, max, mais, t });
    if (r.feito) {
      const faltam = new Set(r.fora.map((c) => c.contato.id));
      for (const id of [...pendentes.keys()]) if (!faltam.has(id)) pendentes.delete(id);
    }
    return r.texto;
  }

  async function ler(pedido, superficie) {
    const fraco = pedido.forte !== true;
    const responder = (texto) => ({ tratado: true, texto });
    const max = superficie === 'dm' ? MAX_NA_DM : MAX_NO_APP;
    const fuso = fusoDoDono(env);
    const t = agora();
    const comAlvo = Boolean(pedido.alvo);
    const soAudios = pedido.audio === 'um' || pedido.audio === 'varios'; // "resume os áudios" é o resumo de sempre, que já os conta
    for (const [id, p] of pendentes) if (t - p.em > DIA_MS) pendentes.delete(id);
    // sem resumo recente (ou logo após reiniciar), o "resto" é o pedido geral
    const soOResto = !comAlvo && pedido.resto === true && ultimoGeral !== null && t - ultimoGeral < DIA_MS;

    const estado = await adaptador.estado();
    const caiu = estado?.conectado !== true;
    const semLigacao = () => (fraco ? NAO : responder(fraseDoEstado(estado)));
    if (caiu && estado?.motivo !== 'esperando' && estado?.motivo !== 'conectando') return semLigacao();

    const { juntos, porId } = indexar(await adaptador.contatos());
    const cabeca = caiu ? [FRASES.caiu] : [];
    if (soOResto && pendentes.size) {
      const texto = await resto({ porId, fuso, max, cabeca, t });
      if (texto !== null) return responder(texto);
    }
    const qual = soOResto ? 'novas' : pedido.periodo; // nada ficou de fora: "tem mais?" é o que chegou depois
    const janela = intervalo(qual, comAlvo, t, fuso);
    const { ate, nome: periodo } = janela;
    const desdeAMarca = !comAlvo && !soAudios && qual === 'novas' && marca !== null && t - marca < DIA_MS;
    const desde = desdeAMarca ? marca + 1 - FOLGA_MS : janela.desde;

    if (!comAlvo) {
      const { mensagens: achadas, mais } = await buscar({ conversa: null, desde, ate, limite: MAX_MENSAGENS });
      if (soAudios) {
        const audios = osAudios(achadas, { quantos: MAX_AUDIOS, cabeca: [...cabeca, `WhatsApp, áudios ${periodo}:`], porId, fuso, max, t, geral: true });
        return responder(audios ?? [...cabeca, `Não há áudio recebido no WhatsApp ${periodo}.`].join('\n'));
      }
      const mensagens = desdeAMarca ? achadas.filter((m) => m.quando > marca || !vistas.has(chaveDe(m))) : achadas;
      const todas = agrupar(mensagens, porId);
      if (!todas.length) {
        if (caiu && !mensagens.length) return semLigacao();
        const vazio = soOResto ? 'Não ficou nada de fora no último resumo do WhatsApp.' : null;
        const nada = desdeAMarca
          ? vazio ?? `Nada de novo no WhatsApp desde o resumo das ${quando(marca, fuso, false)}. Para rever as últimas 24 horas, peça: resume meu zap`
          : `Não há mensagens recebidas no WhatsApp ${periodo}.`;
        return responder([...cabeca, nada].join('\n'));
      }
      cabeca.push(`WhatsApp ${desdeAMarca ? `desde o último resumo, às ${quando(marca, fuso, false)}` : periodo}: ${contarTudo(todas)}`);
      const r = await resumo(todas, { cabeca, porId, fuso, max, mais, t });
      if (r.feito) {
        ultimoGeral = t;
        anotarFora(todas, r.fora, desdeAMarca ? Math.min(marca + 1, mensagens[0].quando) : desde, ate, t);
        // a marca só anda se este resumo começou onde o anterior parou ("hoje" pode deixar a noite de ontem para trás);
        // com a conexão caída ainda pode chegar mensagem de antes de agora, e ela também não anda
        const semBuraco = desde <= (marca !== null && t - marca < DIA_MS ? marca - FOLGA_MS : t - DIA_MS) + 1;
        if (qual !== 'ontem' && semBuraco && !caiu) {
          marca = t;
          vistas = new Set(achadas.filter((m) => m.quando > t - FOLGA_MS).map(chaveDe));
        }
      }
      return responder(r.texto);
    }

    const achado = procurar(juntos, pedido.alvo, pedido.grupo === true);
    if (achado.tipo !== 'um' && achado.tipo !== 'varios') {
      return fraco ? NAO : responder(`Não achei "${nomeSeguro(pedido.alvo)}" ${pedido.grupo ? 'nos seus grupos' : 'nos seus contatos'} do WhatsApp.`);
    }

    // "tem mensagem guardada" olha os 7 dias; "no período" é o que o pedido quer
    const temEm = async (c, de, para) => {
      for (const conversa of [c.id, c.lid].filter(Boolean)) {
        if ((await buscar({ conversa, desde: de, ate: para, limite: 1 })).mensagens.length) return true;
      }
      return false;
    };
    const algumGuardado = async (lista) => {
      for (const c of lista) if (await temEm(c, t - 7 * DIA_MS, t)) return true;
      return false;
    };

    let contato = achado.contato ?? null;
    if (!contato) {
      const comMensagem = [];
      for (const c of achado.contatos) if (await temEm(c, desde, ate)) comMensagem.push(c);
      const todosVistos = achado.total === achado.contatos.length;
      if (todosVistos && comMensagem.length === 1) [contato] = comMensagem;
      else {
        if (fraco && !(await algumGuardado(achado.contatos))) return NAO;
        if (caiu && !(await algumGuardado(achado.contatos))) return semLigacao();
        const opcoes = comMensagem.length > 1 ? comMensagem : achado.contatos;
        return responder([
          ...cabeca, `Achei mais de um "${nomeSeguro(pedido.alvo)}". Peça de novo com o nome mais completo:`,
          ...opcoes.map((c) => `- ${semLink(rotuloDoContato(c))}`),
        ].join('\n'));
      }
    }

    let lidas = await buscar({ conversa: contato.id, desde, ate, limite: MAX_MENSAGENS });
    if (!lidas.mensagens.length && contato.lid) lidas = await buscar({ conversa: contato.lid, desde, ate, limite: MAX_MENSAGENS });
    const nome = nomeSeguro(contato.nome || contato.nomePublico);
    const titulo = contato.grupo ? `grupo ${nome}` : nome;
    if (!lidas.mensagens.length) {
      const guardado = await temEm(contato, t - 7 * DIA_MS, t);
      if (fraco && !guardado) return NAO;
      if (caiu && !guardado) return semLigacao();
      return responder([...cabeca, `Não há mensagens ${contato.grupo ? 'no' : 'de'} ${titulo} ${periodo} no que eu guardei.`].join('\n'));
    }

    const { mensagens, mais } = lidas;
    if (soAudios) {
      const deQuem = pedido.de ? `de "${nomeSeguro(pedido.de)}" ` : '';
      const audios = osAudios(mensagens, { quantos: pedido.audio === 'um' ? 1 : MAX_AUDIOS, cabeca: [...cabeca, `WhatsApp, ${titulo}, ${periodo}:`], porId, fuso, max, t, geral: false, de: pedido.de });
      if (audios) return responder(audios);
      return fraco && !mensagens.some((m) => m.midia === 'audio') ? NAO : responder([...cabeca, `Não há áudio ${deQuem}${contato.grupo ? 'no' : 'de'} ${titulo} ${periodo} no que eu guardei.`].join('\n'));
    }
    const soma = mensagens.reduce((s, m) => s + String(m.texto ?? '').length, 0);
    if (!mais && mensagens.length <= LITERAL.mensagens && soma <= LITERAL.caracteres) {
      const comDia = chaveDoDia(mensagens[0].quando, fuso) !== chaveDoDia(t, fuso);
      return responder(caber([
        ...cabeca, `WhatsApp, ${titulo}, ${periodo}:`,
        ...mensagens.map((m) => `[${quando(m.quando, fuso, comDia)}] ${quemEscreveu(m, porId)}: ${neutralizar(corpo(m))}${m.cortado ? ' (cortada)' : ''}`),
      ], max));
    }
    const conversa = { ...conversaDe(contato.id, mensagens, porId), contato, grupo: Boolean(contato.grupo), nome, titulo };
    cabeca.push(`WhatsApp, ${titulo}, ${periodo}:`);
    return responder((await resumo([conversa], { cabeca, porId, fuso, max, mais, t })).texto);
  }

  return async ({ pedido, superficie } = {}) => {
    try {
      return await ler(pedido, superficie);
    } catch {
      // pedido fraco que falha segue a conversa de sempre; o erro pode trazer conteúdo e não sai daqui
      return pedido?.forte === true ? { tratado: true, texto: FRASES.falha } : NAO;
    }
  };
}
