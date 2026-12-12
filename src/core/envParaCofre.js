// MIGRAÇÃO .env -> COFRE DO PAINEL (etapa 1 do fim do .env; parecer da Asuna): decide, chave por chave, o que pode sair do .env para o cofre
// (secrets/painel-config.json, protegido pela DPAPI) e o que FICA. Só decide e, quando mandado, grava; NUNCA devolve nem imprime um valor.
//
// Regras:
//  - Só se move o que está no CATALOGO do cofre (lista fechada). O que não está nele fica no .env.
//  - Itens CRÍTICOS ficam sempre no .env, mesmo que um dia entrem no catálogo: token do Discord, o dono, o bloqueio de escrita, as políticas e a privacidade,
//    a API e o pareamento de aparelhos, o próprio painel, o backup e os caminhos de arquivo.
//  - Itens do catálogo que afrouxam privacidade ou segurança (`confirmar`) ficam, a menos que se peça `incluirSensiveis`.
//  - Valor inválido para o catálogo, vazio ou em várias linhas: fica. Chave que já está no cofre com OUTRO valor: fica (o do cofre já vence; nada é sobrescrito).
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { CATALOGO, validarValor, lerCofre, definir } from './painelConfig.js';
import { findLatestCompleteBackup, readBackupManifest, resolveBackupKey, COFRE_NAME, cofreAtivo } from './memory/backup.js';

/** Nomes (exatos ou por padrão) que nunca saem do .env. */
export const CRITICAS_EXATAS = Object.freeze([
  'DISCORD_TOKEN', 'OWNER_ID', 'OWNER_IDS', 'YUI_OWNER_ID', 'YUI_OWNER_IDS', 'YUI_READ_ONLY',
  'YUI_API_PORT', 'YUI_API_TOKEN', 'YUI_API_HOST', 'YUI_DATA_DIR', 'DATABASE_DIR',
]);
export const CRITICAS_PADROES = Object.freeze([
  /^OWNER_/, /^YUI_OWNER_/, /^DISCORD_/, /^YUI_API_/, /^YUI_PAINEL_/, /^YUI_BACKUP_/, /POLITICA/, /PRIVAD/, /PRIVACIDADE/, /^YUI_ROTA_/,
  /PAREAMENTO/, /^YUI_DESKTOP_(APARELHO|PAR|TOKEN|SEGREDO|AUTORIZ)/, /(SENHA|PASSWORD|PASSWD)/, /(_FILE|_DIR|_PATH|_ARQUIVO|_CAMINHO)$/, /READ_ONLY/,
]);

export function ehCritica(chave) {
  return CRITICAS_EXATAS.includes(chave) || CRITICAS_PADROES.some((re) => re.test(chave));
}

/** Lê o texto do .env: uma entrada por CHAVE (vale a última, como o dotenv), com as linhas onde ela aparece. Não devolve nada de fora dos valores. */
export function lerLinhasEnv(texto) {
  const linhas = texto.split(/\r?\n/);
  const porChave = new Map();
  linhas.forEach((linha, i) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(linha);
    if (!m) return; // comentário, vazio ou lixo
    const [, chave, resto] = m;
    const r = resto.trimStart();
    const aspa = /^["'`]/.exec(r)?.[0];
    const multilinha = !!aspa && !r.slice(1).includes(aspa); // abriu aspas e não fechou na mesma linha
    const valor = multilinha ? '' : (dotenv.parse(`${chave}=${resto}`)[chave] ?? '');
    const e = porChave.get(chave) || { chave, linhas: [], valor: '', multilinha: false };
    e.linhas.push(i);
    e.valor = valor;
    e.multilinha = multilinha;
    porChave.set(chave, e);
  });
  return porChave;
}

/**
 * Decide o destino de cada chave do .env.
 * @returns {Array<{chave: string, linhas: number[], segredo: boolean, decisao: string, motivo: string, mover: boolean, valor?: string}>}
 *   `valor` só existe nos itens a gravar e é para quem aplica: nunca imprima.
 */
