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

// The landforms each lesson is built around. Each returns a list of (stretched, rotated) bumps and dips.
function buildFeatures(form, rand, inner, rng, busy) {
  const f = [];
  const C = (MAP_MIN + MAP_MAX) / 2;
  const near = (m) => C + rand(-m, m);
  const spur = (cx, cy, amp, sx, ang, strong = false) => {
    const dist = sx * (strong ? rand(0.8, 1.1) : rand(0.9, 1.4));
    f.push({ spur: true, cx: cx + Math.cos(ang) * dist, cy: cy + Math.sin(ang) * dist,
      amp: amp * (strong ? rand(0.45, 0.6) : rand(0.3, 0.45)), sx: rand(320, 520), sy: rand(90, 140), rot: ang });
  };
  const valley = (cx, cy, rot, amp = rand(30, 60)) =>
    f.push({ valley: true, cx, cy, amp: -amp, sx: rand(900, 1400), sy: rand(120, 200), rot });
  switch (form) {
    case 'hill': { // one clear, rounded hill
      f.push({ cx: near(250), cy: near(250), amp: rand(150, 220), sx: rand(420, 560), sy: 0, rot: rand(0, Math.PI) });
      f[0].sy = f[0].sx * rand(0.75, 1);
      break;
    }
    case 'valley': { // two long ridges with a valley and stream between them
      const rot = rand(0, Math.PI), cs = Math.cos(rot + Math.PI / 2), sn = Math.sin(rot + Math.PI / 2);
      const gap = rand(550, 700), cx = near(150), cy = near(150);
      for (const side of [-1, 1]) {
        f.push({ cx: cx + cs * gap * side, cy: cy + sn * gap * side, amp: rand(110, 170), sx: rand(1100, 1500), sy: rand(260, 340), rot });
      }
      valley(cx, cy, rot, rand(40, 60));
      break;
    }
    case 'spur': { // a hill with two or three spurs reaching out
      const cx = near(250), cy = near(250), amp = rand(160, 210), sx = rand(320, 420);
      f.push({ cx, cy, amp, sx, sy: sx * rand(0.8, 1), rot: rand(0, Math.PI) });
      const n = 3 + Math.floor(rng() * 2), a0 = rand(0, Math.PI * 2);
      for (let i = 0; i < n; i++) spur(cx, cy, amp, sx, a0 + (i * Math.PI * 2) / n + rand(-0.4, 0.4), true);
      break;
    }
    case 'saddle': { // two summits joined by a lower col
      const rot = rand(0, Math.PI), half = rand(560, 660), cx = near(120), cy = near(120);
      const cs = Math.cos(rot), sn = Math.sin(rot);
      const amp = rand(160, 210);
      f.push({ cx: cx + cs * half, cy: cy + sn * half, amp, sx: rand(250, 310), sy: rand(260, 330), rot });
      f.push({ cx: cx - cs * half, cy: cy - sn * half, amp: amp * rand(0.8, 1.05), sx: rand(250, 310), sy: rand(260, 330), rot });
      f.push({ cx, cy, amp: amp * rand(0.25, 0.35), sx: half * 0.9, sy: rand(140, 200), rot });
      break;
    }
    case 'steep': { // a hill with one steep face and one long gentle slope
      const rot = rand(0, Math.PI * 2);
      f.push({ cx: near(200), cy: near(200), amp: rand(170, 230), sx: rand(650, 800), sxBack: rand(130, 180), sy: rand(450, 600), rot });
      break;
    }
    case 'crags': { // crags and a lake, in one of several layouts so each map is different
      const lake = (x, y, r = rand(150, 220)) => f.push({ type: 'lake', cx: x, cy: y, r, amp: 0, sx: 0, sy: 0, rot: 0 });
      // a crag at (x, y) whose high side faces direction `up` (radians)
      const crag = (x, y, up, len = rand(220, 380), amp = rand(40, 65)) =>
        f.push({ type: 'step', cx: x, cy: y, rot: up - Math.PI / 2, amp, width: rand(6, 9), len });
      const layout = Math.floor(rng() * 4);
      if (layout === 0) { // a hill ringed by a band of crags, lake out on the low ground
        const cx = near(250), cy = near(250), amp = rand(140, 190), sx = rand(380, 480);
        f.push({ cx, cy, amp, sx, sy: sx * rand(0.75, 1), rot: rand(0, Math.PI) });
        const n = 1 + Math.floor(rng() * 2);
        for (let i = 0; i < n; i++) {
          const ang = rand(0, Math.PI * 2), d = sx * rand(0.5, 0.8);
          crag(cx + Math.cos(ang) * d, cy + Math.sin(ang) * d, ang + Math.PI);
        }
        const la = rand(0, Math.PI * 2), ld = rand(770, 990);
        lake(C + Math.cos(la) * ld, C + Math.sin(la) * ld);
      } else if (layout === 1) { // an escarpment: one long crag edge, gentle slope behind, lake below the edge
        const up = rand(0, Math.PI * 2), ex = near(200), ey = near(200);
        // built from three overlapping pieces at slightly different angles, so the edge bends like a real one
        const amp = rand(55, 80);
        for (const k of [-1, 0, 1]) {
          const along = up + Math.PI / 2, d = k * rand(380, 460), bend = up + rand(-0.35, 0.35);
          const push = rand(-60, 60);
          crag(ex + Math.cos(along) * d + Math.cos(up) * push, ey + Math.sin(along) * d + Math.sin(up) * push, bend, rand(260, 320), amp * rand(0.8, 1.0));
        }
        f.push({ cx: ex + Math.cos(up) * 650, cy: ey + Math.sin(up) * 650, amp: rand(60, 100), sx: rand(900, 1200), sy: rand(500, 700), rot: up + Math.PI / 2 });
        const side = rand(-350, 350), off = rand(420, 600);
        lake(ex - Math.cos(up) * off - Math.sin(up) * side, ey - Math.sin(up) * off + Math.cos(up) * side);
      } else if (layout === 2) { // a corrie: a mountain with a hollow cut into one side, crags all round it and a tarn inside
        const cx = near(200), cy = near(200), amp = rand(170, 220), sx = rand(520, 640);
        f.push({ cx, cy, amp, sx, sy: sx * rand(0.8, 1), rot: rand(0, Math.PI) });
        const out = rand(0, Math.PI * 2), hd = sx * rand(0.55, 0.7);
        const hx = cx + Math.cos(out) * hd, hy = cy + Math.sin(out) * hd;
        f.push({ cx: hx, cy: hy, amp: -amp * rand(0.45, 0.6), sx: rand(300, 380), sy: rand(260, 330), rot: out });
        for (const turn of [-1.4, -0.45, 0.45, 1.4]) { // crags around the back of the hollow, high side away from it
          if (rng() < 0.2) continue;
          const a2 = out + Math.PI + turn, r2 = rand(230, 290);
          crag(hx + Math.cos(a2) * r2, hy + Math.sin(a2) * r2, a2, rand(150, 230), rand(35, 55));
        }
        lake(hx + Math.cos(out) * 60, hy + Math.sin(out) * 60, rand(130, 170));
      } else { // two hills, one craggy, with a lake in the low ground between them
        const ang = rand(0, Math.PI * 2), gap = rand(650, 850);
        const ax = C + Math.cos(ang) * gap / 2 + rand(-150, 150), ay = C + Math.sin(ang) * gap / 2 + rand(-150, 150);
        const bx = C - Math.cos(ang) * gap / 2 + rand(-150, 150), by = C - Math.sin(ang) * gap / 2 + rand(-150, 150);
        const sa = rand(340, 440);
        f.push({ cx: ax, cy: ay, amp: rand(150, 200), sx: sa, sy: sa * rand(0.7, 1), rot: rand(0, Math.PI) });
        f.push({ cx: bx, cy: by, amp: rand(90, 140), sx: rand(320, 420), sy: rand(250, 350), rot: rand(0, Math.PI) });
        const ca = ang + rand(-1.2, 1.2), d = sa * rand(0.5, 0.7);
        crag(ax + Math.cos(ca) * d, ay + Math.sin(ca) * d, ca + Math.PI);
        const perp = ang + Math.PI / 2, sd = rand(250, 400) * (rng() < 0.5 ? 1 : -1);
        lake((ax + bx) / 2 + Math.cos(perp) * sd, (ay + by) / 2 + Math.sin(perp) * sd);
      }
      break;
    }
    default: { // mixed: several hills, spurs and valleys
      const nHills = (busy ? 3 : 2) + Math.floor(rng() * 3);
      for (let i = 0; i < nHills; i++) {
        const cx = inner(300), cy = inner(300), amp = rand(70, 200), sx = rand(250, 520);
        const h = { cx, cy, amp, sx, sy: sx * rand(0.45, 1), rot: rand(0, Math.PI) };
        if (busy && rng() < 0.3) h.sxBack = sx * rand(0.3, 0.5);
        f.push(h);
        if (rng() < 0.75) spur(cx, cy, amp, sx, rand(0, Math.PI * 2));
      }
      const nValleys = 1 + Math.floor(rng() * 2);
      for (let i = 0; i < nValleys; i++) valley(inner(500), inner(500), rand(0, Math.PI));
    }
  }
  // lakes dig a hollow; the water is added after the heights are known
  for (const q of f) if (q.type === 'lake') { q.sx = q.r * 1.25; q.sy = q.r * 0.8; q.rot = rand(0, Math.PI); }
  // a little background relief so simple lessons don't sit on a billiard table
  if (form !== 'mixed') {
    for (let i = 0; i < 3; i++) f.push({ cx: inner(0), cy: inner(0), amp: rand(10, 30), sx: rand(250, 450), sy: rand(200, 400), rot: rand(0, Math.PI) });
  }
  return f;
}

