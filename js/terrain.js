// Terrain generation, contour tracing, streams and line-of-sight helpers.
// World units are metres. x runs east, y runs north. Heights are metres above sea level.

import { makeRng } from './rng.js';

export const WORLD = 4500;          // the generated land is 4.5 km square
export const MAP_MIN = 750;         // the map shows the central 3 km square
export const MAP_MAX = 3750;
export const N = 226;               // grid points per side
export const CELL = WORLD / (N - 1); // 20 m between grid points
export const CONTOUR_INTERVAL = 10;
export const INDEX_EVERY = 5;       // every 5th contour (50 m) is drawn thicker and labelled
export const EYE_HEIGHT = 2;

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function makeValueNoise(rng, size = 64) {
  const lattice = new Float32Array(size * size);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rng() * 2 - 1;
  const at = (i, j) => lattice[((j % size + size) % size) * size + ((i % size + size) % size)];
  return function noise(x, y) {
    const i = Math.floor(x), j = Math.floor(y);
    const fx = x - i, fy = y - j;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

// Builds a random landscape: a few hills (some with spurs), a valley or two, and gentle noise.
export function generateTerrain(seed) {
  const rng = makeRng('terrain:' + seed);
  const noise = makeValueNoise(rng);
  const rand = (a, b) => a + rng() * (b - a);
  const inner = (m) => rand(MAP_MIN + m, MAP_MAX - m);

  const features = [];
  const nHills = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < nHills; i++) {
    const cx = inner(300), cy = inner(300);
    const amp = rand(70, 200);
    const sx = rand(250, 520);
    const rot = rand(0, Math.PI);
    features.push({ cx, cy, amp, sx, sy: sx * rand(0.45, 1), rot });
    // a spur running off the hill
    if (rng() < 0.75) {
      const ang = rand(0, Math.PI * 2);
      const dist = sx * rand(0.9, 1.5);
      features.push({
        cx: cx + Math.cos(ang) * dist, cy: cy + Math.sin(ang) * dist,
        amp: amp * rand(0.25, 0.45), sx: rand(300, 500), sy: rand(90, 160), rot: ang,
      });
    }
  }
  const nValleys = 1 + Math.floor(rng() * 2);
  for (let i = 0; i < nValleys; i++) {
    features.push({
      cx: inner(500), cy: inner(500), amp: -rand(30, 70),
      sx: rand(700, 1300), sy: rand(110, 200), rot: rand(0, Math.PI),
    });
  }
  for (const f of features) { f.cos = Math.cos(f.rot); f.sin = Math.sin(f.rot); }

  const base = Math.round(rand(40, 110));
  const raw = new Float32Array(N * N);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = i * CELL, y = j * CELL;
      let h = 0;
      for (const f of features) {
        const dx = x - f.cx, dy = y - f.cy;
        const u = dx * f.cos + dy * f.sin, v = -dx * f.sin + dy * f.cos;
        h += f.amp * Math.exp(-0.5 * ((u * u) / (f.sx * f.sx) + (v * v) / (f.sy * f.sy)));
      }
      let n = 0, amp = 1, freq = 1 / 900;
      for (let o = 0; o < 4; o++) { n += amp * noise(x * freq, y * freq); amp *= 0.5; freq *= 2; }
      h += n * 18;
      raw[j * N + i] = h;
    }
  }
  // Lift so the lowest ground on the map sits at the base height, and fade to flat at the world edge.
  let minMap = Infinity;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i * CELL, y = j * CELL;
    if (x >= MAP_MIN && x <= MAP_MAX && y >= MAP_MIN && y <= MAP_MAX) minMap = Math.min(minMap, raw[j * N + i]);
  }
  const h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = i * CELL, y = j * CELL;
    const edge = Math.min(x, y, WORLD - x, WORLD - y);
    const w = smoothstep(0, 550, edge);
    const v = Math.max(raw[j * N + i] - minMap, -15);
    h[j * N + i] = base + v * w;
  }

  const t = { seed, h, base };
  t.streams = computeStreams(t);
  t.woods = computeWoods(t, rng);
  return t;
}

