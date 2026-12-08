// The "what you see" panel: the same landscape drawn in 3D from a pin.
// Rendered on demand (one frame per view), so it can afford shadows and detailed trees.

import * as THREE from '../vendor/three.module.min.js';
import { N, CELL, WORLD, EYE_HEIGHT, CONTOUR_INTERVAL, INDEX_EVERY, heightAt } from './terrain.js';
import { FOV } from './rounds.js';
import { makeRng } from './rng.js';

const UP = 2;                       // the 3D mesh is twice as fine as the height grid (10 m)
const M = (N - 1) * UP + 1;
const FINE = CELL / UP;
const HORIZON = new THREE.Color(0xc8d6e3); // also the haze colour, so far hills melt into the sky
const ZENITH = new THREE.Color(0x4f86c6);
const HAZE = 1 / 7500; // aerial perspective: about 13% haze at 1 km, 33% at 3 km, 75% at 10 km

// Haze that builds up steadily with distance (three's own fog is linear or far too sudden).
THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
  float fogFactor = 1.0 - exp( - fogDensity * vFogDepth );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;

// the sky's colour in a direction, shared by the sky dome and the lake reflections
const SKY_GLSL = `uniform vec3 top; uniform vec3 bottom; uniform vec3 sun;
  vec3 skyColour(vec3 d) {
    float h = max(d.y, 0.0);
    vec3 c = mix(bottom, top, pow(h, 0.5));
    float s = max(dot(d, sun), 0.0);
    return c + vec3(1.0, 0.9, 0.72) * (pow(s, 24.0) * 0.35 + pow(s, 900.0) * 4.0);
  }`;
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

function hedge() {
  // a length of hedge 1 unit long, 1 high and 1 wide, with a bumpy top
  const rng = makeRng('hedge'), parts = [];
  for (let n = 0; n < 4; n++) {
    const g = lumpy(new THREE.IcosahedronGeometry(0.5, 1), rng, 0.3);
    g.scale(0.42, 1, 1); g.translate(-0.375 + n * 0.25, 0.5, 0);
    parts.push({ geo: g, color: new THREE.Color(0x3b5a26).lerp(new THREE.Color(0x4d6c2e), n / 4) });
  }
  return merge(parts);
}

function wall() {
  // a length of dry-stone wall: slightly battered sides and a row of rough coping stones on top
  const rng = makeRng('wall'), parts = [];
  const body = new THREE.CylinderGeometry(0.5, 0.5, 1, 4, 1); // a square prism, then pinched at the top
  body.rotateY(Math.PI / 4);
  const p = body.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const top = p.getY(k) > 0, s = top ? 0.6 : 1;
    p.setXYZ(k, p.getX(k) * Math.SQRT2, (p.getY(k) + 0.5) * 0.85, p.getZ(k) * Math.SQRT2 * s);
  }
  parts.push({ geo: body, color: new THREE.Color(0xa29d90) });
  for (let n = 0; n < 5; n++) {
    const g = lumpy(new THREE.BoxGeometry(0.19, 0.18, 0.7), rng, 0.25);
    g.rotateZ((rng() - 0.5) * 0.5); g.translate(-0.4 + n * 0.2, 0.92, 0);
    parts.push({ geo: g, color: new THREE.Color(0x7c786e).multiplyScalar(0.9 + rng() * 0.2) });
  }
  return merge(parts);
}

function boulder(seed) {
  const g = lumpy(new THREE.IcosahedronGeometry(0.5, 1), makeRng('boulder' + seed), 0.5);
  g.scale(1, 0.65, 0.85); g.translate(0, 0.2, 0);
  return merge([{ geo: g, color: new THREE.Color(0x8a867c) }]);
}

function sheep() {
  // about 1.2 m long, facing +x: woolly body, dark face and legs
  const rng = makeRng('sheep'), parts = [];
  const body = lumpy(new THREE.IcosahedronGeometry(0.5, 1), rng, 0.15);
  body.scale(1.2, 0.75, 0.75); body.translate(0, 0.72, 0);
  parts.push({ geo: body, color: new THREE.Color(0xe6e1d3) });
  const head = new THREE.IcosahedronGeometry(0.17, 1);
  head.scale(1.3, 1, 0.85); head.translate(0.68, 0.88, 0);
  parts.push({ geo: head, color: new THREE.Color(0x2c2723) });
  for (const [x, z] of [[0.35, 0.18], [0.35, -0.18], [-0.35, 0.18], [-0.35, -0.18]]) {
    const leg = new THREE.CylinderGeometry(0.05, 0.045, 0.45, 5); leg.translate(x, 0.22, z);
    parts.push({ geo: leg, color: new THREE.Color(0x2c2723) });
  }
  return merge(parts);
}

