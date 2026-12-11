/* Watchlist core: pure data logic (no DOM, no network), shared by the app and the Node tests.

   Synced data (Tuna Sync + backup):  { items: Item[], settings: { apiKey, ratingScale } }
   Item: { key: 'movie:123' | 'tv:456', type, id, title, original, year, poster, genres[], runtime,
           release (movie release date), seasons [{ n, c, d }] (tv snapshot), last { s, e, d } (tv snapshot),
           status: want|watching|watched|dropped, rating 0..10 (0 = none), note, eps { "1": [1, 2] },
           addedAt, updatedAt, watchedAt }
   Meta (device-only cache of fresher TMDB facts, never synced, so opening the app doesn't create sync churn):
   { 'tv:456': { t, seasons, last, next { s, e, d, name }, status, providers [{ id, name, logo }], release, vote } } */

export const APP = 'watchlist';
export const STATUSES = ['want', 'watching', 'watched', 'dropped'];
export const STATUS_LABEL = { want: 'Want to watch', watching: 'Watching', watched: 'Watched', dropped: 'Dropped' };
export const SHORT_LABEL = { want: 'Want', watching: 'Watching', watched: 'Watched', dropped: 'Dropped' };
export const TYPE_LABEL = { movie: 'Film', tv: 'Series' };

export const keyOf = (type, id) => `${type}:${id}`;
const pad = n => String(n).padStart(2, '0');
export const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isYmd = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const yearOf = s => (typeof s === 'string' && /^\d{4}/.test(s) ? +s.slice(0, 4) : null);
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export function daysBetween(a, b) { const p = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); }; return Math.round((p(b) - p(a)) / 864e5); }

const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v, min = 0, max = 1e9) => { const n = Math.round(+v); return Number.isFinite(n) && n >= min && n <= max ? n : 0; };
const ts = v => (Number.isFinite(+v) && +v > 0 ? +v : 0);

/* ---------- Normalising ---------- */
function normSeasons(a) {
  if (!Array.isArray(a)) return [];
  const out = [];
  for (const s of a) { const n = int(s?.n, 0, 999); if (n < 1 || out.some(x => x.n === n)) continue; out.push({ n, c: int(s.c, 0, 9999), d: isYmd(s.d) ? s.d : '' }); }
  return out.sort((x, y) => x.n - y.n);
}
function normEp(p) { if (!p) return null; const s = int(p.s, 0, 999), e = int(p.e, 0, 9999); return s && e ? { s, e, d: isYmd(p.d) ? p.d : '' } : null; }
function normEps(o) {
  const out = {};
  if (!o || typeof o !== 'object') return out;
  for (const [k, v] of Object.entries(o)) {
    const n = int(k, 0, 999); if (!n || !Array.isArray(v)) continue;
    const list = [...new Set(v.map(x => int(x, 0, 9999)).filter(Boolean))].sort((a, b) => a - b);
    if (list.length) out[n] = list;
  }
  return out;
}
export function normalizeItem(x) {
  const type = x?.type === 'tv' ? 'tv' : 'movie';
  const id = int(x?.id, 1, 1e10);
  const it = {
    key: keyOf(type, id), type, id,
    title: str(x?.title, 300) || 'Untitled', original: str(x?.original, 300), year: int(x?.year, 1870, 2200) || null,
    poster: typeof x?.poster === 'string' && /^\/[\w.-]+$/.test(x.poster) ? x.poster : '',
    genres: Array.isArray(x?.genres) ? x.genres.map(g => str(g, 60)).filter(Boolean).slice(0, 8) : [],
    runtime: int(x?.runtime, 0, 100000),
    status: STATUSES.includes(x?.status) ? x.status : 'want',
    rating: int(x?.rating, 0, 10), note: str(x?.note, 5000),
    addedAt: ts(x?.addedAt) || Date.now(), updatedAt: ts(x?.updatedAt) || ts(x?.addedAt) || Date.now(), watchedAt: ts(x?.watchedAt),
  };
  if (type === 'movie') { it.release = isYmd(x?.release) ? x.release : ''; if (it.status === 'dropped') it.status = 'want'; }
  else { it.seasons = normSeasons(x?.seasons); it.last = normEp(x?.last); it.eps = normEps(x?.eps); }
  return it;
}
export const normalizeSettings = s => ({ apiKey: str(s?.apiKey, 1000), ratingScale: +s?.ratingScale === 10 ? 10 : 5 });
export const emptyData = () => ({ items: [], settings: normalizeSettings(null) });
export function normalizeData(d) {
  const items = []; const seen = new Set();
  for (const x of Array.isArray(d?.items) ? d.items : []) { if (!x || !(+x.id > 0)) continue; const it = normalizeItem(x); if (seen.has(it.key)) continue; seen.add(it.key); items.push(it); }
  return { items, settings: normalizeSettings(d?.settings) };
}

