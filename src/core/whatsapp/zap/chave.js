/**
 * A chave da guarda: 32 bytes num arquivo protegido pelo sistema (DPAPI no Windows; fora dele, a permissão do arquivo).
 * Os erros levam só um código. Nunca se cria uma chave por cima de outra: a guarda antiga deixaria de abrir.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { restrictFileToOwner } from '../../channel/secret.js';

const TAMANHO = 32;

// os bytes vão em base64 pela ENTRADA PADRÃO (nunca na linha de comando); assíncrono para o programa seguir respondendo à saúde.
// Sem nenhum comando de módulo (nem Add-Type): para achar um, o PowerShell pode vasculhar todos os módulos da máquina, e passa do prazo.
const SYSTEM_SECURITY = 'System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a';
function dpapi(metodo, buf) {
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `$ErrorActionPreference = 'Stop'; $PSModuleAutoLoadingPreference = 'None'; [void][Reflection.Assembly]::Load('${SYSTEM_SECURITY}'); `
    + '$b = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); '
    + `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${metodo}($b, $null, 'CurrentUser'))`;
  return new Promise((resolve, reject) => {
    const filho = execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 20_000 }, (err, saida) => {
      const texto = String(saida ?? '').trim();
      if (err || !texto) reject(erro('CHAVE_PROTECAO'));
      else resolve(Buffer.from(texto, 'base64'));
    });
    filho.stdin.on('error', () => {}); // o PowerShell que morreu antes de ler já é tratado no retorno
    filho.stdin.end(buf.toString('base64'));
  });
}

export const protetorDoSistema = Object.freeze(process.platform === 'win32'
  ? { rotulo: 'dpapi-currentuser', proteger: (buf) => dpapi('Protect', buf), abrir: (buf) => dpapi('Unprotect', buf) }
  : { rotulo: 'arquivo', proteger: async (buf) => Buffer.from(buf), abrir: async (buf) => Buffer.from(buf) });

const erro = (code) => Object.assign(new Error(code), { code });

export function criarChaveiro({ arquivo, protetor = protetorDoSistema, restringir = restrictFileToOwner }) {
  const existe = () => fs.existsSync(arquivo);

  async function abrir() {
    let bruto;
    // falha de leitura que não seja "não existe" pode passar: não pode virar motivo para apagar a guarda
    try { bruto = fs.readFileSync(arquivo, 'utf8'); } catch (err) { throw erro(err.code === 'ENOENT' ? 'CHAVE_AUSENTE' : 'CHAVE_PROTECAO'); }
    let lido;
    try { lido = JSON.parse(bruto); } catch { throw erro('CHAVE_ILEGIVEL'); }
    if (lido?.v !== 1 || lido.protecao !== protetor.rotulo || typeof lido.dados !== 'string') throw erro('CHAVE_ILEGIVEL');
    let chave;
    try { chave = await protetor.abrir(Buffer.from(lido.dados, 'base64')); } catch { throw erro('CHAVE_PROTECAO'); }
    if (chave.length !== TAMANHO) throw erro('CHAVE_ILEGIVEL');
    return chave;
  }

  async function criar() {
    if (existe()) throw erro('CHAVE_JA_EXISTE');
    const chave = crypto.randomBytes(TAMANHO);
    const temporario = `${arquivo}.tmp-${crypto.randomBytes(6).toString('hex')}`;
    try {
      const protegida = await protetor.proteger(chave);
      if (!chave.equals(await protetor.abrir(protegida))) throw erro('CHAVE_PROTECAO'); // confere antes de gravar
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      fs.closeSync(fs.openSync(temporario, 'wx', 0o600));
      restringir(temporario);
      fs.writeFileSync(temporario, JSON.stringify({ v: 1, protecao: protetor.rotulo, dados: protegida.toString('base64') }));
      if (existe()) throw erro('CHAVE_JA_EXISTE'); // o rename passaria por cima
      fs.renameSync(temporario, arquivo);
    } catch (err) {
      fs.rmSync(temporario, { force: true });
      throw erro(err?.code === 'CHAVE_JA_EXISTE' ? 'CHAVE_JA_EXISTE' : 'CHAVE_PROTECAO');
    }
    return chave;
  }

  function apagar() {
    try { fs.rmSync(arquivo, { force: true }); } catch { throw erro('CHAVE_PROTECAO'); }
  }

  return { existe, abrir, criar, apagar };
}
