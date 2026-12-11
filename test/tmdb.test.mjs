// Unit tests for tmdb.js with a mocked fetch (no network). Run: node test/tmdb.test.mjs
import assert from 'node:assert/strict';
import * as T from '../tmdb.js';
import { mockFetch, MOCK_V3, MOCK_V4 } from './mock-tmdb.mjs';

let pass = 0, fail = 0; const queue = [];
const t = (name, fn) => queue.push([name, fn]);
const NOW = new Date('2026-12-11T12:00:00');
const client = (key = MOCK_V4, extra = {}) => { const f = mockFetch({ now: NOW }); return { f, c: T.createClient({ key, fetch: f, ...extra }) }; };
/** A fetch that answers a fixed sequence of responses. */
function seqFetch(list) { const calls = []; const f = async (url, init) => { calls.push({ url, init }); const r = list.shift(); if (r instanceof Error) throw r; return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers || {} }); }; f.calls = calls; return f; }

t('detectKey: v4 read access token (JWT), v3 api_key (32 hex), junk', () => {
  assert.equal(T.detectKey(MOCK_V4), 'v4');
  assert.equal(T.detectKey('  ' + MOCK_V4 + '\n'), 'v4');
  assert.equal(T.detectKey(MOCK_V3), 'v3');
  assert.equal(T.detectKey(MOCK_V3.toUpperCase()), 'v3');
  assert.equal(T.detectKey(''), null);
  assert.equal(T.detectKey('hello'), null);
  assert.equal(T.detectKey(MOCK_V3 + 'a'), null);
  assert.equal(T.detectKey('eyJ.short.x'), null);
});

t('v4 token goes in the Authorization header, never in the URL; language=pt-PT', async () => {
  const { f, c } = client(MOCK_V4);
  assert.equal(c.kind, 'v4');
  await c.configuration();
  await c.search('luzes');
  const [cfg, s] = f.log;
  assert.equal(cfg.headers.authorization, 'Bearer ' + MOCK_V4);
  assert.ok(cfg.url.startsWith('https://api.themoviedb.org/3/configuration'));
  assert.ok(!cfg.url.includes('api_key'));
  assert.ok(!cfg.url.includes('language='), '/configuration needs no language');
  const u = new URL(s.url);
  assert.equal(u.pathname, '/3/search/multi');
  assert.equal(u.searchParams.get('language'), 'pt-PT');
  assert.equal(u.searchParams.get('query'), 'luzes');
  assert.equal(u.searchParams.get('include_adult'), 'false');
});

t('v3 key goes in ?api_key=, no Authorization header', async () => {
  const { f, c } = client(MOCK_V3);
  assert.equal(c.kind, 'v3');
  await c.configuration();
  assert.equal(new URL(f.log[0].url).searchParams.get('api_key'), MOCK_V3);
  assert.equal(f.log[0].headers.authorization, undefined);
});

t('errors: no key, bad key (401), not found (404), offline, 500', async () => {
  await assert.rejects(T.createClient({ key: '', fetch: mockFetch() }).search('x'), e => e.code === 'nokey');
  await assert.rejects(T.createClient({ key: 'nonsense', fetch: mockFetch() }).search('x'), e => e.code === 'nokey');
  await assert.rejects(T.createClient({ key: 'f'.repeat(32), fetch: mockFetch() }).configuration(), e => e.code === 'auth' && e.status === 401);
  await assert.rejects(client().c.tv(424242), e => e.code === 'notfound');
  await assert.rejects(T.createClient({ key: MOCK_V3, fetch: async () => { throw new TypeError('Failed to fetch'); } }).search('x'), e => e.code === 'offline');
  await assert.rejects(T.createClient({ key: MOCK_V3, fetch: seqFetch([{ status: 500 }]) }).search('x'), e => e.code === 'http' && e.status === 500);
});

t('429 is retried after Retry-After, then succeeds', async () => {
  const f = seqFetch([{ status: 429, headers: { 'retry-after': '0' } }, { status: 200, body: { images: {} } }]);
  await T.createClient({ key: MOCK_V3, fetch: f }).configuration();
  assert.equal(f.calls.length, 2);
});

t('abort passes through as AbortError (not "offline")', async () => {
  const f = async (url, init) => { await new Promise((r, j) => init.signal.addEventListener('abort', () => j(Object.assign(new Error('aborted'), { name: 'AbortError' })))); };
  const ctrl = new AbortController(); const p = T.createClient({ key: MOCK_V3, fetch: f }).search('x', { signal: ctrl.signal }); ctrl.abort();
  await assert.rejects(p, e => e.name === 'AbortError');
});

