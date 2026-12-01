// O PASSO DE RESPONDER da entrada automática (E3.5; docs/fases/PLANO_TECNICO_LIVE_AMIGOS_ETAPA3.md §13 e a seção "E3.5 e entrada do dono"). Só existe com YUI_LIVE_ENTRADA_AUTO=ligado e
// SÓ DEPOIS de o verificador (verificacaoModeracao.js) confirmar a marca de moderadora na mensagem da própria conta. Quem o liga a uma sessão é o verificador; este módulo só decide e fala.
//
// Reaproveita o que existe, sem vínculo de pessoa do Discord (a chave de tudo é o `codigo` do canal no registro):
//  - IA SÓ pela Groq (groq.js: perfil `live_amigos`, sem fallback, trava contra vazamento, filtros de entrada e de saída);
//  - perfil do canal (perfil.js, no registro): `soChamado` (aqui ela só responde quando chamam pelo nome; não puxa assunto), assuntos a evitar;
//  - guarda de fala (fala.js) com limites de amigo: 3 mensagens a cada 15 min, 6 pedidos à IA, 2 por pessoa;
//  - orçamento por canal (a `cota` é `orcamento.cotaDoAmigo(codigo)`): cada envio gasta 20 unidades e o freio por nível vale;
//  - avisos: apresentação ao entrar (frase fixa, escolhida pelo código; sem ela não há leitura nem resposta: a sessão sai) e lembrete a cada 60 min;
//  - a confirmação da marca TEM VALIDADE (verificacaoModeracao.js): vencida, o `portao` fecha e nada vai à Groq nem ao chat. Quem chama a Yui pelo nome nessa hora dispara a BATIDA DE CORAÇÃO: este módulo envia
//    PRIMEIRO a frase fixa do lembrete (sem Groq, no máximo uma por janela de validade) e avisa o verificador (`aoBater`); quando a mensagem dela volta COM a marca a confirmação renova e a fila segue
//    (pedidos com mais de 2 min são descartados). Antes da primeira confirmação não existe respondedor, então nunca há batida;
//  - falha fechada: qualquer dúvida, erro ou perda de condição = silêncio; 403 ao enviar = perdeu a permissão (para na hora e não volta naquela live).
// Nada do chat é guardado: o texto é normalizado, minimizado, mandado à Groq e descartado; só números ficam (auditoria no fim, só o código do canal).
import { ajustarTextoAoCanal } from '../canais/estilo.js';
import { validarResposta } from '../canais/contrato.js';
import { audit as auditPadrao } from '../audit.js';
import { ROLES } from '../permissions.js';
import { classificarMensagem, criarGuardaDeFala, normalizarMensagem } from '../../adaptadores/youtube/fala.js';
import { temPalavraProibida } from './filtros.js';
import { minimizarParaProvedor } from './servico.js';
import { FRASE_DE_ENTRADA } from './fraseDeEntrada.js';

export const APRESENTACAO = FRASE_DE_ENTRADA; // a mesma frase fixa que o verificador manda ao entrar: uma só apresentação por live
// A BATIDA DE CORAÇÃO (frase fixa, sem IA): com a confirmação de moderadora vencida e alguém chamando a Yui, ela manda isto ANTES de chamar a Groq e só segue se a mensagem
// voltar com a marca. Decisão do Braga (01/12/2026): não há mais lembrete periódico dizendo que ela é IA; ela só diz se alguém perguntar de forma explícita.
export const LEMBRETE = 'Opa, tô aqui! Já respondo.';
export const LIMITES_DA_FALA_DE_AMIGO = Object.freeze({ maxPorMinuto: 2, intervaloMinimoMs: 5000, maxPorJanela: 3, maxPedidosPorJanela: 6, maxPedidosPorAutor: 2 });
const FILA_MAX = 2;
export const PEDIDO_VALE_MS = 2 * 60_000; // um pedido que esperou mais que isto (a batida de coração) já perdeu o sentido: fica sem resposta

