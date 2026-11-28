// Fase D: só a leitura da chave (leve: os pontos de entrada importam isto sem carregar a fase). YUI_FASE_D: off (padrão) | ativo.
export function modoFaseD(env = process.env) {
  return String(env.YUI_FASE_D ?? 'off').trim().toLowerCase() === 'ativo' ? 'ativo' : 'off';
}
