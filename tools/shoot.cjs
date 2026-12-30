// Takes a picture of a page of the project in headless Chromium, without a web server.
//   node tools/shoot.cjs '<path-and-hash>' <out.png> [width] [height]
//   e.g. node tools/shoot.cjs 'tools/preview.html#models=crate,barrel' /tmp/crate.png 1000 500
// The project folder is served as http://hexmarch.test/ and the three.js CDN URL is answered from
// node_modules (npm i three@0.170.0), so it works where the CDN cannot be reached.
// Needs Playwright with Chromium.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const [target, out, width = '1200', height = '600'] = process.argv.slice(2);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.webmanifest': 'application/manifest+json' };

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: +width, height: +height }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (!/GL Driver Message/.test(m.text())) console.log('[page]', m.text()); });
  page.on('pageerror', (e) => console.log('[page error]', e.message));
  await page.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', (route) => {
    const rel = new URL(route.request().url()).pathname.replace('/npm/three@0.170.0/', '');
    const file = path.join(path.dirname(require.resolve('three')), '..', rel);
    route.fulfill({ body: fs.readFileSync(file), contentType: 'text/javascript' });
  });
  await page.route('http://hexmarch.test/**', (route) => {
    const file = path.join(root, decodeURIComponent(new URL(route.request().url()).pathname));
    if (!file.startsWith(root) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  });
  await page.goto(`http://hexmarch.test/${target}`);
  await page.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 });
  await page.screenshot({ path: out });
  await browser.close();
  console.log('saved', out);
})().catch((e) => { console.error(e.message); process.exit(1); });