t('search: multi results keep films and series only, with year, type and poster', async () => {
  const { c } = client();
  const r = await c.search('all');
  assert.ok(r.results.length >= 5);
  assert.ok(r.results.every(x => x.type === 'movie' || x.type === 'tv'), 'people are filtered out');
  const dune = r.results.find(x => x.id === 7001);
  assert.deepEqual([dune.type, dune.title, dune.original, dune.year, dune.poster], ['movie', 'Duna Vermelha', 'Red Dune', 2024, '/p-7001.svg']);
  const tv = r.results.find(x => x.id === 9001);
  assert.deepEqual([tv.type, tv.title, tv.year], ['tv', 'Luzes do Norte', 2022]);
  const q = r.results.find(x => x.id === 7002);
  assert.equal(q.title, 'The Quiet Field', 'empty pt-PT title falls back to the original title');
});

t('details: empty pt-PT overview/title are filled from en-US (one extra call); full pt-PT needs none', async () => {
  let { f, c } = client();
  const tv = await c.tv(9001);
  assert.equal(tv.name, 'Luzes do Norte');
  assert.match(tv.overview, /Arctic town/);
  assert.equal(f.log.length, 2); assert.equal(new URL(f.log[1].url).searchParams.get('language'), 'en-US');
  ({ f, c } = client());
  const m = await c.movie(7002);
  assert.equal(m.title, 'The Quiet Field'); assert.match(m.overview, /farmer/);
  ({ f, c } = client());
  const d = await c.movie(7001);
  assert.equal(d.title, 'Duna Vermelha'); assert.match(d.overview, /deserto/);
  assert.equal(f.log.length, 1, 'no fallback call when pt-PT is complete');
});

t('season: episode overviews missing in pt-PT come from en-US; names kept', async () => {
  const { f, c } = client();
  const s = await c.season(9001, 1);
  assert.equal(s.episodes.length, 8);
  assert.equal(s.episodes[0].name, 'Episódio 1');
  assert.equal(s.episodes[0].overview, 'Summary of episode 1.');
  assert.equal(f.log.length, 2);
  const { f: f2, c: c2 } = client();
  await c2.season(9001, 2); assert.equal(f2.log.length, 1);
});

t('watch providers: region PT only, flatrate/free(+ads)/rent/buy sorted by priority, logos', async () => {
  const { f, c } = client();
  const p = await c.providers('movie', 7001);
  assert.ok(f.log[0].url.includes('/movie/7001/watch/providers'));
  assert.deepEqual(p.flatrate.map(x => x.name), ['Max']);
  assert.deepEqual(p.rent.map(x => x.name), ['Apple TV', 'Google Play Movies']);
  assert.deepEqual(p.buy.map(x => [x.id, x.logo]), [[2, '/l-apple.svg']]);
  assert.match(p.link, /locale=PT/);
  const none = await c.providers('movie', 7003);
  assert.deepEqual([none.flatrate, none.rent, none.buy, none.free], [[], [], [], []], 'US-only availability is ignored');
  const tv = await c.providers('tv', 9002);
  assert.deepEqual(tv.flatrate.map(x => x.name), ['Amazon Prime Video', 'RTP Play']);
  assert.deepEqual(tv.free.map(x => x.name), ['RTP Play']);
  const merged = T.parseProviders({ results: { PT: { free: [{ provider_id: 1, provider_name: 'A' }], ads: [{ provider_id: 1, provider_name: 'A' }, { provider_id: 2, provider_name: 'B' }] } } });
  assert.deepEqual(merged.free.map(x => x.id), [1, 2], 'ads folded into free without duplicates');
});

t('image URLs', () => {
  assert.equal(T.img('/abc.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/abc.jpg');
  assert.equal(T.img(''), '');
  assert.equal(T.img('/x.svg', 'w92', '/__tmdb/img'), '/__tmdb/img/w92/x.svg');
});

t('a custom base (dev server mock) keeps paths and query', async () => {
  const { f, c } = client(MOCK_V3, { base: 'http://localhost:8162/__tmdb/3' });
  await c.tv(9002);
  const u = new URL(f.log[0].url);
  assert.equal(u.pathname, '/__tmdb/3/tv/9002');
  assert.equal(u.searchParams.get('api_key'), MOCK_V3);
});

for (const [name, fn] of queue) {
  try { await fn(); pass++; } catch (e) { fail++; console.error('✗', name, '\n ', e.stack); }
}
console.log(`tmdb: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
