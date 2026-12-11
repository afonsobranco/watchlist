// Width sweep: chip next to "All tools", one header row, no horizontal overflow. node ui.mjs <config.mjs>
import { startEnv, fakeDrive } from './harness.mjs';
const cfg = (await import(process.argv[2])).default;
const env = await startEnv({ appName: cfg.app, appDir: new URL('../..', import.meta.url).pathname.replace(/\/$/, ''), port: cfg.port + 5, cdpPort: cfg.port + 1505, drive: fakeDrive(), idb: cfg.idb, dataKeys: [] });
const bad = [];
try {
  for (const connected of [false, true]) {
    const A = await env.newDevice({ connected }); await A.goto();
    for (const w of [320, 360, 375, 399, 400, 414, 430, 431, 480, 520, 560, 700, 768, 859, 860, 899, 900, 999, 1000, 1100, 1280]) {
      await A.S('Emulation.setDeviceMetricsOverride', { width: w, height: 800, deviceScaleFactor: 1, mobile: w < 500 });
      await new Promise((r) => setTimeout(r, 250));
      const r = await A.eval(`(() => { const c = document.querySelector('.ts-chip'), hub = document.querySelector('.hub-link'); const cr = c.getBoundingClientRect(), hr = hub.getBoundingClientRect();
        const hdr = hub.parentElement; const kids = [...hdr.children].filter(k => k.getClientRects().length).map(k => k.getBoundingClientRect());
        const h1 = document.querySelector('.brand h1'); const hb = h1.getBoundingClientRect();
        const lefts = [...hdr.children].filter(k => !k.classList.contains('brand')).map(k => k.matches('[data-tuna-sync]') ? cr : k.getBoundingClientRect()).filter(r => r.width).map(r => r.left);
        const firstLeft = Math.min(...lefts); const ell = h1.scrollWidth > h1.clientWidth + 1 && getComputedStyle(h1).textOverflow !== 'ellipsis';
        return { titleClip: ell || hb.right > firstLeft - 2 || (innerWidth >= 375 && h1.scrollWidth > h1.clientWidth + 1), h1w: Math.round(h1.scrollWidth), h1shown: Math.round(h1.clientWidth), label: getComputedStyle(c.querySelector('.ts-lbl') || c).display, sameRow: Math.abs(cr.top - hr.top) < 4, rows: new Set(kids.map(k => Math.round(k.top / 20))).size, overflow: document.documentElement.scrollWidth - innerWidth, chipRight: cr.right, vw: innerWidth }; })()`);
      const ok = r.sameRow && r.overflow <= 0 && r.chipRight <= r.vw && !r.titleClip;
      if (!ok) bad.push({ w, connected, ...r });
      console.log(ok ? 'ok ' : 'BAD', w, connected ? 'synced' : 'off', JSON.stringify(r));
    }
    if (A.errors.length) bad.push({ errors: A.errors });
    await A.close();
  }
} finally { await env.stop(); }
process.exit(bad.length ? 1 : 0);
