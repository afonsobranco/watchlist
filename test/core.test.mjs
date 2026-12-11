// Unit tests for core.js: lists, episode progress, Up next, backup round trip. Run: node test/core.test.mjs
import assert from 'node:assert/strict';
import * as C from '../core.js';
import * as T from '../tmdb.js';
import { mockFetch, MOCK_V4 } from './mock-tmdb.mjs';

let pass = 0, fail = 0; const queue = [];
const t = (name, fn) => queue.push([name, fn]);
const NOW = new Date('2026-12-11T12:00:00');
const TODAY = C.ymd(NOW);
const tmdb = T.createClient({ key: MOCK_V4, fetch: mockFetch({ now: NOW }) });
const show = () => C.normalizeItem({ type: 'tv', id: 1, title: 'Show', seasons: [{ n: 1, c: 8 }, { n: 2, c: 8 }, { n: 3, c: 10 }], last: { s: 3, e: 4, d: '2026-12-07' }, eps: {} });

t('normalizeItem: defaults, type rules, junk dropped', () => {
  const m = C.normalizeItem({ type: 'movie', id: '42', title: '  Film ', status: 'dropped', rating: 14, poster: 'javascript:x', eps: { 1: [1] } });
  assert.equal(m.key, 'movie:42'); assert.equal(m.title, 'Film');
  assert.equal(m.status, 'want', 'films cannot be Dropped');
  assert.equal(m.rating, 0, 'out-of-range rating dropped');
  assert.equal(m.poster, '', 'only TMDB-style paths are kept');
  assert.equal(m.eps, undefined);
  const s = C.normalizeItem({ type: 'tv', id: 7, title: 'S', status: 'dropped', seasons: [{ n: 0, c: 3 }, { n: 2, c: 5 }, { n: 1, c: 4 }, { n: 1, c: 9 }], eps: { 1: [3, 1, 1, 'x', 0], 2: [], foo: [1] } });
  assert.equal(s.status, 'dropped');
  assert.deepEqual(s.seasons.map(x => [x.n, x.c]), [[1, 4], [2, 5]], 'specials and duplicates dropped, sorted');
  assert.deepEqual(s.eps, { 1: [1, 3] });
  const d = C.normalizeData({ items: [{ type: 'tv', id: 7 }, { type: 'tv', id: 7 }, { id: 0 }, null], settings: { apiKey: ' k ', ratingScale: '10' } });
  assert.equal(d.items.length, 1, 'duplicates and invalid entries removed');
  assert.deepEqual(d.settings, { apiKey: 'k', ratingScale: 10 });
});

t('itemFromTmdb + metaFromTmdb from (mocked) TMDB detail', async () => {
  const d = await tmdb.tv(9001);
  const it = C.itemFromTmdb('tv', d, 1000);
  assert.deepEqual([it.key, it.title, it.original, it.year, it.poster, it.runtime], ['tv:9001', 'Luzes do Norte', 'Northern Lights', 2022, '/p-9001.svg', 52]);
  assert.deepEqual(it.seasons.map(s => [s.n, s.c]), [[1, 8], [2, 8], [3, 10]], 'season 0 (specials) left out');
  assert.deepEqual([it.last.s, it.last.e], [3, 4]);
  const prov = await tmdb.providers('tv', 9001);
  const m = C.metaFromTmdb('tv', d, prov, 5);
  assert.deepEqual(m.providers.map(p => p.name), ['Netflix']);
  assert.deepEqual([m.next.s, m.next.e, m.next.name, m.status, m.vote], [3, 5, 'O Degelo', 'Returning Series', 8.6]);
  const f = C.itemFromTmdb('movie', await tmdb.movie(7001));
  assert.deepEqual([f.title, f.original, f.runtime, f.release, f.genres.length], ['Duna Vermelha', 'Red Dune', 166, '2024-02-28', 2]);
});

