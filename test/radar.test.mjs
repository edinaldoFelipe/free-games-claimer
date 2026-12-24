import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAll, fetchBigOff, fetchPrivate } from '../radar-extension/src/sources.js';
import { DEFAULT_SETTINGS, exportBackup, importBackup } from '../radar-extension/src/storage.js';

async function withFetch(handler, run) {
  const original = globalThis.fetch;
  globalThis.fetch = async url => handler(new URL(url));
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}
const only = (...names) => ({
  ...DEFAULT_SETTINGS,
  sources: Object.fromEntries(Object.keys(DEFAULT_SETTINGS.sources).map(k => [k, names.includes(k)])),
});

function stubChrome(data = {}) {
  globalThis.chrome = {
    storage: {
      local: {
        get: async keys => structuredClone(Object.fromEntries([keys].flat().filter(k => k in data).map(k => [k, data[k]]))),
        set: async values => void Object.assign(data, structuredClone(values)),
      },
    },
  };
  return data;
}

const steamRow = ({ title, price, discount, original }) => `<a href="https://store.steampowered.com/app/1/?snr=1" class="search_result_row">
  <img src="https://img/1.jpg"><span class="title">${title}</span>
  <div data-price-final="${price}" data-discount="${discount}">
  <div class="discount_original_price">${original}</div><div class="discount_final_price">R$ 5,00</div></div></a>`;

test('GamerPower: título, loja, itens encerrados e resposta sem lista', async () => {
  const base = { type: 'Game', status: 'Active', platforms: 'PC', open_giveaway_url: 'https://g/1', end_date: 'N/A', worth: 'N/A' };
  const { games, errors } = await withFetch(
    () => Response.json([
      { ...base, title: '1000xRESIST (Epic Games) Giveaway' },
      { ...base, title: 'Old (Steam) Giveaway', status: 'Expired' },
    ]),
    () => fetchAll(only('gamerpower')),
  );
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(games), ['epic:1000xresist']);
  assert.equal(games['epic:1000xresist'].title, '1000xRESIST');
  assert.equal(games['epic:1000xresist'].endsAt, null);

  const none = await withFetch(() => Response.json({ status: 0 }), () => fetchAll(only('gamerpower')));
  assert.deepEqual(none.games, {});
});

test('Epic: só ofertas com preço final zero; futuras ficam como próximas', async () => {
  const promo = pct => [{ promotionalOffers: [{ discountSetting: { discountPercentage: pct }, endDate: '2026-12-30T00:00:00Z' }] }];
  const elements = [
    { title: 'Free', productSlug: 'free/home', promotions: { promotionalOffers: promo(0) } },
    { title: 'Soon', promotions: { promotionalOffers: [], upcomingPromotionalOffers: promo(0) } },
    { title: 'Half', promotions: { promotionalOffers: promo(50) } },
    { title: 'None', promotions: null },
  ];
  const { games } = await withFetch(
    () => Response.json({ data: { Catalog: { searchStore: { elements } } } }),
    () => fetchAll(only('epic')),
  );
  assert.deepEqual(Object.keys(games), ['epic:free', 'epic:soon']);
  assert.equal(games['epic:free'].url, 'https://store.epicgames.com/pt-BR/p/free');
  assert.deepEqual([games['epic:free'].upcoming, games['epic:soon'].upcoming], [false, true]);
});

test('Steam: grátis e descontos altos', async () => {
  const html = [
    steamRow({ title: 'Free &amp; Fun', price: 0, discount: 100, original: 'R$ 50,00' }),
    steamRow({ title: 'Cheap', price: 500, discount: 95, original: 'R$ 100,00' }),
    steamRow({ title: 'Small', price: 100, discount: 95, original: 'R$ 20,00' }),
  ].join('');
  const answer = () => Response.json({ results_html: html });
  const { games } = await withFetch(answer, () => fetchAll(only('steam')));
  assert.deepEqual(Object.values(games).map(g => [g.title, g.url]), [['Free & Fun', 'https://store.steampowered.com/app/1/']]);
  const { deals } = await withFetch(answer, () => fetchBigOff(only('steam')));
  assert.deepEqual(Object.values(deals).map(g => [g.title, g.discount]), [['Cheap', 95]]);
});

test('uma fonte fora do ar é avisada e as outras continuam; todas fora devolve null', async () => {
  const gog = { products: [{ title: 'G', slug: 'g', price: { finalMoney: { amount: '0' }, baseMoney: { amount: '10' } } }] };
  const some = await withFetch(
    url => (url.hostname.includes('gog') ? Response.json(gog) : new Response('', { status: 500 })),
    () => fetchAll(only('gog', 'epic')),
  );
  assert.deepEqual(Object.keys(some.games), ['gog:g']);
  assert.deepEqual(some.errors, ['epic: HTTP 500']);
  const none = await withFetch(() => new Response('', { status: 500 }), () => fetchAll(only('gog', 'epic')));
  assert.equal(none.games, null);
});

test('itch.io: só links https', async () => {
  const xml = '<item><plainTitle>A</plainTitle><link>https://a.itch.io/a</link></item><item><title>B</title><link>javascript:1</link></item>';
  const { games } = await withFetch(() => new Response(xml), fetchPrivate);
  assert.deepEqual(Object.keys(games), ['itch:a']);
});

test('backup vai e volta; entradas inválidas são ignoradas', async () => {
  const game = { id: 'epic:a', title: 'A', store: 'epic', url: 'https://a', image: null };
  const mark = { status: 'acquired', at: 1, game };
  stubChrome({ marks: { 'epic:a': mark }, settings: { intervalHours: 6 } });
  const file = JSON.parse(JSON.stringify(await exportBackup()));
  const data = stubChrome();
  assert.equal(await importBackup(file), 1);
  assert.deepEqual(data.marks, { 'epic:a': mark });
  assert.equal(data.settings.intervalHours, 6);

  const other = stubChrome();
  const bad = {
    js: { ...mark, game: { ...game, id: 'js', url: 'javascript:alert(1)' } },
    img: { ...mark, game: { ...game, id: 'img', image: 'http://x' } },
    none: null,
  };
  assert.equal(await importBackup({ app: 'radar-jogos-gratis', marks: bad, settings: { intervalHours: 'x', notify: 1 } }), 0);
  assert.deepEqual(other.settings, DEFAULT_SETTINGS);
  for (const wrong of [null, {}, { app: 'radar-jogos-gratis', marks: null }]) await assert.rejects(importBackup(wrong), /inválido/);
});
