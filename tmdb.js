/* TMDB client. No DOM; fetch is injected so the Node tests can mock it.
   Credentials: the v4 "API Read Access Token" (a JWT, sent as Authorization: Bearer) or a v3 api_key
   (32 hex characters, sent as ?api_key=). Content is asked for in pt-PT and topped up from en-US
   when a title or overview comes back empty. */

export const API = 'https://api.themoviedb.org/3';
export const IMG = 'https://image.tmdb.org/t/p';
export const LANG = 'pt-PT';
export const FALLBACK_LANG = 'en-US';
export const REGION = 'PT';

/** 'v4' (read access token), 'v3' (api_key) or null when it looks like neither. */
export function detectKey(raw) {
  const k = String(raw || '').trim();
  if (!k) return null;
  if (/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(k) && k.length > 60) return 'v4';
  if (/^[0-9a-f]{32}$/i.test(k)) return 'v3';
  return null;
}

export class TmdbError extends Error {
  constructor(code, message, status = 0) { super(message); this.code = code; this.status = status; }
}

export function createClient({ key, fetch: custom, base = API, lang = LANG, fallback = FALLBACK_LANG } = {}) {
  const f = custom || ((...a) => globalThis.fetch(...a)); // looked up per call, so a page-level fetch wrapper applies
  const kind = detectKey(key);
  const k = String(key || '').trim();

  async function get(path, params = {}, { signal, language = lang } = {}) {
    if (!kind) throw new TmdbError('nokey', k ? 'That doesn’t look like a TMDB key or token.' : 'Add your TMDB key in Settings first.');
    const u = new URL(base.replace(/\/$/, '') + path, 'http://local.invalid');
    const q = { ...params }; if (language) q.language = language;
    if (kind === 'v3') q.api_key = k;
    for (const [n, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(n, v);
    const url = u.origin === 'http://local.invalid' ? u.pathname + u.search : u.href;
    const headers = { accept: 'application/json' };
    if (kind === 'v4') headers.authorization = 'Bearer ' + k;
    let res;
    for (let attempt = 0; ; attempt++) {
      try { res = await f(url, { headers, signal }); }
      catch (e) { if (e?.name === 'AbortError') throw e; throw new TmdbError('offline', 'Couldn’t reach TMDB. Check your connection.'); }
      if (res.status === 429 && attempt < 2) { const wait = Math.min(4000, (+res.headers?.get?.('retry-after') || 1) * 1000); await new Promise(r => setTimeout(r, wait)); continue; }
      break;
    }
    if (res.status === 401) throw new TmdbError('auth', 'TMDB didn’t accept this key. Check it in Settings.', 401);
    if (res.status === 404) throw new TmdbError('notfound', 'TMDB has no such title.', 404);
    if (!res.ok) throw new TmdbError('http', `TMDB answered ${res.status}. Try again in a moment.`, res.status);
    try { return await res.json(); } catch (e) { throw new TmdbError('http', 'TMDB sent an unreadable answer.'); }
  }

  /** pt-PT first; fields still empty are filled from en-US (one extra request, only when needed). */
  async function localized(path, params, fields, opts) {
    const d = await get(path, params, opts);
    if (!fallback || !fields.some(f => !d?.[f])) return d;
    try {
      const en = await get(path, params, { ...opts, language: fallback });
      for (const f of fields) if (!d[f] && en?.[f]) d[f] = en[f];
    } catch (e) { if (e?.name === 'AbortError') throw e; }
    return d;
  }

  return {
    kind,
    get,
    configuration: (opts) => get('/configuration', {}, { ...opts, language: '' }),
    async search(query, { page = 1, signal } = {}) {
      const d = await get('/search/multi', { query, page, include_adult: 'false' }, { signal });
      const results = (d?.results || []).filter(r => r.media_type === 'movie' || r.media_type === 'tv').map(normResult);
      // Titles TMDB has no pt-PT name for come back empty in some cases: show the original instead.
      return { results, page: d?.page || 1, totalPages: d?.total_pages || 1, totalResults: d?.total_results || 0 };
    },
    movie: (id, opts) => localized(`/movie/${+id}`, {}, ['title', 'overview'], opts),
    tv: (id, opts) => localized(`/tv/${+id}`, {}, ['name', 'overview'], opts),
    async season(id, n, opts) {
      const d = await get(`/tv/${+id}/season/${+n}`, {}, opts);
      const eps = d?.episodes || [];
      if (fallback && eps.some(e => !e.name || !e.overview)) {
        try {
          const en = await get(`/tv/${+id}/season/${+n}`, {}, { ...opts, language: fallback });
          const by = new Map((en?.episodes || []).map(e => [e.episode_number, e]));
          for (const e of eps) { const x = by.get(e.episode_number); if (!x) continue; if (!e.name) e.name = x.name; if (!e.overview) e.overview = x.overview; }
        } catch (e) { if (e?.name === 'AbortError') throw e; }
      }
      return d;
    },
    async providers(type, id, opts) {
      const d = await get(`/${type === 'tv' ? 'tv' : 'movie'}/${+id}/watch/providers`, {}, { ...opts, language: '' });
      return parseProviders(d, REGION);
    },
  };
}

export function normResult(r) {
  const tv = r.media_type === 'tv';
  const date = (tv ? r.first_air_date : r.release_date) || '';
  return {
    type: tv ? 'tv' : 'movie', id: r.id,
    title: (tv ? r.name : r.title) || (tv ? r.original_name : r.original_title) || 'Untitled',
    original: (tv ? r.original_name : r.original_title) || '',
    year: /^\d{4}/.test(date) ? +date.slice(0, 4) : null, date,
    poster: r.poster_path || '', overview: r.overview || '', vote: Math.round((+r.vote_average || 0) * 10) / 10, votes: r.vote_count || 0,
  };
}

/** Where to watch in one country. Each list is sorted by TMDB's display priority; "free" folds in "ads". */
export function parseProviders(d, region = REGION) {
  const r = d?.results?.[region];
  const map = a => (Array.isArray(a) ? a : []).slice().sort((x, y) => (x.display_priority ?? 999) - (y.display_priority ?? 999))
    .map(p => ({ id: p.provider_id, name: p.provider_name || '', logo: p.logo_path || '' }));
  const uniq = a => a.filter((p, i) => a.findIndex(q => q.id === p.id) === i);
  return { link: r?.link || '', flatrate: map(r?.flatrate), free: uniq([...map(r?.free), ...map(r?.ads)]), rent: map(r?.rent), buy: map(r?.buy) };
}

export const img = (path, size = 'w185', base = IMG) => (path ? `${base}/${size}${path}` : '');
