#!/usr/bin/env node
import 'dotenv/config';
import path from 'node:path';
import { restoreMemoryBackup, restaurarCofreDoBackup } from '../src/core/memory/backup.js';

async function main() {
  const args = process.argv.slice(2);
  let backupFolder = null;
  let targetDir = null;
  const soCofre = args.includes('--cofre');
  const aplicar = args.includes('--aplicar');

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--from' && args[i + 1]) {
      backupFolder = path.resolve(args[++i]);
    } else if (args[i] === '--to' && args[i + 1]) {
      targetDir = path.resolve(args[++i]);
    }
  }

  if (soCofre) {
    // Só o cofre de configuração do painel. SIMULAÇÃO por padrão (lista os NOMES das chaves, nunca os valores); com --aplicar grava pelo cofre desta máquina/conta.
    if (!backupFolder) {
      console.error('Uso: node scripts/restore-memory.mjs --from <pasta-do-backup> --cofre [--aplicar]');
      process.exit(1);
    }
    const res = restaurarCofreDoBackup({ backupFolder, aplicar });
    console.log(`Cofre do backup: ${res.total} chave(s) (${aplicar ? 'GRAVANDO' : 'simulação, nada foi gravado'}).`);
    for (const c of res.chaves) console.log(`  - ${c.chave}: ${c.situacao}${res.gravadas.includes(c.chave) ? ' (gravada)' : ''}`);
    for (const r of res.recusadas) console.log(`  ! recusada: ${r.chave} (código ${r.motivo})`);
    if (!aplicar) console.log('Para gravar de verdade, rode de novo com --aplicar (como a conta que roda a Yui, com a Yui parada ou não).');
    if (res.recusadas.length) process.exitCode = 1;
    return;
  }

  if (!backupFolder || !targetDir) {
    console.error('Uso: node scripts/restore-memory.mjs --from <pasta-do-backup> --to <pasta-de-destino>');
    console.error('     node scripts/restore-memory.mjs --from <pasta-do-backup> --cofre [--aplicar]   (só o cofre de configuração)');
    process.exit(1);
  }

  console.log(`Restaurando backup de ${backupFolder} para ${targetDir}...`);
  const res = await restoreMemoryBackup({ backupFolder, targetDir });

  console.log(`Restauração concluída com sucesso!`);
  for (const item of res.restored) {
    console.log(`  - Restaurado: ${item.name} (SHA-256 verificado: ${item.sha256.slice(0, 16)}...)`);
  }
  if (res.vencidos) {
    console.log(`Atenção: lembretes já vencidos (#${res.vencidos.ids.join(', #')}) não serão avisados de novo (os que repetem seguem na próxima vez).`);
    console.log(`  Originais em ${res.vencidos.arquivo}: recrie por conversa o que ainda precisar.`);
  }
}

main().catch((err) => {
  console.error(`Erro na restauração: ${err.message}`);
  process.exit(1);
});
