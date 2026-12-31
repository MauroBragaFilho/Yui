// A configuração da integração com o Google (etapa 15): tudo DESLIGADO por padrão.
//   YUI_GOOGLE=true              liga a leitura da Agenda e das Tarefas do dono (somente leitura). Padrão: false (nada muda, nenhuma chamada ao Google).
//   YUI_GOOGLE_GMAIL=true        libera o código do Gmail (somente leitura), mas ele SÓ funciona com a rota privada de IA validada. Padrão: false.
//   YUI_GOOGLE_TOKEN_ARQUIVO     o arquivo da autorização (padrão: secrets/google-token.json, pasta ignorada pelo git).
//   YUI_GOOGLE_FUSO              o fuso dos "hoje", "amanhã" e "semana" (nome IANA). Se não existir (ou for inválido), vale o fuso do dono, YUI_FUSO (padrão America/Sao_Paulo).
//   YUI_GOOGLE_REAUTORIZAR_PAINEL=true   libera reautorizar pelo painel web (reautorizar.js; só Agenda e Tarefas, nunca o Gmail). Padrão: false (só o script renova).
import path from 'node:path';
import { FUSO_PADRAO as FUSO_DO_CODIGO, fusoValido as fusoIanaValido, fusoDoDono } from '../../core/fuso.js';

const RAIZ = path.resolve(import.meta.dirname, '..', '..', '..');

export const FUSO_PADRAO = FUSO_DO_CODIGO;
/** Prazo de cada chamada ao Google (uma tentativa só). */
export const PRAZO_DA_CHAMADA_MS = 10_000;

const LIGADO = new Set(['true', '1', 'on', 'sim', 'yes']);
const ligada = (v) => LIGADO.has(String(v ?? '').trim().toLowerCase());

/** A integração com o Google está ligada? (YUI_GOOGLE; padrão: não) */
export function googleLigado(env = process.env) {
  return ligada(env?.YUI_GOOGLE);
}

/** O Gmail está liberado pela chave? (YUI_GOOGLE_GMAIL, e só com o Google ligado; a rota privada de IA é outra condição, conferida no gmail.js) */
export function gmailLigadoPelaChave(env = process.env) {
  return googleLigado(env) && ligada(env?.YUI_GOOGLE_GMAIL);
}

/**
 * A EXCEÇÃO EXPLÍCITA DO DONO (YUI_GOOGLE_SEM_ROTA_PRIVADA, padrão false): só com o texto exato `true` (nada de "1", "sim" ou "on": é uma decisão expressa) a Agenda
 * e as Tarefas dispensam o portão da rota privada de IA, e o texto delas passa pela IA em nuvem (nunca por provedor anônimo). NUNCA vale para o Gmail.
 * Sem YUI_GOOGLE ligado não vale nada.
 */
export function semRotaPrivadaPelaChave(env = process.env) {
  return googleLigado(env) && env?.YUI_GOOGLE_SEM_ROTA_PRIVADA === 'true';
}

/**
 * Reautorizar o Google pelo painel web (lacunas do painel, entrega F, item 14; YUI_GOOGLE_REAUTORIZAR_PAINEL, padrão false): só o texto `true` liga (como as outras
 * ações do painel). Lida A CADA PEDIDO só pela API do painel (o cérebro, com os dois processos; o processo único, sem eles). Não depende de YUI_GOOGLE: basta já
 * existir um arquivo de autorização (a primeira vez continua pelo script).
 */
export function reautorizacaoPeloPainelLigada(env = process.env) {
  return String(env?.YUI_GOOGLE_REAUTORIZAR_PAINEL ?? '').trim().toLowerCase() === 'true';
}

/**
 * Fase 4: ESCRITA na Agenda e nas Tarefas (YUI_GOOGLE_ESCRITA = off (padrão) | ativo). Desligada, nada muda: nenhuma ferramenta de escrita roda e a reautorização
 * pelo painel continua pedindo só leitura. Ativa: a reautorização pede também calendar.events e tasks (nunca o Gmail) e os pedidos "coloca na agenda..." viram
 * propostas com confirmação vinculada. Lida a cada uso.
 */
export function modoDeEscrita(env = process.env) {
  return String(env?.YUI_GOOGLE_ESCRITA ?? '').trim().toLowerCase() === 'ativo' ? 'ativo' : 'off';
}
export const escritaLigada = (env = process.env) => modoDeEscrita(env) === 'ativo';

/**
 * Alterar e cancelar evento, apagar tarefa (YUI_GOOGLE_ALTERAR = off (padrão) | ativo). Só vale com a escrita (YUI_GOOGLE_ESCRITA=ativo) também ligada.
 * Desligada, o assistente de escrita nem reconhece esses pedidos e tudo fica como antes. Lida a cada uso.
 */
export const alterarLigado = (env = process.env) => escritaLigada(env) && String(env?.YUI_GOOGLE_ALTERAR ?? '').trim().toLowerCase() === 'ativo';

/**
 * "Organiza minha semana" (YUI_GOOGLE_SEMANA = off (padrão) | ativo): encaixa as tarefas abertas nos horários livres da agenda, com o "sim". Só vale com a
 * escrita (YUI_GOOGLE_ESCRITA=ativo) também ligada. Desligada, nada reconhece o pedido e o semana.js nem é carregado. Lida a cada uso.
 */
export const semanaLigada = (env = process.env) => escritaLigada(env) && String(env?.YUI_GOOGLE_SEMANA ?? '').trim().toLowerCase() === 'ativo';

/**
 * A semana sem o dono pedir (YUI_GOOGLE_SEMANA_SOZINHA = off (padrão) | ativo): no domingo à tarde a proposta do "organiza minha semana" chega na DM; nada é marcado antes
 * do "sim". Só vale com YUI_GOOGLE_SEMANA também ligada, e quem manda a DM é o assunto na DM (YUI_DM_ASSUNTO=ativo). Lida a cada uso.
 */
export const semanaSozinhaLigada = (env = process.env) => semanaLigada(env) && String(env?.YUI_GOOGLE_SEMANA_SOZINHA ?? '').trim().toLowerCase() === 'ativo';

/** O caminho do arquivo da autorização. */
export function arquivoDoToken(env = process.env) {
  const configurado = String(env?.YUI_GOOGLE_TOKEN_ARQUIVO ?? '').trim();
  return configurado ? path.resolve(configurado) : path.join(RAIZ, 'secrets', 'google-token.json');
}

/** O mesmo caminho padrão, para o script de autorização gravar no lugar onde a Yui procura. */
export function arquivoDoTokenPadrao() {
  return path.join(RAIZ, 'secrets', 'google-token.json');
}

export const fusoValido = fusoIanaValido;

/** O fuso das consultas: YUI_GOOGLE_FUSO se for um nome IANA válido; senão o fuso do dono (YUI_FUSO, padrão America/Sao_Paulo). */
export function fusoDoGoogle(env = process.env) {
  const bruto = String(env?.YUI_GOOGLE_FUSO ?? '').trim();
  return bruto && fusoValido(bruto) ? bruto : fusoDoDono(env);
}

/**
 * O projeto do Google está PUBLICADO (YUI_GOOGLE_APP_PUBLICADO = true | false, padrão false)? Publicado, a autorização não vence em 7 dias (só some se o dono
 * revogar ou ficar 6 meses sem uso), então o painel não calcula "vence em" nem avisa vencimento. Em modo Testando (padrão) a regra dos 7 dias continua. Lida a cada uso.
 */
export function appPublicado(env = process.env) {
  return String(env?.YUI_GOOGLE_APP_PUBLICADO ?? '').trim().toLowerCase() === 'true';
}
