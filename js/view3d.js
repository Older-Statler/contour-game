// The "what you see" panel: the same landscape drawn in 3D from a pin.
// Rendered on demand (one frame per view), so it can afford shadows and detailed trees.

import * as THREE from '../vendor/three.module.min.js';
import { N, CELL, WORLD, EYE_HEIGHT, CONTOUR_INTERVAL, INDEX_EVERY, heightAt } from './terrain.js';
import { FOV } from './rounds.js';
import { makeRng } from './rng.js';

const UP = 2;                       // the 3D mesh is twice as fine as the height grid (10 m)
const M = (N - 1) * UP + 1;
const FINE = CELL / UP;
const HORIZON = new THREE.Color(0xd9e4ec);
const ZENITH = new THREE.Color(0x5d8fc9);
// afternoon sun from the south-west, fairly low so slopes and hollows show up
const SUN_DIR = new THREE.Vector3(-0.62, 0.52, 0.58).normalize();

// ---------- smooth height sampling (Catmull-Rom) for the finer mesh ----------
function cubic(p0, p1, p2, p3, t) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}
function smoothHeight(t, x, y) {
  const gx = Math.min(N - 1.001, Math.max(0, x / CELL)), gy = Math.min(N - 1.001, Math.max(0, y / CELL));
  const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, h = t.h;
  // clamped column offsets, worked out once rather than for each of the 16 samples
  const c0 = Math.max(0, i - 1), c1 = i, c2 = Math.min(N - 1, i + 1), c3 = Math.min(N - 1, i + 2);
  const row = (jj) => {
    const o = Math.min(N - 1, Math.max(0, jj)) * N;
    return cubic(h[o + c0], h[o + c1], h[o + c2], h[o + c3], fx);
  };
  return cubic(row(j - 1), row(j), row(j + 1), row(j + 2), fy);
}

