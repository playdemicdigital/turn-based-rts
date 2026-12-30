// Opens the game in headless Chromium for scripted tests and screenshots, without a web server.
//   const { open } = require('./play.cjs');
//   const { page, browser, shot } = await open({ width: 390, height: 844 });
// The project folder is served as http://hexmarch.test/ and the library CDN addresses are answered
// from node_modules. Headless Chromium draws WebGL in software (a few frames a second), so judge
// looks from screenshots and logic from game state, not speed.
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg' };
const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];

async function route(target) {
  await target.route('https://cdn.jsdelivr.net/npm/three@0.170.0/**', (r) => {
    const rel = new URL(r.request().url()).pathname.replace('/npm/three@0.170.0/', '');
    r.fulfill({ body: fs.readFileSync(path.join(path.dirname(require.resolve('three')), '..', rel)), contentType: 'text/javascript' });
  });
  await target.route('https://cdn.jsdelivr.net/npm/peerjs@1.5.4/**', (r) => {
    r.fulfill({ body: fs.readFileSync(path.join(root, 'node_modules/peerjs/dist/peerjs.min.js')), contentType: 'text/javascript' });
  });
  await target.route('http://hexmarch.test/**', (r) => {
    const file = path.join(root, decodeURIComponent(new URL(r.request().url()).pathname).replace(/\/$/, '/index.html'));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return r.fulfill({ status: 404, body: 'not found' });
    r.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
  });
}

async function open({ width = 390, height = 844, touch = true, scale = 1, quiet = false, query = '', browser = null, save = null } = {}) {
  browser = browser || await chromium.launch({ args: ARGS });
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch });
  await route(context);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => {
    const t = m.text();
    if (/GL Driver Message|GPU stall|Automatic fallback to software/.test(t)) return;
    if (m.type() === 'error' || m.type() === 'warning') errors.push(t);
    if (!quiet) console.log(`[page ${m.type()}]`, t);
  });
  page.on('pageerror', (e) => { errors.push(e.message); console.log('[page error]', e.message, (e.stack || '').split('\n').slice(0, 4).join(' | ')); });
  if (save) await page.addInitScript((s) => { try { localStorage.setItem('hexmarch-profile-1', s); } catch { /* ignore */ } }, typeof save === 'string' ? save : JSON.stringify(save));
  await page.goto(`http://hexmarch.test/index.html${query}`);
  await page.waitForFunction(() => window.hexmarch && window.hexmarch.profile && document.getElementById('boot').classList.contains('gone'), null, { timeout: 120000 });
  const shot = async (file) => { await page.screenshot({ path: file }); console.log('saved', file); };
  return { browser, context, page, shot, errors };
}

module.exports = { open, ARGS, route };
