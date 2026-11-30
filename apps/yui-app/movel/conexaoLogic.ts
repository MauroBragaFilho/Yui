// Conexão do app do celular com a Yui (M0): pareamento, credencial de aparelho e renovação. É a mesma regra do Desktop
// (apps/desktop/electron/main/yui/conexao.ts), sem Electron: o cofre, o aleatório e o hash são injetados (SecureStore e expo-crypto no app).
//  - o token de acesso vive só em memória; a renovação e os dados do aparelho vão só para o cofre (SecureStore);
//  - renova sozinho antes de vencer, e UMA vez ao receber 401;
//  - renovacao-reutilizada / aparelho-nao-autorizado (vindos da Yui): apaga a credencial e volta a "nao-conectado";
//  - rede/tempo esgotado na renovação: mantém a credencial e a MESMA renovação, e tenta de novo com espera crescente
//    (o servidor tolera ~120 s a mesma renovação reapresentada, para o caso de a resposta ter se perdido);
//  - UMA renovação em voo por vez; o estado que sai daqui não leva token.
import { criarClienteYui } from './api/gerado/cliente.ts';
import type { ClienteYui } from './api/gerado/cliente.ts';
import { detalheDoErro, erro, erroDeCredencialPerdida, ok } from './api/gerado/erros.ts';
import { LIMITES } from './api/gerado/estados.ts';
import type { ResultadoMovel, ErroMovel } from './api/conversasCliente.ts';
import type { YuiErroCodigo, YuiEstadoConexao, YuiResultado } from './api/tiposCompartilhados.ts';
import type { BaseDaYui } from './enderecoLogic.ts';

type Nivel = 'debug' | 'info' | 'warn' | 'error';

export type CredencialGuardada = {
  versao: 1;
  renovacao: string;
  renovacaoExpiraEm: string;
  aparelhoId: string;
  aparelho: string;
  /** Origem da Yui para a qual a renovação vale. */
  servidor: string;
};

export interface CofreDeAparelho {
  carregar(): Promise<CredencialGuardada | null>;
  /** false = não foi possível guardar com segurança. */
  salvar(credencial: CredencialGuardada): Promise<boolean>;
  apagar(): Promise<void>;
}

export type OpcoesDaConexao = {
  resolverBase: () => BaseDaYui;
  /** A credencial guardada é de um servidor que este build aceita? (senão é de outra Yui e é ignorada) */
  servidorAceito: (servidor: string) => boolean;
  cofre: CofreDeAparelho;
  fetch?: typeof fetch;
  criarCliente?: (base: string) => ClienteYui;
  agora?: () => number;
  nomeDoAparelho?: () => string;
  plataforma?: string;
  /** Bytes aleatórios seguros (expo-crypto no app). */
  aleatorio: (bytes: number) => Uint8Array;
  /** sha256 em hexadecimal dos BYTES (expo-crypto no app). */
  sha256Hex: (bytes: Uint8Array) => Promise<string>;
  intervaloDeConsultaMs?: number;
  margemDeRenovacaoMs?: number;
  novaTentativaMs?: number;
  tetoDeNovaTentativaMs?: number;
  dormir?: (ms: number) => Promise<void>;
  agendar?: (fn: () => void, ms: number) => () => void;
  log?: (nivel: Nivel, mensagem: string, dados?: unknown) => void;
};

type Sessao = {
  aparelhoId: string;
  aparelho: string;
  servidor: string;
  renovacao: string;
  renovacaoExpiraEm: string;
  acesso: string | null;
  acessoExpiraEm: number;
};

type Pareamento = { cancelado: boolean; codigo: string; expiraEm: string; aparelho: string };

const FALHAS_DE_REDE_NO_PAREAMENTO = 8;
const GRACA_DO_PEDIDO_MS = 5_000;

export type ConexaoMovel = ReturnType<typeof criarConexaoMovel>;

export function limparNomeDoAparelho(bruto: string | undefined, padrao: string): string {
  const limpo = (bruto ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITES.aparelho);
  return limpo || padrao;
}

export function bytesParaHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function hexParaBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Lê o texto guardado no cofre; qualquer coisa fora do formato volta como null (o app pede para conectar de novo). */
export function lerCredencial(texto: string): CredencialGuardada | null {
  try {
    const v = JSON.parse(texto) as Partial<CredencialGuardada> | null;
    if (!v || v.versao !== 1) return null;
    const { renovacao, renovacaoExpiraEm, aparelhoId, aparelho, servidor } = v;
    if (
      typeof renovacao !== 'string' || !renovacao ||
      typeof renovacaoExpiraEm !== 'string' ||
      typeof aparelhoId !== 'string' || !aparelhoId ||
      typeof aparelho !== 'string' ||
      typeof servidor !== 'string' || !servidor
    ) return null;
    return { versao: 1, renovacao, renovacaoExpiraEm, aparelhoId, aparelho, servidor };
  } catch {
    return null;
  }
}

