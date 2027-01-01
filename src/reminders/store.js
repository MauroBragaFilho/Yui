/**
 * Lembretes do dono, guardados em UM arquivo JSON (<DATABASE_DIR>/lembretes.json, fora do Git), com gravação atômica
 * (arquivo temporário + rename). Poucos lembretes por vez, então tudo cabe em memória e cada mudança regrava o arquivo.
 *
 * Um lembrete: { id, text, at (ISO, próxima vez), repeat (null | {kind, hour, minute, weekday?, dias?, day?}: diasDaSemana.js), createdAt, tries, lastFiredAt, userId }.
 * Com o cérebro separado, também `entrega` ({ estado: 'enviando' | 'incerto' | 'pendente', desde, chave, ... }): veja setEntrega.
 * `adiamentos` (só quando há): quantas vezes a ocorrência atual foi empurrada para mais tarde.
 * Os que já avisaram e não repetem saem da lista, mas ficam em `avisados` por AVISADO_VALE_MS: o aviso diz "para adiar: adia o lembrete N", e isso
 * precisa funcionar justamente depois do aviso. Não aparecem na lista nem avisam de novo sozinhos.
 * `userId`: null = do dono (os lembretes de antes); um id do Discord = dessa pessoa (o aviso vai por DM para ela).
 * O id é um número pequeno que nunca se repete ("cancela o lembrete 3"). Sem IA, sem rede, relógio injetável.
 */
import fs from 'node:fs';
import path from 'node:path';
import { nextAfterFire } from './when.js';

export const REMINDER_LIMITS = Object.freeze({ maxItems: 200, maxPerUser: 20, maxTextChars: 300, maxFileBytes: 512 * 1024, maxAvisados: 30 });
/** Por quanto tempo um lembrete que já avisou ainda pode ser adiado. */
export const AVISADO_VALE_MS = 24 * 3_600_000;

export class ReminderError extends Error {
  constructor(code, message) { super(message); this.name = 'ReminderError'; this.code = code; }
}

export function defaultReminderFile(env = process.env) {
  return path.join(env.DATABASE_DIR || path.join(process.cwd(), 'database'), 'lembretes.json');
}