/* ---------- From TMDB ---------- */
export const seasonsFromTmdb = d => normSeasons((d?.seasons || []).map(s => ({ n: s.season_number, c: s.episode_count, d: s.air_date })));
export const lastFromTmdb = d => normEp(d?.last_episode_to_air && { s: d.last_episode_to_air.season_number, e: d.last_episode_to_air.episode_number, d: d.last_episode_to_air.air_date });
export function nextFromTmdb(d) {
  const n = d?.next_episode_to_air; const p = normEp(n && { s: n.season_number, e: n.episode_number, d: n.air_date });
  return p ? { ...p, name: str(n.name, 200) } : null;
}
/** A library item from a TMDB detail (preferred) or search result. */
export function itemFromTmdb(type, d, now = Date.now()) {
  const tv = type === 'tv';
  const it = {
    type, id: d.id, title: (tv ? d.name : d.title) || d.original_name || d.original_title || '', original: (tv ? d.original_name : d.original_title) || '',
    year: yearOf(tv ? d.first_air_date : d.release_date), poster: d.poster_path || '', genres: (d.genres || []).map(g => g.name),
    runtime: tv ? (d.episode_run_time || [])[0] || 0 : d.runtime || 0, status: 'want', addedAt: now, updatedAt: now,
  };
  if (it.original === it.title) it.original = '';
  if (tv) { it.seasons = seasonsFromTmdb(d); it.last = lastFromTmdb(d); it.eps = {}; } else it.release = isYmd(d.release_date) ? d.release_date : '';
  return normalizeItem(it);
}
/** Device-only facts kept fresh from TMDB. */
export function metaFromTmdb(type, d, providers, now = Date.now()) {
  const m = { t: now, vote: Math.round((+d?.vote_average || 0) * 10) / 10, providers: (providers?.flatrate || []).map(p => ({ id: p.id, name: p.name, logo: p.logo })) };
  if (type === 'tv') Object.assign(m, { seasons: seasonsFromTmdb(d), last: lastFromTmdb(d), next: nextFromTmdb(d), status: str(d?.status, 60) });
  else m.release = isYmd(d?.release_date) ? d.release_date : '';
  return m;
}

/* ---------- Status & rating ---------- */
export function setStatus(it, status, now = Date.now()) {
  if (!STATUSES.includes(status) || (status === 'dropped' && it.type !== 'tv')) return false;
  if (it.status === status) return false;
  it.status = status; it.updatedAt = now;
  it.watchedAt = status === 'watched' ? now : 0;
  return true;
}
/** Stored on a 0–10 scale. On the 5-scale picker, star k is 2k. */
export const ratingFromPick = (k, scale) => (scale === 10 ? int(k, 0, 10) : int(k, 0, 5) * 2);
export function ratingPicked(r, scale) { return scale === 10 ? r : Math.round(r / 2); }
export function ratingText(r, scale) {
  if (!r) return '';
  if (scale === 10) return `${r}/10`;
  const v = r / 2; return `${Number.isInteger(v) ? v : v.toFixed(1)}/5`;
}

