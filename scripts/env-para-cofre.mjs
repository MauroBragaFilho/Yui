#!/usr/bin/env node
// Migração do .env para o cofre do painel (etapa 1 do fim do .env). Por padrão é SIMULAÇÃO: mostra os NOMES e a decisão, nunca os valores, e não muda nada.
// Uso: node scripts/env-para-cofre.mjs [caminho-do-.env] [--incluir-sensiveis]
//      node scripts/env-para-cofre.mjs [caminho-do-.env] --aplicar [--backup-dir <pasta>] [--max-min 60] [--sem-backup-eu-sei]
// --aplicar: o dono roda depois, COMO A CONTA QUE RODA A YUI (a DPAPI é dessa conta). Exige YUI_BACKUP_COFRE=ativo e um backup completo recente (com o cofre).
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { lerCofre } from '../src/core/painelConfig.js';
import { classificar, conferirBackupRecente, aplicarMigracao } from '../src/core/envParaCofre.js';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const valorDe = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const posicionais = args.filter((a, i) => !a.startsWith('--') && !['--backup-dir', '--max-min'].includes(args[i - 1]));
const caminhoEnv = path.resolve(posicionais[0] || '.env');

function main() {
  if (!fs.existsSync(caminhoEnv)) throw new Error(`.env não encontrado: ${caminhoEnv}`);
  const aplicar = flag('--aplicar');
  const { estado, situacao } = lerCofre();
  if (situacao === 'ilegivel') console.log('Aviso: o cofre desta conta não abriu; não comparei com o que já está nele.');
  if (aplicar && situacao === 'ilegivel') throw new Error('o cofre existe mas não abre (arquivo quebrado ou de outra conta). Nada foi gravado.');
  const itens = classificar(fs.readFileSync(caminhoEnv, 'utf8'), { cofreValores: estado.valores, incluirSensiveis: flag('--incluir-sensiveis') });

  const ordem = ['move', 'ja-no-cofre', 'fica-sensivel', 'fica-conflito', 'fica-invalida', 'fica-multilinha', 'fica-vazia', 'fica-critica', 'fica-fora-do-catalogo'];
  itens.sort((a, b) => ordem.indexOf(a.decisao) - ordem.indexOf(b.decisao) || a.chave.localeCompare(b.chave));
  console.log(`${aplicar ? 'APLICANDO' : 'SIMULAÇÃO (nada será alterado)'} — ${caminhoEnv}`);
  console.log('CHAVE'.padEnd(46) + 'TIPO'.padEnd(9) + 'DECISÃO'.padEnd(24) + 'MOTIVO');
  for (const it of itens) console.log(it.chave.padEnd(46) + (it.segredo ? 'segredo' : 'ajuste').padEnd(9) + it.decisao.padEnd(24) + it.motivo);
  const mover = itens.filter((i) => i.mover);
  console.log(`\nTotal: ${itens.length} chave(s) no .env; ${mover.filter((i) => i.decisao === 'move').length} a mover (${mover.filter((i) => i.decisao === 'move' && i.segredo).length} segredos), ${mover.filter((i) => i.decisao === 'ja-no-cofre').length} já no cofre, ${itens.length - mover.length} ficam.`);

  if (!aplicar) {
    console.log('Simulação: nada foi gravado. Para mover de verdade: backup do cofre ligado (YUI_BACKUP_COFRE=ativo), backup recente e --aplicar.');
    return;
  }
  if (flag('--sem-backup-eu-sei')) {
    console.log('\n*** ATENÇÃO: --sem-backup-eu-sei. Seguindo SEM conferir o backup do cofre. Se o disco ou a conta se perderem, as chaves do cofre se perdem. ***\n');
  } else {
    const r = conferirBackupRecente({ backupDir: valorDe('--backup-dir') || process.env.YUI_BACKUP_DIR || path.resolve('../yui-backups'), maxMin: Number(valorDe('--max-min')) || 60, keyFile: process.env.YUI_BACKUP_KEY_FILE });
    if (!r.ok) throw new Error(`recusado: ${r.motivo}`);
    console.log(`Backup conferido: ${r.motivo} (${r.lote}).`);
  }
  const res = aplicarMigracao({ caminhoEnv, itens });
  console.log(`Cópia do .env: ${res.copia}`);
  console.log(`Movidas para o cofre: ${res.movidas.length}${res.movidas.length ? ` (${res.movidas.join(', ')})` : ''}.`);
  for (const r of res.recusadas) console.log(`  ! recusada: ${r.chave} (código ${r.codigo}); continua no .env.`);
  if (res.recusadas.length) process.exitCode = 1;
  console.log('Reinicie a Yui para valer. As linhas movidas ficaram comentadas no .env, sem o valor.');
}

try { main(); } catch (err) { console.error(`Erro: ${err.message}`); process.exit(1); }
