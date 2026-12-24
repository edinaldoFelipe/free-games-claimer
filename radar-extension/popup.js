import { STORES, SOURCES } from './src/sources.js';
import {
  getState, isWanted, setMark, clearMark, restoreMark, markOpened, saveSettings, exportBackup, importBackup,
  hidePrivate, saveLock, disablePrivate,
} from './src/storage.js';
import { biometricAvailable, createLock, checkPassword, checkBiometric } from './src/lock.js';

const $ = sel => document.querySelector(sel);
const NEW_FOR_MS = 48 * 3600 * 1000;
const SOON_MS = 48 * 3600 * 1000;
const TOAST_MS = 3000;
const SECRET_PRESS_MS = 2000; // segurar o ícone do topo por esse tempo abre a área privada

let state = null;
let tab = 'available';
let query = '';
let storeFilter = '';
let toastTimer = null;
let unlocked = false; // só em memória: fechar o popup bloqueia de novo
let incognitoFailed = false; // se a janela anônima falhar, os cards privados ganham o botão "Copiar link"

// Cria elementos sem innerHTML: os textos vêm de APIs externas e nunca são tratados como HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

/* ---------- datas ---------- */

const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
const dateFmt = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function relative(ms) {
  const abs = Math.abs(ms);
  if (abs < 3600e3) return rtf.format(Math.round(ms / 60e3), 'minute');
  if (abs < 48 * 3600e3) return rtf.format(Math.round(ms / 3600e3), 'hour');
  return rtf.format(Math.round(ms / 86400e3), 'day');
}

function deadline(g) {
  const now = Date.now();
  if (g.upcoming && g.startsAt) return { text: `grátis a partir de ${dateFmt.format(new Date(g.startsAt))}` };
  if (!g.endsAt) return null;
  const left = new Date(g.endsAt).getTime() - now;
  if (left <= 0) return { text: 'promoção encerrada', soon: true };
  return { text: `termina ${relative(left)} (${dateFmt.format(new Date(g.endsAt))})`, soon: left < SOON_MS };
}

/* ---------- listas ---------- */

function buildLists() {
  const lists = { available: [], upcoming: [], bigoff: [], acquired: [], ignored: [], private: [] };
  for (const g of Object.values(state.games)) {
    if (state.marks[g.id] || !isWanted(g, state.settings)) continue;
    (g.upcoming ? lists.upcoming : lists.available).push(g);
  }
  if (state.settings.bigOff) {
    for (const g of Object.values(state.deals)) {
      if (!state.marks[g.id] && !state.games[g.id] && isWanted(g, state.settings)) lists.bigoff.push(g);
    }
  }
  if (unlocked) {
    lists.private = Object.values(state.private.games).filter(g => !state.private.hidden[g.id]);
  }
  for (const [id, m] of Object.entries(state.marks)) {
    const live = state.games[id] || state.deals[id];
    const g = { ...m.game, ...(live || {}), id, markedAt: m.at, live: Boolean(live) };
    (m.status === 'acquired' ? lists.acquired : lists.ignored).push(g);
  }
  const end = g => (g.endsAt ? new Date(g.endsAt).getTime() : Infinity);
  lists.available.sort((a, b) => end(a) - end(b) || a.title.localeCompare(b.title));
  lists.upcoming.sort((a, b) => new Date(a.startsAt || 0) - new Date(b.startsAt || 0));
  lists.bigoff.sort((a, b) => b.discount - a.discount || a.title.localeCompare(b.title));
  lists.acquired.sort((a, b) => b.markedAt - a.markedAt);
  lists.ignored.sort((a, b) => b.markedAt - a.markedAt);
  return lists;
}

const matchesFilters = g =>
  (!storeFilter || g.store === storeFilter) && (!query || g.title.toLowerCase().includes(query));

/* ---------- ações ---------- */

async function act(g, status) {
  await setMark(g, status);
  showToast(status === 'acquired' ? `"${g.title}" marcado como adquirido.` : `"${g.title}" ignorado.`, async () => {
    await clearMark(g.id);
  });
}