// The landform a level is about, as places on the map worth looking at.
// spots: where to look; summits (saddle only): the two hilltops either side of the col.
function landformOf(form, features, t) {
  const spot = (f) => ({ x: f.cx, y: f.cy, rot: f.rot });
  const onMap = (p) => p.x > MAP_MIN && p.x < MAP_MAX && p.y > MAP_MIN && p.y < MAP_MAX;
  switch (form) {
    case 'hill': case 'steep': return { form, spots: [spot(features[0])] };
    case 'saddle': return { form, spots: [spot(features[2])], summits: [spot(features[0]), spot(features[1])] };
    case 'spur': return { form, spots: features.filter((f) => f.spur).map(spot).filter(onMap) };
    case 'valley': { // points along the valley floor
      const v = features.find((f) => f.valley), spots = [];
      for (let d = -1000; d <= 1000; d += 200) spots.push({ x: v.cx + v.cos * d, y: v.cy + v.sin * d, rot: v.rot });
      return { form, spots: spots.filter(onMap) };
    }
    case 'crags': return { form, spots: [] }; // lakes and crags are found from the ground itself
    default: return { form: 'mixed', spots: findPeaks(t, 3) };
  }
}

// Builds a random landscape: a few hills (some with spurs), a valley or two, and gentle noise.
export function generateTerrain(seed, opts = {}) {
  const rng = makeRng('terrain:' + (opts.form || 'mixed') + ':' + seed);
  const noise = makeValueNoise(rng);
  const rand = (a, b) => a + rng() * (b - a);
  const inner = (m) => rand(MAP_MIN + m, MAP_MAX - m);

  const features = buildFeatures(opts.form || 'mixed', rand, inner, rng, opts.busy);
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
        if (f.type === 'lake') continue;
        if (f.type === 'step') { // a crag: a sharp rise across v, fading out along u
          h += f.amp / (1 + Math.exp(-v / f.width)) * Math.exp(-0.5 * (u * u) / (f.len * f.len));
          continue;
        }
        const sx = u < 0 && f.sxBack ? f.sxBack : f.sx; // sxBack makes one side steeper
        h += f.amp * Math.exp(-0.5 * ((u * u) / (sx * sx) + (v * v) / (f.sy * f.sy)));
      }
      let n = 0, amp = 1, freq = 1 / 900;
      for (let o = 0; o < 4; o++) { n += amp * noise(x * freq, y * freq); amp *= 0.5; freq *= 2; }
      h += n * (opts.noise ?? 18);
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
  t.lake = new Uint8Array(N * N);
  for (const f of features) if (f.type === 'lake') fillLake(t, f);
  t.cliff = computeCliffs(t);
  t.streams = computeStreams(t);
  t.woods = computeWoods(t, rng, opts.woods ?? 0.42);
  t.hMax = t.h.reduce((m, v) => Math.max(m, v), t.base); // lets skyline() stop looking early
  t.landform = landformOf(opts.form || 'mixed', features, t);
  t.contours = traceContours(t); // shared by the map, the 3D labels and the worksheet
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
  const order = new Uint32Array(N * N).map((_, k) => k).sort((a, b) => filled[b] - filled[a]);
  const acc = new Float32Array(N * N).fill(1);
  for (const k of order) if (down[k] >= 0) acc[down[k]] += acc[k];
  const threshold = 0.35e6 / (CELL * CELL); // catchment of about 0.35 km²
  const segs = [];
  const isStream = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) {
    if (acc[k] < threshold || down[k] < 0 || t.lake[k]) continue;
    if (filled[k] - h[k] > 0.3) continue; // inside a filled hollow: no clear channel
    isStream[k] = 1;
    const i = k % N, j = (k / N) | 0, d = down[k];
    segs.push({ x1: i * CELL, y1: j * CELL, x2: (d % N) * CELL, y2: ((d / N) | 0) * CELL, w: acc[k] / threshold });
  }
  return { segs, isStream };
}

