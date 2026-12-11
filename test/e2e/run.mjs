// Data-safety e2e for IndexedDB/photo apps: node run.mjs <config.mjs>
import assert from 'node:assert/strict';
import { startEnv, fakeDrive, sleep, sha } from './harness.mjs';
let env; setTimeout(async () => { console.error('WATCHDOG timeout'); await env?.stop().catch(() => {}); process.exit(2); }, +(process.env.WATCHDOG || 420000));
const cfg = (await import(process.argv[2])).default;
const APP = cfg.app;
const drive = fakeDrive();
env = await startEnv({ appName: APP, appDir: new URL('../..', import.meta.url).pathname.replace(/\/$/, ''), port: cfg.port, cdpPort: cfg.port + 1500, drive, idb: cfg.idb, dataKeys: cfg.dataKeys });
const OUT = process.env.E2E_SHOTS || (await import('node:os')).tmpdir();
let pass = 0, fail = 0; const report = {};
const T0 = Date.now(); const test = async (name, fn) => { if (process.env.TRACE) console.log('…', ((Date.now() - T0) / 1000).toFixed(0) + 's', name); try { await fn(); pass++; console.log('✓', name); } catch (e) { fail++; console.error('✗', name, '\n  ', e.stack); } };
const run = (dev, js) => dev.eval(`(async()=>{${cfg.prelude || ''}\n${js}})()`);
const flush = async (dev) => { await dev.eval('TunaSync.syncNow()'); await dev.waitState(['synced', 'idle']); };
async function act(dev, name, js) {
  const before = await dev.eval('({w: __writes, c: __changed})');
  await run(dev, js); await sleep(400);
  const after = await dev.eval('({w: __writes, c: __changed})');
  assert.ok(after.w > before.w, `${name}: expected a storage write`);
  assert.ok(after.c > before.c, `${name}: wrote to storage but never called TunaSync.changed()`);
}
const markers = {}; const tok = (m) => markers[m] || m;
const record = async (dev, m) => { if (cfg.markerKey) markers[m] = await dev.eval(cfg.markerKey); };
const mark = async (dev, m) => { await act(dev, 'add ' + m, cfg.addMarker(m)); await record(dev, m); };
const rendered = (m) => cfg.rendered(m, tok(m));
const has = async (dev, m) => JSON.stringify(await dev.snap()).includes(tok(m));
const hasRemote = (m) => JSON.stringify(drive.main(APP)?.data).includes(tok(m));
const blobHashes = (snap) => [...JSON.stringify(snap).matchAll(/blob:[^:]*:\d+:([0-9a-f]{64})/g)].map((x) => x[1]);
const uploadsSince = (i) => drive.uploads.slice(i).reduce((a, u) => ({ n: a.n + 1, bytes: a.bytes + u.bytes, blobs: a.blobs + (u.kind === 'blob' ? 1 : 0) }), { n: 0, bytes: 0, blobs: 0 });