async function undoMark(g) {
  const previous = await clearMark(g.id);
  showToast(`"${g.title}" voltou para a lista.`, async () => {
    if (previous) await restoreMark(g.id, previous);
  });
}

async function openPage(g) {
  if (!state.marks[g.id]) await markOpened(g.id);
  chrome.tabs.create({ url: g.url });
}

function showToast(text, undo) {
  const t = $('#toast');
  t.replaceChildren(h('span', {}, text), undo ? h('button', {
    onclick: async () => { t.hidden = true; await undo(); },
  }, 'Desfazer') : null);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, TOAST_MS);
}

async function copyUrl(url) {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

// Abre numa janela anônima. Se não der (bloqueado por política, por exemplo), copia o link.
async function openIncognito(g) {
  try {
    await chrome.windows.create({ url: g.url, incognito: true, focused: true });
    return;
  } catch {
    incognitoFailed = true;
    renderList();
  }
  const copied = await copyUrl(g.url);
  showToast(copied
    ? 'Não foi possível abrir a janela anônima. Link copiado: cole numa aba anônima.'
    : 'Não foi possível abrir a janela anônima nem copiar o link.');
}

async function copyPrivate(g) {
  showToast(await copyUrl(g.url) ? 'Link copiado.' : 'Não foi possível copiar o link.');
}

async function hideFromPrivate(g) {
  await hidePrivate(g.id);
  showToast(`"${g.title}" ocultado.`, () => hidePrivate(g.id, false));
}

/* ---------- render ---------- */

function card(g) {
  const isNew = tab === 'available' && g.firstSeen && Date.now() - g.firstSeen < NEW_FOR_MS;
  const opened = tab === 'available' && state.opened[g.id];
  const dl = tab === 'available' || tab === 'upcoming' ? deadline(g) : null;
  const openStore = () => chrome.tabs.create({ url: g.url });

  const actions = {
    available: [
      h('button', { class: 'btn btn-primary', onclick: () => openPage(g), title: 'Abre a página do jogo na loja' }, 'Resgatar'),
      h('button', { class: 'btn', onclick: () => act(g, 'acquired') }, 'Já adquiri'),
      h('button', { class: 'btn btn-ghost', onclick: () => act(g, 'ignored') }, 'Ignorar'),
    ],
    upcoming: [
      h('button', { class: 'btn', onclick: () => openPage(g) }, 'Ver página'),
      h('button', { class: 'btn btn-ghost', onclick: () => act(g, 'ignored') }, 'Ignorar'),
    ],
    bigoff: [
      h('button', { class: 'btn btn-primary', onclick: openStore }, 'Ver oferta'),
      h('button', { class: 'btn', onclick: () => act(g, 'acquired') }, 'Já comprei'),
      h('button', { class: 'btn btn-ghost', onclick: () => act(g, 'ignored') }, 'Ignorar'),
    ],
    private: [
      h('button', { class: 'btn btn-primary', onclick: () => openIncognito(g), title: 'Abre numa janela anônima' }, 'Abrir'),
      incognitoFailed ? h('button', { class: 'btn', onclick: () => copyPrivate(g) }, 'Copiar link') : null,
      h('button', { class: 'btn btn-ghost', onclick: () => hideFromPrivate(g) }, 'Ocultar'),
    ],
    acquired: [
      h('button', { class: 'btn', onclick: () => openPage(g) }, 'Abrir na loja'),
      h('button', { class: 'btn btn-ghost', onclick: () => undoMark(g) }, 'Desmarcar'),
    ],
    ignored: [
      h('button', { class: 'btn', onclick: () => undoMark(g) }, 'Voltar para a lista'),
    ],
  }[tab];

  const markedText = (tab === 'acquired' || tab === 'ignored') && g.markedAt
    ? `${tab === 'acquired' ? 'adquirido' : 'ignorado'} ${relative(g.markedAt - Date.now())}${g.live ? '' : ' · promoção já saiu do radar'}`
    : null;

  return h('li', { class: `card${opened ? ' opened' : ''}` },
    g.image
      ? h('img', { class: 'thumb', src: g.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
      : h('div', { class: 'thumb' }),
    h('div', { class: 'body' },
      h('div', { class: 'title', title: g.description || g.title }, g.title),
      h('div', { class: 'meta' },
        h('span', { class: 'tag' }, STORES[g.store] || g.store),
        isNew ? h('span', { class: 'tag new' }, 'NOVO') : null,
        g.kind === 'dlc' ? h('span', { class: 'tag dlc' }, 'DLC') : null,
        g.discount ? h('span', { class: 'tag off' }, `-${g.discount}%`) : null,
        g.worth ? h('span', { class: 'worth', title: 'Preço normal' }, g.worth) : null,
        g.price && tab === 'bigoff' ? h('span', { class: 'price', title: 'Preço com desconto' }, g.price) : null,
        dl ? h('span', { class: dl.soon ? 'soon' : '' }, dl.text) : null,
        markedText ? h('span', {}, markedText) : null,
      ),
      opened ? h('div', { class: 'hint-opened' }, 'Você abriu a página. Já resgatou? Marque como adquirido.') : null,
      h('div', { class: 'actions' }, actions),
    ),
  );
}

const EMPTY = {
  available: 'Nenhum jogo grátis pendente agora. Novos jogos aparecem aqui automaticamente.',
  upcoming: 'Nenhum jogo anunciado para os próximos dias.',
  bigoff: 'Nenhum jogo caro ou popular com 90% ou mais de desconto agora.',
  private: 'Nada por aqui ainda. A lista é atualizada junto com as outras buscas.',
  acquired: 'Você ainda não marcou nenhum jogo como adquirido.',
  ignored: 'Nenhum jogo ignorado.',
};

function renderList() {
  if (tab === 'bigoff' && !state.settings.bigOff) tab = 'available';
  const lists = buildLists();
  for (const btn of document.querySelectorAll('.tabs button')) {
    btn.setAttribute('aria-selected', String(btn.dataset.tab === tab));
    btn.querySelector('.count').textContent = lists[btn.dataset.tab].length;
    if (btn.dataset.tab === 'bigoff') btn.hidden = !state.settings.bigOff;
  }
  const inPrivate = tab === 'private';
  $('.tabs').hidden = inPrivate;
  $('#private-bar').hidden = !inPrivate;
  $('#private-bar .count').textContent = lists.private.length;

  const items = lists[tab].filter(matchesFilters);
  $('#list').replaceChildren(...items.map(card));
  const empty = $('#empty');
  empty.hidden = items.length > 0;
  empty.textContent = lists[tab].length ? 'Nenhum resultado para esse filtro.' : EMPTY[tab];

  const errors = inPrivate ? state.private.errors || [] : state.meta.errors || [];
  const banner = $('#errors');
  banner.hidden = !errors.length;
  banner.textContent = errors.length ? `Algumas fontes falharam na última busca: ${errors.join(' · ')}` : '';

  const { lastOk } = state.meta;
  $('#status').textContent = lastOk ? `Atualizado ${relative(lastOk - Date.now())}` : 'Buscando pela primeira vez…';
}

function renderStoreFilter() {
  const sel = $('#store-filter');
  const present = new Set([
    ...Object.values(state.games), ...Object.values(state.deals), ...Object.values(state.marks).map(m => m.game),
    ...(unlocked ? Object.values(state.private.games) : []),
  ].map(g => g?.store));
  const options = Object.entries(STORES).filter(([k]) => present.has(k));
  sel.replaceChildren(
    h('option', { value: '' }, 'Todas as lojas'),
    ...options.map(([k, label]) => h('option', { value: k, selected: k === storeFilter }, label)),
  );
}

function renderSettings() {
  const s = state.settings;
  $('#set-sources').replaceChildren(...Object.entries(SOURCES).map(([k, label]) =>
    h('label', {}, h('input', { type: 'checkbox', checked: s.sources[k], onchange: e => update(x => { x.sources[k] = e.target.checked; }) }), label)));
  $('#set-stores').replaceChildren(...Object.entries(STORES).map(([k, label]) =>
    h('label', {}, h('input', { type: 'checkbox', checked: s.stores[k], onchange: e => update(x => { x.stores[k] = e.target.checked; }) }), label)));
  $('#set-dlc').checked = s.includeDlc;
  $('#set-bigoff').checked = s.bigOff;
  $('#set-notify').checked = s.notify;
  $('#set-interval').value = String(s.intervalHours);
}

async function update(fn) {
  const next = structuredClone(state.settings);
  fn(next);
  await saveSettings(next);
}

async function load() {
  state = await getState();
  renderStoreFilter();
  renderList();
  if (!$('#view-settings').hidden) renderSettings();
}

/* ---------- eventos ---------- */

for (const btn of document.querySelectorAll('.tabs button')) {
  btn.addEventListener('click', () => { tab = btn.dataset.tab; renderList(); });
}
$('#search').addEventListener('input', e => { query = e.target.value.trim().toLowerCase(); renderList(); });
$('#store-filter').addEventListener('change', e => { storeFilter = e.target.value; renderList(); });

$('#btn-refresh').addEventListener('click', async () => {
  const btn = $('#btn-refresh');
  btn.classList.add('spinning');
  btn.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'refresh' });
    if (res?.ok) showToast(res.fresh ? `${res.fresh} jogo(s) novo(s) encontrado(s)!` : 'Busca concluída. Nada novo.');
    else showToast('Não foi possível buscar agora. Verifique sua conexão.');
  } finally {
    btn.classList.remove('spinning');
    btn.disabled = false;
  }
});