t('status: Dropped only for series; watchedAt set and cleared', () => {
  const f = C.normalizeItem({ type: 'movie', id: 1, title: 'F' });
  assert.equal(C.setStatus(f, 'dropped'), false);
  assert.equal(C.setStatus(f, 'watched', 99), true); assert.equal(f.watchedAt, 99);
  assert.equal(C.setStatus(f, 'watched', 100), false, 'no-op');
  C.setStatus(f, 'want'); assert.equal(f.watchedAt, 0);
  const s = show(); assert.equal(C.setStatus(s, 'dropped'), true);
});

t('ratings: 1–5 stars stored as 2..10; 1–10 as is; text', () => {
  assert.equal(C.ratingFromPick(4, 5), 8); assert.equal(C.ratingFromPick(7, 10), 7); assert.equal(C.ratingFromPick(9, 5), 0);
  assert.equal(C.ratingPicked(8, 5), 4); assert.equal(C.ratingPicked(7, 5), 4);
  assert.equal(C.ratingText(8, 5), '4/5'); assert.equal(C.ratingText(7, 5), '3.5/5'); assert.equal(C.ratingText(7, 10), '7/10'); assert.equal(C.ratingText(0, 5), '');
});

t('aired episodes per season follow last_episode_to_air (or season dates when unknown)', () => {
  const last = { s: 3, e: 4 };
  assert.equal(C.airedIn({ n: 2, c: 8 }, last, TODAY), 8);
  assert.equal(C.airedIn({ n: 3, c: 10 }, last, TODAY), 4);
  assert.equal(C.airedIn({ n: 4, c: 10 }, last, TODAY), 0);
  assert.equal(C.airedIn({ n: 1, c: 6, d: '2027-01-01' }, null, TODAY), 0);
  assert.equal(C.airedIn({ n: 1, c: 6, d: '2020-01-01' }, null, TODAY), 6);
});

t('episodes: mark, unmark, progress counts aired only, next episode', () => {
  const s = show();
  assert.deepEqual(C.nextEpisode(s, null, TODAY), { s: 1, e: 1 });
  let p = C.progress(s, null, TODAY);
  assert.deepEqual([p.watched, p.aired, p.total, p.pct, p.caughtUp], [0, 20, 26, 0, false]);
  assert.equal(C.setEpisode(s, 1, 1, true, 5), true); assert.equal(s.updatedAt, 5);
  assert.equal(C.setEpisode(s, 1, 1, true), false, 'already watched: no change');
  assert.equal(C.isWatched(s, 1, 1), true);
  assert.deepEqual(C.nextEpisode(s, null, TODAY), { s: 1, e: 2 });
  C.setEpisode(s, 1, 1, false); assert.deepEqual(s.eps, {}, 'empty season removed');
  // Whole seasons
  assert.equal(C.setEpisodes(s, C.seasonPairs(1, 8), true), 8);
  assert.equal(C.setEpisodes(s, C.seasonPairs(2, 8), true), 8);
  assert.deepEqual(C.nextEpisode(s, null, TODAY), { s: 3, e: 1 });
  C.setEpisodes(s, [[3, 1], [3, 2], [3, 3], [3, 4]], true);
  p = C.progress(s, null, TODAY);
  assert.deepEqual([p.watchedAired, p.aired, p.pct, p.caughtUp], [20, 20, 100, true]);
  assert.equal(C.nextEpisode(s, null, TODAY), null, 'caught up: nothing aired left');
  // A watched-in-advance (unaired) episode doesn't count towards aired progress.
  C.setEpisode(s, 3, 9, true); p = C.progress(s, null, TODAY);
  assert.deepEqual([p.watched, p.watchedAired, p.pct], [21, 20, 100]);
});