export function classificar(textoEnv, { cofreValores = {}, incluirSensiveis = false, catalogo = CATALOGO } = {}) {
  const porNome = new Map(catalogo.map((c) => [c.chave, c]));
  const itens = [];
  for (const e of lerLinhasEnv(textoEnv).values()) {
    const item = porNome.get(e.chave);
    const base = { chave: e.chave, linhas: e.linhas, segredo: item?.tipo === 'segredo', mover: false };
    const fica = (decisao, motivo) => itens.push({ ...base, decisao, motivo });
    if (ehCritica(e.chave)) { fica('fica-critica', 'crítica: só no .env (decisão do dono)'); continue; }
    if (!item) { fica('fica-fora-do-catalogo', 'não está no catálogo do cofre'); continue; }
    if (e.multilinha) { fica('fica-multilinha', 'valor em várias linhas'); continue; }
    if (e.valor.trim() === '') { fica('fica-vazia', 'sem valor'); continue; }
    if (item.confirmar && !incluirSensiveis) { fica('fica-sensivel', 'afrouxa privacidade/segurança: só com --incluir-sensiveis'); continue; }
    try { validarValor(item, e.valor); } catch { fica('fica-invalida', 'valor não passa na validação do catálogo'); continue; }
    if (Object.hasOwn(cofreValores, e.chave)) {
      if (cofreValores[e.chave] === e.valor) { itens.push({ ...base, decisao: 'ja-no-cofre', motivo: 'já está no cofre com o mesmo valor (só comenta no .env)', mover: true }); continue; }
      fica('fica-conflito', 'o cofre já tem outro valor (o do cofre vence; nada foi sobrescrito)'); continue;
    }
    itens.push({ ...base, decisao: 'move', motivo: base.segredo ? 'segredo: vai para o cofre' : 'ajuste: vai para o cofre', mover: true, valor: e.valor });
  }
  return itens;
}

/** O backup recente que protege o cofre antes de mexer nele. @returns {{ok: boolean, motivo: string, lote?: string}} */
export function conferirBackupRecente({ backupDir, maxMin = 60, agora = Date.now(), key, keyFile, env = process.env, cofre } = {}) {
  if (!cofreAtivo({}, env)) return { ok: false, motivo: 'YUI_BACKUP_COFRE não está "ativo": ligue, rode o backup e confira.' };
  if (!backupDir || !fs.existsSync(backupDir)) return { ok: false, motivo: 'pasta de backups não encontrada (--backup-dir ou YUI_BACKUP_DIR).' };
  const { latest } = findLatestCompleteBackup(backupDir);
  if (!latest) return { ok: false, motivo: 'nenhum backup completo na pasta.' };
  let manifest;
  try {
    manifest = readBackupManifest(latest.path, resolveBackupKey({ key, keyFile })).manifest;
  } catch (err) {
    return { ok: false, motivo: `não consegui conferir o último backup com a chave (${String(err.message).slice(0, 80)}).` };
  }
  const feitoEm = Date.parse(manifest.completedAt || manifest.createdAt);
  if (!Number.isFinite(feitoEm) || agora - feitoEm > maxMin * 60_000) return { ok: false, motivo: `o último backup completo tem mais de ${maxMin} minutos: rode o backup de novo.` };
  const temCofre = manifest.files.some((f) => f.name === COFRE_NAME);
  const situacao = (cofre?.ler || lerCofre)().situacao;
  if (!temCofre && situacao !== 'ausente') return { ok: false, motivo: 'o último backup não tem o cofre (cofre.json.enc): ligue YUI_BACKUP_COFRE=ativo e rode o backup.' };
  return { ok: true, motivo: temCofre ? 'backup recente com o cofre' : 'backup recente (o cofre ainda não existe)', lote: path.basename(latest.path) };
}

/**
 * Grava os itens `mover` no cofre, guarda uma cópia do .env ao lado e comenta as linhas movidas (sem o valor).
 * Só comenta a linha de quem foi gravado com sucesso. O .env é reescrito de forma atômica, com as mesmas quebras de linha.
 * @returns {{copia: string, movidas: string[], recusadas: Array<{chave: string, codigo: string}>}}
 */
export function aplicarMigracao({ caminhoEnv, itens, agora = new Date(), definirNoCofre = (k, v) => definir(k, v) }) {
  const original = fs.readFileSync(caminhoEnv, 'utf8');
  const carimbo = agora.toISOString().replace(/[:.]/g, '-');
  const copia = `${caminhoEnv}.${carimbo}.bak`;
  fs.writeFileSync(copia, original, { mode: 0o600, flag: 'wx' });
  const crlf = original.includes('\r\n');
  const linhas = original.split(/\r?\n/);
  const data = agora.toISOString().slice(0, 10);
  const movidas = [];
  const recusadas = [];
  for (const it of itens.filter((i) => i.mover)) {
    try {
      if (it.decisao === 'move') definirNoCofre(it.chave, it.valor);
    } catch (err) {
      recusadas.push({ chave: it.chave, codigo: String(err?.status ?? err?.code ?? 'erro') }); // sem a mensagem
      continue;
    }
    for (const i of it.linhas) linhas[i] = `# movido para o cofre em ${data}: ${it.chave}=`;
    movidas.push(it.chave);
  }
  const novo = linhas.join(crlf ? '\r\n' : '\n');
  const tmp = `${caminhoEnv}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, novo);
  fs.renameSync(tmp, caminhoEnv);
  return { copia, movidas, recusadas };
}
