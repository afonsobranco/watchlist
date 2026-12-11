/* A small fake TMDB, shared by the Node tests, the dev server (test/dev-server.mjs) and the sync e2e.
   It answers the endpoints Watchlist uses with made-up titles; air dates are relative to "today" so
   "Up next" always has something coming. Any query it doesn't know returns one film named after the query.
   Credentials: the v3 key MOCK_V3 or the v4 token MOCK_V4 are accepted; anything else gets a 401. */

export const MOCK_V3 = '0123456789abcdef0123456789abcdef';
export const MOCK_V4 = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJtb2NrLXRtZGItdG9rZW4tZm9yLXRlc3RzIiwic2NvcGVzIjpbImFwaV9yZWFkIl19.bW9jay1zaWduYXR1cmUtbm90LXJlYWw';

const pad = n => String(n).padStart(2, '0');
const day = (offset, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const P = { netflix: { provider_id: 8, provider_name: 'Netflix', logo_path: '/l-netflix.svg', display_priority: 3 }, prime: { provider_id: 119, provider_name: 'Amazon Prime Video', logo_path: '/l-prime.svg', display_priority: 5 },
  max: { provider_id: 1899, provider_name: 'Max', logo_path: '/l-max.svg', display_priority: 4 }, disney: { provider_id: 337, provider_name: 'Disney Plus', logo_path: '/l-disney.svg', display_priority: 6 },
  apple: { provider_id: 2, provider_name: 'Apple TV', logo_path: '/l-apple.svg', display_priority: 1 }, google: { provider_id: 3, provider_name: 'Google Play Movies', logo_path: '/l-google.svg', display_priority: 2 },
  rtp: { provider_id: 2000, provider_name: 'RTP Play', logo_path: '/l-rtp.svg', display_priority: 9 } };

export function fixtures(now = new Date()) {
  const movies = {
    7001: { id: 7001, title: 'Duna Vermelha', original_title: 'Red Dune', release_date: '2024-02-28', runtime: 166, vote_average: 8.2, vote_count: 6100, poster_path: '/p-7001.svg',
      genres: [{ id: 878, name: 'Ficção científica' }, { id: 12, name: 'Aventura' }], overview: 'Um jovem duque atravessa o deserto vermelho para vingar a família.',
      en: { title: 'Red Dune', overview: 'A young duke crosses the red desert to avenge his family.' },
      providers: { link: 'https://www.themoviedb.org/movie/7001/watch?locale=PT', flatrate: [P.max], rent: [P.apple, P.google], buy: [P.apple] } },
    7002: { id: 7002, title: '', original_title: 'The Quiet Field', release_date: '2019-05-10', runtime: 98, vote_average: 7.1, vote_count: 900, poster_path: '/p-7002.svg', genres: [{ id: 18, name: 'Drama' }], overview: '',
      en: { title: 'The Quiet Field', overview: 'A farmer and her daughter keep a secret through one long summer.' },
      providers: { link: 'https://www.themoviedb.org/movie/7002/watch?locale=PT', rent: [P.apple], buy: [P.google] } },
    7003: { id: 7003, title: 'Estreia em Breve', original_title: 'Coming Soon', release_date: day(20, now), runtime: 0, vote_average: 0, vote_count: 0, poster_path: '/p-7003.svg', genres: [{ id: 35, name: 'Comédia' }], overview: 'Uma comédia que ainda não estreou.',
      en: { title: 'Coming Soon', overview: 'A comedy that has not opened yet.' }, providers: {} },
  };
  const tv = {
    9001: { id: 9001, name: 'Luzes do Norte', original_name: 'Northern Lights', first_air_date: '2022-01-14', vote_average: 8.6, vote_count: 2300, poster_path: '/p-9001.svg', status: 'Returning Series',
      genres: [{ id: 18, name: 'Drama' }, { id: 9648, name: 'Mistério' }], episode_run_time: [52], overview: '',
      en: { name: 'Northern Lights', overview: 'In an Arctic town where the sun never sets, a detective follows a trail of vanishings.' },
      seasons: [{ season_number: 0, episode_count: 2, air_date: '2021-12-01', name: 'Especiais' }, { season_number: 1, episode_count: 8, air_date: '2022-01-14', name: 'Temporada 1' },
        { season_number: 2, episode_count: 8, air_date: '2023-03-03', name: 'Temporada 2' }, { season_number: 3, episode_count: 10, air_date: day(-28, now), name: 'Temporada 3' }],
      last: { season_number: 3, episode_number: 4, air_date: day(-4, now) }, next: { season_number: 3, episode_number: 5, air_date: day(3, now), name: 'O Degelo' },
      providers: { link: 'https://www.themoviedb.org/tv/9001/watch?locale=PT', flatrate: [P.netflix], buy: [P.apple] } },
    9002: { id: 9002, name: 'Cidade do Porto', original_name: 'Harbour Town', first_air_date: '2018-09-01', vote_average: 7.4, vote_count: 410, poster_path: '/p-9002.svg', status: 'Ended',
      genres: [{ id: 35, name: 'Comédia' }], episode_run_time: [28], overview: 'Uma família gere um café junto ao porto.', en: { name: 'Harbour Town', overview: 'A family runs a café by the harbour.' },
      seasons: [{ season_number: 1, episode_count: 6, air_date: '2018-09-01', name: 'Temporada 1' }], last: { season_number: 1, episode_number: 6, air_date: '2018-10-06' }, next: null,
      providers: { link: 'https://www.themoviedb.org/tv/9002/watch?locale=PT', flatrate: [P.prime, P.rtp], free: [P.rtp] } },
    9003: { id: 9003, name: 'Órbita', original_name: 'Orbit', first_air_date: day(10, now), vote_average: 0, vote_count: 0, poster_path: '/p-9003.svg', status: 'In Production',
      genres: [{ id: 10765, name: 'Sci-Fi & Fantasy' }], episode_run_time: [], overview: 'Uma tripulação parte para Marte.', en: { name: 'Orbit', overview: 'A crew sets off for Mars.' },
      seasons: [{ season_number: 1, episode_count: 6, air_date: day(10, now), name: 'Temporada 1' }], last: null, next: { season_number: 1, episode_number: 1, air_date: day(10, now), name: 'Lançamento' },
      providers: { flatrate: [P.disney] } },
  };
  return { movies, tv };
}

const hash = s => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const generated = new Map();

function movieJson(m, lang) {
  const { en, providers, ...rest } = m;
  return lang === 'en-US' ? { ...rest, ...en } : rest;
}
function tvJson(t, lang) {
  const { en, providers, last, next, ...rest } = t;
  const base = { ...rest, last_episode_to_air: last, next_episode_to_air: next, number_of_seasons: t.seasons.filter(s => s.season_number > 0).length, number_of_episodes: t.seasons.filter(s => s.season_number > 0).reduce((a, s) => a + s.episode_count, 0) };
  return lang === 'en-US' ? { ...base, ...en } : base;
}
function seasonJson(t, n, lang, now) {
  const s = t.seasons.find(x => x.season_number === n); if (!s) return null;
  const episodes = [];
  for (let e = 1; e <= s.episode_count; e++) {
    let air = s.air_date ? day(7 * (e - 1), new Date(s.air_date + 'T12:00:00')) : null;
    if (t.last && n === t.last.season_number && e === t.last.episode_number) air = t.last.air_date;
    if (t.next && n === t.next.season_number && e === t.next.episode_number) air = t.next.air_date;
    if (t.next && n === t.next.season_number && e > t.next.episode_number) air = day(3 + 7 * (e - t.next.episode_number), now);
    const pt = lang !== 'en-US';
    // pt-PT has names but no overviews for the first season (exercises the en-US fallback).
    episodes.push({ episode_number: e, season_number: n, name: pt ? `Episódio ${e}` : `Episode ${e}`, overview: pt && n === 1 ? '' : (pt ? `Resumo do episódio ${e}.` : `Summary of episode ${e}.`), air_date: air, runtime: t.episode_run_time[0] || null, still_path: null });
  }
  return { id: t.id * 100 + n, season_number: n, name: s.name, air_date: s.air_date, episodes };
}
const providersJson = (id, p) => ({ id, results: p && Object.keys(p).length ? { PT: p, US: { link: 'x', flatrate: [P.apple] } } : { US: { flatrate: [P.apple] } } });

/** Answer one request. Returns { status, body } with body a plain object. */
export function handle(url, headers = {}, now = new Date()) {
  const u = new URL(url, 'http://mock.invalid');
  const auth = (headers.authorization || headers.Authorization || '').replace(/^Bearer\s+/i, '');
  const key = u.searchParams.get('api_key');
  if (!(auth === MOCK_V4 || key === MOCK_V3)) return { status: 401, body: { success: false, status_code: 7, status_message: 'Invalid API key: You must be granted a valid key.' } };
  const lang = u.searchParams.get('language') || 'en-US';
  const path = u.pathname.replace(/^.*?\/3(?=\/)/, '');
  const F = fixtures(now);
  let m;
  if (path === '/configuration') return { status: 200, body: { images: { secure_base_url: 'https://image.tmdb.org/t/p/', poster_sizes: ['w92', 'w185', 'w342', 'w500', 'original'] }, change_keys: [] } };
  if (path === '/search/multi') {
    const q = (u.searchParams.get('query') || '').trim().toLowerCase();
    const pool = [...Object.values(F.movies).map(x => ({ media_type: 'movie', ...movieJson(x, lang) })), ...Object.values(F.tv).map(x => ({ media_type: 'tv', ...tvJson(x, lang) }))];
    let results = pool.filter(r => [r.title, r.name, r.original_title, r.original_name].some(s => s && s.toLowerCase().includes(q)));
    if (q === 'all' || q === '*') results = pool;
    if (!results.length && q) {
      const id = 800000 + (hash(q) % 100000); const title = u.searchParams.get('query').trim();
      generated.set(id, title);
      results = [{ media_type: 'movie', id, title, original_title: title, release_date: '2020-01-01', poster_path: null, vote_average: 6, vote_count: 10, overview: `Generated film for “${title}”.` }];
    }
    results.splice(1, 0, { media_type: 'person', id: 1, name: 'Somebody Famous', known_for: [] });
    return { status: 200, body: { page: 1, results, total_pages: 1, total_results: results.length } };
  }
  if ((m = path.match(/^\/movie\/(\d+)\/watch\/providers$/))) { const x = F.movies[m[1]]; return { status: 200, body: providersJson(+m[1], x?.providers) }; }
  if ((m = path.match(/^\/tv\/(\d+)\/watch\/providers$/))) { const x = F.tv[m[1]]; return { status: 200, body: providersJson(+m[1], x?.providers) }; }
  if ((m = path.match(/^\/movie\/(\d+)$/))) {
    const x = F.movies[m[1]];
    if (x) return { status: 200, body: movieJson(x, lang) };
    const id = +m[1]; const title = generated.get(id) || `Film ${id}`;
    return { status: 200, body: { id, title, original_title: title, release_date: '2020-01-01', runtime: 100, vote_average: 6, vote_count: 10, poster_path: null, genres: [{ id: 18, name: 'Drama' }], overview: `Generated film for “${title}”.` } };
  }
  if ((m = path.match(/^\/tv\/(\d+)\/season\/(\d+)$/))) { const x = F.tv[m[1]]; const s = x && seasonJson(x, +m[2], lang, now); return s ? { status: 200, body: s } : { status: 404, body: { status_code: 34, status_message: 'The resource you requested could not be found.' } }; }
  if ((m = path.match(/^\/tv\/(\d+)$/))) { const x = F.tv[m[1]]; return x ? { status: 200, body: tvJson(x, lang) } : { status: 404, body: { status_code: 34 } }; }
  return { status: 404, body: { status_code: 34, status_message: 'The resource you requested could not be found.' } };
}

/** A fetch-shaped function over handle(), for tests and the in-page mock. Records every call. */
export function mockFetch({ now, log = [] } = {}) {
  const f = async (url, init = {}) => {
    const headers = {}; const h = init.headers || {};
    if (typeof h.forEach === 'function') h.forEach((v, k) => { headers[k.toLowerCase()] = v; }); else for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = v;
    log.push({ url: String(url), headers });
    const r = handle(String(url), headers, now || new Date());
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  };
  f.log = log;
  return f;
}

/** Make a page's TMDB API calls answer from this mock (used by the sync e2e). */
export function install(win = globalThis) {
  if (win.__tmdbMock) return;
  const real = win.fetch.bind(win); const mf = mockFetch();
  win.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url; return /api\.themoviedb\.org\/3\/|\/__tmdb\/3\//.test(url) ? mf(url, init) : real(input, init); };
  win.__tmdbMock = true;
}

/** Placeholder artwork for the dev server: posters (/p-*.svg) and provider logos (/l-*.svg). */
export function artSvg(path) {
  const name = decodeURIComponent(path.split('/').pop() || '').replace(/\.svg$/, '');
  const h = hash(name) % 360;
  if (name.startsWith('l-')) {
    const label = name.slice(2).slice(0, 2).toUpperCase();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 92 92"><rect width="92" height="92" rx="18" fill="hsl(${h} 60% 42%)"/><text x="46" y="58" font-family="Arial" font-size="34" font-weight="700" text-anchor="middle" fill="#fff">${label}</text></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h} 55% 55%)"/><stop offset="1" stop-color="hsl(${(h + 40) % 360} 50% 25%)"/></linearGradient></defs><rect width="200" height="300" fill="url(#g)"/><circle cx="150" cy="70" r="34" fill="rgba(255,255,255,.25)"/><text x="100" y="260" font-family="Arial" font-size="22" font-weight="700" text-anchor="middle" fill="#fff">${name.replace(/^p-/, '#')}</text></svg>`;
}