/* ---------- Episodes ---------- */
export const isWatched = (it, s, e) => !!it.eps?.[s]?.includes(e);
export function setEpisode(it, s, e, on, now = Date.now()) {
  it.eps = it.eps || {};
  const list = new Set(it.eps[s] || []);
  const had = list.has(e);
  if (on) list.add(e); else list.delete(e);
  if (had === !!on) return false;
  if (list.size) it.eps[s] = [...list].sort((a, b) => a - b); else delete it.eps[s];
  it.updatedAt = now;
  return true;
}
export function setEpisodes(it, pairs, on, now = Date.now()) { let n = 0; for (const [s, e] of pairs) if (setEpisode(it, s, e, on, now)) n++; return n; }
/** Episodes of season s that have aired by `today`. */
export function airedIn(season, last, today) {
  if (last) { if (season.n < last.s) return season.c; if (season.n === last.s) return Math.min(season.c || last.e, last.e); return 0; }
  return season.d && season.d <= today ? season.c : 0;
}
function pick(it, meta) { return { seasons: meta?.seasons?.length ? meta.seasons : it.seasons || [], last: meta?.seasons?.length ? meta.last : it.last }; }
export function seasonsInfo(it, meta, today = ymd()) {
  const { seasons, last } = pick(it, meta);
  return seasons.filter(s => s.n >= 1).map(s => ({ n: s.n, count: s.c, aired: airedIn(s, last, today), watched: (it.eps?.[s.n] || []).filter(e => !s.c || e <= s.c).length, d: s.d }));
}
export function progress(it, meta, today = ymd()) {
  let watched = 0, aired = 0, total = 0, watchedAired = 0;
  for (const s of seasonsInfo(it, meta, today)) {
    aired += s.aired; total += s.count; watched += s.watched;
    watchedAired += (it.eps?.[s.n] || []).filter(e => e <= s.aired).length;
  }
  return { watched, aired, total, watchedAired, pct: aired ? Math.round((watchedAired / aired) * 100) : 0, caughtUp: aired > 0 && watchedAired >= aired };
}
/** First aired episode not yet watched, in order (specials, season 0, are skipped). */
export function nextEpisode(it, meta, today = ymd()) {
  for (const s of seasonsInfo(it, meta, today)) for (let e = 1; e <= s.aired; e++) if (!isWatched(it, s.n, e)) return { s: s.n, e };
  return null;
}
/** Aired, unwatched episodes before (s, e): offered as "also mark the earlier ones". */
export function earlierUnwatched(it, meta, s, e, today = ymd()) {
  const out = [];
  for (const x of seasonsInfo(it, meta, today)) {
    if (x.n > s) break;
    const upto = x.n < s ? x.aired : e - 1;
    for (let k = 1; k <= upto; k++) if (!isWatched(it, x.n, k)) out.push([x.n, k]);
  }
  return out;
}
export const seasonPairs = (n, count) => Array.from({ length: count }, (_, i) => [n, i + 1]);
export const epCode = (s, e) => `S${pad(s)}E${pad(e)}`;