export function criarConexaoMovel(opcoes: OpcoesDaConexao) {
  const agora = opcoes.agora ?? Date.now;
  const log = opcoes.log ?? (() => undefined);
  const margemMs = opcoes.margemDeRenovacaoMs ?? 60_000;
  const novaTentativaMs = opcoes.novaTentativaMs ?? 5_000;
  const tetoNovaTentativaMs = opcoes.tetoDeNovaTentativaMs ?? 30_000;
  const intervaloMs = opcoes.intervaloDeConsultaMs ?? 2_000;
  const dormir = opcoes.dormir ?? ((ms: number) => new Promise<void>((resolver) => setTimeout(resolver, ms)));
  const agendar =
    opcoes.agendar ??
    ((fn: () => void, ms: number) => {
      const t = setTimeout(fn, ms);
      return () => clearTimeout(t);
    });
  const nomePadrao = () => limparNomeDoAparelho(opcoes.nomeDoAparelho?.(), 'Celular');
  const plataforma = opcoes.plataforma ?? 'android';
  const cliente = (base: string): ClienteYui => (opcoes.criarCliente ? opcoes.criarCliente(base) : criarClienteYui({ base, fetch: opcoes.fetch }));

  let estadoAtual: YuiEstadoConexao = { estado: 'nao-conectado' };
  let sessao: Sessao | null = null;
  let pareamento: Pareamento | null = null;
  let renovando: Promise<YuiResultado<string>> | null = null;
  let falhasDeRede = 0;
  let cancelarAgenda: (() => void) | null = null;
  const ouvintes = new Set<(estado: YuiEstadoConexao) => void>();

  function definirEstado(novo: YuiEstadoConexao): void {
    if (JSON.stringify(novo) === JSON.stringify(estadoAtual)) return;
    estadoAtual = novo;
    for (const ouvinte of [...ouvintes]) {
      try {
        ouvinte(novo);
      } catch (e) {
        log('warn', 'ouvinte do estado da Yui falhou', String(e));
      }
    }
  }

  /** O servidor da sessão (o da credencial) ou, sem sessão, o do build. */
  function baseOuErro(): { ok: true; base: string } | { ok: false; erro: { codigo: YuiErroCodigo; mensagem: string } } {
    if (sessao) return { ok: true, base: sessao.servidor };
    const r = opcoes.resolverBase();
    if (!r.ok) return { ok: false, erro: detalheDoErro('yui-fora-do-ar', r.motivo) };
    return { ok: true, base: r.base };
  }

  function cancelarRenovacaoAgendada(): void {
    cancelarAgenda?.();
    cancelarAgenda = null;
  }

  function agendarRenovacao(ms: number): void {
    cancelarRenovacaoAgendada();
    cancelarAgenda = agendar(() => {
      cancelarAgenda = null;
      void obterAcesso({ forcar: true });
    }, Math.max(1_000, ms));
  }

  const estadoConectado = (s: Sessao): YuiEstadoConexao => ({ estado: 'conectado', aparelho: s.aparelho, aparelhoId: s.aparelhoId, servidor: s.servidor });

  const paraCofre = (s: Sessao): CredencialGuardada => ({
    versao: 1,
    renovacao: s.renovacao,
    renovacaoExpiraEm: s.renovacaoExpiraEm,
    aparelhoId: s.aparelhoId,
    aparelho: s.aparelho,
    servidor: s.servidor,
  });

  /** A Yui não reconhece mais este aparelho: some com a credencial e volta ao início. */
  async function perderCredencial(motivo: YuiErroCodigo): Promise<void> {
    log('warn', 'credencial do aparelho descartada', { motivo });
    sessao = null;
    renovando = null;
    falhasDeRede = 0;
    cancelarRenovacaoAgendada();
    await opcoes.cofre.apagar();
    definirEstado({ estado: 'nao-conectado' });
  }

  async function renovar(): Promise<YuiResultado<string>> {
    const eu = sessao;
    if (!eu) return erro('nao-conectado');
    const r = await cliente(eu.servidor).renovar(eu.renovacao);
    if (sessao !== eu) return erro('nao-conectado');
    if (!r.ok) {
      if (erroDeCredencialPerdida(r.erro.codigo)) {
        await perderCredencial(r.erro.codigo);
      } else {
        // Rede/tempo esgotado: NÃO apaga a credencial e guarda a MESMA renovação (a resposta pode ter se perdido).
        falhasDeRede += 1;
        const espera = Math.min(novaTentativaMs * 2 ** (falhasDeRede - 1), tetoNovaTentativaMs);
        log('warn', 'renovação do acesso falhou', { codigo: r.erro.codigo, tentativa: falhasDeRede, proximaEmMs: espera });
        agendarRenovacao(espera);
      }
      return r;
    }
    falhasDeRede = 0;
    const c = r.dados;
    eu.acesso = c.acesso;
    eu.acessoExpiraEm = Date.parse(c.acessoExpiraEm);
    eu.renovacao = c.renovacao;
    eu.renovacaoExpiraEm = c.renovacaoExpiraEm;
    // A renovação gira a cada uso: grava já, ou uma queda agora deixaria no cofre uma renovação que o servidor considera usada.
    const guardou = await opcoes.cofre.salvar(paraCofre(eu));
    if (!guardou) log('warn', 'não foi possível guardar a renovação no cofre; vale só até fechar o app');
    agendarRenovacao(eu.acessoExpiraEm - agora() - margemMs);
    return ok(eu.acesso);
  }

  /** Token de acesso válido (renova se faltar pouco). Uso interno: NUNCA entregue à tela. */
  function obterAcesso(opc: { forcar?: boolean } = {}): Promise<YuiResultado<string>> {
    const s = sessao;
    if (!s) return Promise.resolve(erro('nao-conectado'));
    if (!opc.forcar && s.acesso && s.acessoExpiraEm - agora() > margemMs) return Promise.resolve(ok(s.acesso));
    if (!renovando) {
      const tentativa = renovar().finally(() => {
        if (renovando === tentativa) renovando = null;
      });
      renovando = tentativa;
    }
    return renovando;
  }

  /**
   * Chamada autenticada. Se a Yui responder "não autorizado", renova UMA vez e repete; se ainda assim negar,
   * o aparelho foi revogado: apaga a credencial.
   */
  async function chamar<T>(fn: (acesso: string, base: string) => Promise<ResultadoMovel<T>>): Promise<ResultadoMovel<T>> {
    if (!sessao) return erro('nao-conectado');
    const base = baseOuErro();
    if (!base.ok) return { ok: false, erro: base.erro };
    const primeiro = await obterAcesso();
    if (!primeiro.ok) return { ok: false, erro: primeiro.erro };
    let r = await fn(primeiro.dados, base.base);
    if (!r.ok && r.erro.codigo === 'aparelho-nao-autorizado') {
      const segundo = await obterAcesso({ forcar: true });
      if (!segundo.ok) return { ok: false, erro: segundo.erro };
      r = await fn(segundo.dados, base.base);
      if (!r.ok && r.erro.codigo === 'aparelho-nao-autorizado') await perderCredencial('aparelho-nao-autorizado');
    }
    return r;
  }

  async function acompanharPedido(p: Pareamento, base: string, pedidoId: string, segredo: string): Promise<void> {
    const c = cliente(base);
    const limite = Date.parse(p.expiraEm) + GRACA_DO_PEDIDO_MS;
    let falhasSeguidas = 0;
    while (!p.cancelado) {
      if (agora() > limite) return fimDoPareamento(p, detalheDoErro('pareamento-expirado'));
      await dormir(intervaloMs);
      if (p.cancelado) return;
      const r = await c.consultarPareamento(pedidoId, segredo);
      if (p.cancelado) return;
      if (!r.ok) {
        const rede = r.erro.codigo === 'yui-fora-do-ar' || r.erro.codigo === 'tempo-esgotado';
        if (rede && ++falhasSeguidas < FALHAS_DE_REDE_NO_PAREAMENTO) continue;
        return fimDoPareamento(p, r.erro);
      }
      falhasSeguidas = 0;
      if (r.dados.estado === 'pendente') continue;
      const aprovado = r.dados;
      const nova: Sessao = {
        aparelhoId: aprovado.aparelhoId,
        aparelho: p.aparelho,
        servidor: base,
        renovacao: aprovado.renovacao,
        renovacaoExpiraEm: aprovado.renovacaoExpiraEm,
        acesso: aprovado.acesso,
        acessoExpiraEm: Date.parse(aprovado.acessoExpiraEm),
      };
      pareamento = null;
      sessao = nova;
      const guardou = await opcoes.cofre.salvar(paraCofre(nova));
      if (!guardou) log('warn', 'não foi possível guardar a credencial no cofre; vale só até fechar o app');
      agendarRenovacao(nova.acessoExpiraEm - agora() - margemMs);
      log('info', 'aparelho conectado à Yui', { aparelhoId: nova.aparelhoId });
      definirEstado(estadoConectado(nova));
      return;
    }
  }

  function fimDoPareamento(p: Pareamento, e: { codigo: YuiErroCodigo; mensagem: string }): void {
    if (pareamento === p) pareamento = null;
    definirEstado({ estado: 'erro', erro: e });
  }

  return {
    estado: (): YuiEstadoConexao => estadoAtual,

    aoMudar(ouvinte: (estado: YuiEstadoConexao) => void): () => void {
      ouvintes.add(ouvinte);
      return () => ouvintes.delete(ouvinte);
    },

    /** No início do app: reabre a credencial do cofre (se for da mesma Yui) e confirma com a Yui em segundo plano. */
    async restaurar(): Promise<void> {
      const guardada = await opcoes.cofre.carregar();
      if (!guardada) return;
      if (!opcoes.servidorAceito(guardada.servidor)) {
        log('warn', 'credencial guardada é de outra Yui; ignorada', { servidor: guardada.servidor });
        return;
      }
      sessao = {
        aparelhoId: guardada.aparelhoId,
        aparelho: guardada.aparelho,
        servidor: guardada.servidor,
        renovacao: guardada.renovacao,
        renovacaoExpiraEm: guardada.renovacaoExpiraEm,
        acesso: null,
        acessoExpiraEm: 0,
      };
      definirEstado(estadoConectado(sessao));
      void obterAcesso();
    },

    async conectar(nome?: string): Promise<YuiResultado<{ codigo: string; expiraEm: string }>> {
      if (sessao) return erro('entrada-invalida', 'Este aparelho já está conectado');
      if (pareamento && !pareamento.cancelado) return ok({ codigo: pareamento.codigo, expiraEm: pareamento.expiraEm });
      const base = baseOuErro();
      if (!base.ok) {
        definirEstado({ estado: 'erro', erro: base.erro });
        return { ok: false, erro: base.erro };
      }
      const aparelho = limparNomeDoAparelho(nome, nomePadrao());
      // 32 bytes aleatórios; o hex vai no X-Yui-Segredo e o hash é o sha256 dos BYTES (combinado com o servidor).
      const bytes = opcoes.aleatorio(32);
      const segredo = bytesParaHex(bytes);
      const segredoHash = await opcoes.sha256Hex(bytes);
      const r = await cliente(base.base).parear({ aparelho, plataforma, segredoHash });
      if (!r.ok) {
        definirEstado({ estado: 'erro', erro: r.erro });
        return r;
      }
      const expiraEm = new Date(agora() + r.dados.expiraEmSegundos * 1000).toISOString();
      const p: Pareamento = { cancelado: false, codigo: r.dados.codigo, expiraEm, aparelho };
      pareamento = p;
      definirEstado({ estado: 'pareando', codigo: p.codigo, aparelho, expiraEm });
      void acompanharPedido(p, base.base, r.dados.pedidoId, segredo).catch((e) => {
        log('error', 'acompanhamento do pareamento falhou', String(e));
        fimDoPareamento(p, detalheDoErro('yui-fora-do-ar'));
      });
      return ok({ codigo: p.codigo, expiraEm });
    },

    async desconectar(): Promise<YuiResultado<null>> {
      if (pareamento) {
        pareamento.cancelado = true;
        pareamento = null;
      }
      if (!sessao) {
        definirEstado({ estado: 'nao-conectado' });
        return ok(null);
      }
      const base = baseOuErro();
      if (!base.ok) return { ok: false, erro: base.erro };
      const acesso = await obterAcesso();
      if (!acesso.ok) {
        // A credencial já foi descartada (revogada): nada a revogar. Falha de rede: não apaga, para dar para tentar de novo.
        return sessao ? { ok: false, erro: acesso.erro } : ok(null);
      }
      const r = await cliente(base.base).sair(acesso.dados);
      if (!r.ok && !erroDeCredencialPerdida(r.erro.codigo)) return r;
      await perderCredencial(r.ok ? 'aparelho-nao-autorizado' : r.erro.codigo);
      return ok(null);
    },

    /** Cancela o pareamento em andamento (o usuário desistiu ou fechou a tela). */
    cancelarPareamento(): void {
      if (!pareamento) return;
      pareamento.cancelado = true;
      pareamento = null;
      definirEstado({ estado: 'nao-conectado' });
    },

    /** Fechando o app: para os temporizadores. Não revoga nada. */
    encerrar(): void {
      if (pareamento) pareamento.cancelado = true;
      cancelarRenovacaoAgendada();
    },

    obterAcesso,
    chamar,
    estaConectado: () => sessao !== null,
    /** Chamada ao cliente copiado do Desktop (resumo, aprovações, lembretes, memória), com a renovação em um 401. */
    chamarCliente<T>(fn: (cliente: ClienteYui, acesso: string) => Promise<YuiResultado<T>>): Promise<ResultadoMovel<T>> {
      return chamar<T>((acesso, base) => fn(cliente(base), acesso));
    },
  };
}

export type { ErroMovel };