/** Texto do lembrete: sem controles, espaços colapsados, corte por pontos de código. */
export function cleanReminderText(value) {
  const s = String(value ?? '').normalize('NFC').replace(/[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩﻿]/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  return chars.length > REMINDER_LIMITS.maxTextChars ? chars.slice(0, REMINDER_LIMITS.maxTextChars).join('').trimEnd() : s;
}

const toIso = (d) => new Date(d).toISOString();

export function createReminderStore({ file = defaultReminderFile(), now = () => Date.now() } = {}) {
  let state = null;

  function load() {
    if (state) return state;
    state = { nextId: 1, items: [], avisados: [] };
    try {
      if (fs.existsSync(file)) {
        if (fs.statSync(file).size > REMINDER_LIMITS.maxFileBytes) throw new Error('arquivo grande demais');
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (raw && Array.isArray(raw.items)) {
          const valido = (r) => r && Number.isInteger(r.id) && typeof r.text === 'string' && !Number.isNaN(Date.parse(r.at));
          state.items = raw.items.filter(valido);
          state.avisados = (Array.isArray(raw.avisados) ? raw.avisados : []).filter((r) => valido(r) && !Number.isNaN(Date.parse(r.lastFiredAt)) && !state.items.some((x) => x.id === r.id));
          state.nextId = Math.max(Number(raw.nextId) || 1, ...state.items.map((r) => r.id + 1), ...state.avisados.map((r) => r.id + 1), 1);
        }
      }
    } catch {
      // Arquivo ilegível: guarda uma cópia para olhar depois e começa vazio (nunca derruba a Yui).
      try { fs.copyFileSync(file, `${file}.corrompido-${Date.now()}`); } catch { /* sem cópia */ }
      state = { nextId: 1, items: [], avisados: [] };
    }
    return state;
  }

  /** Os que avisaram há pouco (o texto não fica guardado além disso). */
  const avisadosQueValem = () => load().avisados.filter((r) => now() - Date.parse(r.lastFiredAt) <= AVISADO_VALE_MS).slice(-REMINDER_LIMITS.maxAvisados);

  function save() {
    const s = load();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    s.avisados = avisadosQueValem();
    fs.writeFileSync(tmp, JSON.stringify({ nextId: s.nextId, items: s.items, ...(s.avisados.length ? { avisados: s.avisados } : {}) }, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  /** Grava; se o disco recusar, desfaz a mudança na memória (o que não foi gravado não existe) e repassa o erro. Assim tentar de novo nunca duplica. */
  function salvarOuVoltar(desfazer) {
    try { save(); } catch (err) { desfazer(); throw err; }
  }

  const sorted = () => [...load().items].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id);

  return {
    /** Todos os lembretes, do mais cedo para o mais tarde. */
    list: () => sorted().map((r) => ({ ...r })),
    get: (id) => { const r = load().items.find((x) => x.id === Number(id)); return r ? { ...r } : null; },
    count: () => load().items.length,
    /** Um lembrete que já avisou e saiu da lista, se ainda dá para adiar; senão null. */
    avisado: (id) => { const r = avisadosQueValem().find((x) => x.id === Number(id)); return r ? { ...r } : null; },
    /** Todos os que avisaram nas últimas 24 h e saíram da lista (só leitura: a rotina do dono, src/cerebro/rotina.js). */
    avisadosHaPouco: () => avisadosQueValem().map((r) => ({ ...r })),

    add({ text, at, repeat = null, userId = null, from = '', fromOwner = false }) {
      const s = load();
      const clean = cleanReminderText(text);
      if (!clean) throw new ReminderError('vazio', 'Do que devo te lembrar?');
      if (s.items.length >= REMINDER_LIMITS.maxItems) throw new ReminderError('limite', `Você já tem ${REMINDER_LIMITS.maxItems} lembretes; apague alguns.`);
      const when = new Date(at);
      if (Number.isNaN(when.getTime())) throw new ReminderError('data', 'Data inválida.');
      const uid = userId ? String(userId) : null;
      if (uid && s.items.filter((x) => x.userId === uid).length >= REMINDER_LIMITS.maxPerUser) throw new ReminderError('limite', `Você já tem ${REMINDER_LIMITS.maxPerUser} lembretes; apague alguns para criar outro.`);
      const r = { id: s.nextId++, text: clean, at: toIso(when), repeat: repeat || null, createdAt: toIso(now()), tries: 0, lastFiredAt: null, userId: uid, ...(from ? { from: cleanReminderText(from).slice(0, 40), fromOwner: fromOwner === true } : {}) };
      const antes = s.items;
      s.items = [...antes, r];
      salvarOuVoltar(() => { s.items = antes; });
      return { ...r };
    },

    remove(id) {
      const s = load();
      const antes = s.items;
      s.items = antes.filter((r) => r.id !== Number(id));
      if (s.items.length === antes.length) return false;
      salvarOuVoltar(() => { s.items = antes; });
      return true;
    },

    /** Esquece os que já avisaram (apagar tudo é apagar também estes). `filtro` limita a quem pediu. */
    esquecerAvisados(filtro = () => true) {
      const s = load();
      const antes = s.avisados;
      s.avisados = antes.filter((r) => !filtro({ ...r }));
      if (s.avisados.length !== antes.length) salvarOuVoltar(() => { s.avisados = antes; });
    },

    /**
     * O lembrete como está GRAVADO no arquivo agora (null = não está lá). Lê o disco, nunca a memória: é a conferência depois de uma escrita.
     * Lança se o arquivo não puder ser lido (aí não dá para afirmar nada).
     */
    conferir(id) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const r = (Array.isArray(raw?.items) ? raw.items : []).find((x) => x?.id === Number(id));
      return r ? { ...r } : null;
    },

    removeAll() {
      const s = load();
      const n = s.items.length;
      const tinha = n + s.avisados.length;
      s.items = [];
      s.avisados = [];
      if (tinha) save();
      return n;
    },

    /**
     * Muda o horário de um lembrete (adiar). Vale também para o que acabou de avisar (veja `avisado`): ele volta para a lista, com o mesmo número.
     * Empurrar para mais tarde conta em `adiamentos`; `contar: false` é a correção de um horário entendido errado, que não é adiar.
     * `repeat`: ele passa a se repetir assim ("muda para toda terça e quinta às 19h"); sem isso, a repetição que ele já tinha continua, a não ser com `umaVez`.
     */
    reschedule(id, at, { contar = true, repeat = null, umaVez = false } = {}) {
      const s = load();
      const naLista = s.items.find((x) => x.id === Number(id));
      const r = naLista ?? avisadosQueValem().find((x) => x.id === Number(id));
      if (!r) return null;
      const when = new Date(at);
      if (Number.isNaN(when.getTime())) throw new ReminderError('data', 'Data inválida.');
      if (!naLista && s.items.length >= REMINDER_LIMITS.maxItems) throw new ReminderError('limite', `Você já tem ${REMINDER_LIMITS.maxItems} lembretes; apague alguns.`);
      const antes = { items: s.items, avisados: s.avisados };
      const novo = { ...r, at: toIso(when), tries: 0 };
      if (contar && when.getTime() > Date.parse(r.at)) novo.adiamentos = (Number(r.adiamentos) || 0) + 1;
      if (repeat || umaVez) novo.repeat = repeat; // "muda para toda terça e quinta às 19h"
      delete novo.entrega; // horário novo, decidido por quem adiou: a entrega da ocorrência antiga deixa de valer
      s.items = naLista ? s.items.map((x) => (x === r ? novo : x)) : [...s.items, novo];
      s.avisados = s.avisados.filter((x) => x.id !== r.id);
      salvarOuVoltar(() => { s.items = antes.items; s.avisados = antes.avisados; });
      return { ...novo };
    },

    /**
     * Estado da ENTREGA da ocorrência atual (cérebro separado, etapa 4): null/ausente = pendente; { estado: 'enviando' |
     * 'incerto' | 'pendente', desde, chave, ... }. O processo único não usa (nada muda nele). `null` apaga.
     */
    setEntrega(id, entrega) {
      const r = load().items.find((x) => x.id === Number(id));
      if (!r) return null;
      if (entrega && typeof entrega === 'object') r.entrega = { ...entrega };
      else delete r.entrega;
      save();
      return { ...r };
    },

    /** Lembretes cujo horário já chegou. */
    due(at = now()) {
      return sorted().filter((r) => Date.parse(r.at) <= at).map((r) => ({ ...r }));
    },

    /** Depois de avisar: o que repete vai para a próxima vez (nunca no passado); o que não repete sai da lista (e ainda pode ser adiado por um tempo). */
    complete(id, at = now()) {
      const s = load();
      const r = s.items.find((x) => x.id === Number(id));
      if (!r) return { removed: false, next: null };
      r.lastFiredAt = toIso(at);
      r.tries = 0;
      delete r.entrega; // a ocorrência foi resolvida: a próxima começa do zero
      if (r.repeat) {
        const next = nextAfterFire(r.repeat, new Date(r.at), new Date(Math.max(at, Date.parse(r.at))));
        if (next) { r.at = toIso(next); delete r.adiamentos; save(); return { removed: false, next: r.at }; }
      }
      s.items = s.items.filter((x) => x.id !== r.id);
      s.avisados = [...s.avisados.filter((x) => x.id !== r.id), r];
      save();
      return { removed: true, next: null };
    },

    /** O aviso não saiu (Discord fora do ar): conta a tentativa e tenta de novo na próxima passada. */
    recordFailure(id) {
      const r = load().items.find((x) => x.id === Number(id));
      if (!r) return;
      r.tries = (r.tries || 0) + 1;
      save();
    },

    /** Procura pelo texto (sem acento nem maiúscula). */
    findByText(term) {
      const norm = (x) => String(x).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const t = norm(term).trim();
      if (!t) return [];
      return sorted().filter((r) => norm(r.text).includes(t)).map((r) => ({ ...r }));
    },
  };
}
