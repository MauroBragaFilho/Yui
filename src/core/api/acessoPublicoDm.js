// A chave do acesso público pela conversa (contrato ACESSO_PUBLICO_FUNNEL.md, seção 2.3). Só o DONO, só na DM (canal 'discord_dm'):
//   "gera a chave do acesso público" (cria, nova)  -> gera e responde a chave UMA vez; se já existe, pede "sim, trocar"
//   "revoga a chave do acesso público"             -> apaga o arquivo (a porta passa a recusar tudo)
//   "status do acesso público"                     -> ligado ou não, prefixo, criada em, porta, recusas na última hora
// Encaixa no mesmo gancho dos aparelhos do desktop ("meus aparelhos", "sim 123456"): aprovacoesDoDesktop().registrarResposta(responder).
// Qualquer outra frase, outra pessoa ou fora da DM: { handled: false } e a conversa segue o fluxo normal.
import { CANAL_DA_APROVACAO } from '../orquestracao/desktopAprovacao.js';
import { acessoPublicoLigado, chaveDoProcesso, estadoDoAcessoPublico, portaDoAcessoPublico, recusasNaUltimaHora } from './acessoPublico.js';
import { MARCA_SEGREDO } from '../marcasDoHistorico.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const ALVO = 'chave (?:do|de|para o|pro) acesso publico';
const RE_GERAR = new RegExp(`^(?:(?:me )?(?:gera|gere|gerar|cria|crie|criar)\\s+(?:a |uma )?(?:nova )?|nova )${ALVO}[?.! ]*$`);
const RE_REVOGAR = new RegExp(`^(?:revoga|revogue|revogar|apaga|apague|apagar|remove|remova|desativa|desative)\\s+(?:a )?${ALVO}[?.! ]*$`);
const RE_STATUS = /^(?:(?:qual (?:e )?o )?(?:status|estado) (?:do|de) acesso publico|como esta o acesso publico)[?.! ]*$/;
const RE_TROCAR = /^sim[,.! ]*\s*trocar[.! ]*$/;
const CONFIRMA_MS = 2 * 60_000;

export const AVISO_DA_CHAVE = 'Digite esta chave no app do celular (Conta → Acesso fora de casa) e depois apague esta mensagem. Ela não aparece de novo.';

export function criarRespostaAcessoPublico({ chave = chaveDoProcesso(), env = process.env, agora = () => Date.now() } = {}) {
  let trocarAte = 0;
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
        return { handled: true, text: 'Já existe uma chave do acesso público. Gerar outra INVALIDA a antiga (o celular precisa da nova). Para trocar, responda **sim, trocar** em até 2 minutos.' };
      }
      return { handled: true, text: gerar() };
    }
    if (RE_REVOGAR.test(t)) {
      trocarAte = 0;
      return { handled: true, text: chave.revogar() ? 'Chave do acesso público revogada. A porta pública passa a recusar tudo até você gerar outra.' : 'Não há chave do acesso público guardada.' };
    }
    if (RE_STATUS.test(t)) return { handled: true, text: status() };
    return { handled: false };
  }
  function gerar() {
    const { chave: texto } = chave.gerar();
    // a marca de segredo na 1ª linha: a mensagem nunca volta ao contexto mandado à IA (src/events/messageCreate.js)
    return `${MARCA_SEGREDO}\nChave do acesso público (vale só esta vez na tela):\n\`${texto}\`\n${AVISO_DA_CHAVE}`;
  }
  function status() {
    const ligado = acessoPublicoLigado(env);
    const info = chave.info();
    const est = estadoDoAcessoPublico();
    const linhas = [
      `Acesso público: ${ligado ? (est.escutando ? 'ligado e escutando' : 'ligado (a porta ainda não subiu)') : 'desligado (YUI_ACESSO_PUBLICO)'}`,
      `Porta (só 127.0.0.1): ${est.porta ?? portaDoAcessoPublico(env)}`,
      info ? `Chave: começa com "${info.prefixo}", criada em ${new Date(info.criadaEm).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'Chave: nenhuma guardada (a porta recusa tudo com 503)',
      `Recusas na última hora: ${recusasNaUltimaHora(agora)}`,
    ];
    return linhas.join('\n');
  }
  return { responder };
}

let compartilhado = null;
/** O responder do processo (singleton: registrar duas vezes no mesmo gancho não duplica). */
export function respostaDoAcessoPublico() { compartilhado ??= criarRespostaAcessoPublico(); return compartilhado; }