export class LandscapeView {
  constructor(canvas) {
    this.canvas = canvas;
    this.labelLayer = canvas.parentElement.querySelector('.labels');
    this.contourStrength = { value: 0 };
    this.cloudShift = { value: new THREE.Vector2() };
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false; // only redraw shadows when the landscape changes

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(HORIZON, HAZE); // the density is used as a plain exponential (see fog_fragment above)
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
    const ground = new THREE.Mesh(new THREE.CircleGeometry(30000, 64), new THREE.MeshLambertMaterial({ color: 0x667c44 }));
    ground.rotation.x = -Math.PI / 2;
    this.ground = ground;
    this.scene.add(ground);
  }

  makeSky() {
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: ZENITH }, bottom: { value: HORIZON }, sun: { value: SUN_DIR }, cloudShift: this.cloudShift },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `${SKY_GLSL}
        uniform vec2 cloudShift; varying vec3 vDir;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vnoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return v; }
        void main() {
          vec3 d = normalize(vDir);
          vec3 c = skyColour(d);
          if (d.y > 0.0) {
            // fair-weather clouds on a flat layer overhead, thinning into the haze near the horizon
            vec2 p = d.xz / (d.y + 0.07) * 1.3 + cloudShift;
            float n = fbm(p);
            float cover = smoothstep(0.5, 0.7, n) * smoothstep(0.0, 0.2, d.y);
            float lit = clamp(0.55 + (n - fbm(p - sun.xz * 0.12)) * 4.0, 0.0, 1.0); // brighter on the sunny side
            vec3 cloud = mix(vec3(0.66, 0.7, 0.77), vec3(1.05, 1.03, 1.0), lit);
            c = mix(c, cloud, cover * 0.92);
          }
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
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

  // a texture drawn once on a canvas; `paint(g, rng, size)` draws a pale grey pattern that tints the ground colour
  canvasTexture(name, paint) {
    this._tex ||= {};
    if (this._tex[name]) return this._tex[name];
    const size = 256, cv = document.createElement('canvas');
    cv.width = cv.height = size;
    paint(cv.getContext('2d'), makeRng(name), size);
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    return (this._tex[name] = tex);
  }

  // bare rock: blotchy grey with level bedding lines and cracks (drawn so the lines run across the texture)
  rockTexture() {
    return this.canvasTexture('rock', (g, rng, size) => {
      g.fillStyle = '#d2d2d2'; g.fillRect(0, 0, size, size);
      const wrap = (fn) => { for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) fn(dx, dy); };
      for (let n = 0; n < 90; n++) {
        const v = 160 + Math.floor(rng() * 90), x = rng() * size, y = rng() * size, r = 6 + rng() * 26;
        g.fillStyle = `rgba(${v},${v},${v},0.45)`;
        wrap((dx, dy) => { g.beginPath(); g.ellipse(x + dx, y + dy, r * 1.8, r * 0.7, 0, 0, Math.PI * 2); g.fill(); });
      }
      for (let n = 0; n < 16; n++) { // bedding planes
        const y = rng() * size, v = 90 + Math.floor(rng() * 50);
        g.strokeStyle = `rgba(${v},${v},${v},0.7)`; g.lineWidth = 1 + rng() * 2.5;
        g.beginPath();
        for (let x = 0; x <= size; x += 8) g.lineTo(x, y + Math.sin(x / 30 + n) * 3 + (rng() - 0.5) * 2);
        g.stroke();
      }
      for (let n = 0; n < 40; n++) { // joints and cracks
        const x = rng() * size, y = rng() * size, l = 8 + rng() * 30, v = 80 + Math.floor(rng() * 60);
        g.strokeStyle = `rgba(${v},${v},${v},0.6)`; g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rng() - 0.5) * 8, y + l); g.stroke();
      }
      for (let n = 0; n < 2500; n++) { // grit and lichen speckle
        const v = 120 + Math.floor(rng() * 135);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.fillRect(rng() * size, rng() * size, 1 + rng() * 2, 1 + rng() * 2);
      }
    });
  }

  // heather and moor grass: dark clumps and tawny tufts
  heatherTexture() {
    return this.canvasTexture('heather', (g, rng, size) => {
      g.fillStyle = '#cfcfcf'; g.fillRect(0, 0, size, size);
      for (let n = 0; n < 700; n++) {
        const v = 110 + Math.floor(rng() * 90), x = rng() * size, y = rng() * size, r = 2 + rng() * 6;
        g.fillStyle = `rgba(${v},${Math.round(v * 0.93)},${Math.round(v * 0.97)},0.4)`;
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      }
      for (let n = 0; n < 6000; n++) {
        const v = 170 + Math.floor(rng() * 85);
        g.strokeStyle = `rgb(${v},${v},${Math.round(v * 0.9)})`; g.lineWidth = 1;
        const x = rng() * size, y = rng() * size, a = -Math.PI / 2 + (rng() - 0.5) * 1.6, l = 2 + rng() * 3;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
      }
    });
  }

  terrainMaterial() {
    if (this._terrainMat) return this._terrainMat; // one material for every landscape, so its shader is built once
    const mat = this._terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: this.grassTexture(), roughness: 0.97, metalness: 0 });
    // sample the grass texture at two scales so the repeat doesn't show
    // contour overlay: draws a line wherever the height crosses a multiple of 10 m (thicker every 50 m)
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uContours = this.contourStrength;
      sh.uniforms.rockMap = { value: this.rockTexture() };
      sh.uniforms.heatherMap = { value: this.heatherTexture() };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec2 ground;\nvarying float vHeight;\nvarying vec2 vGround;\nvarying vec3 vPos;\nvarying vec3 vNorm;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeight = position.y; vGround = ground; vPos = position; vNorm = normal;');
      // ground = (how rocky, how much moorland) at each point; rock uses a three-way projection so cliff faces aren't smeared
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vHeight;\nvarying vec2 vGround;\nvarying vec3 vPos;\nvarying vec3 vNorm;\nuniform float uContours;\nuniform sampler2D rockMap;\nuniform sampler2D heatherMap;')
        .replace('#include <map_fragment>', `
        vec4 g1 = texture2D( map, vMapUv );
        vec4 g2 = texture2D( map, vMapUv * 0.137 + 0.31 );
        vec3 tex = mix(g1.rgb, g2.rgb, 0.45) * 1.12;
        if (vGround.y > 0.01) {
          vec3 m = texture2D( heatherMap, vMapUv * 0.7 ).rgb;
          tex = mix(tex, m * 1.12, vGround.y);
        }
        if (vGround.x > 0.01) {
          vec3 w = pow(abs(normalize(vNorm)), vec3(4.0)); w /= w.x + w.y + w.z;
          vec3 r = texture2D( rockMap, vPos.xz / 16.0 ).rgb * w.y + texture2D( rockMap, vPos.xy / 16.0 ).rgb * w.z + texture2D( rockMap, vPos.zy / 16.0 ).rgb * w.x;
          tex = mix(tex, r * 1.18, vGround.x);
        }
        diffuseColor.rgb *= tex;`)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        if (uContours > 0.0) {
          float d = vHeight / ${CONTOUR_INTERVAL.toFixed(1)};
          float w = fwidth(d);
          float f = abs(fract(d - 0.5) - 0.5) / max(w, 1e-4);
          bool idx = abs(fract(vHeight / ${(CONTOUR_INTERVAL * INDEX_EVERY).toFixed(1)} - 0.5) - 0.5) * ${INDEX_EVERY.toFixed(1)} < 0.5;
          float px = idx ? 3.0 : 1.7;
          float line = 1.0 - smoothstep(px * 0.5, px * 0.5 + 1.0, f);
          float fade = 1.0 - smoothstep(0.18, 0.45, w); // drop lines where they'd crowd together far away
          float edge = 1.0 - smoothstep(px * 0.5 + 0.8, px * 0.5 + 2.0, f); // a faint dark rim so lines stand out on pale rock too
          vec3 col = idx ? vec3(0.72, 0.30, 0.05) : vec3(0.86, 0.45, 0.12);
          gl_FragColor.rgb *= 1.0 - 0.35 * max(edge - line, 0.0) * fade * uContours;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, col, line * fade * uContours);
        }`);
    };
    return mat;
  }

  // opts.loneTrees: put single oaks along the hedgerows (Explorers only)
  setTerrain(t, opts = {}) {
    this.opts = opts;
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

    const pos = new Float32Array(M * M * 3), col = new Float32Array(M * M * 3), uv = new Float32Array(M * M * 2), gnd = new Float32Array(M * M * 2);
    // per point, kept for placing walls, sheep and boulders: which field, how high up the moor, how steep
    const field = this.field = new Int32Array(M * M), moorF = this.moorF = new Float32Array(M * M), slopes = this.slopes = new Float32Array(M * M);
    const patches = makeNoise('fields:' + t.seed), moor = makeNoise('moor:' + t.seed);
    let lo = Infinity, hi = -Infinity;
    for (const v of H) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    // soft, slightly olive greens like real grazing land, rather than lawn green
    const pasture = [new THREE.Color(0x637c3e), new THREE.Color(0x6e8545), new THREE.Color(0x5c743c), new THREE.Color(0x778b4d), new THREE.Color(0x687e42)];
    const rough = new THREE.Color(0x8a8a58), heather = new THREE.Color(0x7a6a58), rock = new THREE.Color(0x8e8a80);
    const water = new THREE.Color(0x46709c), shore = new THREE.Color(0x9d957f), c = new THREE.Color(), c2 = new THREE.Color();
    const lakeNear = this.lakeNearness(t);
    // which field a point is in: a grid of fields, bent by noise so their edges wander
    const fieldAt = this.fieldAt = (x, y) => {
      const wx = x + (patches(x / 250, y / 250) - 0.5) * 220, wy = y + (patches(y / 250 + 9, x / 250) - 0.5) * 220;
      return (Math.floor(wx / 230) + 64) * 4096 + Math.floor(wy / 190) + 64; // both parts kept positive
    };
    const at = (i, j) => H[Math.min(M - 1, Math.max(0, j)) * M + Math.min(M - 1, Math.max(0, i))];
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      const k = j * M + i, h = H[k], x = i * FINE, y = j * FINE;
      pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -y;
      uv[k * 2] = x / 18; uv[k * 2 + 1] = y / 18;
      // fields: irregular patches of slightly different greens, blended softly
      const id = field[k] = fieldAt(x, y), fx = Math.floor(id / 4096) - 64, fy = (id % 4096) - 64;
      c.copy(pasture[((fx * 7 + fy * 13) % 5 + 5) % 5]);
      c.lerp(c2.copy(pasture[0]), 0.35 + 0.35 * patches(x / 90 + 3, y / 90));
      // rough grass then heather moorland as you climb
      const f = moorF[k] = (h - lo) / Math.max(1, hi - lo) + (moor(x / 300, y / 300) - 0.5) * 0.25;
      if (f > 0.45) c.lerp(c2.copy(rough), Math.min(1, (f - 0.45) / 0.25));
      const heath = f > 0.72 ? Math.min(0.5, (f - 0.72) / 0.2) : 0;
      if (heath) c.lerp(c2.copy(heather), heath);
      // pale stony shore just above lake level
      const above = h - (t.lakeLevel ?? -1e9);
      if (lakeNear && lakeNear[k] && above > -0.5 && above < 2.2) c.lerp(c2.copy(shore), Math.min(1, (2.2 - above) / 1.2) * 0.8);
      // steep ground shows rock
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * FINE), gy = (at(i, j + 1) - at(i, j - 1)) / (2 * FINE);
      const slope = slopes[k] = Math.hypot(gx, gy);
      const rocky = Math.min(0.92, Math.max(0, (slope - 0.4) * 2.4));
      c.lerp(c2.copy(rock), rocky);
      gnd[k * 2] = rocky; gnd[k * 2 + 1] = heath * (1 - rocky);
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
    geo.setAttribute('ground', new THREE.BufferAttribute(gnd, 2));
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
    const sky = makeRng('sky:' + t.seed);
    this.cloudShift.value.set(sky() * 50, sky() * 50); // each landscape gets its own clouds
    this.addTrees(t);
    this.addProps(t);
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
    if (this.water) { this.scene.remove(this.water); this.water.geometry.dispose(); this.water = null; } // the material is kept for the next lake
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
    const verts = [], depth = [];
    for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) {
      const lowest = Math.min(H[j * M + i], H[j * M + i + 1], H[(j + 1) * M + i], H[(j + 1) * M + i + 1]);
      if (lowest > L || !near(i, j)) continue;
      const xa = i * FINE, xb = (i + 1) * FINE, za = -j * FINE, zb = -(j + 1) * FINE;
      verts.push(xa, L, za, xb, L, za, xb, L, zb, xa, L, za, xb, L, zb, xa, L, zb);
      const d = (ii, jj) => L - H[jj * M + ii];
      depth.push(d(i, j), d(i + 1, j), d(i + 1, j + 1), d(i, j), d(i + 1, j + 1), d(i, j + 1));
    }
    if (!verts.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('depth', new THREE.Float32BufferAttribute(depth, 1));
    const w = new THREE.Mesh(geo, this.waterMaterial());
    this.water = w;
    this.scene.add(w);
  }

  // Lake water: reflects the sky (more so when you look across it at a low angle), with small ripples,
  // a glint of sun, and clearer brownish water in the shallows by the shore.
  waterMaterial() {
    if (this._waterMat) return this._waterMat;
    return (this._waterMat = new THREE.ShaderMaterial({
      fog: true, transparent: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { top: { value: ZENITH }, bottom: { value: HORIZON }, sun: { value: SUN_DIR } }]),
      vertexShader: `attribute float depth; varying float vDepth; varying vec3 vWorld;
        #include <fog_pars_vertex>
        void main() {
          vDepth = depth; vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `${SKY_GLSL}
        varying float vDepth; varying vec3 vWorld;
        #include <fog_pars_fragment>
        void main() {
          vec2 p = vWorld.xz;
          vec3 n = normalize(vec3(
            sin(p.x * 0.31 + p.y * 0.17) * 0.5 + sin(p.x * 0.83 - p.y * 0.61) * 0.3 + sin(p.y * 1.7 + p.x * 0.4) * 0.2,
            40.0,
            sin(p.y * 0.29 - p.x * 0.21) * 0.5 + sin(p.y * 0.77 + p.x * 0.66) * 0.3 + sin(p.x * 1.9 - p.y * 0.5) * 0.2));
          vec3 v = normalize(vWorld - cameraPosition);
          vec3 r = reflect(v, n); r.y = abs(r.y);
          float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);
          float shallow = 1.0 - smoothstep(0.0, 2.5, vDepth);
          vec3 body = mix(vec3(0.02, 0.06, 0.1), vec3(0.16, 0.16, 0.1), shallow);
          vec3 c = mix(body, skyColour(r) * vec3(0.62, 0.7, 0.8), fresnel * 0.85);
          gl_FragColor = vec4(c, mix(0.96, 0.55, shallow));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    }));
  }

  groundAt(x, y) {
    const gx = Math.min(M - 1.001, Math.max(0, x / FINE)), gy = Math.min(M - 1.001, Math.max(0, y / FINE));
    const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, H = this.H;
    const a = H[j * M + i], b = H[j * M + i + 1], c = H[(j + 1) * M + i], d = H[(j + 1) * M + i + 1];
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
  }

  // fine-mesh points within about 60 m of a lake (for the shore colour), or null when there is no lake
  lakeNearness(t) {
    if (t.lakeLevel === undefined) return null;
    const near = new Uint8Array(M * M), R = 3;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!t.lake[j * N + i]) continue;
      for (let b = -R * UP; b <= R * UP; b++) for (let a = -R * UP; a <= R * UP; a++) {
        const ii = i * UP + a, jj = j * UP + b;
        if (ii >= 0 && jj >= 0 && ii < M && jj < M) near[jj * M + ii] = 1;
      }
    }
    return near;
  }

  // Field walls and hedges, hedgerow trees, boulders under crags and flocks of sheep.
  // These give a sense of size and distance. They are placed from the landscape's seed, so the same seed looks the same.
  addProps(t) {
    for (const p of this.props || []) { this.scene.remove(p.mesh); p.mesh.dispose(); }
    this.props = [];
    this.hidden = [];
    const rng = makeRng('props:' + t.seed);
    const { field, moorF, slopes } = this;
    const shapes = this._propGeos ||= { hedge: hedge(), wall: wall(), boulders: [boulder(1), boulder(2), boulder(3)], sheep: sheep() };
    const mat = this._treeMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    const cellOf = (x, y) => Math.min(N - 1, Math.max(0, Math.round(y / CELL))) * N + Math.min(N - 1, Math.max(0, Math.round(x / CELL)));
    const fineOf = (x, y) => Math.min(M - 1, Math.max(0, Math.round(y / FINE))) * M + Math.min(M - 1, Math.max(0, Math.round(x / FINE)));
    const open = (x, y) => { const c = cellOf(x, y); return !t.woods[c] && !t.lake[c] && !t.streams.isStream[c]; };

    // --- field boundaries: wherever neighbouring points of the fine mesh lie in different fields ---
    const hedges = [], walls = [], hedgeTrees = [];
    // where exactly a field edge crosses between two neighbouring points, found by halving, so walls follow it smoothly
    const mid = (i0, j0, i1, j1) => {
      let ax = i0 * FINE, ay = j0 * FINE, bx = i1 * FINE, by = j1 * FINE;
      const fa = field[j0 * M + i0];
      for (let n = 0; n < 5; n++) {
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        if (this.fieldAt(mx, my) === fa) { ax = mx; ay = my; } else { bx = mx; by = my; }
      }
      return [(ax + bx) / 2, (ay + by) / 2];
    };
    for (let j = 0; j < M - 1; j++) for (let i = 0; i < M - 1; i++) {
      const a = field[j * M + i], b = field[j * M + i + 1], c = field[(j + 1) * M + i], d = field[(j + 1) * M + i + 1];
      if (a === b && a === c && a === d) continue;
      const ends = [];
      if (a !== b) ends.push(mid(i, j, i + 1, j));
      if (b !== d) ends.push(mid(i + 1, j, i + 1, j + 1));
      if (c !== d) ends.push(mid(i, j + 1, i + 1, j + 1));
      if (a !== c) ends.push(mid(i, j, i, j + 1));
      const segs = ends.length === 2 ? [[ends[0], ends[1]]] : ends.map((e) => [e, [(i + 0.5) * FINE, (j + 0.5) * FINE]]);
      const k = j * M + i, f = moorF[k];
      // hedges on the low ground, stone walls further up, nothing on the open moor or steep ground
      if (f > 0.66 || slopes[k] > 0.36) continue;
      for (const [p, q] of segs) {
        const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
        if (!open(mx, my) || !open(p[0], p[1]) || !open(q[0], q[1])) continue;
        const isHedge = f < 0.4;
        (isHedge ? hedges : walls).push([p, q]);
        if (isHedge && rng() < 0.03) hedgeTrees.push([mx, my]);
      }
    }
    const X = new THREE.Vector3(1, 0, 0), dir = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), m4 = new THREE.Matrix4(), col = new THREE.Color();
    const addLines = (list, geo, height, width, tint) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length), spots = new Float32Array(list.length * 2);
      list.forEach(([p, r], n) => {
        const g0 = this.groundAt(p[0], p[1]), g1 = this.groundAt(r[0], r[1]);
        dir.set(r[0] - p[0], g1 - g0, -(r[1] - p[1]));
        const len = dir.length();
        q.setFromUnitVectors(X, dir.normalize());
        const hgt = height * (0.85 + rng() * 0.3);
        sc.set(len + width * 0.6, hgt, width);
        pos.set((p[0] + r[0]) / 2, (g0 + g1) / 2 - 0.25, -(p[1] + r[1]) / 2);
        m4.compose(pos, q, sc);
        mesh.setMatrixAt(n, m4);
        mesh.setColorAt(n, col.setScalar(tint + rng() * 0.2));
        spots[n * 2] = pos.x; spots[n * 2 + 1] = pos.z;
      });
      this.addProp(mesh, spots, 150, false); // keep the foreground clear: none within 150 m of the viewer
    };
    addLines(hedges, shapes.hedge, 2.0, 1.8, 0.85);
    addLines(walls, shapes.wall, 1.35, 0.7, 0.9);

    // --- things dotted about: one InstancedMesh per shape ---
    const scatter = (geo, list, radius, shadows) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length), spots = new Float32Array(list.length * 2);
      list.forEach(([x, y, size, sink = 0.1, tint = 1], n) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rng() * Math.PI * 2);
        pos.set(x, this.groundAt(x, y) - sink * size, -y);
        sc.set(size, size, size);
        mesh.setMatrixAt(n, m4.compose(pos, q, sc));
        mesh.setColorAt(n, col.setRGB(tint * (0.9 + rng() * 0.2), tint * (0.9 + rng() * 0.2), tint * (0.88 + rng() * 0.2)));
        spots[n * 2] = x; spots[n * 2 + 1] = -y;
      });
      this.addProp(mesh, spots, radius, shadows);
    };

    // hedgerow trees (the oak shapes from the woods), on the Explorers track only
    const oaks = this.opts.loneTrees ? this._treeGeos[2] : [];
    oaks.forEach((geo, v) => {
      scatter(geo, hedgeTrees.filter((_, n) => n % oaks.length === v).map(([x, y]) => [x, y, 12 + rng() * 8, 0.02]), 25, true);
    });

    // boulders: tumbled below crags, and a few out on the high moor
    const stones = [];
    if (t.cliff) for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const k = j * N + i;
      if (!t.cliff[k]) continue;
      const gx = (t.h[k + 1] - t.h[k - 1]) / (2 * CELL), gy = (t.h[k + N] - t.h[k - N]) / (2 * CELL), gl = Math.hypot(gx, gy) || 1;
      for (let n = 0, count = 2 + Math.floor(rng() * 4); n < count; n++) {
        const d = 15 + rng() * 45, side = (rng() - 0.5) * 30; // downhill of the crag, spread along it
        const x = i * CELL - (gx / gl) * d - (gy / gl) * side, y = j * CELL - (gy / gl) * d + (gx / gl) * side;
        if (open(x, y)) stones.push([x, y, 0.8 + rng() * rng() * 4, 0.15]);
      }
    }
    for (let n = 0; n < 2500; n++) {
      const x = rng() * WORLD, y = rng() * WORLD, k = fineOf(x, y);
      if (moorF[k] > 0.62 && rng() < 0.5 && open(x, y)) stones.push([x, y, 0.6 + rng() * 1.8, 0.2]);
    }
    shapes.boulders.forEach((geo, v) => scatter(geo, stones.filter((_, n) => n % 3 === v), 12, false));

    // sheep, in loose flocks on the grass
    const flock = [];
    for (let tries = 0, flocks = 0; tries < 400 && flocks < 30; tries++) {
      const cx = 300 + rng() * (WORLD - 600), cy = 300 + rng() * (WORLD - 600), k = fineOf(cx, cy);
      if (moorF[k] > 0.8 || slopes[k] > 0.3 || !open(cx, cy)) continue;
      flocks++;
      for (let n = 0, size = 5 + Math.floor(rng() * 12); n < size; n++) {
        const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 45, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (open(x, y) && slopes[fineOf(x, y)] < 0.4) flock.push([x, y, 0.9 + rng() * 0.25, 0.02]);
      }
    }
    scatter(shapes.sheep, flock, 20, false);
  }

  addProp(mesh, spots, radius, shadows) {
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.props.push({ mesh, spots, radius, shadows });
    this.scene.add(mesh);
  }

  // Don't let a wall, sheep or tree sit right in front of the viewer and block the view:
  // hide any within a few metres of the eye, and put back the ones hidden for the last view.
  clearAround(x, z) {
    const m4 = new THREE.Matrix4(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
    let shadowsChanged = false;
    for (const h of this.hidden) {
      h.prop.mesh.setMatrixAt(h.n, h.matrix);
      h.prop.mesh.instanceMatrix.needsUpdate = true;
      shadowsChanged ||= h.prop.shadows;
    }
    this.hidden = [];
    for (const prop of this.props) {
      const s = prop.spots, r2 = prop.radius * prop.radius;
      for (let n = 0; n < s.length / 2; n++) {
        const dx = s[n * 2] - x, dz = s[n * 2 + 1] - z;
        if (dx * dx + dz * dz > r2) continue;
        prop.mesh.getMatrixAt(n, m4);
        this.hidden.push({ prop, n, matrix: m4.clone() });
        prop.mesh.setMatrixAt(n, zero);
        prop.mesh.instanceMatrix.needsUpdate = true;
        shadowsChanged ||= prop.shadows;
      }
    }
    if (shadowsChanged) this.renderer.shadowMap.needsUpdate = true;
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
    if (this.props) this.clearAround(pin.x, -pin.y);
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
