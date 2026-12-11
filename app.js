import * as C from './core.js';
import * as T from './tmdb.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const K = { data: 'watchlist-data', meta: 'watchlist-meta', theme: 'watchlist-theme', ui: 'watchlist-ui', dev: 'watchlist-dev-tmdb' };
const sync = () => window.TunaSync;
const num = n => (+n).toLocaleString('en-GB');
const dLong = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const dWeek = new Intl.DateTimeFormat('en-GB', { weekday: 'short' });
const dMon = new Intl.DateTimeFormat('en-GB', { month: 'short' });
const toDate = s => (C.isYmd(s) ? new Date(s + 'T12:00:00') : null);
const fdate = s => { const d = toDate(s); return d ? dLong.format(d) : ''; };
const today = () => C.ymd();
function relDay(days) { return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days < 7 ? `In ${days} days` : days < 14 ? 'Next week' : `In ${Math.round(days / 7)} weeks`; }
const runtimeText = m => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : m ? `${m} min` : '');
const SHOW_STATUS = { 'Returning Series': 'Returning', Ended: 'Ended', Canceled: 'Cancelled', 'In Production': 'In production', Planned: 'Planned', Pilot: 'Pilot' };

/* ---------- Dev hook: on localhost only, ?mocktmdb points the app at test/dev-server.mjs's fake TMDB ---------- */
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
try { if (LOCAL && new URLSearchParams(location.search).has('mocktmdb')) localStorage.setItem(K.dev, location.origin + '/__tmdb'); } catch (e) {}
const DEV = LOCAL ? (() => { try { return localStorage.getItem(K.dev); } catch (e) { return null; } })() : null;
const API_BASE = DEV ? DEV + '/3' : T.API;
const IMG_BASE = DEV ? DEV + '/img' : T.IMG;
const imgUrl = (p, size = 'w185') => T.img(p, size, IMG_BASE);

/* ---------- State ---------- */
function readJson(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch (e) { return d; } }
let data = C.normalizeData(readJson(K.data, null));
let meta = readJson(K.meta, {}) || {};
const ui = Object.assign({ tab: 'next', status: 'all', type: 'all', provider: 'any', sort: 'added' }, readJson(K.ui, {}));
ui.q = '';
const byKey = k => data.items.find(i => i.key === k);
const metaOf = k => meta[k] || null;
let client = null;
function api() { const key = data.settings.apiKey; if (!client || client.key !== key) { client = T.createClient({ key, base: API_BASE }); client.key = key; } return client; }

function writeData() {
  try { localStorage.setItem(K.data, JSON.stringify(data)); $('#storage-banner').hidden = true; return true; }
  catch (e) { $('#storage-banner-text').textContent = "Couldn't save: this browser's storage is full or blocked. Export a backup from Settings."; $('#storage-banner').hidden = false; return false; }
}
/** Every change to synced data ends here: store, tell Tuna Sync, repaint. */
function save() { writeData(); sync()?.changed(); render(); }
function saveMeta() {
  const keep = new Set(data.items.map(i => i.key));
  for (const k of Object.keys(meta)) if (!keep.has(k)) delete meta[k];
  try { localStorage.setItem(K.meta, JSON.stringify(meta)); } catch (e) {}
}
function saveUi() { try { localStorage.setItem(K.ui, JSON.stringify({ tab: ui.tab, status: ui.status, type: ui.type, provider: ui.provider, sort: ui.sort })); } catch (e) {} }

/* ---------- Dialogs (each one is a history entry, so Back closes it) ---------- */
const stack = []; const waiters = [];
function openDialog(d) { if (d.open) return; d.showModal(); stack.push(d); history.pushState({ wl: stack.length }, ''); }
function closeTop() { const d = stack.pop(); if (d) { d.close(); onClosed(d); } }
window.addEventListener('popstate', () => { closeTop(); const w = waiters.shift(); if (w) w(); });
function closeDialog() {
  return new Promise(r => {
    if (!stack.length) return r();
    let done = false; const fin = () => { if (!done) { done = true; r(); } };
    waiters.push(fin); history.back();
    setTimeout(() => { if (!done) { const i = waiters.indexOf(fin); if (i >= 0) waiters.splice(i, 1); closeTop(); fin(); } }, 800);
  });
}
async function closeAll() { while (stack.length) await closeDialog(); }
$$('dialog').forEach(d => d.addEventListener('cancel', e => { e.preventDefault(); if (stack[stack.length - 1] === d) closeDialog(); }));
document.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeDialog(); });
function onClosed(d) {
  if (d.id === 'title-dlg') { flushNote(); cur = null; }
  if (d.id === 'search-dlg') searchCtrl?.abort();
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(text, action, fn) {
  const t = $('#toast'), b = $('#toast-btn');
  $('#toast-text').textContent = text;
  b.hidden = !action; b.textContent = action || ''; b.onclick = () => { t.hidden = true; fn?.(); };
  const host = stack[stack.length - 1] || document.body; if (t.parentElement !== host) host.appendChild(t);
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, action ? 7000 : 3200);
}

/* ---------- Posters ---------- */
// A poster that fails to load (offline and not cached) just leaves the title placeholder showing.
document.addEventListener('error', e => { if (e.target.tagName === 'IMG' && e.target.closest('.poster, .logos, .prov-list')) e.target.remove(); }, true);
function posterHtml(path, title, cls = '', size = 'w185') {
  return `<div class="poster ${cls}"><span class="ph">${esc(title)}</span>${path ? `<img src="${esc(imgUrl(path, size))}" alt="" loading="lazy" decoding="async">` : ''}</div>`;
}
const logosHtml = ps => (ps?.length ? `<span class="logos" title="${esc(ps.map(p => p.name).join(', '))}">${ps.slice(0, 3).map(p => (p.logo ? `<img src="${esc(imgUrl(p.logo, 'w92'))}" alt="${esc(p.name)}" loading="lazy">` : '')).join('')}</span>` : '');

/* ---------- Render ---------- */
function render() {
  const hasKey = !!data.settings.apiKey, has = data.items.length > 0;
  $('#nokey').hidden = hasKey || has;
  $('#main-ui').hidden = !hasKey && !has;
  $('#key-banner').hidden = hasKey || !has;
  $('#key-banner-text').textContent = 'Add your TMDB key in Settings to search and see what’s new. Your lists work without it.';
  $('#lib-n').textContent = has ? data.items.length : '';
  for (const t of ['next', 'library']) { $('#view-' + t).hidden = ui.tab !== t; $('#tab-' + t).setAttribute('aria-selected', String(ui.tab === t)); }
  if (ui.tab === 'next') renderNext(); else renderLibrary();
  if (cur && $('#title-dlg').open) renderTitleLive();
  if ($('#search-dlg').open && searchRes.length) renderResults();
}

