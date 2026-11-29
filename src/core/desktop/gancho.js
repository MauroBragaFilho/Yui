// O gancho do "esquecer tudo" para o Yui Desktop (sem dependências, para o contextStore poder importar sem ciclo).
// O fio do desktop (src/core/desktop/rotas.js) se registra aqui quando o módulo carrega; forgetUserContext chama `esquecerDoDesktop(userId)`.
const ganchos = new Set();
/** Registra uma função (userId) => void chamada quando alguém pede "esquecer tudo". */
export function aoEsquecerTudo(fn) { if (typeof fn === 'function') ganchos.add(fn); }
/** Chamado por forgetUserContext. Nunca lança: o esquecer não falha por causa do desktop. */
export function esquecerDoDesktop(userId) {
  for (const fn of ganchos) { try { fn(String(userId)); } catch { /* */ } }
}
