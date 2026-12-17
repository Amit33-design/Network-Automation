/*
 * Browser regression test for the land register. Nothing real is written:
 * the GitHub API is simulated in memory and map tiles are stubbed.
 *
 *   python3 tests/make-fixtures.py /tmp/fx
 *   node tests/regress.js /tmp/fx          (run from the site folder; needs Playwright)
 */
const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const SITE = path.resolve(__dirname, '..'), FX = path.resolve(process.argv[2] || '/tmp/fx');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, r) => {
  const f = path.join(SITE, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(SITE) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
(async () => {
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const URL0 = `http://127.0.0.1:${server.address().port}/`;
  const files = { 'lands.json': fs.readFileSync(path.join(SITE, 'lands.json')) }; let n = 0; const sha = {}; const writes = [];
  const data = () => JSON.parse(files['lands.json']);
  const b = await chromium.launch(); const errs = [];
  async function ctxFor(opts) {
    const ctx = await b.newContext({ permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], acceptDownloads: true,
      geolocation: { latitude: 25.811111, longitude: 85.502222, accuracy: 8 }, ...opts });
    await ctx.addInitScript(() => localStorage.setItem('landRegister.token', 'rw'));
    await ctx.route('https://api.github.com/**', async (r) => {
      const q = r.request(); const p = decodeURIComponent(new URL(q.url()).pathname.split('/contents/')[1]);
      if (q.method() === 'GET') { sha[p] ??= 's' + (++n); return r.fulfill({ json: { content: (files[p] || Buffer.from('')).toString('base64'), sha: sha[p] } }); }
      const body = q.postDataJSON(); if (files[p] && body.sha !== sha[p]) return r.fulfill({ status: 409, json: {} });
      files[p] = Buffer.from(body.content, 'base64'); sha[p] = 's' + (++n); writes.push(body.message); return r.fulfill({ status: 201, json: {} });
    });
    await ctx.route(/arcgisonline|openstreetmap|maps\.google/, (r) => r.fulfill({ status: 204, body: '' }));
    return ctx;
  }
  const ctx = await ctxFor({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  const card = (name) => p.locator('.land').filter({ has: p.locator('h2', { hasText: name }) });
  await p.goto(URL0); await p.waitForSelector('.land');
  const total = data().lands.length;
  ok(await p.locator('.land').count() === total, `lists all ${total} lands`);
  ok(/\d+%/.test(await p.locator('#stats').innerText()), 'summary figures shown');

  // --- filters, sort, search
  await p.locator('#typeRows .opt', { hasText: 'Farm land' }).click();
  ok(await p.locator('.land').count() === data().lands.filter((l) => l.type === 'Farm land').length, 'type filter');
  await p.locator('#typeRows .opt', { hasText: 'All land' }).click();
  await p.selectOption('#sortSel', 'name');
  const names = await p.locator('.land h2').allInnerTexts();
  ok(names.join('|') === [...names].sort((a, c) => a.localeCompare(c, 'en')).join('|'), 'sort by name');
  await p.selectOption('#sortSel', '');

  // --- photo viewer
  const withPhotos = data().lands.find((l) => (l.photos || []).length >= 2);
  if (withPhotos) {
    const c = card(withPhotos.name.slice(0, 12));
    await c.locator('.gallery a').first().click();
    ok(await p.locator('#viewer').isVisible(), 'photo opens in viewer');
    ok(/Photo 1 of \d+/.test(await p.textContent('#vCount')), 'viewer shows position');
    await p.keyboard.press('ArrowRight');
    ok(/Photo 2 of/.test(await p.textContent('#vCount')), 'arrow key moves to next photo');
    ok(await p.locator('#vPrev').isEnabled(), 'previous enabled after moving');
    await p.keyboard.press('Escape');
    ok(!(await p.locator('#viewer').isVisible()), 'Escape closes viewer');
  } else ok(false, 'no land with 2+ photos to test the viewer');

  // --- share link + deep link
  const target = data().lands[data().lands.length - 1];
  await card(target.name.slice(0, 12)).getByRole('button', { name: 'Share' }).click();
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  ok(clip.endsWith('#land-' + target.id), 'Share copies a link to that land: ' + clip.replace(URL0, ''));
  const p2 = await ctx.newPage(); p2.on('pageerror', (e) => errs.push(e.message));
  await p2.goto(URL0 + '#land-' + target.id); await p2.waitForSelector('#land-' + target.id);
  await p2.waitForTimeout(900);
  const vis = await p2.evaluate((id) => { const r = document.getElementById('land-' + id).getBoundingClientRect(); return r.top < innerHeight - 100 && r.bottom > 100; }, target.id);
  ok(vis && await p2.locator('#land-' + target.id + '.flash').count() === 1, 'shared link opens on that land, highlighted');
  await p2.close();

  // --- edit: fields, location, photo with EXIF, caption
  const first = data().lands.find((l) => !/flat|apartment/i.test(l.type));
  const fc = card(first.name.slice(0, 12));
  await fc.getByRole('button', { name: 'Edit / add photos' }).click();
  const f = '#landForm ';
  await p.fill(f + '[name=khata]', '112'); await p.fill(f + '[name=boundN]', 'रमेश जी का खेत');
  await p.fill(f + '[name=coords]', '');
  await p.click('#hereBtn'); await p.waitForFunction(() => /accurate/.test(document.getElementById('formMsg').textContent));
  ok((await p.inputValue(f + '[name=coords]')) === '25.811111, 85.502222', 'Use my current location');
  const before = await p.locator('#thumbs figure').count();
  await p.setInputFiles(f + '[name=photos]', path.join(FX, 'gps_photo.jpg'));
  await p.waitForFunction((k) => document.querySelectorAll('#thumbs figure').length === k + 1, before);
  ok(/Taken 15 Nov 2026 · 📍/.test(await p.locator('#thumbs figure').last().locator('small').innerText()), 'photo date + GPS read');
  await p.locator('#thumbs figure').last().locator('input').fill('North side');
  await p.click('#saveBtn'); await p.waitForSelector('#formDlg:not([open])', { state: 'attached' });
  const saved = data().lands.find((l) => l.id === first.id);
  const np = saved.photos.find((x) => x.caption === 'North side');
  ok(saved.khata === '112' && saved.boundN === 'रमेश जी का खेत' && saved.lat === 25.811111, 'record + coordinates saved');
  ok(np && np.takenAt === '2026-11-15T08:42:10.000Z' && np.lat === 25.81, 'photo saved with date, GPS, caption');
  ok(/Saved/.test(await p.textContent('#notice')), 'save confirmation toast');

  if (fs.existsSync(path.join(FX, 'gps_photo.heic'))) {
    await fc.getByRole('button', { name: 'Edit / add photos' }).click();
    const k = await p.locator('#thumbs figure').count();
    await p.setInputFiles(f + '[name=photos]', path.join(FX, 'gps_photo.heic'));
    await p.waitForFunction((k) => document.querySelectorAll('#thumbs figure').length === k + 1, k, { timeout: 60000 });
    ok(/Taken 15 Nov 2026/.test(await p.locator('#thumbs figure').last().locator('small').innerText()), 'HEIC converted with date');
    p.once('dialog', (d) => d.accept());   // a photo was added, so closing asks to discard it
    await p.click('#formDlg [data-close]');
  }

  // --- history
  await fc.getByRole('button', { name: '+ History' }).click();
  await p.fill('#histForm [name=date]', '2026-11-20'); await p.fill('#histForm [name=text]', 'Lagan paid for 2026');
  await p.click('#histForm button[type=submit]'); await p.waitForSelector('#histDlg:not([open])', { state: 'attached' });
  ok((data().lands.find((l) => l.id === first.id).history || []).some((h) => h.text === 'Lagan paid for 2026'), 'history saved');

  // --- add + delete
  await p.click('#addBtn');
  await p.fill(f + '[name=name]', 'Test plot'); await p.fill(f + '[name=location]', 'Greater Noida');
  await p.selectOption(f + '[name=type]', 'House land'); await p.fill(f + '[name=area]', '900 sq. ft');
  await p.click('#saveBtn'); await p.waitForSelector('#formDlg:not([open])', { state: 'attached' });
  ok(data().lands.length === total + 1, 'add land');
  await card('Test plot').getByRole('button', { name: 'Edit / add photos' }).click();
  p.once('dialog', (d) => d.accept()); await p.click('#deleteBtn'); await p.waitForSelector('#formDlg:not([open])', { state: 'attached' });
  ok(data().lands.length === total, 'delete land');

  // --- table view
  await p.locator('#viewRows .opt', { hasText: 'Table' }).click();
  ok(await p.locator('table.landT tbody tr').count() === total, 'table: one row per land');
  await p.locator('table.landT thead button', { hasText: 'Area' }).click();
  const areas = await p.$$eval('table.landT tbody tr', (rs) => rs.map((r) => r.querySelector('td.num').textContent));
  const toDhur = (s) => { let d = 0; for (const [, n, u] of s.matchAll(/([\d.]+) (Bigha|Katha|Dhur)/g)) d += +n * { Bigha: 400, Katha: 20, Dhur: 1 }[u]; return s.includes('—') ? -1 : d; };
  const nums = areas.map(toDhur);
  ok(nums.every((v, i) => i === 0 || nums[i - 1] >= v), 'table: Area sorts largest first');
  ok((await p.locator('table.landT thead th', { hasText: 'Area' }).getAttribute('aria-sort')) === 'descending', 'table: sort direction announced');
  const firstName = await p.locator('table.landT tbody tr td.name').first().innerText();
  await p.locator('table.landT tbody tr').first().click();
  await p.waitForTimeout(300);
  ok((await p.textContent('#pageTitle')) === 'Land list' && await p.locator('.land.flash h2', { hasText: firstName.slice(0, 10) }).count() === 1, 'table: clicking a row opens that land');

  // --- views + backups
  for (const [v, t] of [['Land calculation', 'Land calculation'], ['Map', 'Map'], ['Missing info', 'Missing information']]) {
    await p.locator('#viewRows .opt', { hasText: v }).click();
    ok((await p.textContent('#pageTitle')) === t, `${v} view`);
  }
  await p.locator('#viewRows .opt', { hasText: 'Map' }).click();
  const placed = data().lands.filter((l) => typeof l.lat === 'number').length;
  if (placed) await p.waitForSelector('path.leaflet-interactive', { timeout: 15000 });
  ok(await p.locator('path.leaflet-interactive').count() === placed, `map shows ${placed} dots (lands with coordinates)`);
  await p.locator('#viewRows .opt', { hasText: 'Land list' }).click();
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#csvBtn')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  ok(csv.charCodeAt(0) === 0xFEFF && csv.split('\r\n').length === total + 1, 'Excel backup');

  // --- phone
  const m = await ctxFor({ ...devices['Pixel 7'] }); const mp = await m.newPage(); mp.on('pageerror', (e) => errs.push(e.message));
  await mp.goto(URL0); await mp.waitForSelector('.land');
  const w = await mp.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  ok(w[0] <= w[1], 'phone: no sideways scroll');
  await mp.tap('#menuBtn'); await mp.waitForTimeout(300); await mp.goBack(); await mp.waitForTimeout(300);
  ok(!(await mp.evaluate(() => document.body.classList.contains('menuOpen'))), 'phone: Back closes menu');
  if (withPhotos) {
    await mp.locator('.land').filter({ has: mp.locator('h2', { hasText: withPhotos.name.slice(0, 12) }) }).locator('.gallery a').first().tap();
    const box = await mp.locator('#vStage').boundingBox();
    await mp.evaluate(({ x, y }) => {
      const st = document.getElementById('vStage');
      const t = (type, cx) => st.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true,
        [type === 'touchend' ? 'changedTouches' : 'touches']: [new Touch({ identifier: 1, target: st, clientX: cx, clientY: y })] }));
      t('touchstart', x + 250); t('touchend', x + 60);
    }, { x: box.x, y: box.y + box.height / 2 });
    ok(/Photo 2 of/.test(await mp.textContent('#vCount')), 'phone: swipe to next photo');
  }

  // --- unsaved changes guard
  await fc.getByRole('button', { name: 'Edit / add photos' }).click();
  await p.fill('#landForm [name=crop]', 'Maize');
  let asked = '';
  p.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
  await p.click('#formDlg [data-close]');
  ok(/unsaved changes/.test(asked) && await p.locator('#formDlg').isVisible(), 'Cancel with changes asks first and stays open');
  p.once('dialog', (d) => d.accept());
  await p.keyboard.press('Escape');
  ok(!(await p.locator('#formDlg').isVisible()), 'confirming discards and closes');
  await fc.getByRole('button', { name: 'Edit / add photos' }).click();
  await p.click('#formDlg [data-close]');
  ok(!(await p.locator('#formDlg').isVisible()), 'Cancel without changes closes at once');

  // --- drafts survive a reload
  await fc.getByRole('button', { name: 'Edit / add photos' }).click();
  await p.fill('#landForm [name=crop]', 'Draft crop text');
  await p.waitForTimeout(700);
  await p.reload(); await p.waitForSelector('.land');
  await card(first.name.slice(0, 12)).getByRole('button', { name: 'Edit / add photos' }).click();
  ok(await p.locator('#draftBar').isVisible(), 'draft offered after reload');
  await p.click('#draftRestore');
  ok((await p.inputValue('#landForm [name=crop]')) === 'Draft crop text', 'draft restored into the form');
  await p.click('#saveBtn'); await p.waitForSelector('#formDlg:not([open])', { state: 'attached' });
  ok(data().lands.find((l) => l.id === first.id).crop === 'Draft crop text', 'restored draft saves');
  await card(first.name.slice(0, 12)).getByRole('button', { name: 'Edit / add photos' }).click();
  ok(!(await p.locator('#draftBar').isVisible()), 'draft cleared after saving');
  await p.click('#formDlg [data-close]');

  // --- offline: saved copy, banner, saving blocked
  await p.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
  const swReady = await p.evaluate(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller));
  ok(swReady, 'offline helper installed');
  await ctx.setOffline(true);
  await p.reload(); await p.waitForSelector('.land', { timeout: 15000 });
  ok(await p.locator('.land').count() === total, 'offline: land list still opens from the saved copy');
  ok(await p.locator('.offline').isVisible(), 'offline: banner shown');
  await fc.getByRole('button', { name: 'Edit / add photos' }).click();
  await p.fill('#landForm [name=crop]', 'Maize'); await p.click('#saveBtn');
  ok(/offline/i.test(await p.textContent('#formMsg')) && await p.locator('#formDlg').isVisible(), 'offline: save explains and keeps the form');
  p.once('dialog', (d) => d.accept()); await p.keyboard.press('Escape');
  await ctx.setOffline(false);
  await p.waitForFunction(() => !document.body.classList.contains('isOffline'));
  ok(true, 'back online: banner clears');

  // --- print button loads every photo before printing
  await p.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed = document.querySelectorAll('#list img[loading=lazy]').length === 0 ? 1 : -1; }; });
  await p.click('#printBtn');
  await p.waitForFunction(() => window.__printed !== 0, null, { timeout: 15000 });
  ok(await p.evaluate(() => window.__printed) === 1, 'Print loads all photos first');
  // --- print layout hides controls
  await p.emulateMedia({ media: 'print' });
  ok(!(await p.locator('aside').isVisible()) && !(await p.locator('.rowBtns').first().isVisible()), 'print: menus and buttons hidden');
  await p.emulateMedia({ media: 'screen' });

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  console.log(`\n${fails ? fails + ' FAILED' : 'ALL PASSED'} · simulated GitHub writes: ${writes.length}`);
  await b.close(); server.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
