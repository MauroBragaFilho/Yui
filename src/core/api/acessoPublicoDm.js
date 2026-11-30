// A chave do acesso público e a janela do pareamento pela conversa (contrato ACESSO_PUBLICO_FUNNEL.md, seção 2.3 e "Condições da Liz (30/11)").
// Só o DONO, só na DM (canal 'discord_dm'):
//   "gera a chave do acesso público" (cria, nova)  -> gera e responde a chave UMA vez; se já existe, pede "sim, trocar"
//   "revoga a chave do acesso público"             -> apaga o arquivo (a porta passa a recusar tudo)
//   "status do acesso público"                     -> ligado ou não, impressão da chave, criada em, porta, janela do pareamento, redes novas, recusas na última hora
//   "libera o pareamento público" (abre, abra...)  -> abre por 10 min a janela em que um aparelho novo pode pedir pareamento pela internet
//   "fecha o pareamento público"                   -> fecha a janela (ela também fecha sozinha no primeiro pareamento concluído pelo público)
// Trocar ou revogar a chave também revoga os aparelhos que foram PAREADOS PELO PÚBLICO com ela, e a resposta traz a lista dos revogados.
// Encaixa no mesmo gancho dos aparelhos do desktop ("meus aparelhos", "sim 123456"): aprovacoesDoDesktop().registrarResposta(responder).
// Qualquer outra frase, outra pessoa ou fora da DM: { handled: false } e a conversa segue o fluxo normal.
import { CANAL_DA_APROVACAO } from '../orquestracao/desktopAprovacao.js';
import { acessoPublicoLigado, chaveDoProcesso, estadoDoAcessoPublico, janelaDoProcesso, JANELA_PAREAMENTO_MS, portaDoAcessoPublico, recusasNaUltimaHora, redesNovasHoje } from './acessoPublico.js';
import { MARCA_SEGREDO } from '../marcasDoHistorico.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const ALVO = 'chave (?:do|de|para o|pro) acesso publico';
const RE_GERAR = new RegExp(`^(?:(?:me )?(?:gera|gere|gerar|cria|crie|criar)\\s+(?:a |uma )?(?:nova )?|nova )${ALVO}[?.! ]*$`);
const RE_REVOGAR = new RegExp(`^(?:revoga|revogue|revogar|apaga|apague|apagar|remove|remova|desativa|desative)\\s+(?:a )?${ALVO}[?.! ]*$`);
const RE_STATUS = /^(?:(?:qual (?:e )?o )?(?:status|estado) (?:do|de) acesso publico|como esta o acesso publico)[?.! ]*$/;
const ALVO_JANELA = '(?:o |a )?(?:pareamento publico|janela (?:de |do )?pareamento(?: publico)?)';
const RE_ABRIR = new RegExp(`^(?:libera|libere|liberar|abre|abra|abrir)\\s+${ALVO_JANELA}[?.! ]*$`);
const RE_FECHAR = new RegExp(`^(?:fecha|feche|fechar|encerra|encerre|encerrar)\\s+${ALVO_JANELA}[?.! ]*$`);
const RE_TROCAR = /^sim[,.! ]*\s*trocar[.! ]*$/;
const CONFIRMA_MS = 2 * 60_000;
const horaUtc = (ms) => new Date(ms).toISOString().slice(11, 16);

export const AVISO_DA_CHAVE = 'Digite esta chave no app do celular (Conta → Acesso fora de casa) e depois apague esta mensagem. Ela não aparece de novo.';

/**
 * @param {object} [deps]
 *   janela           a janela do pareamento público (padrão: a do processo)
 *   avisar           (texto) => Promise: aviso ao dono pela DM (a hora e o tipo do evento; nunca a chave)
 *   revogarPorChave  (impressao, motivo) => string[]: revoga os aparelhos pareados pelo público com aquela chave e devolve os nomes
 */