t('fresher device meta (new episodes aired) wins over the synced snapshot', () => {
  const s = show(); C.setEpisodes(s, [...C.seasonPairs(1, 8), ...C.seasonPairs(2, 8), [3, 1], [3, 2], [3, 3], [3, 4]], true);
  const meta = { seasons: [{ n: 1, c: 8 }, { n: 2, c: 8 }, { n: 3, c: 10 }], last: { s: 3, e: 6 } };
  assert.deepEqual(C.nextEpisode(s, meta, TODAY), { s: 3, e: 5 });
  assert.equal(C.progress(s, meta, TODAY).aired, 22);
});

t('earlierUnwatched offers the gaps before an episode (aired only, across seasons)', () => {
  const s = show();
  C.setEpisode(s, 1, 2, true);
  const e = C.earlierUnwatched(s, null, 2, 3, TODAY);
  assert.deepEqual(e, [[1, 1], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8], [2, 1], [2, 2]]);
  assert.deepEqual(C.earlierUnwatched(s, null, 1, 1, TODAY), []);
  assert.equal(C.epCode(3, 5), 'S03E05');
});

const lib = () => C.normalizeData({ items: [
  { type: 'movie', id: 1, title: 'Árvore', year: 2001, status: 'want', addedAt: 1, rating: 0, genres: ['Drama'] },
  { type: 'movie', id: 2, title: 'Banana', year: 2020, status: 'watched', addedAt: 3, rating: 8, note: 'with Rita' },
  { type: 'tv', id: 3, title: 'Cidade', year: 2018, status: 'watching', addedAt: 2, rating: 6, seasons: [{ n: 1, c: 6 }], last: { s: 1, e: 6 }, eps: { 1: [1, 2] } },
  { type: 'tv', id: 4, title: 'Delta', year: 2010, status: 'dropped', addedAt: 4 },
] }).items;
const meta = { 'movie:1': { providers: [{ id: 8, name: 'Netflix' }] }, 'tv:3': { providers: [{ id: 8, name: 'Netflix' }, { id: 119, name: 'Prime' }] }, 'tv:4': { providers: [{ id: 119, name: 'Prime' }] } };
const metaOf = k => meta[k];

t('lists: counts, filter by status/type/provider/text (accent-insensitive)', () => {
  const items = lib();
  assert.deepEqual(C.counts(items), { all: 4, want: 1, watching: 1, watched: 1, dropped: 1 });
  const ids = f => C.filterItems(items, f, metaOf).map(x => x.id);
  assert.deepEqual(ids({ status: 'watching' }), [3]);
  assert.deepEqual(ids({ type: 'tv' }), [3, 4]);
  assert.deepEqual(ids({ provider: '8' }), [1, 3]);
  assert.deepEqual(ids({ provider: 119, type: 'tv', status: 'dropped' }), [4]);
  assert.deepEqual(ids({ provider: 'none' }), [2]);
  assert.deepEqual(ids({ q: 'arvore' }), [1]);
  assert.deepEqual(ids({ q: 'rita' }), [2], 'notes are searched');
  assert.deepEqual(ids({ q: 'drama' }), [1], 'genres are searched');
  assert.deepEqual(C.providerOptions(items, metaOf).map(p => [p.name, p.n]), [['Netflix', 2], ['Prime', 2]]);
});

t('lists: sort by date added (both ways), title, year, rating', () => {
  const items = lib(); const ids = s => C.sortItems(items, s).map(x => x.id);
  assert.deepEqual(ids('added'), [4, 2, 3, 1]);
  assert.deepEqual(ids('added-old'), [1, 3, 2, 4]);
  assert.deepEqual(ids('title'), [1, 2, 3, 4]);
  assert.deepEqual(ids('year'), [2, 3, 4, 1]);
  assert.deepEqual(ids('rating'), [2, 3, 1, 4]);
});

