// Cuts the app icons from the icon art (a golden hexagon shield with a blue banner over a crossed
// sword and orc axe, on a green-to-teal gradient). tools/art.mjs makes that picture and keeps it
// as tools/icon-art.jpg, already cropped so the emblem fills about three quarters of the square.
//   node tools/make-icons.mjs [icon-art] [out-dir] [crop]
// crop (a fraction, e.g. 0.07) trims that much off every side first.
// Needs: npm i sharp
import sharp from 'sharp';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [src = path.join(here, 'icon-art.jpg'), out = path.join(here, '..', 'icons'), crop = '0'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const meta = await sharp(src).metadata();
const inset = Math.round(meta.width * Number(crop));
const art = await sharp(src).extract({ left: inset, top: inset, width: meta.width - inset * 2, height: meta.height - inset * 2 }).png().toBuffer();

for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  await sharp(art).resize(size, size).png({ palette: size > 256, quality: 90 }).toFile(path.join(out, name));
  console.log(name, size);
}

// The maskable icon keeps the emblem inside the middle 80% so any mask shape leaves it whole. The
// art's background is a plain top-to-bottom gradient, so the picture is shrunk and laid on a
// backdrop that carries that gradient on: the colours down the picture's side edges, stretched
// across the square, with the top and bottom colours continued above and below. A soft edge on the
// picture hides what little the two differ.
const inner = 400, pad = (512 - inner) / 2, feather = 16;
const small = await sharp(art).resize(inner, inner).removeAlpha().png().toBuffer();
const side = (left) => sharp(small).extract({ left, top: 0, width: 4, height: inner }).resize(1, inner, { fit: 'fill' }).raw().toBuffer();
const [l, r] = [await side(0), await side(inner - 4)];
const column = Buffer.from(l.map((v, i) => Math.round((v + r[i]) / 2)));
const backdrop = await sharp(column, { raw: { width: 1, height: inner, channels: 3 } }).resize(512, inner, { fit: 'fill' })
  .extend({ top: pad, bottom: pad, extendWith: 'copy' }).png().toBuffer();
const mask = await sharp({ create: { width: inner - feather * 2, height: inner - feather * 2, channels: 3, background: '#fff' } })
  .extend({ top: feather, bottom: feather, left: feather, right: feather, background: '#000' }).blur(feather / 2.2).toColourspace('b-w').raw().toBuffer();
const soft = await sharp(small).joinChannel(mask, { raw: { width: inner, height: inner, channels: 1 } }).png().toBuffer();
await sharp(backdrop).composite([{ input: soft, gravity: 'centre' }]).png({ palette: true, quality: 90 }).toFile(path.join(out, 'icon-maskable-512.png'));
console.log('icon-maskable-512.png 512 (art', meta.width - inset * 2, 'px)');