/* ---------- Library: filters & sort ---------- */
export function counts(items) {
  const c = { all: items.length, want: 0, watching: 0, watched: 0, dropped: 0 };
  for (const it of items) c[it.status]++;
  return c;
}
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export function filterItems(items, f = {}, metaOf = () => null) {
  const q = fold(f.q).trim();
  return items.filter(it => {
    if (f.status && f.status !== 'all' && it.status !== f.status) return false;
    if (f.type && f.type !== 'all' && it.type !== f.type) return false;
    if (f.provider && f.provider !== 'any') {
      const ps = metaOf(it.key)?.providers || [];
      if (f.provider === 'none' ? ps.length : !ps.some(p => String(p.id) === String(f.provider))) return false;
    }
    if (q && !fold([it.title, it.original, it.note, ...(it.genres || [])].join(' ')).includes(q)) return false;
    return true;
  });
}
export const SORTS = { added: 'Date added', 'added-old': 'Oldest added', title: 'Title A–Z', year: 'Release year', rating: 'My rating' };
export function sortItems(items, sort = 'added') {
  const a = [...items]; const t = (x, y) => x.title.localeCompare(y.title, 'pt', { sensitivity: 'base' });
  if (sort === 'added-old') a.sort((x, y) => x.addedAt - y.addedAt || t(x, y));
  else if (sort === 'title') a.sort(t);
  else if (sort === 'year') a.sort((x, y) => (y.year || 0) - (x.year || 0) || t(x, y));
  else if (sort === 'rating') a.sort((x, y) => y.rating - x.rating || t(x, y));
  else a.sort((x, y) => y.addedAt - x.addedAt || t(x, y));
  return a;
}
/** Streaming services seen across the library (from the device's meta cache), most common first. */
export function providerOptions(items, metaOf = () => null) {
  const m = new Map();
  for (const it of items) for (const p of metaOf(it.key)?.providers || []) { const o = m.get(p.id) || { id: p.id, name: p.name, n: 0 }; o.n++; m.set(p.id, o); }
  return [...m.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}

/* ---------- Up next ---------- */
export function upNext(items, metaOf = () => null, today = ymd()) {
  const cont = [], caught = [], upcoming = [];
  for (const it of items) {
    const meta = metaOf(it.key);
    if (it.type === 'tv' && it.status === 'watching') {
      const next = nextEpisode(it, meta, today); const prog = progress(it, meta, today);
      if (next) cont.push({ item: it, next, prog }); else caught.push({ item: it, prog });
    }
    if (it.type === 'tv' && (it.status === 'watching' || it.status === 'want')) {
      const n = meta?.next;
      if (n?.d && n.d >= today) upcoming.push({ item: it, d: n.d, s: n.s, e: n.e, name: n.name || '', days: daysBetween(today, n.d) });
    }
    if (it.type === 'movie' && it.status === 'want') {
      const d = meta?.release || it.release;
      if (d && d >= today) upcoming.push({ item: it, d, days: daysBetween(today, d) });
    }
  }
  // Most recently touched shows first: what you're actively watching floats to the top.
  cont.sort((a, b) => b.item.updatedAt - a.item.updatedAt);
  caught.sort((a, b) => b.item.updatedAt - a.item.updatedAt);
  upcoming.sort((a, b) => a.d.localeCompare(b.d) || a.item.title.localeCompare(b.item.title));
  return { cont, caught, upcoming };
}

/* ---------- Backup ---------- */
/** The TMDB key is left out of backup files on purpose: files get shared. Tuna Sync carries it instead. */
export function buildBackup(data, now = new Date()) {
  return { app: APP, version: 1, exportedAt: now.toISOString(), items: data.items, settings: { ratingScale: data.settings.ratingScale } };
}
export function validateBackup(o) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('This file isn’t a Watchlist backup.');
  if (o.app && o.app !== APP) throw new Error(`This backup is from another app (${String(o.app).slice(0, 40)}).`);
  if (!Array.isArray(o.items)) throw new Error('This file isn’t a Watchlist backup.');
  if (+o.version > 1) throw new Error('This backup comes from a newer version of Watchlist. Reload the app to update it.');
  const d = normalizeData({ items: o.items, settings: o.settings });
  return { items: d.items, settings: o.settings ? d.settings : null };
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function planImport(current, incoming) {
  const by = new Map(current.map(it => [it.key, it]));
  const plan = { add: [], update: [], same: [] };
  for (const it of incoming) { const c = by.get(it.key); if (!c) plan.add.push(it); else if (same(c, it)) plan.same.push(it); else plan.update.push({ from: c, to: it }); }
  return plan;
}
/** Merge: new titles are added; for titles on both sides the newer copy wins, and watched episodes from both are kept. */
export function mergeItems(current, incoming) {
  const plan = planImport(current, incoming);
  const out = current.map(it => ({ ...it }));
  for (const { from, to } of plan.update) {
    const i = out.findIndex(x => x.key === from.key);
    const win = to.updatedAt >= from.updatedAt ? { ...to } : { ...from };
    if (win.type === 'tv') { const eps = { ...(from.eps || {}) }; for (const [s, l] of Object.entries(to.eps || {})) eps[s] = [...new Set([...(eps[s] || []), ...l])].sort((a, b) => a - b); win.eps = eps; }
    out[i] = normalizeItem(win);
  }
  for (const it of plan.add) out.push(normalizeItem(it));
  return { items: out, plan };
}
export function summarize(d) {
  const items = d?.items || [];
  const c = counts(items); const series = items.filter(x => x.type === 'tv').length;
  return [plural(items.length, 'title'), `${c.watching} watching`, plural(series, 'series', 'series')].join(' · ');
}
