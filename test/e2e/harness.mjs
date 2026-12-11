// Headless-Chrome harness for IndexedDB/photo apps. Serves the app + the hub's /sync/ from localhost.
// Google calls are sent by an in-page fetch wrapper to /__google/ on this server, where a fake Drive
// (appDataFolder) keeps raw bytes, so photo uploads can be byte-compared and measured.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, symlink, rm, writeFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { createHash } from 'node:crypto';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SYNC_DIR = process.env.SYNC_DIR || new URL('../../../afonsobranco.github.io/sync', import.meta.url).pathname;
const SCRATCH = process.env.E2E_TMP || (await import('node:os')).tmpdir();
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const sha = (buf) => createHash('sha256').update(buf).digest('hex');

export function fakeDrive() {
  const files = new Map(); let seq = 0;
  const drive = { files, calls: [], uploads: [], token: 'tok-1', account: { permissionId: 'u1', emailAddress: 'ana@example.com', displayName: 'Ana' } };
  const json = (status, body) => ({ status, body: Buffer.from(JSON.stringify(body)), type: 'application/json' });
  function multipart(buf, ct) {
    const boundary = Buffer.from('--' + ct.split('boundary=')[1]);
    const parts = []; let i = buf.indexOf(boundary);
    while (i >= 0) { const j = buf.indexOf(boundary, i + boundary.length); if (j < 0) break; parts.push(buf.subarray(i + boundary.length + 2, j - 2)); i = j; }
    const split = (p) => { const k = p.indexOf('\r\n\r\n'); return { head: p.subarray(0, k).toString(), body: p.subarray(k + 4) }; };
    const [a, b] = parts.map(split);
    return { meta: JSON.parse(a.body.toString()), content: b.body, type: /Content-Type: (.*)/.exec(b.head)?.[1]?.trim() || 'application/json' };
  }
  drive.handle = (method, url, headers, body) => {
    const u = new URL(url);
    drive.calls.push(`${method} ${u.pathname}`);
    if ((headers.authorization || '').replace('Bearer ', '') !== drive.token) return json(401, { error: { message: 'Invalid Credentials' } });
    if (u.pathname === '/drive/v3/about') return json(200, { user: drive.account });
    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      const app = /value='([^']+)'/.exec(u.searchParams.get('q'))[1];
      return json(200, { files: [...files.values()].filter((f) => f.appProperties.tunaApp === app).map(({ content, ...m }) => ({ ...m, size: String(content.length) })) });
    }
    const m = u.pathname.match(/^\/(upload\/)?drive\/v3\/files(?:\/([^/]+))?$/);
    if (m && m[1] && (method === 'POST' || method === 'PATCH')) {
      const { meta, content, type } = multipart(body, headers['content-type']);
      drive.uploads.push({ kind: meta.appProperties?.kind, bytes: body.length, contentBytes: content.length });
      if (method === 'POST') {
        const id = 'f' + ++seq;
        files.set(id, { id, name: meta.name, appProperties: meta.appProperties, version: '1', modifiedTime: new Date().toISOString(), mimeType: type, content });
        return json(200, { id, name: meta.name, version: '1', appProperties: meta.appProperties });
      }
      const f = files.get(m[2]); if (!f) return json(404, { error: { message: 'File not found' } });
      Object.assign(f, { appProperties: meta.appProperties, content, version: String(+f.version + 1) });
      return json(200, { id: f.id, version: f.version, appProperties: f.appProperties });
    }
    if (m && method === 'GET' && u.searchParams.get('alt') === 'media') {
      const f = files.get(m[2]); if (!f) return json(404, { error: { message: 'File not found' } });
      return { status: 200, body: f.content, type: f.mimeType };
    }
    if (m && method === 'DELETE') { files.delete(m[2]); return { status: 204, body: Buffer.alloc(0), type: 'text/plain' }; }
    return json(400, { error: { message: 'unexpected ' + method + ' ' + url } });
  };
  drive.main = (app) => { const f = [...files.values()].find((x) => x.appProperties.tunaApp === app && x.appProperties.kind === 'data'); return f ? JSON.parse(f.content.toString()) : null; };
  drive.blobs = (app) => [...files.values()].filter((x) => x.appProperties.tunaApp === app && x.appProperties.kind === 'blob');
  return drive;
}

class CDP {
  constructor(ws) { this.ws = ws; this.id = 0; this.pending = new Map(); this.handlers = []; ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && this.pending.has(m.id)) { const { res, rej } = this.pending.get(m.id); this.pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); } else this.handlers.forEach((h) => h(m)); }; }
  send(method, params = {}, sessionId) { const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params, sessionId })); return new Promise((res, rej) => this.pending.set(id, { res, rej })); }
  on(h) { this.handlers.push(h); }
}

