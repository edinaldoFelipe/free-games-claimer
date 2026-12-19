// Fontes de dados do radar. Somente leitura: nada aqui faz login nem resgata jogos.

const TIMEOUT_MS = 20000;

export const STORES = {
  epic: 'Epic Games',
  steam: 'Steam',
  gog: 'GOG',
  itch: 'itch.io',
  prime: 'Prime Gaming',
  ubisoft: 'Ubisoft',
  ea: 'EA',
  indiegala: 'IndieGala',
  stove: 'STOVE',
  playstation: 'PlayStation',
  xbox: 'Xbox',
  switch: 'Nintendo Switch',
  mobile: 'Android / iOS',
  other: 'Outras',
};

export const SOURCES = {
  gamerpower: 'GamerPower (agregador: várias lojas e consoles)',
  epic: 'Epic Games (oficial, inclui os próximos)',
  steam: 'Steam (itens com 100% de desconto)',
  gog: 'GOG (itens com 100% de desconto)',
};

const STORE_PATTERNS = [
  [/epic/i, 'epic'],
  [/steam/i, 'steam'],
  [/\bgog\b/i, 'gog'],
  [/itch/i, 'itch'],
  [/prime|amazon/i, 'prime'],
  [/ubisoft|uplay/i, 'ubisoft'],
  [/\bea\b|origin/i, 'ea'],
  [/indiegala/i, 'indiegala'],
  [/stove/i, 'stove'],
  [/playstation|\bps[345]\b/i, 'playstation'],
  [/xbox/i, 'xbox'],
  [/switch|nintendo/i, 'switch'],
  [/mobile|android|ios/i, 'mobile'],
];

function detectStore(...hints) {
  for (const hint of hints) {
    if (!hint) continue;
    for (const [re, id] of STORE_PATTERNS) if (re.test(hint)) return id;
  }
  return 'other';
}

// Chave estável para juntar o mesmo jogo vindo de fontes diferentes.
export const gameId = (store, title) =>
  `${store}:${title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '')}`;

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const decodeEntities = s => s
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&reg;/g, '®').replace(/&trade;/g, '™').replace(/&amp;/g, '&');

/* ---------- GamerPower ---------- */

// Ex.: "1000xRESIST (Epic Games) Giveaway" -> { title: "1000xRESIST", tag: "Epic Games" }
function parseGamerPowerTitle(raw) {
  let title = raw.replace(/\s+(key\s+)?giveaway\s*$/i, '').trim();
  let tag = null;
  const m = title.match(/^(.*)\s+\(([^)]+)\)$/);
  if (m) [, title, tag] = m;
  return { title: title.trim(), tag };
}

const parseGamerPowerDate = s => {
  if (!s || s === 'N/A') return null;
  const d = new Date(s.replace(' ', 'T'));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

async function fetchGamerPower(settings) {
  const types = settings.includeDlc ? ['game', 'loot'] : ['game'];
  const lists = await Promise.all(types.map(t => getJson(`https://www.gamerpower.com/api/giveaways?type=${t}`)));
  const games = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue; // a API devolve um objeto quando não há sorteios ativos
    for (const g of list) {
      if (g.status && g.status !== 'Active') continue;
      const { title, tag } = parseGamerPowerTitle(g.title);
      const store = detectStore(tag, g.platforms);
      games.push({
        id: gameId(store, title),
        title,
        store,
        kind: g.type === 'Game' ? 'game' : 'dlc',
        url: g.open_giveaway_url || g.gamerpower_url,
        image: g.thumbnail,
        worth: g.worth && g.worth !== 'N/A' ? g.worth : null,
        description: g.description || '',
        endsAt: parseGamerPowerDate(g.end_date),
        startsAt: null,
        upcoming: false,
        source: 'GamerPower',
      });
    }
  }
  return games;
}

/* ---------- Epic Games (API pública da loja) ---------- */

const EPIC_FREE_PAGE = 'https://store.epicgames.com/pt-BR/free-games';

function epicSlug(e) {
  const slug = e.productSlug
    || e.offerMappings?.find(m => m.pageSlug)?.pageSlug
    || e.catalogNs?.mappings?.find(m => m.pageSlug)?.pageSlug;
  return slug ? slug.replace(/\/home$/, '') : null;
}

