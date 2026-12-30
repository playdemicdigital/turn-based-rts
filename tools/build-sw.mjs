// Writes sw.js (the offline cache of the installed app) from the files that exist.
//   node tools/build-sw.mjs
// Run it after adding, removing or renaming files, and whenever BUILD in js/config.js changes:
// the cache name carries the build label, so a new build replaces the old cache.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const build = /BUILD = '([^']+)'/.exec(fs.readFileSync(path.join(root, 'js/config.js'), 'utf8'))[1];
const walk = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
// Everything the menus need is cached when the app is installed. The big files (3D models and
// music) are cached the first time they are used, so installing stays quick.
const shell = [
  './', 'index.html', 'manifest.webmanifest', 'css/game.css',
  ...walk('js'), ...walk('assets/art'), ...walk('icons'),
  ...walk('assets/audio').filter((f) => !/music_/.test(f)),
  'assets/models/manifest.json',
].sort();
const text = `// Offline cache for the installed app. Written by tools/build-sw.mjs: do not edit by hand.
const VERSION = 'hexmarch-${build}';
const SHELL = ${JSON.stringify(shell, null, 1)};
const LIBRARY = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION)
    .then((cache) => cache.addAll(SHELL).then(() => cache.add(LIBRARY).catch(() => {})))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('hexmarch-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// The page itself comes from the network when there is one (so a new build shows up), everything
// else from the cache first; anything fetched later (models, music) is kept for next time.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !/^https?:/.test(req.url)) return;
  const keep = (res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((cache) => cache.put(req, copy)); } return res; };
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then(keep).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html'))));
    return;
  }
  event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then(keep)));
});
`;
fs.writeFileSync(path.join(root, 'sw.js'), text);
console.log(`sw.js: ${shell.length} files in the shell, cache hexmarch-${build}`);
