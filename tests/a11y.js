/*
 * Accessibility audit (axe-core, WCAG 2 A/AA + best practice) of every view, desktop and phone.
 *   npm i axe-core   (anywhere)  then   node tests/a11y.js [path/to/axe.min.js]
 */
const { chromium, devices } = require('playwright'); const fs = require('fs'), http = require('http'), path = require('path');
const AXE_PATH = process.argv[2] || (() => { try { return require.resolve('axe-core/axe.min.js'); } catch { return ''; } })();
if (!AXE_PATH) { console.log('axe-core not found: npm i axe-core, or pass the path to axe.min.js'); process.exit(2); }
const AXE = fs.readFileSync(AXE_PATH, 'utf8');
const SITE = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const server = http.createServer((q, r) => {
  const f = path.join(SITE, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(SITE) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
(async () => {
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const URL0 = `http://127.0.0.1:${server.address().port}/`;
  const b = await chromium.launch(); const all = {};
  for (const [dev, opts] of [['desk', { viewport: { width: 1366, height: 860 } }], ['phone', { ...devices['Pixel 7'] }]]) {
    const ctx = await b.newContext(opts);
    await ctx.addInitScript(() => localStorage.setItem('landRegister.token', 'rw'));
    await ctx.route(/arcgisonline|openstreetmap|maps\.google|api\.github/, (r) => r.fulfill({ status: 204, body: '' }));
    const p = await ctx.newPage(); await p.goto(URL0); await p.waitForSelector('.land');
    const run = async (name) => {
      await p.addScriptTag({ content: AXE });
      const r = await p.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'best-practice'] })).violations
        .map((v) => ({ id: v.id, impact: v.impact, help: v.help, n: v.nodes.length, ex: v.nodes.slice(0, 2).map((x) => x.target.join(' ') + ' :: ' + (x.failureSummary || '').split('\n')[1]) })));
      for (const v of r) { const k = v.id; all[k] ??= { ...v, where: [] }; all[k].where.push(`${dev}/${name}(${v.n})`); }
    };
    await run('list');
    for (const v of ['Table', 'Land calculation', 'Map', 'Missing info']) {
      if (dev === 'phone') { await p.tap('#menuBtn'); await p.waitForTimeout(300); await p.locator('.opt', { hasText: v }).tap(); }
      else await p.locator('.opt', { hasText: v }).click();
      await p.waitForTimeout(400); await run(v);
    }
    if (dev === 'desk') {
      await p.locator('.opt', { hasText: 'Land list' }).click();
      await p.locator('.land').first().getByRole('button', { name: 'Edit / add photos' }).click(); await p.waitForTimeout(200); await run('form');
      await p.keyboard.press('Escape');
      await p.locator('.land .gallery a').first().click(); await p.waitForTimeout(300); await run('viewer');
    }
  }
  for (const v of Object.values(all)) console.log(`[${v.impact}] ${v.id}: ${v.help}\n   ${v.where.join(', ')}\n   ${v.ex.join('\n   ')}`);
  const n = Object.keys(all).length;
  console.log(n ? `${n} accessibility issue types` : 'ACCESSIBILITY: no issues found'); await b.close(); server.close(); process.exit(n ? 1 : 0);
})();