// ---------- Lakes: fill the hollow with water to a level just below where it would spill ----------
function fillLake(t, f) {
  // an oval hollow: the water level sits just below the lowest point of the rim around it
  const cs = Math.cos(f.rot), sn = Math.sin(f.rot);
  const dist = (x, y) => {
    const dx = x - f.cx, dy = y - f.cy;
    const u = (dx * cs + dy * sn) / f.sx, v = (-dx * sn + dy * cs) / f.sy;
    return Math.hypot(u, v);
  };
  const i0 = Math.max(1, Math.floor((f.cx - f.sx * 1.4) / CELL)), i1 = Math.min(N - 2, Math.ceil((f.cx + f.sx * 1.4) / CELL));
  const j0 = Math.max(1, Math.floor((f.cy - f.sx * 1.4) / CELL)), j1 = Math.min(N - 2, Math.ceil((f.cy + f.sx * 1.4) / CELL));
  let rim = Infinity;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const d = dist(i * CELL, j * CELL);
    if (d >= 1.0 && d <= 1.3) rim = Math.min(rim, t.h[j * N + i]);
  }
  if (!isFinite(rim)) return;
  let level = rim - 1.5;
  if (level % CONTOUR_INTERVAL < 1.5 || level % CONTOUR_INTERVAL > 8.5) level -= 2.5;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const k = j * N + i, d = dist(i * CELL, j * CELL);
    if (d < 1.0) { t.h[k] = level; t.lake[k] = 1; }
    else if (d < 1.3) t.h[k] = Math.max(t.h[k], level + 0.4 + (d - 1) * 10); // a gentle shore
  }
  t.lakeLevel = level;
}

