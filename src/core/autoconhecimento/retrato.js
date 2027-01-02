// AUTOCONHECIMENTO, parte 4: o RETRATO, o texto que entra no bloco pessoal da resposta. Puro: recebe a pergunta reconhecida, o ambiente, a leitura do código (ou null) e a versão.
// Só os trechos que a pergunta pede, com teto de tamanho: numa resposta comum ele nem existe.
import { FUSO_PADRAO } from '../fuso.js';
import { CAPACIDADES, AINDA_NAO, HISTORIA, comparacaoAgora, falaNaCall } from './ficha.js';
import { comoLigar, DE_JANELA } from './ligar.js';
import { linhasDasIas, linhasDoGasto, rotuloDoProvedor } from './ias.js';
import { ACAO_COMUM, normalizar, palavrasDe } from './palavras.js';
import { areasDoCodigo, mudancasPorDia, procurarNoCodigo } from './raiox.js';

export const TETO = 3600;
export const TETO_CURTO = 1500; // modelo local, de contexto pequeno

const ABRE = '[SOBRE VOCÊ MESMA: lido agora do seu código e dos seus ajustes. É só para esta conversa com o dono]';
const FECHA = '[COMO FALAR DE SI]: com o dono você PODE falar do seu código, da sua versão e do que está ligado, na primeira pessoa e do seu jeito, em poucas frases, sem recitar esta lista nem citar arquivo se ele não '
  + 'perguntar do código. Sobre o que você faz, o que está ligado e como funciona, vale só o que está aqui, mesmo que outra regra diga o contrário; o que não estiver, diga que não sabe. Nunca ofereça como pronto o que está desligado. '
  + 'Conhecer o próprio código não é ter consciência: se ele perguntar, seja franca sobre isso.';

const umaLinha = (t, max) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; };
const dataBr = (dia) => String(dia).split('-').reverse().join('/');
const mil = (n) => (n >= 1000 ? `${Math.round(n / 1000)} mil` : String(n));

