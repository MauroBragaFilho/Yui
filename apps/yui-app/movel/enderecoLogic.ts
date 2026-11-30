// Endereço da Yui no app do celular (M0). Igual ao Desktop (electron/main/yui/config.ts): só https, sem usuário nem senha na URL.
// O endereço é do build (EXPO_PUBLIC_YUI_SERVER_URLS, lista separada por vírgula); o usuário nunca digita endereço.
// Sem nenhum endereço https válido o app FALHA FECHADO: não conecta em lugar nenhum e manda abrir o Tailscale.

export const FRASE_SEM_TAILSCALE = 'Abra o Tailscale no celular e tente de novo';

export type BaseDaYui = { ok: true; base: string } | { ok: false; motivo: string };

export function validarBaseDaYui(bruta: string): BaseDaYui {
  let url: URL;
  try {
    url = new URL(String(bruta ?? '').trim());
  } catch {
    return { ok: false, motivo: 'O endereço da Yui não é uma URL válida' };
  }
  if (url.username || url.password) return { ok: false, motivo: 'O endereço da Yui não pode conter usuário nem senha' };
  if (url.protocol !== 'https:') return { ok: false, motivo: 'O endereço da Yui precisa ser https' };
  return { ok: true, base: url.origin };
}

/** Os endereços https válidos da lista do build, na ordem, sem repetir. Os inválidos são descartados. */
export function enderecosDoBuild(lista: string | null | undefined): string[] {
  const vistos = new Set<string>();
  for (const parte of String(lista ?? '').split(',')) {
    if (!parte.trim()) continue;
    const r = validarBaseDaYui(parte);
    if (r.ok) vistos.add(r.base);
  }
  return [...vistos];
}

/** O endereço para usar agora: o primeiro válido. Sem nenhum, falha fechada com a frase do Tailscale. */
export function resolverBaseDaYui(lista: string | null | undefined): BaseDaYui {
  const [primeiro] = enderecosDoBuild(lista);
  return primeiro ? { ok: true, base: primeiro } : { ok: false, motivo: FRASE_SEM_TAILSCALE };
}

/** Ao reabrir o app: a credencial guardada só vale se o servidor dela ainda está na lista do build (senão é de outra Yui). */
export function servidorGuardadoValeNoBuild(guardado: string, lista: string | null | undefined): boolean {
  return enderecosDoBuild(lista).includes(guardado);
}
