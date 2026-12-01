// YuiLab Worker: o processo do laboratório da Yui que roda na conta Windows sem privilégio `YuiLab` (tarefa agendada `YuiLabWorker`).
// Entrada própria, separada do processo da Yui: NÃO lê o `.env`, a database nem os segredos da Yui. A configuração vem de um arquivo JSON:
//   node src/laboratorio-worker.js --config C:\YuiLab\worker\config.json     (ou a variável YUI_LAB_WORKER_CONFIG)
// A lógica está em src/core/laboratorio/worker.js; o protocolo da fila, em src/core/laboratorio/fila.js. Plano: docs/fases/PROPOSTA_WORKER_LABORATORIO_2026-12-01.md.
import path from 'node:path';
import { criarWorker, lerConfiguracao } from './core/laboratorio/worker.js';

function caminhoDaConfiguracao(argv, env) {
  const i = argv.indexOf('--config');
  const v = i >= 0 ? argv[i + 1] : env.YUI_LAB_WORKER_CONFIG;
  if (!v) throw new Error('Diga o arquivo de configuração: --config <caminho> ou YUI_LAB_WORKER_CONFIG.');
  return path.resolve(v);
}

try {
  const config = lerConfiguracao(caminhoDaConfiguracao(process.argv.slice(2), process.env));
  const worker = criarWorker({ config });
  await worker.iniciar();
  worker.comecar();
  const sair = () => { worker.parar(); setTimeout(() => process.exit(0), 50).unref(); };
  process.on('SIGINT', sair);
  process.on('SIGTERM', sair);
  // o laço usa temporizadores com unref: este mantém o processo vivo
  setInterval(() => {}, 60_000);
  if (process.send) process.send({ pronto: true });
} catch (err) {
  process.stderr.write(`YuiLab Worker não iniciou: ${String(err?.message ?? err)}\n`);
  process.exit(1);
}