export function heightAt(t, x, y) {
  if (x < 0 || y < 0 || x > WORLD || y > WORLD) return t.base;
  const gx = x / CELL, gy = y / CELL;
  const i = Math.min(N - 2, Math.floor(gx)), j = Math.min(N - 2, Math.floor(gy));
  const fx = gx - i, fy = gy - j;
  const a = t.h[j * N + i], b = t.h[j * N + i + 1], c = t.h[(j + 1) * N + i], d = t.h[(j + 1) * N + i + 1];
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
}

// ---------- Streams: fill hollows, route water downhill, keep the bigger channels ----------
function computeStreams(t) {
  const { h } = t;
  const filled = new Float32Array(h);
  const done = new Uint8Array(N * N);
  // priority flood from the edges (binary heap keyed on height)
  const heap = [];
  const push = (k) => {
    heap.push(k); let c = heap.length - 1;
    while (c > 0) { const p = (c - 1) >> 1; if (filled[heap[p]] <= filled[heap[c]]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last; let p = 0;
      for (;;) {
        const l = 2 * p + 1, r = l + 1; let m = p;
        if (l < heap.length && filled[heap[l]] < filled[heap[m]]) m = l;
        if (r < heap.length && filled[heap[r]] < filled[heap[m]]) m = r;
        if (m === p) break; [heap[p], heap[m]] = [heap[m], heap[p]]; p = m;
      }
    }
    return top;
  };
  for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) if (!done[k]) { done[k] = 1; push(k); }
  const nb = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while (heap.length) {
    const k = pop(); const i = k % N, j = (k / N) | 0;
    for (const [di, dj] of nb) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
      const kk = jj * N + ii; if (done[kk]) continue;
      done[kk] = 1; filled[kk] = Math.max(filled[kk], filled[k] + 0.01); push(kk);
    }
  }
  // flow direction (steepest descent on the filled surface)
  const down = new Int32Array(N * N).fill(-1);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i; let best = 0;
    for (const [di, dj] of nb) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= N || jj >= N) continue;
      const kk = jj * N + ii;
      const drop = (filled[k] - filled[kk]) / Math.hypot(di, dj);
      if (drop > best) { best = drop; down[k] = kk; }
    }
  }
  const order = Array.from({ length: N * N }, (_, k) => k).sort((a, b) => filled[b] - filled[a]);
  const acc = new Float32Array(N * N).fill(1);
  for (const k of order) if (down[k] >= 0) acc[down[k]] += acc[k];
  const threshold = 0.35e6 / (CELL * CELL); // catchment of about 0.35 km²
  const segs = [];
  const isStream = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) {
    if (acc[k] < threshold || down[k] < 0) continue;
    if (filled[k] - h[k] > 0.3) continue; // inside a filled hollow: no clear channel
    isStream[k] = 1;
    const i = k % N, j = (k / N) | 0, d = down[k];
    segs.push({ x1: i * CELL, y1: j * CELL, x2: (d % N) * CELL, y2: ((d / N) | 0) * CELL, w: acc[k] / threshold });
  }
  return { segs, isStream };
}

// ---------- Woodland: a few blobs on gentler ground, as on a real map ----------
function computeWoods(t, rng) {
  const noise = makeValueNoise(rng);
  const wood = new Uint8Array(N * N);
  const off = rng() * 100;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i;
    const gx = (t.h[k + 1] - t.h[k - 1]) / (2 * CELL), gy = (t.h[k + N] - t.h[k - N]) / (2 * CELL);
    if (Math.hypot(gx, gy) > 0.3 || t.streams.isStream[k]) continue;
    const n = noise(i / 22 + off, j / 22) * 0.7 + noise(i / 7, j / 7 + off) * 0.3;
    if (n > 0.42) wood[k] = 1;
  }
  return wood;
}

export function isWood(t, x, y) {
  const i = Math.round(x / CELL), j = Math.round(y / CELL);
  if (i < 0 || j < 0 || i >= N || j >= N) return false;
  return t.woods[j * N + i] === 1;
}

