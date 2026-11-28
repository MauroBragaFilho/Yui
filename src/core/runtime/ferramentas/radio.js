// B2.2: as 12 ferramentas do rádio (src/music/radioMCPTools.json), só em radioMode. Só metadados; a execução é o handleRadioMCPCall. Inventário B2.2 §3.1.
// Todas fora do fluxo central: a linha radio.play_control da matriz só é usada pela rota HTTP do painel.
import { ferr, C } from './_ajuda.js';

const R = { origem: 'radio', dono: false, canais: C.DISCORD, op: 'update', risco: 2, lacuna: 'fora do fluxo central: o handler não consulta a matriz (radio.play_control só vale na rota HTTP do painel)' };

export const FERRAMENTAS_DO_RADIO = [
  ferr({ ...R, id: 'radio_play_music', desc: 'Busca uma música, baixa para tocar e põe na fila.', op: 'create', rev: 'r', idem: false, params: 'query:string!', efeitos: ['arquivo temporário criado', 'faixa colocada na fila'], timeout: 120_000 }),
  ferr({ ...R, id: 'radio_pause_resume', desc: 'Pausa ou retoma a reprodução.', rev: 'r', idem: false, efeitos: ['altera a reprodução'] }),
  ferr({ ...R, id: 'radio_stop_music', desc: 'Para e limpa a reprodução.', rev: 'c', idem: true, efeitos: ['limpa a reprodução'] }),
  ferr({ ...R, id: 'radio_next_track', desc: 'Passa para a próxima faixa.', rev: 'c', idem: false, efeitos: ['altera a reprodução'] }),
  ferr({ ...R, id: 'radio_prev_track', desc: 'Volta para a faixa anterior.', rev: 'c', idem: false, efeitos: ['altera a reprodução'] }),
  ferr({ ...R, id: 'radio_skip_to', desc: 'Pula para uma posição da fila.', rev: 'c', idem: false, params: 'position:number!', efeitos: ['altera a reprodução'] }),
  ferr({ ...R, id: 'radio_remove_track', desc: 'Tira uma faixa da fila.', op: 'delete', rev: 'c', idem: false, params: 'position:number!', efeitos: ['faixa removida da fila'] }),
  ferr({ ...R, id: 'radio_toggle_shuffle', desc: 'Liga ou desliga o modo aleatório.', rev: 'r', idem: false, efeitos: ['altera o modo da fila'] }),
  ferr({ ...R, id: 'radio_set_repeat', desc: 'Muda o modo de repetição.', rev: 'r', idem: false, efeitos: ['altera o modo da fila'] }),
  ferr({ ...R, id: 'radio_show_queue', desc: 'Mostra a fila atual.', op: 'read', risco: 1, rev: 'n', idem: true }),
  ferr({ ...R, id: 'radio_leave_call', desc: 'Sai da call de voz do rádio.', op: 'execute', rev: 'r', idem: true, efeitos: ['sai do canal de voz'] }),
  ferr({ ...R, id: 'radio_unknown_command', desc: 'Resposta de erro para um comando de rádio não entendido.', op: 'read', risco: 1, rev: 'n', idem: true, semEfeito: true }),
];