t('Up next: continue watching, caught up, upcoming episodes and film releases in date order', () => {
  const items = C.normalizeData({ items: [
    { type: 'tv', id: 1, title: 'A', status: 'watching', updatedAt: 5, seasons: [{ n: 1, c: 8 }], last: { s: 1, e: 8 }, eps: { 1: [1, 2, 3] } },
    { type: 'tv', id: 2, title: 'B', status: 'watching', updatedAt: 9, seasons: [{ n: 1, c: 4 }], last: { s: 1, e: 4 }, eps: { 1: [1, 2, 3, 4] } },
    { type: 'tv', id: 3, title: 'C', status: 'want', seasons: [{ n: 1, c: 6 }] },
    { type: 'tv', id: 4, title: 'D', status: 'dropped', seasons: [{ n: 1, c: 6 }], last: { s: 1, e: 6 } },
    { type: 'movie', id: 5, title: 'E', status: 'want', release: '2026-12-31' },
    { type: 'movie', id: 6, title: 'F', status: 'want', release: '2020-01-01' },
  ] }).items;
  const m = { 'tv:2': { next: { s: 2, e: 1, d: '2026-12-20', name: 'Back' } }, 'tv:3': { next: { s: 1, e: 1, d: '2026-12-12' } }, 'tv:4': { next: { s: 2, e: 1, d: '2026-12-13' } }, 'tv:1': { next: { s: 1, e: 9, d: '2026-12-01' } } };
  const r = C.upNext(items, k => m[k], TODAY);
  assert.deepEqual(r.cont.map(x => [x.item.id, x.next.s, x.next.e]), [[1, 1, 4]]);
  assert.deepEqual(r.caught.map(x => x.item.id), [2]);
  assert.deepEqual(r.upcoming.map(x => [x.item.id, x.d, x.days]), [[3, '2026-12-12', 1], [2, '2026-12-20', 9], [5, '2026-12-31', 20]], 'dropped and past dates left out');
});

t('backup: export → JSON → validate round trip keeps everything but the key', () => {
  const data = { items: lib(), settings: { apiKey: MOCK_V4, ratingScale: 10 } };
  const json = JSON.stringify(C.buildBackup(data, NOW));
  assert.ok(!json.includes(MOCK_V4), 'the TMDB key is never written to a backup file');
  const back = C.validateBackup(JSON.parse(json));
  assert.deepEqual(back.items, data.items);
  assert.equal(back.settings.ratingScale, 10);
  assert.throws(() => C.validateBackup({ app: 'reading-list', items: [] }), /another app/);
  assert.throws(() => C.validateBackup([1]), /isn’t a Watchlist backup/);
  assert.throws(() => C.validateBackup({ app: 'watchlist', version: 2, items: [] }), /newer version/);
});

t('sync export → import round trip (normalizeData is idempotent, key included)', () => {
  const data = { items: lib(), settings: { apiKey: MOCK_V4, ratingScale: 5 } };
  const again = C.normalizeData(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(again, data);
  assert.equal(C.summarize(data), '4 titles · 1 watching · 2 series');
});

t('import merge: new titles added, newer copy wins, watched episodes united', () => {
  const cur = lib(); cur[0].updatedAt = 50;
  const inc = JSON.parse(JSON.stringify(cur));
  inc[2].eps = { 1: [3, 4] }; inc[2].updatedAt = cur[2].updatedAt + 10; inc[2].rating = 10;
  inc[0].updatedAt = cur[0].updatedAt - 10; inc[0].note = 'older';
  inc.push({ ...inc[1], key: 'movie:99', id: 99, title: 'New one' });
  const plan = C.planImport(cur, inc.map(C.normalizeItem));
  assert.deepEqual([plan.add.length, plan.update.length, plan.same.length], [1, 2, 2]);
  const { items } = C.mergeItems(cur, inc.map(C.normalizeItem));
  assert.equal(items.length, 5);
  const s = items.find(x => x.id === 3);
  assert.deepEqual(s.eps, { 1: [1, 2, 3, 4] }); assert.equal(s.rating, 10);
  assert.equal(items.find(x => x.id === 1).note, '', 'older incoming copy loses');
});

for (const [name, fn] of queue) {
  try { await fn(); pass++; } catch (e) { fail++; console.error('✗', name, '\n ', e.stack); }
}
console.log(`core: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