function statusBadge(it) { return `<span class="badge ${it.status}">${C.SHORT_LABEL[it.status]}</span>`; }
function rowHtml(it) {
  const m = metaOf(it.key);
  const bits = [it.year || '', C.TYPE_LABEL[it.type]].filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');
  const rate = it.rating ? `<span class="rate-mini">★ ${esc(C.ratingText(it.rating, data.settings.ratingScale))}</span>` : '';
  let bar = '';
  if (it.type === 'tv' && (it.status === 'watching' || it.status === 'dropped' || C.progress(it, m).watched)) {
    const p = C.progress(it, m);
    if (p.aired) bar = `<div class="bar${p.caughtUp ? ' done' : ''}" role="img" aria-label="${p.watchedAired} of ${p.aired} episodes watched"><i style="width:${p.pct}%"></i></div><div class="s"><span>${p.watchedAired}/${p.aired} episodes</span></div>`;
  }
  return `<button type="button" class="row" data-open="${esc(it.key)}">${posterHtml(it.poster, it.title)}<div class="meta"><div class="t">${esc(it.title)}</div><div class="s">${bits}${statusBadge(it)}${rate}${logosHtml(m?.providers)}</div>${bar}</div></button>`;
}

function renderLibrary() {
  const has = data.items.length > 0;
  $('#lib-empty').hidden = has; $('#lib').hidden = !has;
  if (!has) return;
  const c = C.counts(data.items);
  const chips = ['all', ...C.STATUSES].filter(s => s !== 'dropped' || c.dropped || ui.status === 'dropped');
  $('#f-status').innerHTML = chips.map(s => `<button type="button" class="chip" data-status="${s}" aria-pressed="${ui.status === s}">${s === 'all' ? 'All' : C.STATUS_LABEL[s]}<span class="n">${c[s]}</span></button>`).join('');
  const provs = C.providerOptions(data.items, metaOf);
  if (ui.provider !== 'any' && ui.provider !== 'none' && !provs.some(p => String(p.id) === String(ui.provider))) ui.provider = 'any';
  $('#f-provider').innerHTML = `<option value="any">Any service</option>${provs.map(p => `<option value="${p.id}">${esc(p.name)} (${p.n})</option>`).join('')}<option value="none">Not streaming in PT</option>`;
  $('#f-provider').value = String(ui.provider);
  $('#f-sort').innerHTML = Object.entries(C.SORTS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  $('#f-sort').value = ui.sort; $('#f-type').value = ui.type;
  const list = C.sortItems(C.filterItems(data.items, ui, metaOf), ui.sort);
  $('#list').innerHTML = list.map(rowHtml).join('');
  $('#list-none').hidden = list.length > 0;
  $('#q-clear').hidden = !ui.q;
}

function renderNext() {
  const { cont, caught, upcoming } = C.upNext(data.items, metaOf, today());
  const any = cont.length || caught.length || upcoming.length;
  $('#next-empty').hidden = !!any;
  if (!any) {
    const watchingMovies = data.items.some(i => i.status === 'want');
    $('#next-empty-h').textContent = data.items.length ? 'Nothing up next' : 'Nothing up next yet';
    $('#next-empty-p').innerHTML = data.items.length && watchingMovies ? 'Mark a series as <b>Watching</b> and its next episode shows up here, along with air dates of the shows you follow.' : 'Search for a series, mark it as <b>Watching</b>, and its next episode shows up here, along with air dates of the shows you follow.';
  }
  $('#next-cont-wrap').hidden = !cont.length;
  $('#next-cont-n').textContent = cont.length ? C.plural(cont.length, 'show') : '';
  $('#next-cont').innerHTML = cont.map(({ item: it, next, prog }) => {
    const left = prog.aired - prog.watchedAired;
    return `<div class="card">${posterHtml(it.poster, it.title)}<div class="meta"><button type="button" class="t" data-open="${esc(it.key)}">${esc(it.title)}</button>
      <div class="ep"><b>${C.epCode(next.s, next.e)}</b> <span class="muted" data-epname="${it.id}:${next.s}:${next.e}"></span></div>
      <div class="bar" aria-hidden="true"><i style="width:${prog.pct}%"></i></div><div class="p">${prog.watchedAired} of ${prog.aired} watched · ${C.plural(left, 'episode')} left</div></div>
      <button type="button" class="tick" data-tick="${esc(it.key)}" aria-label="Mark ${C.epCode(next.s, next.e)} of ${esc(it.title)} as watched" title="Mark as watched"><svg class="i" aria-hidden="true"><use href="#i-check"/></svg></button></div>`;
  }).join('');
  fillEpisodeNames();
  $('#next-up-wrap').hidden = !upcoming.length;
  $('#next-up').innerHTML = upcoming.slice(0, 40).map(u => {
    const d = toDate(u.d); const it = u.item;
    const what = it.type === 'tv' ? `${C.epCode(u.s, u.e)}${u.name ? ' · ' + esc(u.name) : ''}${u.e === 1 ? (u.s === 1 ? ' · Series premiere' : ' · Season premiere') : ''}` : 'Film release';
    return `<button type="button" class="row" data-open="${esc(it.key)}"><div class="date" aria-hidden="true"><span>${dWeek.format(d)}</span><b>${d.getDate()}</b><span>${dMon.format(d)}</span></div>${posterHtml(it.poster, it.title)}<div class="meta"><div class="t">${esc(it.title)}</div><div class="s"><span>${what}</span></div><div class="when">${relDay(u.days)}<span class="sr-only">, ${fdate(u.d)}</span></div></div></button>`;
  }).join('');
  $('#next-caught-wrap').hidden = !caught.length;
  $('#next-caught-n').textContent = caught.length ? C.plural(caught.length, 'show') : '';
  $('#next-caught').innerHTML = caught.map(({ item: it, prog }) => {
    const n = metaOf(it.key)?.next; const st = SHOW_STATUS[metaOf(it.key)?.status] || '';
    const sub = n?.d ? `Next: ${C.epCode(n.s, n.e)} on ${fdate(n.d)}` : st === 'Ended' || st === 'Cancelled' ? `${st} · all ${prog.aired} episodes watched` : prog.aired ? `All ${prog.aired} aired episodes watched` : 'No episodes yet';
    return `<button type="button" class="row" data-open="${esc(it.key)}">${posterHtml(it.poster, it.title)}<div class="meta"><div class="t">${esc(it.title)}</div><div class="s"><span>${esc(sub)}</span></div></div></button>`;
  }).join('');
}

/* Episode names for "Continue watching", from the season endpoint (cached in memory and by the service worker). */
const seasonCache = new Map();
function getSeason(id, n) {
  const k = `${id}:${n}`;
  if (!seasonCache.has(k)) { const p = api().season(id, n).catch(e => { seasonCache.delete(k); throw e; }); seasonCache.set(k, p); }
  return seasonCache.get(k);
}
function fillEpisodeNames() {
  if (!data.settings.apiKey) return;
  for (const el of $$('[data-epname]')) {
    const [id, s, e] = el.dataset.epname.split(':').map(Number);
    getSeason(id, s).then(d => { const ep = d?.episodes?.find(x => x.episode_number === e); if (ep?.name && el.isConnected) el.textContent = '· ' + ep.name; }).catch(() => {});
  }
}

/* ---------- Library events ---------- */
$('#f-status').addEventListener('click', e => { const b = e.target.closest('[data-status]'); if (!b) return; ui.status = b.dataset.status; saveUi(); renderLibrary(); });
$('#f-type').addEventListener('change', e => { ui.type = e.target.value; saveUi(); renderLibrary(); });
$('#f-provider').addEventListener('change', e => { ui.provider = e.target.value; saveUi(); renderLibrary(); });
$('#f-sort').addEventListener('change', e => { ui.sort = e.target.value; saveUi(); renderLibrary(); });
$('#q').addEventListener('input', e => { ui.q = e.target.value; renderLibrary(); });
$('#q-clear').onclick = () => { ui.q = ''; $('#q').value = ''; renderLibrary(); $('#q').focus(); };
$('#reset-filters').onclick = () => { Object.assign(ui, { status: 'all', type: 'all', provider: 'any', q: '' }); $('#q').value = ''; saveUi(); renderLibrary(); };
$$('[data-tab]').forEach(b => b.addEventListener('click', () => { ui.tab = b.dataset.tab; saveUi(); render(); }));
document.addEventListener('click', e => {
  const a = e.target.closest('[data-action]');
  if (a) { const k = a.dataset.action; if (k === 'search') openSearch(); if (k === 'settings') openSettings(); if (k === 'export') exportBackup(); if (k === 'wipe') confirmWipe(); return; }
  const o = e.target.closest('[data-open]');
  if (o && !o.closest('#title-dlg')) { const it = byKey(o.dataset.open); if (it) openTitle(it.type, it.id); return; }
  const t = e.target.closest('[data-tick]');
  if (t) tickNext(t.dataset.tick);
});

function tickNext(key) {
  const it = byKey(key); if (!it) return;
  const n = C.nextEpisode(it, metaOf(key)); if (!n) return;
  C.setEpisode(it, n.s, n.e, true);
  const moved = autoStatus(it);
  save();
  toast(`${it.title}: ${C.epCode(n.s, n.e)} watched${moved ? ' · moved to Watched' : ''}`, 'Undo', () => { const x = byKey(key); if (!x) return; C.setEpisode(x, n.s, n.e, false); if (moved) C.setStatus(x, 'watching'); save(); });
}
/** Marking episodes starts a show; finishing every episode of an ended show moves it to Watched. Returns true when it moved to Watched. */
function autoStatus(it) {
  const m = metaOf(it.key); const p = C.progress(it, m);
  if (it.status === 'want' && p.watched) C.setStatus(it, 'watching');
  const ended = ['Ended', 'Canceled'].includes(m?.status);
  if (ended && p.caughtUp && it.status === 'watching') { C.setStatus(it, 'watched'); return true; }
  return false;
}

/* ---------- Search ---------- */
let searchCtrl = null, searchTimer = null, searchRes = [], searchPage = 1, searchTotal = 1, searchQ = '';
function searchStatus(text, cls = 'note') { const s = $('#search-status'); s.hidden = !text; s.className = 'msg ' + cls; s.textContent = text || ''; }
function openSearch() {
  if (!data.settings.apiKey) { openSettings(); toast('Add your TMDB key first'); return; }
  openDialog($('#search-dlg'));
  setTimeout(() => { $('#search-q').focus(); $('#search-q').select(); }, 60);
}
$('#search-q').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(), 380); });
$('#search-form').addEventListener('submit', e => { e.preventDefault(); clearTimeout(searchTimer); runSearch(); $('#search-q').blur(); });
async function runSearch(page = 1) {
  const q = $('#search-q').value.trim();
  if (!q) { searchCtrl?.abort(); searchRes = []; renderResults(); searchStatus(''); return; }
  if (page === 1 && q === searchQ && searchRes.length) { renderResults(); return; }
  searchCtrl?.abort(); const ctrl = searchCtrl = new AbortController();
  if (page === 1) searchStatus('Searching…');
  try {
    const r = await api().search(q, { page, signal: ctrl.signal });
    if (ctrl !== searchCtrl) return;
    searchQ = q; searchPage = r.page; searchTotal = r.totalPages;
    searchRes = page === 1 ? r.results : [...searchRes, ...r.results.filter(x => !searchRes.some(y => y.type === x.type && y.id === x.id))];
    searchStatus(searchRes.length ? '' : `No films or series found for “${q}”.`);
    renderResults();
  } catch (e) {
    if (e?.name === 'AbortError') return;
    searchStatus(e.message || 'Search failed.', e.code === 'offline' ? 'warn' : 'err');
  }
}
function renderResults() {
  $('#results').innerHTML = searchRes.map((r, i) => {
    const it = byKey(C.keyOf(r.type, r.id));
    const sub = [r.year, C.TYPE_LABEL[r.type], r.vote ? `★ ${r.vote.toFixed(1)}` : ''].filter(Boolean).map(esc).join(' · ');
    const orig = r.original && r.original !== r.title ? `<span style="display:block">${esc(r.original)}</span>` : '';
    return `<div class="result">
      <button type="button" class="open" data-result="${i}">${posterHtml(r.poster, r.title)}<span class="meta"><b>${esc(r.title)}</b>${orig}<span>${sub}</span>${it ? ` ${statusBadge(it)}` : ''}</span></button>
      <button type="button" class="add" data-add="${i}" ${it ? 'disabled' : ''} aria-label="${it ? `${esc(r.title)} is in ${C.STATUS_LABEL[it.status]}` : `Add ${esc(r.title)} to Want to watch`}" title="${it ? C.STATUS_LABEL[it.status] : 'Add to Want to watch'}"><svg class="i" aria-hidden="true"><use href="#${it ? 'i-check' : 'i-plus'}"/></svg></button></div>`;
  }).join('');
  $('#more-results').hidden = !(searchRes.length && searchPage < searchTotal);
}
$('#more-results').onclick = () => runSearch(searchPage + 1);
$('#results').addEventListener('click', e => {
  const o = e.target.closest('[data-result]'); if (o) { const r = searchRes[+o.dataset.result]; openTitle(r.type, r.id, r); return; }
  const a = e.target.closest('[data-add]'); if (a && !a.disabled) { const r = searchRes[+a.dataset.add]; addTitle(r, 'want'); renderResults(); }
});

