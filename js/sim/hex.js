// Hexagon grid maths. Tiles use axial coordinates (q, r) on a pointy-top grid:
// +q runs east, +r runs south-east. The third cube coordinate is s = -q - r.

export const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

/** One integer per tile, valid for |q|, |r| < 64. */
export const key = (q, r) => (q + 64) * 128 + (r + 64);
export const unkey = (k) => [Math.floor(k / 128) - 64, (k % 128) - 64];

export const dist = (aq, ar, bq, br) => (Math.abs(aq - bq) + Math.abs(aq + ar - bq - br) + Math.abs(ar - br)) / 2;

export function neighbors(q, r) {
  const out = new Array(6);
  for (let i = 0; i < 6; i++) out[i] = [q + DIRS[i][0], r + DIRS[i][1]];
  return out;
}

/** Every tile within `radius` steps of (q, r), centre included, in a fixed order. */
export function disk(q, r, radius) {
  const out = [];
  for (let dq = -radius; dq <= radius; dq++) {
    for (let dr = Math.max(-radius, -dq - radius); dr <= Math.min(radius, -dq + radius); dr++) out.push([q + dq, r + dr]);
  }
  return out;
}

/** The tiles exactly `radius` steps away, walking round the ring. */
export function ring(q, r, radius) {
  if (radius === 0) return [[q, r]];
  const out = [];
  let cq = q + DIRS[4][0] * radius, cr = r + DIRS[4][1] * radius;
  for (let side = 0; side < 6; side++) {
    for (let step = 0; step < radius; step++) { out.push([cq, cr]); cq += DIRS[side][0]; cr += DIRS[side][1]; }
  }
  return out;
}

/** If b lies on one of the six straight lines through a, the direction index (0..5); else -1. */
export function straightDir(aq, ar, bq, br) {
  const dq = bq - aq, dr = br - ar;
  if (dq === 0 && dr === 0) return -1;
  if (dr === 0) return dq > 0 ? 0 : 3;
  if (dq === 0) return dr > 0 ? 5 : 2;
  if (dq === -dr) return dq > 0 ? 1 : 4;
  return -1;
}

/** The direction index (0..5) that points most nearly from a to b (for facing). */
export function nearestDir(aq, ar, bq, br) {
  // compare in flat space; only +, -, * are used so every device agrees
  const dx = (bq - aq) + (br - ar) / 2, dz = (br - ar) * 0.8660254;
  let best = 0, bestDot = -Infinity;
  for (let i = 0; i < 6; i++) {
    const x = DIRS[i][0] + DIRS[i][1] / 2, z = DIRS[i][1] * 0.8660254;
    const dot = dx * x + dz * z;
    if (dot > bestDot) { bestDot = dot; best = i; }
  }
  return best;
}

/** Centre of a tile on the ground plane for hexagons of the given size (centre to corner). */
export function toWorld(q, r, size = 1) {
  return [size * 1.7320508 * (q + r / 2), size * 1.5 * r];
}

/** The tile under a point on the ground plane. */
export function fromWorld(x, z, size = 1) {
  const fr = z / (size * 1.5);
  const fq = x / (size * 1.7320508) - fr / 2;
  return roundHex(fq, fr);
}

export function roundHex(fq, fr) {
  const fs = -fq - fr;
  let q = Math.round(fq), r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return [q, r];
}