function epicImage(e) {
  const imgs = e.keyImages || [];
  for (const type of ['OfferImageWide', 'DieselStoreFrontWide', 'Thumbnail', 'OfferImageTall']) {
    const img = imgs.find(i => i.type === type);
    if (img) return img.url;
  }
  return imgs[0]?.url || null;
}

// Na API da Epic, discountPercentage 0 significa preço final 0 (grátis).
const freeOffers = groups =>
  (groups || []).flatMap(g => g.promotionalOffers || []).filter(o => o.discountSetting?.discountPercentage === 0);

async function fetchEpic() {
  const data = await getJson('https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions?locale=pt-BR&country=BR&allowCountries=BR');
  const elements = data?.data?.Catalog?.searchStore?.elements || [];
  const games = [];
  for (const e of elements) {
    const current = freeOffers(e.promotions?.promotionalOffers)[0];
    const upcoming = freeOffers(e.promotions?.upcomingPromotionalOffers)[0];
    const offer = current || upcoming;
    if (!offer) continue;
    const slug = epicSlug(e);
    const mystery = /mystery game/i.test(e.title);
    const original = e.price?.totalPrice?.originalPrice;
    games.push({
      id: gameId('epic', e.title),
      title: e.title,
      store: 'epic',
      kind: e.offerType === 'ADD_ON' || e.offerType === 'DLC' ? 'dlc' : 'game',
      url: slug && !mystery ? `https://store.epicgames.com/pt-BR/p/${slug}` : EPIC_FREE_PAGE,
      image: epicImage(e),
      worth: original > 0 ? e.price.totalPrice.fmtPrice?.originalPrice : null,
      description: e.description && e.description !== e.title ? e.description : '',
      endsAt: offer.endDate || null,
      startsAt: offer.startDate || null,
      upcoming: !current,
      source: 'Epic Games',
    });
  }
  return games;
}

/* ---------- Steam (busca da loja: promoções com preço final 0) ---------- */

// Categorias da busca da Steam: 998 = jogos, 21 = DLCs.
const STEAM_CATEGORIES = { game: 998, dlc: 21 };

async function fetchSteam(settings) {
  const kinds = settings.includeDlc ? ['game', 'dlc'] : ['game'];
  const lists = await Promise.all(kinds.map(kind => fetchSteamCategory(kind)));
  return lists.flat();
}