/** Add from a search result or a detail: saved at once, completed from TMDB's detail in the background. */
function addTitle(src, status = 'want', detail = null, prov = null) {
  const key = C.keyOf(src.type, src.id);
  if (byKey(key)) return byKey(key);
  const it = detail ? C.itemFromTmdb(src.type, detail) : C.normalizeItem({ type: src.type, id: src.id, title: src.title, original: src.original, year: src.year, poster: src.poster, release: src.type === 'movie' ? src.date : '' });
  if (it.original === it.title) it.original = '';
  C.setStatus(it, status);
  data.items.push(it);
  if (detail) meta[key] = C.metaFromTmdb(src.type, detail, prov && !prov.error ? prov : null);
  save(); saveMeta();
  toast(`Added “${it.title}” to ${C.STATUS_LABEL[status]}`, 'Undo', () => removeTitle(key, true));
  if (!detail) completeItem(key);
  return it;
}
async function completeItem(key) {
  const it = byKey(key); if (!it) return;
  try {
    const [d, prov] = await Promise.all([it.type === 'tv' ? api().tv(it.id) : api().movie(it.id), api().providers(it.type, it.id).catch(() => null)]);
    meta[key] = C.metaFromTmdb(it.type, d, prov); saveMeta();
    const x = byKey(key); if (!x) return;
    const full = C.itemFromTmdb(x.type, d);
    Object.assign(x, { genres: full.genres, runtime: full.runtime, year: x.year || full.year, poster: x.poster || full.poster });
    if (x.type === 'tv') Object.assign(x, { seasons: full.seasons, last: full.last }); else x.release = full.release;
    save();
  } catch (e) { /* offline: it stays as added and is completed on a later start */ }
}
function removeTitle(key, silent) {
  const i = data.items.findIndex(x => x.key === key); if (i < 0) return;
  const [it] = data.items.splice(i, 1); const m = meta[key];
  save();
  if (!silent) toast(`Removed “${it.title}”`, 'Undo', () => { if (!byKey(key)) { data.items.splice(Math.min(i, data.items.length), 0, it); if (m) meta[key] = m; saveMeta(); save(); } });
}