// Crags and cliffs: ground steeper than about 45 degrees
function computeCliffs(t) {
  const cliff = new Uint8Array(N * N);
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i;
    const gx = (t.h[k + 1] - t.h[k - 1]) / (2 * CELL), gy = (t.h[k + N] - t.h[k - N]) / (2 * CELL);
    if (Math.hypot(gx, gy) > 0.95 && !t.lake[k]) cliff[k] = 1;
  }
  // the cut-in lake shore is not a crag: clear anything within a few cells of water
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    if (!t.lake[j * N + i]) continue;
    for (let b = -3; b <= 3; b++) for (let a = -3; a <= 3; a++) {
      const ii = i + a, jj = j + b;
      if (ii >= 0 && jj >= 0 && ii < N && jj < N) cliff[jj * N + ii] = 0;
    }
  }
  return cliff;
}

// ---------- Woodland: a few blobs on gentler ground, as on a real map ----------
function computeWoods(t, rng, threshold) {
  const noise = makeValueNoise(rng);
  const wood = new Uint8Array(N * N);
  const off = rng() * 100;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i;
    const gx = (t.h[k + 1] - t.h[k - 1]) / (2 * CELL), gy = (t.h[k + N] - t.h[k - N]) / (2 * CELL);
    if (Math.hypot(gx, gy) > 0.3 || t.streams.isStream[k] || t.lake[k]) continue;
    const n = noise(i / 22 + off, j / 22) * 0.7 + noise(i / 7, j / 7 + off) * 0.3;
    // 1 = coniferous, 2 = broadleaf: whole woods tend to be one kind, like plantations
    if (n > threshold) wood[k] = noise(i / 45 + 50, j / 45 + off) > 0 ? 1 : 2;
  }
  return wood;
}