function showView(name) {
  for (const v of ['list', 'settings', 'lock']) $(`#view-${v}`).hidden = v !== name;
}

$('#btn-settings').addEventListener('click', () => {
  lockPrivate();
  const open = $('#view-settings').hidden;
  showView(open ? 'settings' : 'list');
  if (open) renderSettings();
});
$('#btn-back').addEventListener('click', () => showView('list'));

$('#set-dlc').addEventListener('change', e => update(x => { x.includeDlc = e.target.checked; }));
$('#set-bigoff').addEventListener('change', e => update(x => { x.bigOff = e.target.checked; }));
$('#set-notify').addEventListener('change', e => update(x => { x.notify = e.target.checked; }));
$('#set-interval').addEventListener('change', e => update(x => { x.intervalHours = Number(e.target.value); }));

$('#btn-export').addEventListener('click', async () => {
  const blob = new Blob([JSON.stringify(await exportBackup(), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: `radar-jogos-backup-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// No popup, abrir o seletor de arquivos fecha o próprio popup: a importação é feita numa aba.
const inTab = new URLSearchParams(location.search).has('tab');
$('#btn-import').addEventListener('click', () => {
  if (inTab) $('#file-import').click();
  else chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?tab=1&view=settings') });
});

$('#file-import').addEventListener('change', async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const added = await importBackup(JSON.parse(await file.text()));
    showToast(`Backup importado (${added} marcação(ões) nova(s)).`);
  } catch (err) {
    showToast(`Erro ao importar: ${err.message}`);
  }
});

/* ---------- área privada (escondida) ---------- */

// Entrada discreta: segurar o ícone do topo. Um clique comum não faz nada.
{
  const logo = $('#logo');
  let timer = null;
  const cancel = () => { clearTimeout(timer); timer = null; };
  logo.addEventListener('pointerdown', () => { cancel(); timer = setTimeout(() => { timer = null; openPrivate(); }, SECRET_PRESS_MS); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) logo.addEventListener(ev, cancel);
  logo.addEventListener('contextmenu', e => e.preventDefault());
}

function openPrivate() {
  if (unlocked) return enterPrivate();
  if (!state.lock.enabled) return renderSetup();
  renderUnlock();
}

function enterPrivate() {
  unlocked = true;
  tab = 'private';
  storeFilter = '';
  showView('list');
  renderStoreFilter();
  renderList();
}

function lockPrivate() {
  if (!unlocked && tab !== 'private') return;
  unlocked = false;
  if (tab === 'private') tab = 'available';
  storeFilter = '';
  renderStoreFilter();
  renderList();
}

function cancelLockView() {
  showView('list');
}

function lockForm({ title, text, fields, submit, extra = [] }) {
  const error = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'checks' },
    ...fields,
    error,
    h('div', { class: 'actions' },
      ...extra,
      h('button', { type: 'button', class: 'btn btn-ghost', onclick: cancelLockView }, 'Cancelar'),
      h('button', { type: 'submit', class: 'btn btn-primary' }, 'Continuar'),
    ),
  );
  form.addEventListener('submit', async e => {
    e.preventDefault();
    error.textContent = '';
    try {
      await submit(error);
    } catch (err) {
      error.textContent = err?.message || String(err);
    }
  });
  $('#view-lock').replaceChildren(h('h2', {}, title), text ? h('p', { class: 'hint' }, text) : null, form);
  showView('lock');
  form.querySelector('input')?.focus();
}

async function renderSetup() {
  const bio = await biometricAvailable();
  const pw = h('input', { type: 'password', placeholder: 'Senha (mínimo 4 caracteres)', autocomplete: 'new-password', required: true, minlength: 4 });
  const pw2 = h('input', { type: 'password', placeholder: 'Repita a senha', autocomplete: 'new-password', required: true });
  const useBio = h('input', { type: 'checkbox', checked: bio });
  lockForm({
    title: 'Área privada',
    text: 'Lista jogos grátis adultos do itch.io. Ela não aparece em lugar nenhum: para abrir, segure o ícone do radar no topo por 2 segundos. '
      + (bio ? 'O acesso pede a biometria do sistema; a senha fica como reserva.' : 'Este aparelho não tem biometria disponível: o acesso será por senha.')
      + ' É só uma trava de tela: a lista fica salva sem criptografia no perfil do Chrome.',
    fields: [pw, pw2, bio ? h('label', {}, useBio, 'Usar biometria (Touch ID / Windows Hello)') : null],
    submit: async error => {
      if (pw.value !== pw2.value) { error.textContent = 'As senhas não conferem.'; return; }
      let lock;
      try {
        lock = await createLock(pw.value, bio && useBio.checked);
      } catch {
        // Biometria recusada ou indisponível nesta janela: segue só com a senha.
        lock = await createLock(pw.value, false);
        showToast('Biometria não configurada. O acesso será por senha.');
      }
      await saveLock(lock);
      state.lock = lock;
      enterPrivate();
    },
  });
}

function renderUnlock() {
  const pw = h('input', { type: 'password', placeholder: 'Senha', autocomplete: 'current-password', required: true });
  const tryBio = async () => {
    try {
      if (await checkBiometric(state.lock)) enterPrivate();
    } catch {
      // cancelado ou indisponível: fica a senha
    }
  };
  lockForm({
    title: 'Verificação',
    fields: [pw],
    extra: state.lock.credId ? [h('button', { type: 'button', class: 'btn', onclick: tryBio }, 'Usar biometria')] : [],
    submit: async error => {
      if (await checkPassword(state.lock, pw.value)) enterPrivate();
      else { error.textContent = 'Senha incorreta.'; pw.select(); }
    },
  });
  if (state.lock.credId) tryBio();
}

$('#btn-private-lock').addEventListener('click', lockPrivate);
$('#btn-private-off').addEventListener('click', async () => {
  if (!confirm('Desativar a área privada? A senha, a biometria e a lista dela serão apagadas.')) return;
  await disablePrivate();
  lockPrivate();
});
// Na versão em aba, sair da aba bloqueia.
document.addEventListener('visibilitychange', () => { if (document.hidden) lockPrivate(); });

chrome.storage.onChanged.addListener((_changes, area) => { if (area === 'local') load(); });

await load();
if (new URLSearchParams(location.search).get('view') === 'settings') $('#btn-settings').click();
