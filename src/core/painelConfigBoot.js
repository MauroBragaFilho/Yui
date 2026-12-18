import dotenv from 'dotenv';
import { aplicarPainelConfigNaSubida } from './painelConfig.js';

// Efeito colateral de propósito: importado logo depois de netDefaultsBoot em src/index.js e src/cerebro.js, ANTES de src/config/index.js (que lê o ambiente ao ser importado).
// Carrega o .env (sem sobrescrever o que já existe no ambiente) e depois coloca por cima os valores salvos no painel (secrets/painel-config.json): o do painel vence o do .env.
// Cofre que não abre na primeira (computador ainda ligando) é tentado de novo; se não abrir mesmo, src/core/cofreNaSubida.js registra no log e avisa o dono.
dotenv.config({ quiet: true });
aplicarPainelConfigNaSubida();