export async function startEnv({ appName, appDir, port, cdpPort, drive, idb, dataKeys = [] }) {
  const root = await mkdtemp(join(SCRATCH, 'e2e-root-'));
  await symlink(appDir, join(root, appName));
  await symlink(SYNC_DIR, join(root, 'sync'));
  let blockSync = false, offlineMode = false;
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/__google') {
      const chunks = []; for await (const c of req) chunks.push(c);
      if (offlineMode) { req.socket.destroy(); return; }
      const r = drive.handle(req.headers['x-method'] || req.method, u.searchParams.get('u'), req.headers, Buffer.concat(chunks));
      res.writeHead(r.status, { 'Content-Type': r.type }); return res.end(r.body);
    }
    let p = decodeURIComponent(u.pathname);
    if (blockSync && p.startsWith('/sync/')) { res.writeHead(404); return res.end('blocked'); }
    if (p.endsWith('/')) p += 'index.html';
    try { const d = await readFile(join(root, p)); res.writeHead(200, { 'Content-Type': types[extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d); }
    catch { res.writeHead(404); res.end('nf'); }
  }).listen(port);
  const profile = await mkdtemp(join(SCRATCH, 'e2e-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  let ver; for (let i = 0; i < 60; i++) { try { ver = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json(); break; } catch { await sleep(250); } }
  const cdp = new CDP(new WebSocket(ver.webSocketDebuggerUrl));
  await new Promise((r) => (cdp.ws.onopen = r));
  const base = `http://localhost:${port}`;

  const connectJS = `localStorage.setItem('tuna-sync-tokens', JSON.stringify({ u1: { access_token: ${JSON.stringify(drive.token)}, expires_at: Date.now() + 3600e3, scope: 'https://www.googleapis.com/auth/drive.appdata' } }));
      localStorage.setItem('tuna-sync-app-${appName}', JSON.stringify({ connected: true, account: { id: 'u1', email: 'ana@example.com' } }));`;

  async function newDevice({ connected = false, name = 'dev' } = {}) {
    const { browserContextId } = await cdp.send('Target.createBrowserContext');
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const S = (m, p) => cdp.send(m, p, sessionId);
    const errors = [];
    cdp.on((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    });
    await S('Page.enable'); await S('Runtime.enable'); await S('Network.enable');
    await S('Network.setBypassServiceWorker', { bypass: true });
    await S('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    const init = `(() => { try {
      if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); ${connected ? connectJS : ''} }
      const of = window.fetch;
      window.fetch = function (input, init = {}) {
        const url = typeof input === 'string' ? input : input.url;
        if (/googleapis\\.com/.test(url)) {
          const h = new Headers(init.headers || {}); h.set('x-method', init.method || 'GET');
          return of.call(window, '/__google?u=' + encodeURIComponent(url), { method: 'POST', headers: h, body: init.body || '' });
        }
        return of.apply(window, arguments);
      };
      window.__writes = 0; const DK = ${JSON.stringify(dataKeys)};
      const si = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === localStorage && DK.includes(k)) window.__writes++; return si.call(this, k, v); };
      const ri = Storage.prototype.removeItem; Storage.prototype.removeItem = function (k) { if (this === localStorage && DK.includes(k)) window.__writes++; return ri.call(this, k); };
      for (const fn of ['put', 'add', 'delete', 'clear']) { const o = IDBObjectStore.prototype[fn]; IDBObjectStore.prototype[fn] = function () { if (this.transaction.db.name === ${JSON.stringify(idb)}) window.__writes++; return o.apply(this, arguments); }; }
      window.__changed = 0;
      const iv = setInterval(() => { const T = window.TunaSync; if (T && T.changed && !T.changed.__spy) {
        const o = T.changed; T.changed = function () { window.__changed++; return o.apply(this, arguments); }; T.changed.__spy = 1;
        const r = T.register; T.register = function (opts) { window.__tsOpts = opts; return r.apply(this, arguments); };
        clearInterval(iv); } }, 1);
      window.__snap = async () => {
        const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
        const walk = async (v) => { if (v instanceof Blob) return 'blob:' + v.type + ':' + v.size + ':' + hex(await crypto.subtle.digest('SHA-256', await v.arrayBuffer()));
          if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await walk(x)); return o; }
          if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) if (v[k] !== undefined) o[k] = await walk(v[k]); return o; } return v; };
        return walk(await window.__tsOpts.exportData());
      };
    } catch (e) { console.warn('init', e); } })()`;
    await S('Page.addScriptToEvaluateOnNewDocument', { source: init });
    const dev = {
      name, errors, S,
      async goto(path = `/${appName}/`) { await S('Page.navigate', { url: base + path }); await sleep(1200); },
      async reload() { await S('Page.reload'); await sleep(1200); },
      async eval(expr) { const r = await S('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; },
      async connect() { await dev.eval(connectJS); await dev.reload(); },
      async status() { return dev.eval('TunaSync.status()'); },
      async snap() { return dev.eval('__snap()'); },
      async waitState(states, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { const s = await dev.status().catch(() => null); if (s && states.includes(s.state)) return s; await sleep(100); } throw new Error('timeout waiting for ' + states + ' got ' + JSON.stringify(await dev.status().catch(() => null))); },
      async clickConflict(v) { await dev.eval(`(async () => { for (let i = 0; i < 80 && !document.querySelector('.ts-opt[data-v="${v}"]'); i++) await new Promise(r => setTimeout(r, 100)); document.querySelector('.ts-opt[data-v="${v}"]').click(); })()`); },
      async shot(file, w, h, scheme) { if (w) await S('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: w < 500 }); await S('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme || 'light' }] }); await sleep(400); const r = await S('Page.captureScreenshot', { format: 'png' }); await writeFile(file, Buffer.from(r.data, 'base64')); },
      async close() { await cdp.send('Target.closeTarget', { targetId }).catch(() => {}); await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {}); },
    };
    return dev;
  }
  return {
    base, newDevice, setBlockSync: (v) => { blockSync = v; }, setOffline: (v) => { offlineMode = v; },
    async stop() { try { await cdp.send('Browser.close'); } catch {} try { chrome.kill('SIGKILL'); } catch {} server.close(); server.closeAllConnections?.(); await rm(root, { recursive: true, force: true }).catch(() => {}); await rm(profile, { recursive: true, force: true }).catch(() => {}); },
  };
}
