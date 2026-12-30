// Opens a page of the project in headless Chromium, runs a snippet in it and prints the result.
//   node tools/eval.cjs '<path-and-hash>' '<javascript expression>' [width] [height] [screenshot.png]
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const [target, code, width = '430', height = '860', shot] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg' };
(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: +width, height: +height }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (!/GL Driver Message|GPU stall/.test(m.text())) console.log('[page]', m.text()); });
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', (route) => {
    const rel = new URL(route.request().url()).pathname.replace('/npm/three@0.170.0/', '');
    route.fulfill({ body: fs.readFileSync(path.join(path.dirname(require.resolve('three')), '..', rel)), contentType: 'text/javascript' });
  });
  await page.route('http://hexmarch.test/**', (route) => {
    const file = path.join(root, decodeURIComponent(new URL(route.request().url()).pathname));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: 'not found' });
    route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  });
  await page.goto(`http://hexmarch.test/${target}`);
  await page.waitForFunction(() => document.title === 'ready', null, { timeout: 90000 });
  const out = await page.evaluate(code);
  console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
  if (shot) { await page.waitForTimeout(600); await page.screenshot({ path: shot }); console.log('saved', shot); }
  await browser.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
