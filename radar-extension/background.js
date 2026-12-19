import { refresh, updateBadge, ensureAlarm, ALARM } from './src/radar.js';

chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
  await refresh();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  await refresh();
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM) refresh();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'refresh') {
    refresh().then(sendResponse, e => sendResponse({ ok: false, errors: [String(e?.message || e)] }));
    return true; // resposta assíncrona
  }
  return false;
});

// Mantém o número do ícone e o intervalo do alarme em dia quando o popup muda algo.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) {
    await ensureAlarm();
    const before = changes.settings.oldValue || {};
    const after = changes.settings.newValue || {};
    // Mudou fonte ou DLC: precisa buscar de novo. Mudou só loja: basta recalcular o contador.
    if (JSON.stringify(before.sources) !== JSON.stringify(after.sources)
      || before.includeDlc !== after.includeDlc || before.bigOff !== after.bigOff) {
      refresh();
      return;
    }
  }
  // Área privada acabou de ser ativada: busca os jogos dela.
  if (changes.lock && changes.lock.newValue?.enabled && !changes.lock.oldValue?.enabled) {
    refresh();
    return;
  }
  if (changes.marks || changes.settings) updateBadge();
});

chrome.notifications.onClicked.addListener(async id => {
  chrome.notifications.clear(id);
  try {
    await chrome.action.openPopup();
  } catch {
    chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') });
  }
});
