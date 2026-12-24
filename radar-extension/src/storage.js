// Estado salvo em chrome.storage.local:
//   games:    { [id]: game }  jogos encontrados na última busca
//   deals:    { [id]: game }  Big off: jogos caros/populares com 90%+ de desconto (não são grátis)
//   private:  { games: { [id]: game }, hidden: { [id]: timestamp }, errors }  área privada
//   lock:     { enabled, salt, hash, iterations, credId }  acesso à área privada (fora do backup)
//   marks:    { [id]: { status: 'acquired' | 'ignored', at, game } }  decisões do usuário (com cópia do jogo, para manter o histórico)
//   opened:   { [id]: timestamp }  jogos cuja página você abriu pelo botão "Resgatar"
//   seen:     { [id]: timestamp }  quando cada jogo ativo apareceu pela primeira vez (para o selo "Novo" e as notificações)
//   settings: preferências
//   meta:     { lastRun, lastOk, errors }

import { STORES, SOURCES } from './sources.js';

export const DEFAULT_SETTINGS = {
  intervalHours: 3,
  notify: true,
  includeDlc: false,
  bigOff: true,
  sources: Object.fromEntries(Object.keys(SOURCES).map(k => [k, true])),
  stores: Object.fromEntries(Object.keys(STORES).map(k => [k, true])),
};

const mergeSettings = (s = {}) => ({
  ...DEFAULT_SETTINGS,
  ...s,
  sources: { ...DEFAULT_SETTINGS.sources, ...s.sources },
  stores: { ...DEFAULT_SETTINGS.stores, ...s.stores },
});

export async function getState() {
  const s = await chrome.storage.local.get(['games', 'deals', 'private', 'lock', 'marks', 'opened', 'seen', 'settings', 'meta']);
  return {
    games: s.games || {},
    deals: s.deals || {},
    private: { games: {}, hidden: {}, errors: [], ...s.private },
    lock: s.lock || { enabled: false },
    marks: s.marks || {},
    opened: s.opened || {},
    seen: s.seen || {},
    settings: mergeSettings(s.settings),
    meta: s.meta || {},
  };
}

export const isWanted = (game, settings) =>
  settings.stores[game.store] !== false && (settings.includeDlc || game.kind === 'game');

// Jogos disponíveis agora que você ainda não marcou: é o número mostrado no ícone.
export const pendingGames = state =>
  Object.values(state.games).filter(g => !g.upcoming && !state.marks[g.id] && isWanted(g, state.settings));

export async function setMark(game, status) {
  const { marks = {}, opened = {} } = await chrome.storage.local.get(['marks', 'opened']);
  const { description, ...snapshot } = game; // a descrição não é necessária no histórico
  marks[game.id] = { status, at: Date.now(), game: snapshot };
  delete opened[game.id];
  await chrome.storage.local.set({ marks, opened });
}

export async function clearMark(id) {
  const { marks = {} } = await chrome.storage.local.get('marks');
  const previous = marks[id];
  delete marks[id];
  await chrome.storage.local.set({ marks });
  return previous;
}

export async function restoreMark(id, mark) {
  const { marks = {} } = await chrome.storage.local.get('marks');
  marks[id] = mark;
  await chrome.storage.local.set({ marks });
}

export async function markOpened(id) {
  const { opened = {} } = await chrome.storage.local.get('opened');
  opened[id] = Date.now();
  await chrome.storage.local.set({ opened });
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings: mergeSettings(settings) });
}

// Backup: só as decisões do usuário e as preferências (a lista de jogos é recarregada das fontes).
export async function exportBackup() {
  const { marks = {}, settings = {} } = await chrome.storage.local.get(['marks', 'settings']);
  return { app: 'radar-jogos-gratis', version: 1, exportedAt: new Date().toISOString(), marks, settings };
}

// Configurações lidas de um arquivo: chaves desconhecidas e valores inválidos voltam ao padrão.
function cleanSettings(raw) {
  const out = {};
  for (const [key, base] of Object.entries(DEFAULT_SETTINGS)) {
    const v = raw?.[key];
    if (typeof base === 'object') {
      out[key] = Object.fromEntries(Object.entries(base).map(([k, on]) => [k, typeof v?.[k] === 'boolean' ? v[k] : on]));
    } else if (typeof base === 'number') {
      out[key] = Number.isFinite(v) && v >= 1 && v <= 168 ? v : base; // só intervalHours
    } else out[key] = typeof v === typeof base ? v : base;
  }
  return out;
}

const isObject = v => typeof v === 'object' && v !== null && !Array.isArray(v);
const isHttps = url => typeof url === 'string' && url.startsWith('https://');

const validMark = m => isObject(m)
  && ['acquired', 'ignored'].includes(m.status)
  && Number.isFinite(m.at)
  && isObject(m.game)
  && typeof m.game.title === 'string'
  && Object.hasOwn(STORES, m.game.store)
  && isHttps(m.game.url)
  && (m.game.image == null || isHttps(m.game.image));

export async function importBackup(data) {
  if (data?.app !== 'radar-jogos-gratis' || !isObject(data.marks)) throw new Error('Arquivo de backup inválido.');
  const { marks = {} } = await chrome.storage.local.get('marks');
  const merged = { ...marks };
  for (const [id, m] of Object.entries(data.marks)) {
    if (validMark(m) && m.game.id === id && (!merged[id] || merged[id].at < m.at)) merged[id] = m;
  }
  await chrome.storage.local.set({ marks: merged, settings: cleanSettings(data.settings) });
  return Object.keys(merged).length - Object.keys(marks).length;
}

/* ---------- área privada ---------- */

export async function hidePrivate(id, hidden = true) {
  const { private: p = {} } = await chrome.storage.local.get('private');
  const set = { ...p.hidden };
  if (hidden) set[id] = Date.now();
  else delete set[id];
  await chrome.storage.local.set({ private: { ...p, hidden: set } });
}

export async function saveLock(lock) {
  await chrome.storage.local.set({ lock });
}

// Desativa a área privada e apaga tudo o que ela guardou.
export async function disablePrivate() {
  await chrome.storage.local.remove(['lock', 'private']);
}