export function isWood(t, x, y) {
  const i = Math.round(x / CELL), j = Math.round(y / CELL);
  if (i < 0 || j < 0 || i >= N || j >= N) return false;
  return t.woods[j * N + i] > 0;
}

// ---------- Contours by marching squares over the map area ----------
export function traceContours(t, interval = CONTOUR_INTERVAL) {
  const i0 = Math.floor(MAP_MIN / CELL), i1 = Math.ceil(MAP_MAX / CELL);
  let lo = Infinity, hi = -Infinity;
  for (let j = i0; j <= i1; j++) for (let i = i0; i <= i1; i++) { const v = t.h[j * N + i]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const levels = [];
  const first = Math.ceil(lo / interval) * interval;
  for (let L = first; L <= hi; L += interval) {
    levels.push({ level: L, index: Math.round(L / interval) % INDEX_EVERY === 0, segs: [] });
  }
  // One pass over the cells; each cell only visits the few levels that cross it.
  for (let j = i0; j < i1; j++) for (let i = i0; i < i1; i++) {
    const a = t.h[j * N + i], b = t.h[j * N + i + 1], c = t.h[(j + 1) * N + i + 1], d = t.h[(j + 1) * N + i];
    const cmin = Math.min(a, b, c, d), cmax = Math.max(a, b, c, d);
    const x = i * CELL, y = j * CELL;
    for (let n = Math.max(0, Math.ceil((cmin - first) / interval) - 1); n < levels.length; n++) {
      const L = levels[n].level;
      if (L >= cmax) break;
      const idx = (a > L ? 1 : 0) | (b > L ? 2 : 0) | (c > L ? 4 : 0) | (d > L ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      const segs = levels[n].segs;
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
// Is (bx, by, bH) in sight from (ax, ay, aEye)? near: ignore the last stretch before the target, in metres,
// so a rounded hill still counts as seen when its own shoulder hides the very top.
export function canSee(t, ax, ay, aEye, bx, by, bH, near = 0) {
  const d = Math.hypot(bx - ax, by - ay);
  const steps = Math.ceil(d / 20);
  for (let s = 1; s < steps; s++) {
    const f = s / steps;
    if (d * (1 - f) < near) break;
    const line = aEye + (bH - aEye) * f;
    if (heightAt(t, ax + (bx - ax) * f, ay + (by - ay) * f) > line + 1) return false;
  }
  return true;
}

// Degrees from the way you're facing to a place: -180..180, negative = left
export function relBearing(from, x, y) {
  const b = (Math.atan2(x - from.x, y - from.y) * 180) / Math.PI;
  return ((b - from.heading + 540) % 360) - 180;
}

// How well a view shows the level's landform: 0 not at all, 1 it's there, 2 a textbook view of it.
export function landformSeen(t, x, y, heading, eye) {
  const L = t.landform, pin = { x, y, heading };
  const a = heading * Math.PI / 180;
  const framed = (p, within, min, max, near) => {
    const d = Math.hypot(p.x - x, p.y - y);
    return d >= min && d <= max && Math.abs(relBearing(pin, p.x, p.y)) <= within
      && canSee(t, x, y, eye, p.x, p.y, heightAt(t, p.x, p.y) + 2, near);
  };
  // looking across a ridge or slope shows its shape better than looking along it
  const sideOn = (p) => Math.abs(Math.sin(a) * Math.cos(p.rot) + Math.cos(a) * Math.sin(p.rot)) < 0.6;
  switch (L.form) {
    case 'crags': return 0;
    case 'valley': {
      const n = L.spots.filter((p) => framed(p, 32, 150, 2400, 0)).length;
      return n >= 5 ? 2 : n >= 3 ? 1 : 0;
    }
    case 'saddle': {
      if (!framed(L.spots[0], 30, 250, 2400, 100)) return 0;
      const n = L.summits.filter((p) => framed(p, 34, 300, 2600, 350)).length;
      return n;
    }
    case 'spur': {
      const seen = L.spots.filter((p) => framed(p, 28, 250, 1800, 120));
      return !seen.length ? 0 : seen.some(sideOn) ? 2 : 1;
    }
    case 'steep': return !framed(L.spots[0], 26, 450, 2400, 350) ? 0 : sideOn(L.spots[0]) ? 2 : 1;
    default: return L.spots.some((p) => framed(p, 26, 450, 2400, 350)) ? 1 : 0;
  }
}

// Returns the skyline (the highest angle reached by the land) in degrees, sampled across the field of view.
export function skyline(t, x, y, headingDeg, fovDeg = 70, samples = 29, range = 3200) {
  // This runs hundreds of times per round, so it compares rise/distance (the same order as the
  // angle) and only works out the angle once per direction.
  const eye = heightAt(t, x, y) + EYE_HEIGHT;
  // Nothing is higher than the highest point, so once even that would sit below the best
  // slope found so far, no further sample along this direction can beat it: stop early.
  const above = t.hMax - eye;
  const out = new Float32Array(samples);
  const dist = new Float32Array(samples);
  for (let s = 0; s < samples; s++) {
    const az = (headingDeg - fovDeg / 2 + (fovDeg * s) / (samples - 1)) * Math.PI / 180;
    const dx = Math.sin(az), dy = Math.cos(az);
    let best = -Infinity, bestRise = 0, bestD = 0;
    for (let d = 20; d <= range; d += d < 400 ? 10 : 25) {
      const rise = heightAt(t, x + dx * d, y + dy * d) - eye;
      const slope = rise / d;
      if (slope > best) { best = slope; bestRise = rise; bestD = d; }
      if (above >= 0 ? above <= best * d : above <= best * range) break;
    }
    dist[s] = bestD;
    out[s] = Math.atan2(bestRise, bestD) * 180 / Math.PI;
  }
  out.dist = dist;
  out.eye = eye;
  return out;
}

// ---------- grid references (made-up OS-style numbers: 1 km squares 42-44 east, 17-19 north) ----------
export const GRID_E0 = 42, GRID_N0 = 17;
// 6-figure grid reference, e.g. "428 183": easting first ("along the corridor"), then northing ("up the stairs")
export function gridRef(x, y) {
  const e = Math.floor((GRID_E0 + (x - MAP_MIN) / 1000) * 10);
  const n = Math.floor((GRID_N0 + (y - MAP_MIN) / 1000) * 10);
  return `${e} ${n}`;
}
export const bearing3 = (deg) => String(Math.round(((deg % 360) + 360) % 360) % 360).padStart(3, '0') + '°';