// tiny value noise for colour patches
function makeNoise(seed) {
  const rng = makeRng(seed), S = 64, g = new Float32Array(S * S);
  for (let i = 0; i < g.length; i++) g[i] = rng();
  const at = (i, j) => g[((j % S + S) % S) * S + ((i % S + S) % S)];
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

// ---------- geometry helpers ----------
function merge(parts) {
  // parts: [{ geo, color: THREE.Color }] -> one non-indexed geometry with vertex colours
  let count = 0;
  const flat = parts.map((p) => { const g = p.geo.index ? p.geo.toNonIndexed() : p.geo; count += g.attributes.position.count; return { g, color: p.color }; });
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  let o = 0;
  for (const { g, color } of flat) {
    g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    for (let k = 0; k < g.attributes.position.count; k++) { col[(o + k) * 3] = color.r; col[(o + k) * 3 + 1] = color.g; col[(o + k) * 3 + 2] = color.b; }
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function lumpy(geo, rng, amount) {
  // push vertices in and out so crowns aren't perfect balls; keep shared vertices together
  const p = geo.attributes.position, seen = new Map();
  for (let k = 0; k < p.count; k++) {
    const key = `${p.getX(k).toFixed(3)},${p.getY(k).toFixed(3)},${p.getZ(k).toFixed(3)}`;
    if (!seen.has(key)) seen.set(key, 1 + (rng() - 0.5) * amount);
    const f = seen.get(key);
    p.setXYZ(k, p.getX(k) * f, p.getY(k) * f, p.getZ(k) * f);
  }
  return geo;
}

function conifer() {
  // a spruce: thin trunk and five stacked tiers that narrow to a point (about 1 unit tall)
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.018, 0.03, 0.25, 6); trunk.translate(0, 0.125, 0);
  parts.push({ geo: trunk, color: new THREE.Color(0x4a3526) });
  const tiers = 5;
  for (let i = 0; i < tiers; i++) {
    const f = i / (tiers - 1);
    const r = 0.25 - f * 0.17, h = 0.3 - f * 0.1, y = 0.12 + f * 0.62;
    const cone = new THREE.ConeGeometry(r, h, 9, 1, true);
    cone.translate(0, y + h / 2, 0);
    const shade = new THREE.Color(0x24452a).lerp(new THREE.Color(0x3a6334), f * 0.8);
    parts.push({ geo: cone, color: shade });
  }
  return merge(parts);
}

function broadleaf(seed) {
  // an oak-like tree: short trunk and a crown built from several lumpy blobs (about 1 unit tall)
  const rng = makeRng('leaf' + seed);
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.03, 0.05, 0.45, 6); trunk.translate(0, 0.225, 0);
  parts.push({ geo: trunk, color: new THREE.Color(0x4d3b2a) });
  const blobs = [[0, 0.62, 0, 0.3], [0.17, 0.55, 0.06, 0.22], [-0.15, 0.57, -0.08, 0.23], [0.03, 0.8, -0.04, 0.22], [-0.05, 0.52, 0.17, 0.2]];
  blobs.forEach(([x, y, z, r], n) => {
    const g = lumpy(new THREE.IcosahedronGeometry(r, 1), rng, 0.35);
    g.translate(x, y, z);
    parts.push({ geo: g, color: new THREE.Color(0x3e6a2c).lerp(new THREE.Color(0x5c8a3a), n / 5) });
  });
  return merge(parts);
}

export class LandscapeView {
  constructor(canvas) {
    this.canvas = canvas;
    this.labelLayer = canvas.parentElement.querySelector('.labels');
    this.contourStrength = { value: 0 };
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false; // only redraw shadows when the landscape changes

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(HORIZON, 1200, 16000);
    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 1, 40000);

    this.scene.add(new THREE.HemisphereLight(0xd6e6f7, 0x56643a, 1.15));
    const sun = this.sun = new THREE.DirectionalLight(0xfff1d8, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const half = WORLD * 0.55;
    Object.assign(sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 10, far: 12000 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 1.2;
    this.scene.add(sun, sun.target);

    this.scene.add(this.makeSky());
    this.scene.add(this.makeDistantHills());
    const ground = new THREE.Mesh(new THREE.CircleGeometry(30000, 64), new THREE.MeshLambertMaterial({ color: 0x5f7a3c }));
    ground.rotation.x = -Math.PI / 2;
    this.ground = ground;
    this.scene.add(ground);
  }

  makeSky() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: ZENITH }, bottom: { value: HORIZON }, sun: { value: SUN_DIR } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 sun; varying vec3 vDir;
        void main(){ float h = max(vDir.y, 0.0); vec3 c = mix(bottom, top, pow(h, 0.55));
          float s = max(dot(normalize(vDir), sun), 0.0); c += vec3(1.0,0.92,0.75) * pow(s, 24.0) * 0.35;
          gl_FragColor = vec4(c, 1.0); }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(35000, 32, 16), mat);
    this.sky = sky;
    return sky;
  }

  // a hazy ring of far-off hills so the horizon isn't a flat edge (well beyond the map)
  makeDistantHills() {
    const noise = makeNoise('distant');
    const seg = 256, rings = 10, inner = 7000, outer = 22000;
    const pos = [], idx = [];
    for (let r = 0; r <= rings; r++) {
      const d = inner + ((outer - inner) * r) / rings;
      for (let s = 0; s <= seg; s++) {
        const a = (s / seg) * Math.PI * 2;
        const rise = Math.sin((r / rings) * Math.PI); // zero at both edges of the ring
        const h = rise * (60 + 260 * noise(Math.cos(a) * 6 + 20, Math.sin(a) * 6 + 20) + 120 * noise(Math.cos(a) * 17 + 5, Math.sin(a) * 17 + r * 0.3));
        pos.push(WORLD / 2 + Math.cos(a) * d, h, -WORLD / 2 + Math.sin(a) * d);
      }
    }
    for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) {
      const a = r * (seg + 1) + s, b = a + 1, c = a + seg + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x55703c, side: THREE.DoubleSide }));
    this.distant = mesh;
    return mesh;
  }

  grassTexture() {
    if (this._grass) return this._grass;
    const size = 256, cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
    const rng = makeRng('grass');
    g.fillStyle = '#dcdcdc'; g.fillRect(0, 0, size, size);
    // soft blotches, then lots of short blades
    for (let n = 0; n < 60; n++) {
      const v = 200 + Math.floor(rng() * 50);
      g.fillStyle = `rgba(${v},${v},${v},0.35)`;
      g.beginPath(); g.arc(rng() * size, rng() * size, 8 + rng() * 22, 0, Math.PI * 2); g.fill();
    }
    for (let n = 0; n < 9000; n++) {
      const v = 150 + Math.floor(rng() * 105);
      g.strokeStyle = `rgb(${v},${v},${v})`;
      g.lineWidth = 1;
      const x = rng() * size, y = rng() * size, a = -Math.PI / 2 + (rng() - 0.5) * 1.2, l = 2 + rng() * 4;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this._grass = tex;
    return tex;
  }

  terrainMaterial() {
    if (this._terrainMat) return this._terrainMat; // one material for every landscape, so its shader is built once
    const mat = this._terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: this.grassTexture(), roughness: 0.97, metalness: 0 });
    // sample the grass texture at two scales so the repeat doesn't show
    // contour overlay: draws a line wherever the height crosses a multiple of 10 m (thicker every 50 m)
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uContours = this.contourStrength;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vHeight;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeight = position.y;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vHeight;\nuniform float uContours;')
        .replace('#include <map_fragment>', `
        vec4 g1 = texture2D( map, vMapUv );
        vec4 g2 = texture2D( map, vMapUv * 0.137 + 0.31 );
        diffuseColor.rgb *= mix(g1.rgb, g2.rgb, 0.45) * 1.12;`)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if (uContours > 0.0) {
          float d = vHeight / ${CONTOUR_INTERVAL.toFixed(1)};
          float w = fwidth(d);
          float f = abs(fract(d - 0.5) - 0.5) / max(w, 1e-4);
          bool idx = abs(fract(vHeight / ${(CONTOUR_INTERVAL * INDEX_EVERY).toFixed(1)} - 0.5) - 0.5) * ${INDEX_EVERY.toFixed(1)} < 0.5;
          float px = idx ? 3.0 : 1.7;
          float line = 1.0 - smoothstep(px * 0.5, px * 0.5 + 1.0, f);
          float fade = 1.0 - smoothstep(0.18, 0.45, w); // drop lines where they'd crowd together far away
          vec3 col = idx ? vec3(0.72, 0.30, 0.05) : vec3(0.86, 0.45, 0.12);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, col, line * fade * uContours);
        }`);
    };
    return mat;
  }

  setTerrain(t) {
    this.terrain = t;
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
    const H = new Float32Array(M * M);
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      H[j * M + i] = smoothHeight(t, i * FINE, j * FINE);
      // lake bed sits a little below the water surface
      if (t.lake && t.lake[Math.round(j / UP) * N + Math.round(i / UP)]) H[j * M + i] = Math.min(H[j * M + i], t.lakeLevel - 1.5);
    }
    this.H = H;
    this.addWater(t);

    const pos = new Float32Array(M * M * 3), col = new Float32Array(M * M * 3), uv = new Float32Array(M * M * 2);
    const patches = makeNoise('fields:' + t.seed), moor = makeNoise('moor:' + t.seed);
    let lo = Infinity, hi = -Infinity;
    for (const v of H) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pasture = [new THREE.Color(0x5a8a32), new THREE.Color(0x628f35), new THREE.Color(0x56852f), new THREE.Color(0x67903a), new THREE.Color(0x5d8a30)];
    const rough = new THREE.Color(0x8d9a4f), heather = new THREE.Color(0x857257), rock = new THREE.Color(0x8f897c);
    const water = new THREE.Color(0x46709c), c = new THREE.Color(), c2 = new THREE.Color();
    const at = (i, j) => H[Math.min(M - 1, Math.max(0, j)) * M + Math.min(M - 1, Math.max(0, i))];
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      const k = j * M + i, h = H[k], x = i * FINE, y = j * FINE;
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -y;
      uv[k * 2] = x / 18; uv[k * 2 + 1] = y / 18;
      // fields: irregular patches of slightly different greens, blended softly
      const wx = x + (patches(x / 250, y / 250) - 0.5) * 220, wy = y + (patches(y / 250 + 9, x / 250) - 0.5) * 220;
      const fx = Math.floor(wx / 230), fy = Math.floor(wy / 190);
      c.copy(pasture[((fx * 7 + fy * 13) % 5 + 5) % 5]);
      c.lerp(c2.copy(pasture[0]), 0.35 + 0.35 * patches(x / 90 + 3, y / 90));
      // rough grass then heather moorland as you climb
      const f = (h - lo) / Math.max(1, hi - lo) + (moor(x / 300, y / 300) - 0.5) * 0.25;
      if (f > 0.45) c.lerp(c2.copy(rough), Math.min(1, (f - 0.45) / 0.25));
      if (f > 0.75) c.lerp(c2.copy(heather), Math.min(0.5, (f - 0.75) / 0.2));
      // steep ground shows rock
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * FINE), gy = (at(i, j + 1) - at(i, j - 1)) / (2 * FINE);
      const slope = Math.hypot(gx, gy);
      c.lerp(c2.copy(rock), Math.min(0.85, Math.max(0, (slope - 0.42) * 2.2)));
      // hollows darker, ridges lighter: gives the hills their shape
      const R = 4;
      const around = (at(i + R, j) + at(i - R, j) + at(i, j + R) + at(i, j - R)) / 4;
      const curve = around - h; // + in hollows, - on ridges
      c.multiplyScalar(1 - Math.max(-0.14, Math.min(0.22, curve * 0.035)));
      const gi = Math.round(i / UP), gj = Math.round(j / UP);
      if (t.streams.isStream[gj * N + gi]) c.lerp(c2.copy(water), 0.8);
      if (t.woods[gj * N + gi]) c.multiplyScalar(0.7); // shade under trees
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
    const idx = new Uint32Array((M - 1) * (M - 1) * 6);
    let p = 0;
    for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) {
      const a = j * M + i, b = a + 1, d = a + M, e = d + 1;
      idx[p++] = a; idx[p++] = b; idx[p++] = d;
      idx[p++] = b; idx[p++] = e; idx[p++] = d;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    this.mesh = new THREE.Mesh(geo, this.terrainMaterial());
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.scene.add(this.mesh);
    this.ground.position.set(WORLD / 2, t.base - 3, -WORLD / 2);
    this.distant.position.y = t.base - 3;

    const centre = new THREE.Vector3(WORLD / 2, t.base, -WORLD / 2);
    this.sun.target.position.copy(centre);
    this.sun.position.copy(centre).addScaledVector(SUN_DIR, 6000);
    this.addTrees(t);
    this.renderer.shadowMap.needsUpdate = true;
    // candidate spots for height labels along the thicker 50 m contours
    this.labelSpots = [];
    for (const L of t.contours.levels) {
      if (!L.index) continue;
      for (let i = 0; i < L.segs.length; i += 4 * 3) {
        this.labelSpots.push({ x: (L.segs[i] + L.segs[i + 2]) / 2, y: (L.segs[i + 1] + L.segs[i + 3]) / 2, h: L.level });
      }
    }
  }

  addWater(t) {
    if (this.water) { this.scene.remove(this.water); this.water.geometry.dispose(); this.water.material.dispose(); this.water = null; }
    if (t.lakeLevel === undefined) return;
    // water only over the lake basin: quads of the fine mesh near lake cells, so it never shows past the shore
    const H = this.H, L = t.lakeLevel - 0.2;
    const near = (i, j) => {
      const ci = Math.round(i / UP), cj = Math.round(j / UP);
      for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
        const ii = ci + a, jj = cj + b;
        if (ii >= 0 && jj >= 0 && ii < N && jj < N && t.lake[jj * N + ii]) return true;
      }
      return false;
    };
    const verts = [];
    for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) {
      const lowest = Math.min(H[j * M + i], H[j * M + i + 1], H[(j + 1) * M + i], H[(j + 1) * M + i + 1]);
      if (lowest > L || !near(i, j)) continue;
      const xa = i * FINE, xb = (i + 1) * FINE, za = -j * FINE, zb = -(j + 1) * FINE;
      verts.push(xa, L, za, xb, L, za, xb, L, zb, xa, L, za, xb, L, zb, xa, L, zb);
    }
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0x3f6f9a, roughness: 0.12, metalness: 0.25, transparent: true, opacity: 0.92 });
    const w = new THREE.Mesh(geo, mat);
    w.receiveShadow = true;
    this.water = w;
    this.scene.add(w);
  }

  groundAt(x, y) {
    const gx = Math.min(M - 1.001, Math.max(0, x / FINE)), gy = Math.min(M - 1.001, Math.max(0, y / FINE));
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, H = this.H;
    const a = H[j * M + i], b = H[j * M + i + 1], c = H[(j + 1) * M + i], d = H[(j + 1) * M + i + 1];
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
  }

  addTrees(t) {
    for (const m of this.trees || []) { this.scene.remove(m); m.dispose(); } // tree shapes and materials are kept for reuse
    this.trees = [];
    const rng = makeRng('trees:' + t.seed);
    const kinds = { 1: [], 2: [] };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const kind = t.woods[j * N + i];
      if (!kind) continue;
      const per = kind === 1 ? 4 : 3;
      for (let n = 0; n < per; n++) kinds[kind].push([(i + rng() - 0.5) * CELL, (j + rng() - 0.5) * CELL]);
    }
    // the tree shapes and their material don't change between landscapes: build them once
    const geos = this._treeGeos ||= { 1: [conifer()], 2: [broadleaf(1), broadleaf(2), broadleaf(3)] };
    const mat = this._treeMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), e = new THREE.Euler(), col = new THREE.Color();
    for (const kind of [1, 2]) {
      const variants = geos[kind];
      variants.forEach((geo, v) => {
        const spots = kinds[kind].filter((_, n) => n % variants.length === v);
        if (!spots.length) return;
        const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
        spots.forEach(([x, y], n) => {
          const height = kind === 1 ? 14 + rng() * 10 : 11 + rng() * 9;
          const width = height * (kind === 1 ? 0.85 + rng() * 0.3 : 0.9 + rng() * 0.35);
          sc.set(width, height, width);
          e.set((rng() - 0.5) * 0.06, rng() * Math.PI * 2, (rng() - 0.5) * 0.06);
          q.setFromEuler(e);
          p.set(x, this.groundAt(x, y) - 0.3, -y);
          m4.compose(p, q, sc);
          mesh.setMatrixAt(n, m4);
          // small per-tree colour shifts so a wood isn't one flat green
          const b = 0.8 + rng() * 0.4;
          col.setRGB(b * (0.9 + rng() * 0.2), b * (0.92 + rng() * 0.16), b * (0.85 + rng() * 0.2));
          mesh.setColorAt(n, col);
        });
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.trees.push(mesh);
        this.scene.add(mesh);
      });
    }
  }

  showFrom(pin, labels = true) {
    this.pin = pin;
    const eye = Math.max(heightAt(this.terrain, pin.x, pin.y), this.groundAt(pin.x, pin.y)) + EYE_HEIGHT;
    const a = (pin.heading * Math.PI) / 180;
    // tilt slightly towards the middle of the skyline so hills and valleys both show
    const mid = pin.sky ? (Math.max(...pin.sky) + Math.min(...pin.sky)) / 2 : 0;
    const pitch = Math.max(-8, Math.min(6, mid * 0.6 - 2)) * Math.PI / 180;
    this.camera.position.set(pin.x, eye, -pin.y);
    this.sky.position.copy(this.camera.position);
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(pitch), Math.sin(pitch), -Math.cos(a) * Math.cos(pitch));
    this.camera.lookAt(this.camera.position.clone().add(dir));
    this.camera.updateMatrixWorld();
    this.render();
    if (labels) this.placeLabels();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    this.setAspect(r.width / r.height);
    this.render();
    this.placeLabels();
  }

  // keep the 70 degree view across the width whatever the shape of the picture
  setAspect(aspect) {
    this.camera.aspect = aspect;
    this.camera.fov = (2 * Math.atan(Math.tan((FOV * Math.PI) / 360) / aspect) * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
  }

  setContours(on) {
    this.contourStrength.value = on ? 1 : 0;
    this.render();
    this.placeLabels();
  }

  // Height labels on the 50 m contours you can actually see, spaced out on screen.
  placeLabels() {
    const layer = this.labelLayer;
    if (!layer) return;
    layer.innerHTML = '';
    if (!this.contourStrength.value || !this.labelSpots) return;
    const cam = this.camera, eye = cam.position;
    const W = layer.clientWidth, H = layer.clientHeight;
    const v = new THREE.Vector3();
    const cands = [];
    for (const s of this.labelSpots) {
      const dx = s.x - eye.x, dy = s.y + eye.z, d = Math.hypot(dx, dy);
      if (d < 60 || d > 1800) continue;
      v.set(s.x, s.h, -s.y).project(cam);
      if (v.z > 1 || Math.abs(v.x) > 0.92 || v.y < -0.92 || v.y > 0.85) continue;
      cands.push({ ...s, d, sx: (v.x + 1) / 2 * W, sy: (1 - v.y) / 2 * H });
    }
    cands.sort((a, b) => a.d - b.d);
    const placed = [], perLevel = {};
    for (const c of cands) {
      if (placed.length >= 10 || (perLevel[c.h] || 0) >= 2) continue;
      if (placed.some((p) => Math.hypot(p.sx - c.sx, p.sy - c.sy) < 120)) continue;
      // line of sight: skip labels hidden behind a hill
      let seen = true;
      const steps = Math.ceil(c.d / 15);
      for (let k = 1; k < steps && seen; k++) {
        const f = k / steps;
        const line = eye.y + (c.h + 1.5 - eye.y) * f;
        if (this.groundAt(eye.x + (c.x - eye.x) * f, -eye.z + (c.y + eye.z) * f) > line + 0.5) seen = false;
      }
      if (!seen) continue;
      placed.push(c);
      perLevel[c.h] = (perLevel[c.h] || 0) + 1;
      const el = document.createElement('span');
      el.textContent = `${c.h} m`;
      el.style.left = `${c.sx}px`; el.style.top = `${c.sy}px`;
      layer.appendChild(el);
    }
  }

  // Draw the view from a pin into a small canvas (for the four choices in "find the view").
  snapshot(pin, target) {
    const was = this.contourStrength.value;
    this.contourStrength.value = 0;
    this.showFrom(pin, false);
    const g = target.getContext('2d');
    const r = target.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    target.width = Math.max(1, Math.round(r.width * dpr)); target.height = Math.max(1, Math.round(r.height * dpr));
    // crop the main view to the thumbnail's shape, keeping the centre
    const sw = this.canvas.width, sh = this.canvas.height, ta = target.width / target.height;
    let cw = sw, ch = sw / ta;
    if (ch > sh) { ch = sh; cw = sh * ta; }
    g.drawImage(this.canvas, (sw - cw) / 2, (sh - ch) / 2, cw, ch, 0, 0, target.width, target.height);
    this.contourStrength.value = was;
  }

  // A print-quality picture of the view from a pin, without contours or labels.
  capture(pin, w, h) {
    const was = this.contourStrength.value, dpr = this.renderer.getPixelRatio(), prev = this.pin;
    this.contourStrength.value = 0;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(w, h, false);
    this.setAspect(w / h);
    this.showFrom(pin, false);
    const url = this.canvas.toDataURL('image/jpeg', 0.88);
    this.contourStrength.value = was;
    this.renderer.setPixelRatio(dpr);
    this.resize();
    if (prev) this.showFrom(prev);
    return url;
  }

  render() { if (this.mesh) this.renderer.render(this.scene, this.camera); }
}
