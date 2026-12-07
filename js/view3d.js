// The "what you see" panel: the same landscape drawn in 3D from a pin.

import * as THREE from '../vendor/three.module.min.js';
import { N, CELL, WORLD, EYE_HEIGHT, heightAt } from './terrain.js';
import { FOV } from './rounds.js';
import { makeRng } from './rng.js';

const SKY = 0xbcd6ec;

export class LandscapeView {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, 1500, 6500);
    this.camera = new THREE.PerspectiveCamera(45, 16 / 9, 1, 30000);

    this.scene.add(new THREE.HemisphereLight(0xdfeeff, 0x4a5a32, 1.1));
    const sun = new THREE.DirectionalLight(0xfff3dd, 2.2);
    sun.position.set(-0.6, 0.55, 0.45).normalize(); // from the south-west, afternoon light
    this.scene.add(sun);

    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(25000, 64),
      new THREE.MeshLambertMaterial({ color: 0x6f8a45 }),
    );
    ground.rotation.x = -Math.PI / 2;
    this.ground = ground;
    this.scene.add(ground);
  }

  setTerrain(t) {
    this.terrain = t;
    if (this.mesh) { this.scene.remove(this.mesh); this.mesh.geometry.dispose(); }
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * N * 3);
    const col = new Float32Array(N * N * 3);
    const rng = makeRng('colour:' + t.seed);
    let lo = Infinity, hi = -Infinity;
    for (const v of t.h) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const low = new THREE.Color(0x5f8f3a), mid = new THREE.Color(0x8c9a4e), top = new THREE.Color(0x8a7a58);
    const rock = new THREE.Color(0x857f74), water = new THREE.Color(0x4f7fae);
    const c = new THREE.Color();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, h = t.h[k];
      // world x east -> three x; world y north -> three -z
      pos[k * 3] = i * CELL; pos[k * 3 + 1] = h; pos[k * 3 + 2] = -j * CELL;
      const f = (h - lo) / Math.max(1, hi - lo);
      if (f < 0.5) c.copy(low).lerp(mid, f / 0.5); else c.copy(mid).lerp(top, (f - 0.5) / 0.5);
      const gx = (t.h[k + (i < N - 1 ? 1 : 0)] - t.h[k - (i > 0 ? 1 : 0)]) / (2 * CELL);
      const gy = (t.h[k + (j < N - 1 ? N : 0)] - t.h[k - (j > 0 ? N : 0)]) / (2 * CELL);
      const slope = Math.hypot(gx, gy);
      c.lerp(rock, Math.min(1, Math.max(0, (slope - 0.35) * 2.5)));
      if (t.streams.isStream[k]) c.lerp(water, 0.75);
      const speck = 0.9 + rng() * 0.18; // field-like speckle helps judge distance
      col[k * 3] = c.r * speck; col[k * 3 + 1] = c.g * speck; col[k * 3 + 2] = c.b * speck;
    }
    const idx = new Uint32Array((N - 1) * (N - 1) * 6);
    let p = 0;
    for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) {
      const a = j * N + i, b = a + 1, d = a + N, e = d + 1;
      idx[p++] = a; idx[p++] = b; idx[p++] = d;
      idx[p++] = b; idx[p++] = e; idx[p++] = d;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    // world-based UVs so a grass texture repeats every 40 m: gives the eye a sense of distance
    const uv = new Float32Array(N * N * 2);
    for (let k = 0; k < N * N; k++) { uv[k * 2] = (k % N) * CELL / 40; uv[k * 2 + 1] = ((k / N) | 0) * CELL / 40; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    this.mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, map: this.grassTexture() }));
    this.scene.add(this.mesh);
    this.addTrees(t);
    this.ground.position.set(WORLD / 2, t.base - 2, -WORLD / 2);
  }

  grassTexture() {
    if (this._grass) return this._grass;
    const size = 128, cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
    const rng = makeRng('grass');
    g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, size, size);
    for (let n = 0; n < 2600; n++) {
      const v = 190 + Math.floor(rng() * 65);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(rng() * size, rng() * size, 1 + rng() * 3, 1 + rng() * 3);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this._grass = tex;
    return tex;
  }

  addTrees(t) {
    if (this.trees) { this.scene.remove(this.trees); this.trees.geometry.dispose(); }
    const rng = makeRng('trees:' + t.seed);
    const spots = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!t.woods[j * N + i]) continue;
      for (let n = 0; n < 2; n++) spots.push([(i + rng() - 0.5) * CELL, (j + rng() - 0.5) * CELL]);
    }
    const geo = new THREE.ConeGeometry(4.5, 16, 7);
    geo.translate(0, 7, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0x2f5a2a }), spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    spots.forEach(([x, y], n) => {
      const k = 0.7 + rng() * 0.6;
      sc.set(k, k * (0.8 + rng() * 0.5), k);
      p.set(x, heightAt(t, x, y) - 1, -y);
      m.compose(p, q, sc);
      mesh.setMatrixAt(n, m);
    });
    this.trees = mesh;
    this.scene.add(mesh);
  }

  showFrom(pin) {
    this.pin = pin;
    const t = this.terrain;
    const eye = heightAt(t, pin.x, pin.y) + EYE_HEIGHT;
    const a = (pin.heading * Math.PI) / 180;
    // tilt slightly towards the middle of the skyline so hills and valleys both show
    const mid = pin.sky ? (Math.max(...pin.sky) + Math.min(...pin.sky)) / 2 : 0;
    const pitch = Math.max(-8, Math.min(6, mid * 0.6 - 2)) * Math.PI / 180;
    this.camera.position.set(pin.x, eye, -pin.y);
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(pitch), Math.sin(pitch), -Math.cos(a) * Math.cos(pitch));
    this.camera.lookAt(this.camera.position.clone().add(dir));
    this.render();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.renderer.setSize(r.width, r.height, false);
    const aspect = r.width / r.height;
    this.camera.aspect = aspect;
    this.camera.fov = (2 * Math.atan(Math.tan((FOV * Math.PI) / 360) / aspect) * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  render() { if (this.mesh) this.renderer.render(this.scene, this.camera); }
}
