// Local preview with a fake TMDB: node test/dev-server.mjs [port]
// Serves the app at /watchlist/, the hub's Tuna Sync at /sync/ (../afonsobranco.github.io/sync, or SYNC_DIR),
// and a mock TMDB at /__tmdb/3/* with placeholder art at /__tmdb/img/*.
// Open http://localhost:8162/watchlist/?mocktmdb to point the app at the mock (localhost only), then use
// the v3 key 0123456789abcdef0123456789abcdef in Settings.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { handle, artSvg } from './mock-tmdb.mjs';

const PORT = +(process.argv[2] || process.env.PORT || 8162);
const APP_DIR = new URL('..', import.meta.url).pathname;
const SYNC_DIR = process.env.SYNC_DIR || new URL('../../afonsobranco.github.io/sync', import.meta.url).pathname;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };
let offline = false;

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = decodeURIComponent(u.pathname);
  if (p === '/') { res.writeHead(302, { Location: '/watchlist/' }); return res.end(); }
  if (p === '/__offline') { offline = u.searchParams.get('on') === '1'; res.writeHead(200); return res.end(String(offline)); }
  if (p.startsWith('/__tmdb/')) {
    if (offline) { req.socket.destroy(); return; }
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, accept' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (p.startsWith('/__tmdb/img/')) { res.writeHead(200, { ...cors, 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=86400' }); return res.end(artSvg(p)); }
    await new Promise(r => setTimeout(r, 120)); // a little latency, like the real thing
    const r = handle(req.url, req.headers);
    res.writeHead(r.status, { ...cors, 'Content-Type': 'application/json' }); return res.end(JSON.stringify(r.body));
  }
  const rel = (p.endsWith('/') ? p + 'index.html' : p);
  let file, dir;
  if (rel.startsWith('/watchlist/')) { dir = APP_DIR; file = join(dir, normalize(rel.slice('/watchlist/'.length))); }
  else if (rel.startsWith('/sync/')) { dir = SYNC_DIR; file = join(dir, normalize(rel.slice('/sync/'.length))); }
  if (!file || !file.startsWith(dir)) { res.writeHead(404); return res.end('not found'); }
  try { const d = await readFile(file); res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d); }
  catch { res.writeHead(404); res.end('not found'); }
}).listen(PORT, () => console.log(`Watchlist dev server: http://localhost:${PORT}/watchlist/?mocktmdb`));