// ---------- Contours by marching squares over the map area ----------
export function traceContours(t, interval = CONTOUR_INTERVAL) {
  const i0 = Math.floor(MAP_MIN / CELL), i1 = Math.ceil(MAP_MAX / CELL);
  let lo = Infinity, hi = -Infinity;
  for (let j = i0; j <= i1; j++) for (let i = i0; i <= i1; i++) { const v = t.h[j * N + i]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const levels = [];
  for (let L = Math.ceil(lo / interval) * interval; L <= hi; L += interval) {
    const segs = [];
    for (let j = i0; j < i1; j++) for (let i = i0; i < i1; i++) {
      const a = t.h[j * N + i], b = t.h[j * N + i + 1], c = t.h[(j + 1) * N + i + 1], d = t.h[(j + 1) * N + i];
      const idx = (a > L ? 1 : 0) | (b > L ? 2 : 0) | (c > L ? 4 : 0) | (d > L ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      const x = i * CELL, y = j * CELL;
      const lerp = (p, q) => (L - p) / (q - p);
      const eB = () => [x + lerp(a, b) * CELL, y];            // bottom edge a-b
      const eR = () => [x + CELL, y + lerp(b, c) * CELL];     // right edge b-c
      const eT = () => [x + lerp(d, c) * CELL, y + CELL];     // top edge d-c
      const eL = () => [x, y + lerp(a, d) * CELL];            // left edge a-d
      const add = (p, q) => segs.push(p[0], p[1], q[0], q[1]);
      const centre = (a + b + c + d) / 4 > L;
      switch (idx) {
        case 1: case 14: add(eL(), eB()); break;
        case 2: case 13: add(eB(), eR()); break;
        case 3: case 12: add(eL(), eR()); break;
        case 4: case 11: add(eR(), eT()); break;
        case 6: case 9: add(eB(), eT()); break;
        case 7: case 8: add(eL(), eT()); break;
        case 5: if (centre) { add(eL(), eT()); add(eB(), eR()); } else { add(eL(), eB()); add(eR(), eT()); } break;
        case 10: if (centre) { add(eL(), eB()); add(eR(), eT()); } else { add(eL(), eT()); add(eB(), eR()); } break;
      }
    }
    levels.push({ level: L, index: Math.round(L / interval) % INDEX_EVERY === 0, segs });
  }
  return { levels, lo, hi };
}

// Highest points on the map: the summit for the trig pillar plus a few spot heights.
export function findPeaks(t, count = 5) {
  const i0 = Math.ceil(MAP_MIN / CELL) + 3, i1 = Math.floor(MAP_MAX / CELL) - 3;
  const peaks = [];
  const r = 6;
  for (let j = i0; j <= i1; j++) for (let i = i0; i <= i1; i++) {
    const v = t.h[j * N + i]; let top = true;
    for (let dj = -r; dj <= r && top; dj++) for (let di = -r; di <= r; di++) {
      if ((di || dj) && t.h[(j + dj) * N + i + di] > v) { top = false; break; }
    }
    if (top) peaks.push({ x: i * CELL, y: j * CELL, h: v });
  }
  peaks.sort((a, b) => b.h - a.h);
  const out = [];
  for (const p of peaks) if (out.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 500)) out.push(p);
  return out.slice(0, count);
}

// ---------- What can be seen from a spot ----------
// Returns the skyline (the highest angle reached by the land) in degrees, sampled across the field of view.
export function skyline(t, x, y, headingDeg, fovDeg = 70, samples = 29, range = 3200) {
  const eye = heightAt(t, x, y) + EYE_HEIGHT;
  const out = new Float32Array(samples);
  const dist = new Float32Array(samples);
  for (let s = 0; s < samples; s++) {
    const az = (headingDeg - fovDeg / 2 + (fovDeg * s) / (samples - 1)) * Math.PI / 180;
    const dx = Math.sin(az), dy = Math.cos(az);
    let best = -90;
    for (let d = 20; d <= range; d += d < 400 ? 10 : 25) {
      const ang = Math.atan2(heightAt(t, x + dx * d, y + dy * d) - eye, d) * 180 / Math.PI;
      if (ang > best) { best = ang; dist[s] = d; }
    }
    out[s] = best;
  }
  out.dist = dist;
  out.eye = eye;
  return out;
}