// O service worker não tem DOMParser; cada resultado é um <a class="search_result_row">.
function parseSteamRows(html) {
  const rows = [];
  for (const row of (html || '').split('<a ').slice(1)) {
    if (!row.includes('search_result_row')) continue;
    const title = row.match(/<span class="title">([\s\S]*?)<\/span>/)?.[1];
    const href = row.match(/href="([^"]+)"/)?.[1];
    if (!title || !href) continue;
    const original = row.match(/discount_original_price">\s*([^<]+?)\s*</)?.[1];
    const final = row.match(/discount_final_price">\s*([^<]+?)\s*</)?.[1];
    const reviews = row.match(/(?:das|of the)\s+([\d.,]+)\s/)?.[1];
    rows.push({
      title: decodeEntities(title.trim()),
      url: href.replace(/\?snr=[^"]*$/, ''),
      image: row.match(/<img src="([^"]+)"/)?.[1] || null,
      priceFinal: Number(row.match(/data-price-final="(\d+)"/)?.[1] ?? NaN),
      discount: Number(row.match(/data-discount="(\d+)"/)?.[1] || 0),
      original: original ? decodeEntities(original) : null,
      final: final ? decodeEntities(final) : null,
      reviews: reviews ? Number(reviews.replace(/\D/g, '')) : 0,
    });
  }
  return rows;
}

// "R$ 1.234,56" -> 1234.56
const parseBrl = s => (s ? Number(s.replace(/[^\d,]/g, '').replace(',', '.')) || 0 : 0);

async function fetchSteamCategory(kind) {
  const data = await getJson(`https://store.steampowered.com/search/results/?query&start=0&count=100&maxprice=free&specials=1&infinite=1&cc=br&l=portuguese&category1=${STEAM_CATEGORIES[kind]}`);
  return parseSteamRows(data?.results_html)
    .filter(r => r.priceFinal === 0) // a busca às vezes traz itens que não estão grátis
    .map(r => ({
      id: gameId('steam', r.title),
      title: r.title,
      store: 'steam',
      kind,
      url: r.url,
      image: r.image,
      worth: r.original,
      description: '',
      endsAt: null,
      startsAt: null,
      upcoming: false,
      source: 'Steam',
    }));
}

/* ---------- GOG (catálogo: promoções com preço final 0) ---------- */

async function fetchGog() {
  const data = await getJson('https://catalog.gog.com/v1/catalog?limit=48&discounted=eq:true&order=desc:discount&productType=in:game,pack,dlc&countryCode=BR&currencyCode=BRL');
  const games = [];
  for (const p of data?.products || []) {
    const final = Number(p.price?.finalMoney?.amount);
    const base = Number(p.price?.baseMoney?.amount);
    if (final !== 0 || !(base > 0)) continue;
    games.push({
      id: gameId('gog', p.title),
      title: p.title,
      store: 'gog',
      kind: p.productType === 'dlc' ? 'dlc' : 'game',
      url: p.storeLink || `https://www.gog.com/game/${p.slug}`,
      image: p.coverHorizontal || null,
      worth: p.price?.base?.replace(/\u00a0/g, ' ') || null,
      description: '',
      endsAt: null,
      startsAt: null,
      upcoming: false,
      source: 'GOG',
    });
  }
  return games;
}

/* ---------- Junção ---------- */

const FETCHERS = { gamerpower: fetchGamerPower, epic: fetchEpic, steam: fetchSteam, gog: fetchGog };

function merge(into, g) {
  const prev = into[g.id];
  if (!prev) {
    into[g.id] = g;
    return;
  }
  // As fontes oficiais (chamadas depois do GamerPower) têm datas e links mais precisos.
  into[g.id] = {
    ...prev,
    url: g.url || prev.url,
    image: prev.image || g.image,
    worth: prev.worth || g.worth,
    description: prev.description || g.description,
    endsAt: g.endsAt || prev.endsAt,
    startsAt: g.startsAt || prev.startsAt,
    upcoming: g.upcoming,
    source: prev.source.includes(g.source) ? prev.source : `${prev.source} + ${g.source}`,
  };
}

// Retorna { games: {id: game} | null, errors: string[] }. games é null quando todas as fontes falharam.
export async function fetchAll(settings) {
  const enabled = Object.keys(FETCHERS).filter(k => settings.sources[k]);
  if (!enabled.length) return { games: {}, errors: ['Nenhuma fonte ativada nas configurações.'] };

  const results = await Promise.allSettled(enabled.map(k => FETCHERS[k](settings)));
  const errors = [];
  const games = {};
  let anyOk = false;
  results.forEach((r, i) => {
    const name = enabled[i];
    if (r.status === 'rejected') {
      errors.push(`${name}: ${r.reason?.message || r.reason}`);
      return;
    }
    anyOk = true;
    for (const g of r.value) {
      if (g.kind === 'dlc' && !settings.includeDlc) continue;
      merge(games, g);
    }
  });
  return { games: anyOk ? games : null, errors };
}

/* ---------- Big off: jogos caros ou populares com 90% ou mais de desconto ---------- */

export const BIG_OFF_MIN_DISCOUNT = 90;
const BIG_OFF_MIN_PRICE = 40; // R$: preço normal a partir do qual o jogo conta como "caro"
const BIG_OFF_STEAM_PAGES = 5; // a busca vem ordenada por relevância: as primeiras páginas são os jogos populares

const bigOffDeal = (store, p) => ({
  id: gameId(store, p.title),
  title: p.title,
  store,
  kind: 'game',
  url: p.url,
  image: p.image,
  worth: p.worth,
  price: p.price,
  discount: p.discount,
  description: '',
  endsAt: null,
  startsAt: null,
  upcoming: false,
  deal: true,
  source: STORES[store],
});

async function bigOffSteam() {
  const pages = await Promise.all(Array.from({ length: BIG_OFF_STEAM_PAGES }, (_, i) =>
    getJson(`https://store.steampowered.com/search/results/?query&start=${i * 100}&count=100&specials=1&infinite=1&cc=br&l=portuguese&category1=998`)));
  return pages.flatMap(d => parseSteamRows(d?.results_html))
    .filter(r => r.discount >= BIG_OFF_MIN_DISCOUNT && r.discount < 100 && r.priceFinal > 0)
    .filter(r => parseBrl(r.original) >= BIG_OFF_MIN_PRICE || r.reviews >= 2000)
    .map(r => bigOffDeal('steam', { ...r, worth: r.original, price: r.final }));
}

async function bigOffGog() {
  const data = await getJson('https://catalog.gog.com/v1/catalog?limit=100&discounted=eq:true&order=desc:trending&productType=in:game,pack&countryCode=BR&currencyCode=BRL');
  const deals = [];
  for (const p of data?.products || []) {
    const final = Number(p.price?.finalMoney?.amount);
    const base = Number(p.price?.baseMoney?.amount);
    if (!(base > 0) || !(final > 0)) continue;
    const discount = Math.round((1 - final / base) * 100);
    if (discount < BIG_OFF_MIN_DISCOUNT) continue;
    if (base < BIG_OFF_MIN_PRICE && !(p.reviewsCount >= 300)) continue;
    deals.push(bigOffDeal('gog', {
      title: p.title,
      url: p.storeLink || `https://www.gog.com/game/${p.slug}`,
      image: p.coverHorizontal || null,
      worth: p.price?.base?.replace(/\u00a0/g, ' ') || null,
      price: p.price?.final?.replace(/\u00a0/g, ' ') || null,
      discount,
    }));
  }
  return deals;
}

// Mesmo formato de fetchAll. Só consulta as lojas ativadas nas fontes.
export async function fetchBigOff(settings) {
  const fetchers = { steam: bigOffSteam, gog: bigOffGog };
  const enabled = Object.keys(fetchers).filter(k => settings.sources[k]);
  const results = await Promise.allSettled(enabled.map(k => fetchers[k]()));
  const errors = [];
  const deals = {};
  let anyOk = !enabled.length;
  results.forEach((r, i) => {
    if (r.status === 'rejected') {
      errors.push(`Big off (${enabled[i]}): ${r.reason?.message || r.reason}`);
      return;
    }
    anyOk = true;
    for (const d of r.value) deals[d.id] ??= d;
  });
  return { deals: anyOk ? deals : null, errors };
}

/* ---------- Área privada (itch.io: jogos grátis com tags adultas) ---------- */

const PRIVATE_FEEDS = ['https://itch.io/games/free/tag-adult.xml', 'https://itch.io/games/free/tag-erotic.xml'];

async function getText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store', credentials: 'omit' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

const xmlTag = (item, tag) => {
  const m = item.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return m ? decodeEntities(m[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').trim()) : '';
};

function parseItchFeed(xml) {
  return xml.split('<item>').slice(1).map(item => {
    const title = xmlTag(item, 'plainTitle') || xmlTag(item, 'title');
    const url = xmlTag(item, 'link');
    if (!title || !/^https:\/\//.test(url)) return null;
    return {
      id: gameId('itch', title),
      title,
      store: 'itch',
      kind: 'game',
      url,
      image: xmlTag(item, 'imageurl') || null,
      worth: null,
      description: xmlTag(item, 'description').replace(/<[^>]*>/g, '').trim().slice(0, 300),
      endsAt: null,
      startsAt: null,
      upcoming: false,
      source: 'itch.io',
    };
  }).filter(Boolean);
}

export async function fetchPrivate() {
  const results = await Promise.allSettled(PRIVATE_FEEDS.map(u => getText(u).then(parseItchFeed)));
  const games = {};
  const errors = [];
  for (const r of results) {
    if (r.status === 'rejected') errors.push(`itch.io: ${r.reason?.message || r.reason}`);
    else for (const g of r.value) games[g.id] ??= g;
  }
  return { games: errors.length === results.length ? null : games, errors };
}