try {
  const A = await env.newDevice({ name: 'A' }); await A.goto();
  await test('chip sits next to "All tools"; no overflow at 375/1280 in light and dark; no console errors', async () => {
    for (const [w, h] of [[375, 812], [1280, 800]]) for (const scheme of ['light', 'dark']) {
      await A.shot(`${OUT}/${APP}-${w}-${scheme}.png`, w, h, scheme);
      const r = await A.eval(`(() => { const c = document.querySelector('.ts-chip'), hub = document.querySelector('.hub-link'); if (!c || !hub) return 'missing';
        const cr = c.getBoundingClientRect(), hr = hub.getBoundingClientRect();
        return { next: c.parentElement.nextElementSibling === hub, sameRow: Math.abs(cr.top - hr.top) < 4, overflow: document.documentElement.scrollWidth - innerWidth, right: Math.round(Math.max(cr.right, hr.right)), vw: innerWidth }; })()`);
      assert.equal(r.next, true, 'chip right before the hub link'); assert.equal(r.sameRow, true, `same row at ${w} ${scheme}`); assert.ok(r.overflow <= 0, `no horizontal overflow at ${w}: ${r.overflow}`); assert.ok(r.right <= r.vw, 'inside the viewport');
    }
    await A.S('Emulation.clearDeviceMetricsOverride');
    assert.deepEqual(A.errors, []);
  });

  await test('every save path calls TunaSync.changed() (' + cfg.actions.length + ' actions)', async () => {
    for (const [name, js] of cfg.actions) await act(A, name, js);
    assert.deepEqual(A.errors, []);
  });

  await test('export → import round trip on the same device is identical, blobs byte for byte', async () => {
    const s1 = await A.snap();
    if (cfg.blobs !== false) assert.ok(blobHashes(s1).length >= 1, 'the data set has photos');
    await A.eval('(async () => { const d = await __tsOpts.exportData(); await __tsOpts.importData(d); })()'); await sleep(300);
    assert.deepEqual(await A.snap(), s1);
    report.photosInSet = blobHashes(s1).length;
  });

  let snapA;
  await test('first connect: device with data + empty Drive uploads data and every photo', async () => {
    const u0 = drive.uploads.length;
    await A.connect(); await A.waitState(['synced', 'idle']);
    const remote = drive.main(APP); assert.ok(remote, 'Drive has the data file'); assert.equal(remote.format, 'tuna-sync/1');
    snapA = await A.snap();
    const want = new Set(blobHashes(snapA));
    const have = new Set(drive.blobs(APP).map((f) => sha(f.content)));
    for (const h of want) assert.ok(have.has(h), 'photo uploaded byte-identical ' + h.slice(0, 8));
    assert.equal(drive.blobs(APP).length, want.size, 'no duplicate or stray photo files');
    console.log('   summary:', remote.summary, '·', uploadsSince(u0));
  });

  const B = await env.newDevice({ connected: true, name: 'B' });
  await test('fresh device with the Drive copy pulls; data and photos identical to A (byte compare)', async () => {
    await B.goto(); await B.waitState(['synced', 'idle']);
    assert.deepEqual(await B.snap(), snapA);
    assert.equal(await B.eval((cfg.renderedCheck || cfg.rendered(cfg.renderedMarker))), true, 'pulled data is on screen');
    assert.deepEqual(B.errors, []);
  });

  await test('pull re-renders live, without a reload', async () => {
    await mark(A, 'LiveMarker'); await flush(A);
    const u0 = drive.uploads.length;
    await B.eval('TunaSync.syncNow()'); await B.waitState(['synced', 'idle']);
    assert.equal(drive.uploads.length, u0, 'a pull uploads nothing');
    assert.equal(await B.eval(rendered('LiveMarker')), true, 'on screen without reload');
    assert.deepEqual(await B.snap(), await A.snap());
  });

  for (const x of process.env.NOEXTRA ? [] : cfg.extra || []) await test(x.name, () => x.fn({ A, B, flush, mark, run, drive, assert, sleep, act, has, hasRemote }));

  await test('both changed → conflict dialog; each choice keeps one whole version, nothing silent', async () => {
    const T = (m) => process.env.TRACE && console.log('   ·', m);
    T('mark A'); await mark(A, 'FromA'); T('flush A ' + JSON.stringify(await A.status())); await flush(A);
    T('mark B'); await mark(B, 'FromB'); T('sync B ' + JSON.stringify(await B.status()));
    const p = B.eval('TunaSync.syncNow()'); await B.clickConflict('remote'); await p; await B.waitState(['synced', 'idle']);
    assert.equal(await has(B, 'FromA'), true); assert.equal(await has(B, 'FromB'), false, 'B chose Drive');
    await mark(A, 'Aagain'); await mark(B, 'Bagain'); await flush(B);
    const p2 = A.eval('TunaSync.syncNow()'); await A.clickConflict('local'); await p2; await A.waitState(['synced', 'idle']);
    assert.equal(hasRemote('Aagain'), true); assert.equal(hasRemote('Bagain'), false);
    for (const d of [A, B]) assert.deepEqual(d.errors, []);
  });

  await test('first connect with data on both sides asks (first=true); "Drive" leaves Drive untouched, "this device" replaces it', async () => {
    const C = await env.newDevice({ name: 'C' }); await C.goto();
    await mark(C, 'OnlyOnC');
    const driveBefore = JSON.stringify(drive.main(APP).data);
    await C.connect();
    const s = await C.waitState(['conflict']); assert.equal(s.conflict.first, true);
    await C.clickConflict('remote'); await C.waitState(['synced', 'idle']);
    assert.equal(await has(C, 'OnlyOnC'), false); assert.equal(await has(C, 'Aagain'), true);
    assert.equal(JSON.stringify(drive.main(APP).data), driveBefore, 'Drive untouched');
    const D = await env.newDevice({ name: 'D' }); await D.goto(); await mark(D, 'OnlyOnD'); await D.connect();
    await D.waitState(['conflict']); await D.clickConflict('local'); await D.waitState(['synced', 'idle']);
    assert.equal(hasRemote('OnlyOnD'), true); assert.equal(hasRemote('Aagain'), false);
    assert.deepEqual([...C.errors, ...D.errors], []);
    await C.close(); await D.close();
  });

  await test('debounced upload happens by itself (~3 s) after a change', async () => {
    await A.eval('TunaSync.syncNow()'); await A.waitState(['synced', 'idle', 'conflict']);
    if ((await A.status()).state === 'conflict') { await A.clickConflict('remote'); await A.waitState(['synced', 'idle']); }
    await mark(A, 'AutoUp'); await sleep(5000);
    assert.equal(hasRemote('AutoUp'), true);
  });

  if (cfg.seed && !process.env.SKIP_SIZE) await test('upload size: realistic data set, then a text edit and a photo add', async () => {
    const S = await env.newDevice({ name: 'size' }); await S.goto();
    await run(S, cfg.seed); await S.reload();
    const snap = await S.snap(); const n = blobHashes(snap).length;
    drive.files.clear();
    let u0 = drive.uploads.length; await S.connect(); await S.waitState(['synced', 'idle'], 60000);
    report.initial = { photos: n, ...uploadsSince(u0) };
    u0 = drive.uploads.length; await act(S, 'text edit', cfg.editText); await flush(S);
    report.textEdit = uploadsSince(u0);
    assert.equal(report.textEdit.blobs, 0, 'a text edit uploads no photo');
    if (cfg.addPhoto) { u0 = drive.uploads.length; await act(S, 'add photo', cfg.addPhoto); await flush(S); report.photoAdd = uploadsSince(u0); assert.ok(report.photoAdd.blobs <= 2, 'only the new photo (and its thumbnail)'); }
    const t0 = Date.now(); await S.eval('__snap()'); report.hashAllMs = Date.now() - t0;
    console.log('   sizes:', JSON.stringify(report));
    assert.deepEqual(S.errors, []); await S.close();
  });

  await test('works with the sync script blocked', async () => {
    env.setBlockSync(true);
    try {
    const C = await env.newDevice({ name: 'blocked' }); await C.goto();
    assert.equal(await C.eval('typeof window.TunaSync'), 'undefined');
    await run(C, cfg.addMarker('NoSync')); await sleep(400); await record(C, 'NoSync');
    assert.equal(await C.eval(rendered('NoSync')), true);
    await C.reload(); assert.equal(await C.eval(rendered('NoSync')), true, 'kept after reload');
    assert.deepEqual(C.errors, []);
    await C.close();
    } finally { env.setBlockSync(false); }
  });

  await test('offline: app keeps working, queued change uploads when back online', async () => {
    const D = await env.newDevice({ connected: true, name: 'off' }); await D.goto(); await D.waitState(['synced', 'idle', 'conflict']);
    env.setOffline(true);
    await mark(D, 'OfflineOne');
    await D.eval('TunaSync.syncNow()').catch(() => {}); await sleep(500);
    const st = await D.status(); assert.ok(['offline', 'pending', 'error'].includes(st.state), st.state);
    assert.equal(await D.eval(rendered('OfflineOne')), true);
    env.setOffline(false);
    await D.eval('TunaSync.syncNow()'); await D.waitState(['synced', 'idle'], 15000);
    assert.equal(hasRemote('OfflineOne'), true);
    await D.close();
  });
} finally { await env.stop(); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