/* ---------- Title detail ---------- */
let cur = null;
async function openTitle(type, id, seed = null) {
  const key = C.keyOf(type, id);
  cur = { type, id: +id, key, seed, d: null, prov: null, err: null, open: new Set(), seasons: new Map() };
  const it = byKey(key);
  // Open the next season to watch, so ticking episodes is one tap away.
  if (type === 'tv' && it) { const n = C.nextEpisode(it, metaOf(key)); if (n) cur.open.add(n.s); }
  buildTitle(); openDialog($('#title-dlg')); $('#ti-body').scrollTop = 0;
  if (!data.settings.apiKey) { cur.err = 'Add your TMDB key in Settings to load details.'; renderTitleAll(); return; }
  const c = cur;
  try {
    const [d, prov] = await Promise.all([type === 'tv' ? api().tv(id) : api().movie(id), api().providers(type, id).catch(e => ({ error: e.message }))]);
    if (c !== cur) return;
    c.d = d; c.prov = prov;
    if (byKey(key)) { meta[key] = C.metaFromTmdb(type, d, prov.error ? metaOf(key) : prov); saveMeta(); }
  } catch (e) { if (c !== cur) return; c.err = e.message; }
  renderTitleAll();
  for (const n of c.open) loadSeason(n);
}
function buildTitle() {
  $('#ti-body').innerHTML = `<div id="ti-head"></div><div class="sec" id="ti-status"></div><div id="ti-progress"></div><div class="sec" id="ti-where"></div><div class="sec" id="ti-overview"></div><div id="ti-mine"></div><div class="sec" id="ti-details"></div>`;
  renderTitleAll();
}
function curInfo() {
  // What we know: the live detail, else the library copy, else the search result.
  const it = byKey(cur.key), d = cur.d, s = cur.seed;
  const tv = cur.type === 'tv';
  return {
    it, tv,
    title: d ? (tv ? d.name : d.title) || (tv ? d.original_name : d.original_title) : it?.title || s?.title || '',
    original: d ? (tv ? d.original_name : d.original_title) : it?.original || s?.original || '',
    year: d ? C.yearOf(tv ? d.first_air_date : d.release_date) : it?.year || s?.year,
    poster: d?.poster_path || it?.poster || s?.poster || '',
    genres: d ? (d.genres || []).map(g => g.name) : it?.genres || [],
    runtime: d ? (tv ? (d.episode_run_time || [])[0] : d.runtime) : it?.runtime,
    overview: d?.overview || s?.overview || '',
    vote: d ? d.vote_average : s?.vote, votes: d ? d.vote_count : s?.votes,
  };
}
function renderTitleAll() { if (!cur) return; renderTitleHead(); renderTitleLive(); renderWhere(); renderOverview(); renderDetails(); }
function renderTitleLive() { if (!cur) return; renderStatus(); renderProgress(); renderMine(); renderDetails(); }

