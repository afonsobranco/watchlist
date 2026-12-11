// Watchlist config for the Tuna Sync data-safety e2e: node run.mjs ./cfg-watchlist.mjs (Node 22, Chrome installed).
// TMDB is answered in the page by ../mock-tmdb.mjs (install() wraps window.fetch), so no key or network is needed.
const W = (ms) => `await new Promise(r=>setTimeout(r,${ms}));`;
const w = W(250);
const prelude = `
const M = await import('/watchlist/test/mock-tmdb.mjs'); M.install(window);
const $ = s => document.querySelector(s);
const waitFor = async (sel, ms = 3000) => { const t = Date.now(); while (!document.querySelector(sel)) { if (Date.now() - t > ms) throw new Error('timeout waiting for ' + sel); await new Promise(r => setTimeout(r, 40)); } return document.querySelector(sel); };
const closeAll = async () => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); await new Promise(r => setTimeout(r, 60)); };
const ensureKey = async () => {
  const d = JSON.parse(localStorage.getItem('watchlist-data') || 'null');
  if (d?.settings?.apiKey) return;
  $('[data-action="settings"]').click(); const k = $('#set-key'); k.value = M.MOCK_V4; k.dispatchEvent(new Event('change', { bubbles: true })); await closeAll();
};
const search = async (q) => {
  await closeAll(); await ensureKey();
  document.querySelector('.fab').click(); $('#results').innerHTML = ''; const i = $('#search-q'); i.value = q;
  $('#search-form').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  await waitFor('#results [data-result="0"]');
};
const openTitle = async (q) => { await search(q); $('#results [data-result="0"]').click(); await waitFor('#ti-status .seg, #ti-status [data-add-status]'); await new Promise(r => setTimeout(r, 200)); };
const toLibrary = () => $('[data-tab="library"]').click();
`;
export default {
  app: 'watchlist', port: 8172, idb: 'watchlist', dataKeys: ['watchlist-data'], prelude, blobs: false,
  // Fast on purpose: the conflict test needs the marker saved well inside the 3 s upload debounce.
  addMarker: (m) => `await search('${m}'); $('#results [data-add="0"]').click(); ${W(100)} await closeAll();`,
  rendered: (m) => `(document.querySelector('[data-tab="library"]').click(), new Promise(r=>setTimeout(()=>r(document.getElementById('list').innerText.includes('${m}')),300)))`,
  renderedMarker: 'Luzes do Norte',
  actions: [
    ['set the TMDB key', `await closeAll(); await ensureKey();`],
    ['quick-add a film from search', `await search('Duna'); $('#results [data-add="0"]').click(); ${W(500)}`],
    ['add a series from its detail as Watching', `await openTitle('Luzes'); $('[data-add-status="watching"]').click(); ${W(400)}`],
    ['tick one episode', `await openTitle('Luzes'); if (!$('[data-ep="1:1"]')) $('[data-season="1"]').click(); (await waitFor('[data-ep="1:1"]')).click(); ${W(300)}`],
    ['mark earlier episodes from the toast', `await openTitle('Luzes'); if (!$('[data-ep="1:4"]')) $('[data-season="1"]').click(); (await waitFor('[data-ep="1:4"]')).click(); ${w} $('#toast-btn').click(); ${W(300)}`],
    ['mark a whole season', `await openTitle('Luzes'); $('[data-mark-season="2"]').click(); ${W(300)}`],
    ['undo the season', `$('#toast-btn').click(); ${W(300)}`],
    ['mark next episode from the detail', `await openTitle('Luzes'); $('[data-mark-next]').click(); ${W(300)}`],
    ['tick next episode in Up next', `await closeAll(); $('[data-tab="next"]').click(); ${w} (await waitFor('[data-tick]')).click(); ${W(300)}`],
    ['rate', `await openTitle('Luzes'); $('[data-rate="4"]').click(); ${W(300)}`],
    ['write a note', `await openTitle('Luzes'); const t = $('#ti-note'); t.focus(); t.value = 'Recommended by Rita'; t.dispatchEvent(new Event('input', { bubbles: true })); t.blur(); ${W(300)}`],
    ['change list (Watched)', `await openTitle('Duna'); $('[data-set-status="watched"]').click(); ${W(300)}`],
    ['add the ended series and drop it', `await openTitle('Harbour'); $('[data-add-status="watching"]').click(); ${w} $('[data-set-status="dropped"]').click(); ${W(300)}`],
    ['remove a title', `await openTitle('Harbour'); $('#ti-remove').click(); ${W(300)}`],
    ['undo remove', `$('#toast-btn').click(); ${W(300)}`],
    ['switch rating scale', `await closeAll(); $('[data-action="settings"]').click(); ${w} $('#set-scale [data-scale="10"]').click(); ${W(300)}`],
    ['import backup JSON (merge)', `await closeAll(); $('[data-action="settings"]').click(); ${w}
      const j = JSON.stringify({ app: 'watchlist', version: 1, items: [{ type: 'movie', id: 7002, title: 'The Quiet Field', status: 'want', addedAt: 5, updatedAt: 5 }] });
      const dt = new DataTransfer(); dt.items.add(new File([j], 'b.json', { type: 'application/json' })); const i = $('#import-file'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true }));
      ${W(500)} $('#import-go').click(); ${W(1000)}`],
    ['delete all titles', `await closeAll(); $('[data-action="settings"]').click(); ${w} $('[data-action="wipe"]').click(); ${w} $('#confirm-go').click(); ${W(1000)}`],
    ['undo delete all', `$('#toast-btn').click(); ${W(400)}`],
  ],
  extra: [
    { name: 'library data and progress survive a reload; Up next shows the next episode', fn: async ({ A, assert }) => {
      const s1 = await A.snap(); await A.reload(); assert.deepEqual(await A.snap(), s1);
      const r = await A.eval(`(document.querySelector('[data-tab="next"]').click(), new Promise(r=>setTimeout(()=>r(document.getElementById('next-cont').innerText),400)))`);
      assert.match(r, /Luzes do Norte[\s\S]*S0\dE\d\d/);
    } },
    { name: 'the TMDB key travels in the sync data but never in a backup file', fn: async ({ A, assert }) => {
      const d = await A.eval('__tsOpts.exportData()');
      assert.ok(d.settings.apiKey.startsWith('eyJ'), 'key is part of the synced data');
      const json = await A.eval(`(async () => { const C = await import('/watchlist/core.js'); return JSON.stringify(C.buildBackup(JSON.parse(localStorage.getItem('watchlist-data')))); })()`);
      assert.ok(!json.includes(d.settings.apiKey));
    } },
  ],
};
