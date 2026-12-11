# Watchlist

Films and series in one list: search TMDB, see where to watch in Portugal, keep Want to watch / Watching / Watched (and Dropped for series), tick off episodes and see what's up next.

Live: https://afonsobranco.github.io/watchlist/ · part of [Tuna's Utility Tools](https://afonsobranco.github.io/).

## Features

- **Search:** one TMDB multi-search for films and series, with poster, year, type and score. Tap **+** to add straight to Want to watch, or open the title.
- **Title detail:** overview, runtime or seasons and episodes, genres, TMDB score, your list, rating (1–5 stars or 1–10, set in Settings) and a note.
- **Where to watch in Portugal:** TMDB's `/watch/providers` for region `PT`: Stream, Free, Rent and Buy, with logos. Data by JustWatch.
- **Episodes:** tick single episodes, mark a whole season, "also mark the earlier ones?" after ticking ahead, progress bars per season and per show, next episode per show. Only aired episodes count.
- **Up next:** the next unwatched episode of every show you're watching (one tap to mark it), what's airing soon for the shows you follow, film releases on your Want list, and shows you're caught up on.
- **Library:** filter by list, type and streaming service, sort by date added, title, year or your rating, and search inside it.
- **Backup:** export/import JSON (merge or replace, with undo). Backup files leave out the TMDB key.
- **Sync:** [Tuna Sync](https://afonsobranco.github.io/sync/v1/tuna-sync.js) keeps the lists and the TMDB key in your Google Drive (app data folder).
- **Offline:** lists live in `localStorage`; the service worker caches the app, TMDB answers (network first) and posters (cache first), so titles you've opened still open offline.

## TMDB key

Every user brings their own key: themoviedb.org → Settings → API. Paste either the **API Read Access Token** (v4, sent as `Authorization: Bearer`) or the **API key** (v3, sent as `?api_key=`); the app tells them apart by shape. **Test** calls `/configuration`. Content is requested in `pt-PT`; empty titles, overviews and episode overviews are filled from `en-US`.

No key is in this repository. The test values in `test/mock-tmdb.mjs` are made up and only work against the mock.

## Data

- `localStorage`: `watchlist-data` (titles + settings, synced), `watchlist-meta` (fresh TMDB facts per title: air dates, providers; device only, so opening the app causes no Drive traffic), `watchlist-ui`, `watchlist-theme`.
- Caches: `watchlist-v1` (shell + `/sync/v1/`), `watchlist-tmdb` (≤400 API answers), `watchlist-img` (≤600 images).

## Development

```bash
npm test         # core logic + TMDB client with a mocked fetch (Node)
npm run dev      # http://localhost:8162/watchlist/?mocktmdb : the app against a fake TMDB
```

`?mocktmdb` (honoured on localhost only) points the app at `test/dev-server.mjs`, which serves a fake TMDB at `/__tmdb/`, placeholder posters, and the hub's `/sync/` from `../afonsobranco.github.io/sync`. In Settings use the v3 key `0123456789abcdef0123456789abcdef` (or the v4 token in `test/mock-tmdb.mjs`). `GET /__offline?on=1` makes the fake TMDB unreachable, to try the offline cache.

```bash
cd test/e2e && node run.mjs ./cfg-watchlist.mjs   # sync data safety in headless Chrome against a fake Google Drive (Node 22)
cd test/e2e && node ui.mjs ./cfg-watchlist.mjs    # header layout sweep 320–1280 px
```

The e2e scripts expect Chrome at the default macOS path and the hub repo next to this one (`../afonsobranco.github.io/sync`, or set `SYNC_DIR`).

## Credits

This product uses the TMDB API but is not endorsed or certified by TMDB. Film and series data and images: [The Movie Database (TMDB)](https://www.themoviedb.org/). Where-to-watch data: [JustWatch](https://www.justwatch.com/).