function renderTitleHead() {
  const x = curInfo(), d = cur.d;
  $('#ti-dlg-title').textContent = x.title || 'Title';
  const facts = [x.year, x.tv ? 'Series' : 'Film'];
  if (x.tv && d) facts.push(C.plural(d.number_of_seasons || 0, 'season'), C.plural(d.number_of_episodes || 0, 'episode'));
  else if (x.tv && x.it?.seasons?.length) facts.push(C.plural(x.it.seasons.length, 'season'));
  if (x.runtime) facts.push(x.tv ? `${runtimeText(x.runtime)} per episode` : runtimeText(x.runtime));
  if (x.tv && d?.status) facts.push(SHOW_STATUS[d.status] || d.status);
  const score = x.vote ? `<div class="tmdb-score" title="TMDB user score"><svg class="i" style="color:var(--star);fill:currentColor;stroke:none;width:17px;height:17px" aria-hidden="true"><use href="#i-star"/></svg><b>${(+x.vote).toFixed(1)}</b><span class="muted">/10 on TMDB${x.votes ? ` · ${num(x.votes)} votes` : ''}</span></div>` : '';
  $('#ti-head').innerHTML = `<div class="ti-head">${posterHtml(x.poster, x.title, 'lg', 'w342')}<div class="meta"><h3>${esc(x.title)}</h3>${x.original && x.original !== x.title ? `<div class="o">${esc(x.original)}</div>` : ''}
    <div class="facts">${facts.filter(Boolean).map(f => `<span>${esc(f)}</span>`).join('')}</div>
    ${x.genres.length ? `<div class="genres">${x.genres.map(g => `<span class="badge">${esc(g)}</span>`).join('')}</div>` : ''}${score}</div></div>
    ${cur.err ? `<div class="msg ${/offline|reach/i.test(cur.err) ? 'warn' : 'err'}" role="status">${esc(cur.err)}${byKey(cur.key) ? ' Showing what’s saved.' : ''}</div>` : ''}`;
}
function renderStatus() {
  const it = byKey(cur.key); const tv = cur.type === 'tv';
  const sts = C.STATUSES.filter(s => tv || s !== 'dropped');
  if (it) {
    $('#ti-status').innerHTML = `<h3>On your list <button type="button" class="link-btn r" id="ti-remove">Remove</button></h3>
      <div class="seg full status-seg" role="group" aria-label="List">${sts.map(s => `<button type="button" data-set-status="${s}" aria-pressed="${it.status === s}">${C.SHORT_LABEL[s]}</button>`).join('')}</div>`;
  } else {
    $('#ti-status').innerHTML = `<div class="btn-row"><button type="button" class="btn primary" data-add-status="want"><svg class="i" aria-hidden="true"><use href="#i-plus"/></svg>Want to watch</button>
      <button type="button" class="btn" data-add-status="watching">Watching</button><button type="button" class="btn" data-add-status="watched">Watched</button></div>`;
  }
}
function renderProgress() {
  const el = $('#ti-progress');
  if (cur.type !== 'tv') { el.innerHTML = ''; el.className = ''; return; }
  el.className = 'sec';
  const it = byKey(cur.key);
  const m = cur.d ? C.metaFromTmdb('tv', cur.d, null) : metaOf(cur.key);
  const shadow = it || C.normalizeItem({ type: 'tv', id: cur.id, title: curInfo().title, eps: {} });
  const info = C.seasonsInfo(shadow, m);
  if (!info.length) { el.innerHTML = cur.d || !data.settings.apiKey ? '<h3>Episodes</h3><p class="muted small-t" style="margin:0">No episodes listed on TMDB yet.</p>' : '<h3>Episodes</h3><div class="skel" style="width:60%"></div><div class="skel"></div>'; return; }
  const p = C.progress(shadow, m); const n = C.nextEpisode(shadow, m);
  const nextName = n ? cur.seasons.get(n.s)?.data?.episodes?.find(e => e.episode_number === n.e)?.name : '';
  const nx = m?.next;
  el.innerHTML = `<h3>Episodes</h3>
    <div class="prog-head"><span><b>${p.watchedAired}</b> of ${p.aired} aired episodes watched</span><span class="muted">${p.pct}%</span></div>
    <div class="bar big${p.caughtUp ? ' done' : ''}" aria-hidden="true"><i style="width:${p.pct}%"></i></div>
    ${n ? `<div class="next-line"><span>Next: <b>${C.epCode(n.s, n.e)}</b>${nextName ? ' · ' + esc(nextName) : ''}</span><button type="button" class="btn small primary" data-mark-next><svg class="i" aria-hidden="true"><use href="#i-check"/></svg>Watched</button></div>`
      : p.caughtUp ? `<div class="next-line"><span>All caught up.${nx?.d ? ` Next episode, ${C.epCode(nx.s, nx.e)}, airs ${fdate(nx.d)}.` : ''}</span></div>` : nx?.d ? `<div class="next-line"><span>Starts ${fdate(nx.d)}.</span></div>` : ''}
    <div class="seasons">${info.map(s => seasonHtml(shadow, s)).join('')}</div>`;
}
function seasonHtml(it, s) {
  const open = cur.open.has(s.n); const st = cur.seasons.get(s.n);
  const watchedAired = (it.eps?.[s.n] || []).filter(e => e <= s.aired).length;
  const full = s.aired > 0 && watchedAired >= s.aired;
  const pct = s.aired ? Math.round((watchedAired / s.aired) * 100) : 0;
  const sub = s.aired ? `${watchedAired}/${s.aired}${s.aired < s.count ? ` · ${s.count - s.aired} to come` : ''}` : s.d ? `Starts ${fdate(s.d)}` : 'Not aired yet';
  let eps = '';
  if (open) {
    if (st?.data) {
      eps = `<ul class="eps">${(st.data.episodes || []).map(e => {
        const aired = e.episode_number <= s.aired || (e.air_date && e.air_date <= today());
        const on = C.isWatched(it, s.n, e.episode_number); const id = `ep-${s.n}-${e.episode_number}`;
        return `<li class="ep-row${aired ? '' : ' future'}"><span class="num">${e.episode_number}</span><label for="${id}">${esc(e.name || 'Episode ' + e.episode_number)}<span>${e.air_date ? (aired ? fdate(e.air_date) : 'Airs ' + fdate(e.air_date)) : 'Date to be announced'}${e.runtime ? ' · ' + runtimeText(e.runtime) : ''}</span></label><input type="checkbox" id="${id}" data-ep="${s.n}:${e.episode_number}" ${on ? 'checked' : ''} ${aired || on ? '' : 'disabled'}></li>`;
      }).join('')}</ul>`;
    } else if (st?.err) eps = `<div class="msg warn" style="margin:0 12px 10px">${esc(st.err)} <button type="button" class="link-btn" data-retry-season="${s.n}">Try again</button></div>`;
    else eps = `<div style="padding:4px 12px 10px"><div class="skel"></div><div class="skel" style="width:70%"></div></div>`;
  }
  return `<div class="season${open ? ' open' : ''}"><div class="season-h">
    <button type="button" class="tog" data-season="${s.n}" aria-expanded="${open}"><b>Season ${s.n}<span>${esc(sub)}</span></b><div class="bar${full ? ' done' : ''}" aria-hidden="true"><i style="width:${pct}%"></i></div></button>
    ${s.aired ? `<button type="button" class="btn small${full ? ' ghost' : ''}" data-mark-season="${s.n}">${full ? 'Unmark' : 'Mark all'}</button>` : ''}
    <svg class="i chev" aria-hidden="true"><use href="#i-chev"/></svg></div>${eps}</div>`;
}
async function loadSeason(n) {
  const c = cur; if (!c || c.seasons.get(n)?.data) return;
  c.seasons.set(n, { loading: true });
  try { const d = await getSeason(c.id, n); if (c === cur) c.seasons.set(n, { data: d }); }
  catch (e) { if (c === cur) c.seasons.set(n, { err: e.message }); }
  if (c === cur) renderProgress();
}
function renderWhere() {
  const el = $('#ti-where'); const p = cur.prov;
  const head = '<h3>Where to watch in Portugal</h3>';
  const credit = `<p class="credit">Streaming data from <a href="https://www.justwatch.com/pt" target="_blank" rel="noopener">JustWatch</a>${p?.link ? ` · <a href="${esc(p.link)}" target="_blank" rel="noopener">See all options on TMDB</a>` : ''}</p>`;
  if (!p) { el.innerHTML = head + (cur.err || !data.settings.apiKey ? `<p class="muted small-t" style="margin:0">Not available offline.</p>` : '<div class="skel" style="width:50%"></div><div class="skel" style="width:80%"></div>'); return; }
  if (p.error) { el.innerHTML = head + `<p class="muted small-t" style="margin:0">${esc(p.error)}</p>`; return; }
  const groups = [['Stream', p.flatrate], ['Free', p.free], ['Rent', p.rent], ['Buy', p.buy]].filter(([, l]) => l.length);
  el.innerHTML = head + (groups.length ? groups.map(([h, l]) => `<div class="prov-group"><h4>${h}</h4><ul class="prov-list">${l.map(x => `<li>${x.logo ? `<img src="${esc(imgUrl(x.logo, 'w92'))}" alt="" loading="lazy">` : ''}<span>${esc(x.name)}</span></li>`).join('')}</ul></div>`).join('')
    : '<p class="muted small-t" style="margin:0">Not available to stream, rent or buy in Portugal right now.</p>') + credit;
}
function renderOverview() {
  const x = curInfo();
  $('#ti-overview').innerHTML = x.overview ? `<h3>Overview</h3><p class="overview">${esc(x.overview)}</p>` : cur.d ? '' : '';
  $('#ti-overview').hidden = !x.overview;
}
let noteTimer = null;
function renderMine() {
  const el = $('#ti-mine'); const it = byKey(cur.key);
  if (!it) { el.innerHTML = ''; el.className = ''; return; }
  el.className = 'sec';
  const scale = data.settings.ratingScale; const picked = C.ratingPicked(it.rating, scale);
  const stars = scale === 10
    ? Array.from({ length: 10 }, (_, i) => `<button type="button" data-rate="${i + 1}" class="${picked === i + 1 ? 'on' : ''}" aria-pressed="${picked === i + 1}" aria-label="${i + 1} out of 10">${i + 1}</button>`).join('')
    : Array.from({ length: 5 }, (_, i) => `<button type="button" data-rate="${i + 1}" class="${picked >= i + 1 ? 'on' : ''}" aria-pressed="${picked === i + 1}" aria-label="${i + 1} star${i ? 's' : ''}"><svg aria-hidden="true"><use href="#i-star"/></svg></button>`).join('');
  const ta = $('#ti-note');
  if (ta && document.activeElement === ta) { el.querySelector('.stars').outerHTML = `<div class="stars${scale === 10 ? ' ten' : ''}" role="group" aria-label="My rating">${stars}${it.rating ? '<button type="button" class="clear-r" data-rate="0">Clear</button>' : ''}</div>`; return; }
  el.innerHTML = `<h3>My rating &amp; note <span class="r muted" id="ti-rate-t">${it.rating ? esc(C.ratingText(it.rating, scale)) : 'Not rated'}</span></h3>
    <div class="stars${scale === 10 ? ' ten' : ''}" role="group" aria-label="My rating">${stars}${it.rating ? '<button type="button" class="clear-r" data-rate="0">Clear</button>' : ''}</div>
    <label class="sr-only" for="ti-note">Note</label><textarea class="field" id="ti-note" placeholder="A note: who recommended it, what you thought…" style="margin-top:10px">${esc(it.note)}</textarea>`;
}
function flushNote() {
  clearTimeout(noteTimer); noteTimer = null;
  const ta = $('#ti-note'); const it = cur && byKey(cur.key);
  if (ta && it && ta.value.trim() !== it.note) { it.note = ta.value.trim(); it.updatedAt = Date.now(); save(); }
}
function renderDetails() {
  const x = curInfo(), d = cur.d, it = x.it;
  const rows = [];
  if (d) {
    if (x.tv) { if (d.first_air_date) rows.push(['First aired', fdate(d.first_air_date)]); if (d.last_air_date && d.status === 'Ended') rows.push(['Last aired', fdate(d.last_air_date)]); if (d.networks?.length) rows.push(['Network', d.networks.map(n => n.name).join(', ')]); }
    else if (d.release_date) rows.push(['Released', fdate(d.release_date)]);
    if (d.original_language) rows.push(['Language', d.original_language.toUpperCase()]);
  }
  if (it) { rows.push(['Added', dLong.format(new Date(it.addedAt))]); if (it.watchedAt) rows.push(['Marked watched', dLong.format(new Date(it.watchedAt))]); }
  rows.push(['TMDB', `<a href="https://www.themoviedb.org/${cur.type}/${cur.id}" target="_blank" rel="noopener">themoviedb.org/${cur.type}/${cur.id}</a>`]);
  $('#ti-details').innerHTML = `<h3>Details</h3><dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${k === 'TMDB' ? v : esc(v)}</dd>`).join('')}</dl>`;
}

/** The library copy of the open title, adding it (as `status`) if it isn't there yet. */
function ensureItem(status) {
  let it = byKey(cur.key);
  if (it) return it;
  const x = curInfo();
  it = addTitle({ type: cur.type, id: cur.id, title: x.title, original: x.original, year: x.year, poster: x.poster, date: cur.d?.release_date || '' }, status, cur.d, cur.prov);
  return it;
}
$('#title-dlg').addEventListener('click', e => {
  if (!cur) return;
  const t = e.target;
  const add = t.closest('[data-add-status]'); if (add) { ensureItem(add.dataset.addStatus); renderTitleLive(); renderDetails(); return; }
  const st = t.closest('[data-set-status]'); if (st) { const it = byKey(cur.key); const was = it.status; if (C.setStatus(it, st.dataset.setStatus)) { save(); toast(`Moved to ${C.STATUS_LABEL[it.status]}`, 'Undo', () => { C.setStatus(it, was); save(); }); } renderDetails(); return; }
  if (t.closest('#ti-remove')) { const k = cur.key; removeTitle(k); renderTitleLive(); renderDetails(); return; }
  const r = t.closest('[data-rate]'); if (r) { const it = byKey(cur.key); const v = C.ratingFromPick(+r.dataset.rate, data.settings.ratingScale); it.rating = it.rating === v ? 0 : v; it.updatedAt = Date.now(); save(); const rt = $('#ti-rate-t'); if (rt) rt.textContent = it.rating ? C.ratingText(it.rating, data.settings.ratingScale) : 'Not rated'; return; }
  const sn = t.closest('[data-season]'); if (sn) { const n = +sn.dataset.season; if (cur.open.has(n)) cur.open.delete(n); else { cur.open.add(n); loadSeason(n); } renderProgress(); return; }
  const rs = t.closest('[data-retry-season]'); if (rs) { cur.seasons.delete(+rs.dataset.retrySeason); loadSeason(+rs.dataset.retrySeason); return; }
  const ms = t.closest('[data-mark-season]'); if (ms) { markSeason(+ms.dataset.markSeason); return; }
  if (t.closest('[data-mark-next]')) { const it = ensureItem('watching'); tickNext(it.key); return; }
});
$('#title-dlg').addEventListener('change', e => {
  const cb = e.target.closest('[data-ep]'); if (!cb || !cur) return;
  const [s, ep] = cb.dataset.ep.split(':').map(Number);
  const it = ensureItem('watching');
  C.setEpisode(it, s, ep, cb.checked);
  const moved = autoStatus(it);
  save();
  if (cb.checked) {
    const earlier = C.earlierUnwatched(it, metaOf(it.key), s, ep);
    if (earlier.length) toast(`Also mark the ${C.plural(earlier.length, 'earlier episode')}?`, 'Mark earlier', () => { const x = byKey(it.key); if (!x) return; C.setEpisodes(x, earlier, true); autoStatus(x); save(); });
    else if (moved) toast('Every episode watched: moved to Watched');
  }
});
$('#title-dlg').addEventListener('input', e => { if (e.target.id === 'ti-note') { clearTimeout(noteTimer); noteTimer = setTimeout(flushNote, 700); } });
$('#title-dlg').addEventListener('focusout', e => { if (e.target.id === 'ti-note') flushNote(); });
function markSeason(n) {
  const it = ensureItem('watching'); const m = metaOf(it.key) || (cur.d ? C.metaFromTmdb('tv', cur.d, null) : null);
  const s = C.seasonsInfo(it, m).find(x => x.n === n); if (!s) return;
  const pairs = C.seasonPairs(n, s.aired);
  const full = pairs.every(([a, b]) => C.isWatched(it, a, b));
  const before = JSON.stringify(it.eps); const wasStatus = it.status;
  C.setEpisodes(it, pairs, !full); const moved = autoStatus(it); save();
  toast(full ? `Season ${n} unmarked` : `Season ${n} marked watched${moved ? ' · moved to Watched' : ''}`, 'Undo', () => { const x = byKey(it.key); if (!x) return; x.eps = JSON.parse(before); x.status = wasStatus; x.updatedAt = Date.now(); save(); });
}

/* ---------- Keep TMDB facts fresh (device-only cache; never synced, so it causes no Drive traffic) ---------- */
async function refreshOne(it) {
  const [d, prov] = await Promise.all([it.type === 'tv' ? api().tv(it.id) : api().movie(it.id), api().providers(it.type, it.id).catch(() => null)]);
  meta[it.key] = C.metaFromTmdb(it.type, d, prov || { flatrate: metaOf(it.key)?.providers || [] });
  return d;
}
let refreshing = false;
async function refreshMeta() {
  if (refreshing || !data.settings.apiKey || !navigator.onLine) return;
  refreshing = true;
  const now = Date.now();
  const due = data.items.filter(it => {
    const m = metaOf(it.key); if (!m) return true;
    const age = now - (m.t || 0);
    const active = it.type === 'tv' && (it.status === 'watching' || it.status === 'want');
    return age > (active ? 12 : 7 * 24) * 3600e3;
  }).sort((a, b) => (b.status === 'watching') - (a.status === 'watching'));
  let changedItems = false;
  try {
    for (let i = 0; i < due.length; i += 4) {
      await Promise.all(due.slice(i, i + 4).map(async it => {
        try {
          const d = await refreshOne(it);
          // Titles added offline (from a search result only) get their missing facts once.
          const x = byKey(it.key);
          if (x && ((x.type === 'tv' && !x.seasons?.length && d.seasons?.length) || (!x.genres.length && d.genres?.length))) {
            const full = C.itemFromTmdb(x.type, d);
            Object.assign(x, { genres: full.genres, runtime: x.runtime || full.runtime });
            if (x.type === 'tv') Object.assign(x, { seasons: full.seasons, last: full.last }); else x.release = x.release || full.release;
            changedItems = true;
          }
        } catch (e) { if (e.code === 'auth') throw e; }
      }));
      saveMeta(); render();
    }
  } catch (e) { if (e.code === 'auth') { $('#key-banner').hidden = false; $('#key-banner-text').textContent = 'TMDB didn’t accept your key. Check it in Settings.'; } }
  finally { refreshing = false; }
  if (changedItems) save();
}

/* ---------- Settings ---------- */
function keyKindText(v) {
  const k = T.detectKey(v);
  if (!v.trim()) return 'Free from <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">themoviedb.org → Settings → API</a>. Paste either value; Watchlist works out which one it is.';
  return k === 'v4' ? 'Looks like an <b>API Read Access Token</b> (v4). It’s sent as a Bearer token.' : k === 'v3' ? 'Looks like an <b>API key</b> (v3).' : 'This doesn’t look like a TMDB token (starts with “eyJ”) or API key (32 letters and digits).';
}
function keyMsg(text, cls) { $('#key-msg').innerHTML = text ? `<div class="msg ${cls}">${text}</div>` : ''; }
function openSettings() {
  $('#set-key').value = data.settings.apiKey; $('#set-key').type = 'password'; $('#key-show').textContent = 'Show'; $('#key-show').setAttribute('aria-pressed', 'false');
  $('#key-kind').innerHTML = keyKindText(data.settings.apiKey); keyMsg('');
  $('#key-clear').hidden = !data.settings.apiKey;
  $$('#set-scale button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.scale === data.settings.ratingScale)));
  openDialog($('#settings-dlg'));
  sync()?.preload?.();
}
$('#key-show').onclick = () => { const f = $('#set-key'); const show = f.type === 'password'; f.type = show ? 'text' : 'password'; $('#key-show').textContent = show ? 'Hide' : 'Show'; $('#key-show').setAttribute('aria-pressed', String(show)); };
$('#set-key').addEventListener('input', e => { $('#key-kind').innerHTML = keyKindText(e.target.value); keyMsg(''); });
function storeKey(v) {
  v = v.trim(); if (v === data.settings.apiKey) return false;
  data.settings.apiKey = v; client = null; seasonCache.clear(); $('#key-clear').hidden = !v; save();
  if (v) refreshMeta();
  return true;
}
$('#set-key').addEventListener('change', e => { const v = e.target.value.trim(); if (!v || T.detectKey(v)) { if (storeKey(v) && v) keyMsg('Saved. Use Test to check it with TMDB.', 'note'); } else keyMsg('Not saved: ' + keyKindText(v), 'warn'); });
$('#key-test').onclick = async () => {
  const v = $('#set-key').value.trim();
  if (!v) { keyMsg('Paste your key first.', 'warn'); return; }
  if (!T.detectKey(v)) { keyMsg(keyKindText(v), 'warn'); return; }
  const btn = $('#key-test'); btn.disabled = true; keyMsg('Asking TMDB…', 'note');
  try {
    await T.createClient({ key: v, base: API_BASE }).configuration();
    storeKey(v);
    keyMsg(`TMDB accepted this ${T.detectKey(v) === 'v4' ? 'read access token' : 'API key'}. It’s saved.`, 'ok');
  } catch (e) { keyMsg(e.code === 'auth' ? 'TMDB didn’t accept this key. Copy it again from <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener">themoviedb.org → Settings → API</a>.' : esc(e.message), e.code === 'offline' ? 'warn' : 'err'); }
  finally { btn.disabled = false; }
};
$('#key-clear').onclick = () => { const old = data.settings.apiKey; $('#set-key').value = ''; storeKey(''); $('#key-kind').innerHTML = keyKindText(''); keyMsg(''); toast('TMDB key removed', 'Undo', () => { storeKey(old); $('#set-key').value = old; }); };
$('#set-scale').addEventListener('click', e => {
  const b = e.target.closest('[data-scale]'); if (!b) return;
  const s = +b.dataset.scale; if (s === data.settings.ratingScale) return;
  data.settings.ratingScale = s; $$('#set-scale button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); save();
});

/* ---------- Backup ---------- */
function exportBackup() {
  const json = JSON.stringify(C.buildBackup(data), null, 1);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  a.download = `watchlist-backup-${C.ymd()}.json`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(`Backup saved: ${C.plural(data.items.length, 'title')}`);
}
let pending = null;
async function readImport(file) {
  try {
    const v = C.validateBackup(JSON.parse(await file.text()));
    if (!v.items.length) throw new Error('No titles found in this file.');
    const plan = C.planImport(data.items, v.items);
    pending = v;
    $('#imp-sum').innerHTML = `<b>${v.items.length}</b> title${v.items.length === 1 ? '' : 's'} in the file: <b>${plan.add.length}</b> new, <b>${plan.update.length}</b> changed, <b>${plan.same.length}</b> already the same.`;
    $('#imp-list').innerHTML = [...plan.add.map(b => `<li>New: ${esc(b.title)}</li>`), ...plan.update.map(u => `<li>Update: ${esc(u.to.title)}</li>`)].slice(0, 40).join('') + (plan.add.length + plan.update.length > 40 ? '<li>…</li>' : '');
    document.querySelector('input[name="imp-mode"][value="merge"]').checked = true;
    openDialog($('#import-dlg'));
  } catch (e) { toast(e instanceof SyntaxError ? 'That file isn’t valid JSON.' : e.message); }
}
$('#import-file').addEventListener('change', e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) readImport(f); });
const snapshot = () => JSON.parse(JSON.stringify(data));
function restore(s) { data = C.normalizeData(s); client = null; save(); refreshMeta(); }
$('#import-go').onclick = async () => {
  if (!pending) return;
  const mode = document.querySelector('input[name="imp-mode"]:checked').value;
  const snap = snapshot(); const p = pending; pending = null;
  let n;
  if (mode === 'replace') { data.items = p.items; if (p.settings) data.settings.ratingScale = p.settings.ratingScale; n = p.items.length; }
  else { const r = C.mergeItems(data.items, p.items); data.items = r.items; n = r.plan.add.length + r.plan.update.length; }
  await closeAll(); save(); refreshMeta();
  toast(`Imported ${C.plural(n, 'title')}`, 'Undo', () => restore(snap));
};
function confirmWipe() {
  const st = sync()?.status?.('watchlist')?.state;
  $('#confirm-title').textContent = 'Delete all titles?';
  $('#confirm-text').textContent = `This removes all ${C.plural(data.items.length, 'title')}, with ratings, notes and watched episodes, from this device${st && !['off', 'unconfigured'].includes(st) ? ' and from your synced Google Drive copy' : ''}. Your TMDB key stays. You can undo right after.`;
  $('#confirm-go').onclick = async () => { const snap = snapshot(); data.items = []; await closeAll(); save(); saveMeta(); toast('All titles deleted', 'Undo', () => restore(snap)); };
  openDialog($('#confirm-dlg'));
}

/* ---------- Theme ---------- */
const dark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
function paintTheme() { const d = dark(); const b = $('#theme-btn'); b.querySelector('use').setAttribute('href', d ? '#i-sun' : '#i-moon'); const l = d ? 'Switch to light mode' : 'Switch to dark mode'; b.setAttribute('aria-label', l); b.title = l; }
$('#theme-btn').onclick = () => { const t = dark() ? 'light' : 'dark'; document.documentElement.dataset.theme = t; try { localStorage.setItem(K.theme, t); } catch (e) {} paintTheme(); };
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', paintTheme);

/* ---------- Sync (Tuna Sync: the lists and the TMDB key follow the user's Google Drive) ---------- */
window.TunaSync?.register({
  app: 'watchlist', title: 'Watchlist', schemaVersion: 1,
  exportData: () => JSON.parse(JSON.stringify(data)),
  importData: (d) => {
    data = d ? C.normalizeData(d) : C.emptyData();
    client = null; seasonCache.clear();
    writeData(); saveMeta(); render();
    refreshMeta();
  },
  isEmpty: (d) => !d?.items?.length,
  summarize: (d) => C.summarize(d),
  clearData: () => {
    data = C.emptyData(); meta = {}; client = null;
    writeData(); saveMeta();
    if (cur) closeAll();
    render();
  },
});

/* ---------- Start ---------- */
async function start() {
  paintTheme();
  const p = new URLSearchParams(location.search);
  if (p.has('next')) ui.tab = 'next';
  if (p.has('library')) ui.tab = 'library';
  render();
  if (p.has('search')) openSearch();
  window.addEventListener('online', () => refreshMeta());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { render(); refreshMeta(); } });
  refreshMeta();
  if (navigator.storage?.persisted) {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    let ok = await navigator.storage.persisted().catch(() => false);
    if (!ok && standalone && navigator.storage.persist) ok = await navigator.storage.persist().catch(() => false);
    $('#persist-note').textContent = ok ? 'Storage is marked as persistent, so the browser won’t clear it to free space.' : 'Install the app (Add to Home Screen) so the browser keeps your data safe from automatic clean-up.';
  }
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || LOCAL)) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
start();