export function criarRespostaAcessoPublico({ chave = chaveDoProcesso(), env = process.env, agora = () => Date.now(), janela = janelaDoProcesso(), avisar = null, revogarPorChave = null } = {}) {
  let trocarAte = 0;
  let ligacoes = { revogarPorChave };
  const aviso = (texto) => { try { if (avisar) Promise.resolve(avisar(texto)).catch(() => {}); } catch { /* o aviso nunca muda a resposta */ } };
  const revogados = (impressao, motivo) => {
    if (!impressao) return [];
    try { return (ligacoes.revogarPorChave?.(impressao, motivo) ?? []).map(String); } catch { return []; }
  };
  const textoDosRevogados = (lista) => (lista.length
    ? `\nAparelhos pareados pela internet com a chave antiga, REVOGADOS: ${lista.join(', ')}.`
    : '\nNenhum aparelho tinha sido pareado pela internet com a chave antiga.');

  function responder({ texto, canal, ehDono = false } = {}) {
    if (!ehDono || canal !== CANAL_DA_APROVACAO) return { handled: false };
    const t = norm(texto).slice(0, 200);
    if (RE_TROCAR.test(t)) {
      if (agora() >= trocarAte) return { handled: false }; // sem pedido de troca em aberto: é só uma conversa
      trocarAte = 0;
      return { handled: true, text: gerar() };
    }
    if (RE_GERAR.test(t)) {
      if (chave.existe()) {
        trocarAte = agora() + CONFIRMA_MS;
        return { handled: true, text: 'Já existe uma chave do acesso público. Gerar outra INVALIDA a antiga (o celular precisa da nova) e REVOGA os aparelhos que foram pareados pela internet com ela. Para trocar, responda **sim, trocar** em até 2 minutos.' };
      }
      return { handled: true, text: gerar() };
    }
    if (RE_REVOGAR.test(t)) {
      trocarAte = 0;
      const impressao = chave.impressao();
      if (!chave.revogar()) return { handled: true, text: 'Não há chave do acesso público guardada.' };
      janela.fechar();
      const lista = revogados(impressao, 'chave-revogada');
      aviso(`Acesso público: chave REVOGADA às ${horaUtc(agora())} UTC (impressão ${impressao}). Aparelhos revogados: ${lista.length}.`);
      return { handled: true, text: `Chave do acesso público revogada. A porta pública passa a recusar tudo até você gerar outra.${textoDosRevogados(lista)}` };
    }
    if (RE_ABRIR.test(t)) {
      const ate = janela.abrir(JANELA_PAREAMENTO_MS);
      return { handled: true, text: `Pareamento pela internet LIBERADO até ${horaUtc(ate)} UTC (10 minutos). Ele fecha sozinho depois do primeiro aparelho pareado. Para fechar antes: "fecha o pareamento público".` };
    }
    if (RE_FECHAR.test(t)) return { handled: true, text: janela.fechar() ? 'Pareamento pela internet FECHADO.' : 'O pareamento pela internet já estava fechado.' };
    if (RE_STATUS.test(t)) return { handled: true, text: status() };
    return { handled: false };
  }
  function gerar() {
    const antiga = chave.impressao();
    const { chave: texto, impressao } = chave.gerar();
    if (antiga) janela.cancelarReserva(); // trocar a chave mata o pareamento em andamento (feito com a chave antiga): a reserva sai
    const lista = antiga ? revogados(antiga, 'chave-trocada') : [];
    aviso(`Acesso público: chave ${antiga ? 'TROCADA' : 'GERADA'} às ${horaUtc(agora())} UTC (impressão ${impressao}).${antiga ? ` Aparelhos revogados: ${lista.length}.` : ''}`);
    // a marca de segredo na 1ª linha: a mensagem nunca volta ao contexto mandado à IA (src/events/messageCreate.js)
    return `${MARCA_SEGREDO}\nChave do acesso público (vale só esta vez na tela):\n\`${texto}\`\nImpressão digital: ${impressao}\n${AVISO_DA_CHAVE}${antiga ? textoDosRevogados(lista) : ''}`;
  }
  function status() {
    const ligado = acessoPublicoLigado(env);
    const info = chave.info();
    const est = estadoDoAcessoPublico();
    const redes = redesNovasHoje(agora);
    const linhas = [
      `Acesso público: ${ligado ? (est.escutando ? 'ligado e escutando' : 'ligado (a porta ainda não subiu)') : 'desligado (YUI_ACESSO_PUBLICO)'}`,
      `Porta (só 127.0.0.1): ${est.porta ?? portaDoAcessoPublico(env)}`,
      info ? `Chave: impressão ${info.impressao}, criada em ${new Date(info.criadaEm).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'Chave: nenhuma guardada (a porta recusa tudo com 503)',
      janela.aberta() ? `Pareamento pela internet: ABERTO até ${horaUtc(janela.ate())} UTC` : 'Pareamento pela internet: fechado (para abrir: "libera o pareamento público")',
      `Redes conhecidas: ${info?.redes ?? 0} · redes novas hoje: ${redes.total} (avisadas: ${redes.avisadas}, no máximo 3 por dia)`,
      `Recusas na última hora: ${recusasNaUltimaHora(agora)}`,
    ];
    return linhas.join('\n');
  }
  return { responder, ligar: (deps = {}) => { ligacoes = { ...ligacoes, ...deps }; } };
}

async function avisarPadrao(texto) {
  const { aprovacoesDoDesktop } = await import('../orquestracao/desktopAprovacao.js');
  return aprovacoesDoDesktop().avisarDono(texto);
}

let compartilhado = null;
/** O responder do processo (singleton: registrar duas vezes no mesmo gancho não duplica). */
export function respostaDoAcessoPublico() { compartilhado ??= criarRespostaAcessoPublico({ avisar: avisarPadrao }); return compartilhado; }