/**
 * @param {{
 *   canal: { codigo: string, canalId: string, responsavel?: string }, perfil?: object|null, minhaConta: string,
 *   groq: { paraLive: Function }, cota: object, enviar: (p: { texto: string }) => Promise<any>,
 *   portao: () => boolean, portaoDeBatida?: () => boolean, vigente?: () => boolean, validadeMs?: number, aoBater?: () => void, jaApresentada?: boolean, perder: (motivo: string) => void, sair: (motivo: string) => void,
 *   nomeDoDono?: string|null, agora?: () => number, auditFn?: Function,
 * }} o
 */
export function criarRespondedorDeAmigo({ canal, perfil = null, minhaConta, groq, cota, enviar, portao, portaoDeBatida = portao, vigente = () => true, validadeMs = 10 * 60_000, aoBater = () => {}, jaApresentada = false, perder, sair, nomeDoDono = null, agora = Date.now, auditFn = auditPadrao } = {}) {
  const guarda = criarGuardaDeFala({ limites: LIMITES_DA_FALA_DE_AMIGO, agora });
  const ditas = []; // o que ela disse (para o filtro de repetição da saída); só em memória, some com a sessão
  const contagens = { respondidas: 0, puladas: 0, descartadas: 0, falhas: 0 };
  const fila = [];
  let ativo = true;
  let encerrado = false;
  let geracao = 0;
  let ocupado = false;
  let apresentouEm = null;
  let lembreteEm = null;
  let batidaEm = null; // a última batida de coração (no máximo uma por janela de validade)

  const contexto = groq.paraLive({ perfil, segredos: [canal.codigo, canal.canalId, canal.responsavel ?? ''].filter(Boolean), nomeDoDono, recentes: () => [...ditas] });
  const vencida = () => { try { return vigente() !== true; } catch { return true; } }; // na dúvida, vencida
  /** `fixa`: frase fixa de aviso (apresentação, lembrete). Com a confirmação vencida ela usa o portão da batida: é a mensagem que RENOVA a marca. Resposta da Groq nunca usa. */
  const pode = (g, { fixa = false } = {}) => ativo && !encerrado && g === geracao && (fixa && vencida() ? portaoDeBatida : portao)() === true;

  /** Envia uma mensagem JÁ pronta (frase fixa ou resposta filtrada). true só se o YouTube aceitou. */
  async function falar(texto, tipo, g) {
    const fixa = tipo === 'aviso';
    const batida = fixa && vencida();
    if (batida && batidaEm !== null && agora() - batidaEm < validadeMs) return false; // já bateu nesta janela: espera a marca voltar
    if (!pode(g, { fixa })) return false;
    if (!cota.podeGastar('liveChatMessages.insert')) { contagens.puladas += 1; return false; }
    try {
      await enviar({ texto });
    } catch (e) {
      contagens.falhas += 1;
      const codigo = String(e?.code ?? '');
      if (codigo === 'SEM_PERMISSAO') perder('403-envio');
      else if (codigo === 'LIMITE_DE_TAXA') guarda.definirModoLento(Math.max(15_000, (guarda.retrato().modoLentoMs || 0) * 2));
      return false;
    }
    cota.gastar('liveChatMessages.insert');
    if (batida) { batidaEm = agora(); try { aoBater(); } catch { /* */ } }
    guarda.registrarEnvio({ tipo: 'resposta', texto });
    ditas.push(texto);
    if (ditas.length > 10) ditas.shift();
    if (tipo === 'resposta') contagens.respondidas += 1;
    return true;
  }

  async function responderA(msg, g) {
    const av = guarda.avaliar({ tipo: 'resposta', nivelDaCota: cota.nivel(), autor: msg.autorId });
    if (!av.ok) { contagens.puladas += 1; return; }
    if (!cota.podeGastar('liveChatMessages.insert')) { contagens.puladas += 1; return; }
    guarda.registrarPedido(msg.autorId);
    let r;
    try { r = await contexto.responder({ texto: minimizarParaProvedor(msg.texto) }); } catch { r = null; }
    if (!r?.texto) { contagens.descartadas += 1; return; }
    if (!pode(g)) return;
    const ajustado = ajustarTextoAoCanal('youtube_live', r.texto);
    if (!ajustado.texto || temPalavraProibida(ajustado.texto) || !validarResposta('youtube_live', { texto: ajustado.texto }).ok || guarda.repetido(ajustado.texto)) { contagens.descartadas += 1; return; }
    // a guarda e a cota de novo: entre pedir à Groq e enviar o tempo passou
    if (!guarda.avaliar({ tipo: 'resposta', nivelDaCota: cota.nivel(), autor: msg.autorId }).ok) { contagens.puladas += 1; return; }
    await falar(ajustado.texto, 'resposta', g);
  }

  async function esvaziar() {
    if (ocupado) return;
    ocupado = true;
    try {
      while (fila.length) {
        while (fila.length && agora() - fila[0].em > PEDIDO_VALE_MS) { fila.shift(); contagens.descartadas += 1; } // esperou demais
        if (!fila.length) break;
        if (ativo && !encerrado && fila[0].g === geracao && vencida()) { // a confirmação venceu com gente chamando: bate o coração e espera a marca voltar (sem Groq)
          await falar(LEMBRETE, 'aviso', fila[0].g).catch(() => false);
          break;
        }
        const { msg, g } = fila.shift();
        if (!pode(g)) continue;
        try { await responderA(msg, g); } catch { contagens.falhas += 1; }
      }
    } finally { ocupado = false; }
  }

  const api = {
    /** A apresentação obrigatória. Sem ela a sessão sai: não há leitura nem resposta sem aviso. */
    async iniciar() {
      const g = geracao;
      if (apresentouEm !== null) return true;
      if (jaApresentada === true) { apresentouEm = agora(); return true; } // o verificador já mandou a frase de entrada (ela É a apresentação): não se repete
      const ok = await falar(APRESENTACAO, 'aviso', g);
      if (!ok) { if (pode(g, { fixa: true })) sair('sem-apresentacao'); return false; }
      apresentouEm = agora();
      return true;
    },
    /** Um lote lido DEPOIS da confirmação (o histórico do chat nunca chega aqui). Chamado a cada rodada, mesmo vazio (é o relógio do lembrete). */
    mensagens(lote) {
      if (!ativo || encerrado) return;
      const g = geracao;
      // (sem lembrete periódico: decisão do Braga, 01/12/2026; a batida de coração sob demanda continua, quando alguém chama com a confirmação vencida) // vencida, o lembrete também serve de batida
      for (const item of Array.isArray(lote) ? lote : []) {
        const msg = normalizarMensagem(item);
        const cls = classificarMensagem(msg, { idDaYui: minhaConta });
        if (cls.acao === 'ignorar') continue;
        guarda.registrarMensagemDeOutro({ autor: msg.autorId });
        if (cls.acao !== 'responder') continue;
        if (fila.length >= FILA_MAX) fila.shift(); // mensagem velha demais fica sem resposta
        fila.push({ msg, g, em: agora() });
      }
      void esvaziar();
    },
    /** A verificação recomeçou (reconexão) ou a chave saiu de `ligado`: nada novo sai até confirmar de novo. */
    pausar() { ativo = false; geracao += 1; fila.length = 0; },
    retomar() { if (!encerrado) { ativo = true; geracao += 1; } },
    get ativo() { return ativo && !encerrado; },
    /** Fim da sessão (qualquer motivo): descarta tudo e audita só números. */
    parar(motivo = 'fim') {
      if (encerrado) return;
      encerrado = true; ativo = false; geracao += 1; fila.length = 0; ditas.length = 0;
      try { auditFn('live_amigos.resposta_fim', { role: ROLES.OWNER, platform: 'api', channelKind: 'dm' }, { canal: canal.codigo, motivo: String(motivo).slice(0, 40), ...contagens, apresentou: apresentouEm !== null }); } catch { /* */ }
    },
    /** Só números (nunca texto): a fila e o contexto (`ditas`) são contados para os testes provarem que ficam vazios no fim. */
    retrato: () => ({ ...contagens, apresentou: apresentouEm !== null, ativo: api.ativo, naFila: fila.length, ditas: ditas.length }),
  };
  return api;
}
