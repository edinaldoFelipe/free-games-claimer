// Busca periódica, contador no ícone e notificações. Roda no service worker.

import { fetchAll, fetchBigOff, fetchPrivate, STORES } from './sources.js';
import { getState, isWanted, pendingGames } from './storage.js';

export const ALARM = 'radar-refresh';
const SEEN_TTL_MS = 120 * 24 * 3600 * 1000;

let running = null;

// Evita duas buscas ao mesmo tempo (alarme + botão "Atualizar", por exemplo).
export function refresh() {
  running ??= doRefresh().finally(() => { running = null; });
  return running;
}

async function doRefresh() {
  const state = await getState();
  const now = Date.now();
  const [{ games, errors }, bigOff, priv] = await Promise.all([
    fetchAll(state.settings),
    state.settings.bigOff ? fetchBigOff(state.settings) : { deals: {}, errors: [] },
    state.lock.enabled ? fetchPrivate() : null,
  ]);
  // Big off e área privada são salvos à parte: falhas nelas não apagam a lista de grátis.
  if (bigOff.deals) await chrome.storage.local.set({ deals: bigOff.deals });
  if (priv) {
    // Relê: o usuário pode ter ocultado um jogo ou desativado a área durante a busca.
    const { lock, private: cur = {} } = await chrome.storage.local.get(['lock', 'private']);
    if (lock?.enabled) {
      await chrome.storage.local.set({ private: { ...cur, games: priv.games || cur.games || {}, errors: priv.errors } });
    }
  }
  // Os erros da área privada não aparecem no aviso público.
  const meta = { ...state.meta, lastRun: now, errors: [...errors, ...bigOff.errors] };

  if (!games) { // todas as fontes falharam: mantém a lista anterior
    await chrome.storage.local.set({ meta });
    await updateBadge();
    return { ok: false, errors };
  }

  const firstRun = !state.meta.lastOk;
  meta.lastOk = now;
  const seen = { ...state.seen };
  const fresh = [];
  for (const g of Object.values(games)) {
    if (g.upcoming) continue; // só conta como novo quando de fato ficar disponível
    if (!seen[g.id]) {
      seen[g.id] = now;
      if (!state.marks[g.id] && isWanted(g, state.settings)) fresh.push(g);
    }
    g.firstSeen = seen[g.id];
  }
  for (const [id, t] of Object.entries(seen)) {
    if (!games[id] && now - t > SEEN_TTL_MS) delete seen[id];
  }

  await chrome.storage.local.set({ games, seen, meta });
  await updateBadge();
  if (state.settings.notify && fresh.length) await notifyNew(fresh, firstRun);
  return { ok: true, errors, total: Object.keys(games).length, fresh: fresh.length };
}

export async function updateBadge() {
  const count = pendingGames(await getState()).length;
  await chrome.action.setBadgeBackgroundColor({ color: '#16a34a' });
  await chrome.action.setBadgeText({ text: count ? String(count > 99 ? '99+' : count) : '' });
}

async function notifyNew(fresh, firstRun) {
  const lines = fresh.slice(0, 5).map(g => `• ${g.title} (${STORES[g.store] || g.store})`);
  if (fresh.length > 5) lines.push(`… e mais ${fresh.length - 5}`);
  const title = firstRun
    ? `Radar ativo: ${fresh.length} jogo${fresh.length > 1 ? 's' : ''} grátis agora`
    : fresh.length === 1 ? 'Novo jogo grátis!' : `${fresh.length} novos jogos grátis!`;
  await chrome.notifications.create(`radar-${Date.now()}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title,
    message: lines.join('\n'),
    priority: 1,
  });
}

export async function ensureAlarm() {
  const { settings } = await getState();
  const period = Math.max(1, Number(settings.intervalHours) || 3) * 60;
  const existing = await chrome.alarms.get(ALARM);
  if (!existing || existing.periodInMinutes !== period) {
    await chrome.alarms.create(ALARM, { delayInMinutes: existing ? period : 1, periodInMinutes: period });
  }
}