function duracao(segundos) {
  const s = Number(segundos);
  if (!Number.isFinite(s) || s < 0) return '';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  return s < 172_800 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86_400)} dias`;
}

/** Cada capacidade com o estado de AGORA. Um estado que falhe vira "não sei" (nunca derruba a resposta). */
export function capacidadesAgora(env = process.env) {
  return CAPACIDADES.map((c) => { let estado; try { estado = c.estado(env); } catch { estado = 'não sei'; } let faz; let falta; try { faz = typeof c.faz === 'function' ? c.faz(env) : c.faz; falta = typeof c.falta === 'function' ? c.falta(env) : c.falta; } catch { faz = c.nome; falta = ''; } return { ...c, estado, faz, falta }; });
}

/** As capacidades de que o assunto fala, da mais parecida para a menos. */
export function capacidadesDoAssunto(lista, assunto, max = 2) {
  const palavras = palavrasDe(assunto);
  if (!palavras.size) return [];
  const ditas = new Set(normalizar(assunto).split(' '));
  const achadas = lista.map((c) => ({ c, n: [...palavrasDe(c.termos)].filter((t) => palavras.has(t)).length, igual: normalizar(c.termos).split(' ').some((t) => t.length > 1 && ditas.has(t)) })).filter((x) => x.n);
  // a palavra escrita igual vale mais que a do plural tirado: "objetivos" é dos objetivos dela, não do modo Objetivo da Programadora
  return (achadas.some((x) => x.igual) ? achadas.filter((x) => x.igual) : achadas).sort((x, y) => y.n - x.n).slice(0, max).map((x) => x.c);
}

/** Uma linha (até 120 caracteres) do estado que mais muda o que ela pode dizer de si, para não responder pelo que "toda IA" faz. */
function linhaDeAgora(env) {
  const semCodigo = capacidadesAgora(env).some((c) => c.id === 'confirmacao' && c.estado === 'ligado');
  const quemPede = String(env?.YUI_SEM_CODIGO ?? '').trim().toLowerCase() === 'total' ? 'só parear aparelho pede' : 'só o perigoso pede';
  return `- Agora: ${semCodigo ? `você age sem pedir código (${quemPede})` : 'ação sensível ainda pede o seu código'}; fala na call ${falaNaCall(env) ? 'ligada' : 'desligada'}; na DM você responde por escrito.`;
}
const COM_ESTADO = new Set(['analise', 'origem', 'comparar', 'quem', 'falta']);
const COM_ESTADO_CURTO = new Set(['analise', 'origem', 'comparar']);

function cabeca({ versao, versaoEm, dePe, codigo, processos, fuso, agoraDela = '' }) {
  const linhas = [];
  const quando = versaoEm ? new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, dateStyle: 'short', timeStyle: 'short' }).format(new Date(versaoEm)) : '';
  linhas.push(`- Versão no ar: ${versao ? `${versao}${quando ? `, instalada em ${quando}` : ''}` : 'cópia de desenvolvimento'}${dePe ? `; de pé há ${duracao(dePe)}` : ''}${processos ? `; ${processos}` : ''}.`);
  if (agoraDela) linhas.push(agoraDela);
  if (codigo) linhas.push(`- Seu código: ${codigo.arquivos.length} arquivos e ${mil(codigo.linhas)} linhas${codigo.testes ? `, com ${codigo.testes} suítes de teste` : ''}.`);
  return linhas;
}

const linhaDaCapacidade = (c, { falta = true } = {}) => `- ${c.nome} [${c.estado}]: ${c.faz}${falta && c.falta ? `. Falta: ${c.falta}` : ''}.`;

/** O arquivo diz que só roda com uma chave que agora está desligada? ("só roda com YUI_MEMORIA_V2=ativo") */
function desligadoAgora(descricao, env) {
  const m = /\b(YUI_[A-Z0-9_]+)=(ativo|true|on)\b/.exec(String(descricao ?? '').slice(0, 700));
  return Boolean(m) && String(env?.[m[1]] ?? '').trim().toLowerCase() !== m[2];
}

/** Primeiro o arquivo principal da capacidade; depois os que a busca acha. O que está desligado vai para o fim, e avisado. */
function trechosDoCodigo(codigo, assunto, principais, env, { max, porArquivo, funcoes }) {
  const daFicha = principais.map((c) => codigo.arquivos.find((a) => a.caminho === c)).filter(Boolean);
  const achados = [...new Set([...daFicha, ...procurarNoCodigo(codigo, assunto, { max: max + 3 })])].map((a) => ({ a, off: desligadoAgora(a.descricao, env) }));
  return [...achados.filter((x) => !x.off), ...achados.filter((x) => x.off)].slice(0, max).flatMap(({ a, off }) => {
    const linhas = [`- ${a.caminho} (${a.area}, ${a.linhas} linhas${off ? '; DESLIGADO agora' : ''}): ${umaLinha(a.descricao, porArquivo) || 'este arquivo não se descreve'}`];
    const fs = a.exporta.filter((e) => e.doc).slice(0, funcoes);
    if (fs.length) linhas.push(`  Funções: ${fs.map((e) => `${e.nome} (${umaLinha(e.doc, 90)})`).join('; ')}`);
    return linhas;
  });
}

/** O que qualquer modelo de IA faz só com texto: não depende de nenhuma parte dela. Com uma coisa junto ("o texto de um PDF"), a coisa é que vale. */
const SO_TEXTO = /\b(?:ingles|espanhol|linguas?|idiomas?|traduzir|textos?|resumir|scripts?)\b/;
const DE_TEXTO = new Set('ingles espanhol lingua idioma traduzir traduz texto resumir resume script falar fala conversar escrever responder criar cria gerar gera editar edita entender entende'.split(' '));
/** Do que ela não consegue nem desligado, só o que tem a ver com o assunto. */
function naoTemDoAssunto(assunto) {
  const palavras = [...palavrasDe(assunto)].filter((p) => !ACAO_COMUM.has(p));
  return AINDA_NAO.filter((a) => { const dela = palavrasDe(a); return palavras.some((p) => dela.has(p)); });
}

/** "Você consegue X?": o que ela tem disso, o que falta e, se está desligado, onde liga. */
function corpoDoCapaz(assunto, { capacidades, env, curto }) {
  const foco = [...palavrasDe(assunto)].filter((p) => !ACAO_COMUM.has(p)).join(' ') || assunto; // "abrir o Instagram" é sobre o Instagram, não sobre abrir
  const coisas = foco.split(' ').filter((p) => !DE_TEXTO.has(p)).join(' '); const soTexto = SO_TEXTO.test(assunto) && !coisas;
  const achadas = soTexto ? [] : capacidadesDoAssunto(capacidades, SO_TEXTO.test(assunto) ? coisas : foco);
  // de uma janela ou da tela, quem olha é o Desktop: a visão (imagem mandada na conversa) só confundiria
  const doAssunto = DE_JANELA.test(assunto) ? achadas.filter((c) => c.id === 'desktop') : achadas;
  const nao = soTexto || (DE_JANELA.test(assunto) && doAssunto.length) ? [] : naoTemDoAssunto(assunto);
  const jeito = 'Comece por sim ou não, em uma ou duas frases. Se ele está pedindo para fazer agora e você tem como, faça em vez de explicar.';
  if (doAssunto.length || nao.length) return [jeito, ...(nao.length ? [`Você ainda NÃO consegue, nem desligado: ${nao.join('; ')}.`] : []), ...comoLigar(doAssunto, assunto, env, { max: curto ? 1 : 3 }), ...doAssunto.map((c) => linhaDaCapacidade(c, { falta: !curto }))];
  return [jeito, `Isto não está na sua lista: "${umaLinha(assunto, 80)}". Se for só texto, conversa ou conhecimento (escrever, traduzir, falar outra língua, explicar, escrever código), você consegue: diga que sim e faça. Se precisar entrar num programa, site, conta ou aparelho, diga que ainda não tem esse acesso.`,
    `Você tem: ${capacidades.filter((c) => c.estado !== 'desligado').map((c) => c.nome).join(', ')}.`, `Você ainda NÃO consegue, nem desligado: ${AINDA_NAO.join('; ')}.`];
}

/** As linhas do meio, conforme a pergunta. */
function corpo({ tipo, assunto, detalhar = false }, { capacidades, codigo, curto, env, fila, tts, ultima, fuso, aconteceu }) {
  if (tipo === 'aconteceu') return aconteceu ?? [];
  if (tipo === 'capaz') return corpoDoCapaz(assunto, { capacidades, env, curto });
  const ligadas = capacidades.filter((c) => c.estado !== 'desligado');
  const desligadas = capacidades.filter((c) => c.estado === 'desligado');
  const historia = (n) => HISTORIA.slice(-n).map(([dia, o]) => `- ${dataBr(dia)}: ${o}.`);
  const oQueMudou = () => {
    const dias = codigo ? mudancasPorDia(codigo, { dias: curto ? 2 : 4 }) : [];
    return dias.length ? ['O que mudou no seu código, por dia de publicação:', ...dias.map((d) => `- ${dataBr(d.dia)}: ${d.arquivos} arquivo${d.arquivos > 1 ? 's' : ''} (${d.areas.join(', ')}).`)] : [];
  };
  const maiores = (n) => (codigo ? [`Partes maiores do código: ${areasDoCodigo(codigo).slice(0, n).map((a) => `${a.area} (${mil(a.linhas)})`).join(', ')}.`] : []);
  const naoTem = () => [`Você ainda NÃO consegue, nem desligado: ${AINDA_NAO.join('; ')}.`];

  if (tipo === 'ias') return ['Onde cada IA entra em você agora (lido dos seus ajustes):', ...linhasDasIas({ env, fila, tts, assunto, curto })];
  if (tipo === 'gasto') return ['O gasto com IA paga (lido agora):', ...linhasDoGasto(env)];
  if (tipo === 'funciona' || tipo === 'codigo') {
    const doAssunto = capacidadesDoAssunto(capacidades, assunto);
    const trechos = codigo && assunto ? trechosDoCodigo(codigo, assunto, doAssunto.map((c) => c.codigo), env, curto ? { max: 1, porArquivo: 220, funcoes: 0 } : { max: detalhar ? 5 : 3, porArquivo: tipo === 'codigo' || detalhar ? 620 : 480, funcoes: detalhar ? 6 : 4 }) : [];
    if (doAssunto.length || trechos.length) {
      return [...doAssunto.map((c) => linhaDaCapacidade(c)), ...(trechos.length ? ['Do seu código, o que fala disso (o comentário de um arquivo pode ser antigo: se está ligado ou não, vale o que está entre colchetes acima):', ...trechos] : [])];
    }
    return ['Você é feita de um cérebro (conversa, memória, pesquisa, lembretes), um bot que cuida do Discord e um processo só do WhatsApp quando ele está ligado. Quem pensa é um modelo de IA escolhido na hora; '
      + 'o que é ação (agenda, arquivo, lembrete) quem faz e confere é o código, não o modelo.', ...maiores(curto ? 5 : 10), `Você tem: ${ligadas.map((c) => c.nome).join(', ')}.`];
  }
  if (tipo === 'analise') {
    const semDescricao = codigo ? codigo.arquivos.filter((a) => !a.descricao).length : 0;
    const grandes = codigo ? [...codigo.arquivos].sort((x, y) => y.linhas - x.linhas).slice(0, 3) : [];
    return [
      ...maiores(curto ? 4 : 8),
      ...(grandes.length ? [`Pontos fracos do código: os arquivos ${grandes.map((a) => `${a.caminho.split('/').at(-1)} (${mil(a.linhas)} linhas)`).join(', ')} são grandes demais; ${semDescricao} dos ${codigo.arquivos.length} arquivos não se descrevem.`] : []),
      ...(desligadas.length ? [`Pronto, mas desligado: ${desligadas.map((c) => c.nome).join(', ')}.`] : []),
      // pedindo detalhe vai a lista inteira, e o "nem desligado" antes dela para o teto não o comer
      ...(detalhar ? naoTem() : []), ...(curto ? [] : ['O que mais limita você hoje:', ...ligadas.filter((c) => c.falta).slice(0, detalhar ? 99 : 8).map((c) => `- ${c.nome}: falta ${c.falta}.`)]), ...(detalhar ? [] : naoTem()), ...oQueMudou(),
    ];
  }
  if (tipo === 'ligado') {
    const grupo = (nome, l) => (l.length ? [`${nome}: ${l.map((c) => (curto || !c.chaves.length ? c.nome : `${c.nome} (${c.chaves[0]})`)).join(', ')}.`] : []);
    return [...grupo('Ligado', capacidades.filter((c) => c.estado === 'ligado')), ...grupo('Só leitura', capacidades.filter((c) => c.estado === 'só leitura')), ...grupo('Só propõe', capacidades.filter((c) => c.estado === 'só propõe')),
      ...grupo('Desligado', desligadas), ...oQueMudou()];
  }
  if (tipo === 'mudou') return [...oQueMudou(), 'Sua história:', ...historia(curto ? 5 : HISTORIA.length)];
  if (tipo === 'falta') {
    return [...naoTem(), ...(desligadas.length ? [`Pronto, mas desligado: ${desligadas.map((c) => c.nome).join(', ')}.`] : []), 'No que você já faz, falta:',
      ...ligadas.filter((c) => c.falta).slice(0, curto ? 6 : 99).map((c) => `- ${c.nome}: ${c.falta}.`)];
  }
  if (tipo === 'comparar') {
    return ['Notas de 0 a 5 (estimativa, não medição), na ordem: você / Jarvis dos filmes do Homem de Ferro / Cortana dos jogos Halo / Cortana da Microsoft (o app dela no Windows acabou em 2023):',
      ...comparacaoAgora(env).slice(0, curto ? 7 : 99).map(([area, ...r]) => `- ${area}: ${r.slice(0, 4).join(' / ')}. Falta a você: ${r[4]}.`),
      'Jarvis e a Cortana do Halo são ficção; você existe e funciona todo dia. Seu primeiro nome de pacote, em 15/04/2026, foi "jarvisgpt".'];
  }
  if (tipo === 'faz' && curto) return [`Você tem: ${ligadas.map((c) => c.nome).join(', ')}.`, ...(desligadas.length ? [`Pronto, mas desligado: ${desligadas.map((c) => c.nome).join(', ')}.`] : []), ...ligadas.slice(0, 3).map((c) => linhaDaCapacidade(c, { falta: false }))];
  if (tipo === 'faz') return [...ligadas.map((c) => linhaDaCapacidade(c, { falta: false })), ...(desligadas.length ? [`Pronto, mas desligado: ${desligadas.map((c) => c.nome).join(', ')}.`] : []), ...(curto ? [] : naoTem())];
  if (tipo === 'origem') {
    const quando = ultima ? new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, timeStyle: 'short' }).format(new Date(ultima.quando)) : '';
    const quem = ultima
      ? `A última resposta que uma IA escreveu nesta conversa foi de ${rotuloDoProvedor(ultima.provedor)}${ultima.modelo ? ` (${ultima.modelo})` : ''}, às ${quando}. Quem escreve ESTA resposta costuma ser o mesmo, mas pode mudar se ele falhar: diga assim, sem certeza.`
      : 'Você NÃO vê qual modelo está escrevendo esta resposta: se perguntarem, diga isso em vez de chutar um nome.';
    // a versão curta diz o mesmo em menos palavras: tudo precisa caber junto do estado de agora
    if (curto) {
      return [`Quem te criou foi o seu dono (${dataBr(HISTORIA[0][0])}). Você é um programa em Node.js num computador dele, não na nuvem.`,
        'Você pensa com modelos de IA de outras empresas, ou um de casa quando ele escolhe. Memória e poderes são do seu código.', quem];
    }
    return [`Quem te criou foi o seu dono; a primeira versão é de ${dataBr(HISTORIA[0][0])}. Você é um programa em JavaScript (Node.js) que roda num computador dele, não na nuvem.`,
      'Para pensar, você usa modelos de IA de outras empresas, por um roteador que troca de modelo quando um falha, e um modelo dentro de casa quando ele escolhe no Desktop. A sua memória, o seu jeito e o que você pode fazer não são do modelo: são do seu código.',
      `${quem} No Desktop, o seletor da conversa mostra só qual versão sua foi escolhida (Yui, Programadora ou a de casa).`];
  }
  // quem
  return [`Você nasceu em ${dataBr(HISTORIA[0][0])}. Os últimos passos:`, ...historia(curto ? 3 : 6), `Você tem: ${ligadas.map((c) => c.nome).join(', ')}.`, ...naoTem()];
}

/** O retrato em texto, com teto. O que passar do teto cai do fim do meio (o começo e a regra de como falar ficam sempre). */
export function montarRetrato(pergunta, { env = process.env, codigo = null, versao = null, versaoEm = null, dePe = null, processos = '', fuso = FUSO_PADRAO, curto = false, fila = null, tts = null, ultima = null, aconteceu = null } = {}) {
  const teto = curto ? TETO_CURTO : TETO;
  const agoraDela = (curto ? COM_ESTADO_CURTO : COM_ESTADO).has(pergunta.tipo) ? linhaDeAgora(env) : '';
  const topo = [ABRE, ...cabeca({ versao, versaoEm, dePe, codigo, processos, fuso, agoraDela })];
  const meio = [...(pergunta.detalhar ? ['Ele pediu mais detalhes: desta vez pode responder mais completo.'] : []), ...corpo(pergunta, { capacidades: capacidadesAgora(env), codigo, curto, env, fila, tts, ultima, fuso, aconteceu })];
  const HA_MAIS = '(Há mais do que coube aqui.)';
  let sobra = teto - topo.join('\n').length - FECHA.length - HA_MAIS.length - 3;
  const cabem = [];
  for (const l of meio) { if (l.length + 1 > sobra) break; cabem.push(l); sobra -= l.length + 1; }
  return [...topo, ...cabem, ...(cabem.length < meio.length ? [HA_MAIS] : []), FECHA].join('\n');
}
