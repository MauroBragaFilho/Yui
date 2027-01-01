/**
 * O processo que lê um documento do Office (aberto pelo office.js, um por leitura). Fora dele, importar não faz nada.
 * Recebe uma mensagem com os bytes, responde uma vez com o resultado do extrairOffice e sai. Se quem abriu sumir, sai também.
 */
import { setTimeout as esperar } from 'node:timers/promises';
import { extrairOffice } from './officeExtrator.js';

if (process.env.YUI_OFFICE_PROCESSO === '1' && process.send) {
  process.once('disconnect', () => process.exit(0));
  process.once('message', async ({ dados, esperaMs = 0 }) => {
    if (esperaMs > 0) await esperar(esperaMs); // só o teste manda: simula uma leitura lenta
    process.send(await extrairOffice(dados), () => process.exit(0));
  });
}
