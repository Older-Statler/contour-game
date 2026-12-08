// Draws an Ordnance Survey style map (look only, no OS data) of the central 3 km square.

import { MAP_MIN, MAP_MAX, CONTOUR_INTERVAL, N, CELL, GRID_E0, GRID_N0, heightAt, traceContours, findPeaks } from './terrain.js';

const SPAN = MAP_MAX - MAP_MIN;
const COLOURS = {
  paper: '#fffdf6',
  contour: '#d4823c',
  contourText: '#b8692a',
  grid: '#7fb2dc',
  gridText: '#2f6ea6',
  water: '#3a8fd6',
  wood: '#d3e8bd',
  tree: '#4f8a3a',
  black: '#1d1d1b',
};
const PIN_COLOURS = { correct: '#1e8f3c', near: '#e39b14', wrong: '#c8322b', neutral: '#6a2c91' };

export class MapView {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.terrain = null;
    this.pins = [];
    this.reveal = false;
    this.selected = null;
    this.viewing = null;
    this.sightLines = null; // { from: pin, hills: [...] } drawn after an answer
  }

  setTerrain(t) {
    this.terrain = t;
    this.contours = traceContours(t);
    // keep spot heights clear of the scale bar in the bottom-left corner
    this.peaks = findPeaks(t, 8).filter((p) => !(p.x < MAP_MIN + 1800 && p.y < MAP_MIN + 280)).slice(0, 5);
    this.base = null; // cached drawing of the map without pins
  }

  setPins(pins) { this.pins = pins; this.reveal = false; this.selected = null; this.viewing = null; this.sightLines = null; this.draw(); }

  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.size = Math.floor(Math.min(r.width, r.height));
    this.canvas.style.width = this.size + 'px';
    this.canvas.style.height = this.size + 'px';
    this.canvas.width = this.size * dpr;
    this.canvas.height = this.size * dpr;
    this.dpr = dpr;
    this.base = null;
    this.draw();
  }

  // world metres -> CSS pixels
  px(x) { return ((x - MAP_MIN) / SPAN) * this.size; }
  py(y) { return (1 - (y - MAP_MIN) / SPAN) * this.size; }

  drawBase() {
    const off = document.createElement('canvas');
    off.width = this.canvas.width; off.height = this.canvas.height;
    const c = off.getContext('2d');
    c.scale(this.dpr, this.dpr);
    const s = this.size, k = s / SPAN;
    c.fillStyle = COLOURS.paper; c.fillRect(0, 0, s, s);

    // woodland: pale green fill with small tree symbols
    const t = this.terrain, cw = CELL * k + 0.6;
    c.fillStyle = COLOURS.wood;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      if (!t.woods[j * N + i]) continue;
      const x = i * CELL, y = j * CELL;
      if (x < MAP_MIN - CELL || x > MAP_MAX + CELL || y < MAP_MIN - CELL || y > MAP_MAX + CELL) continue;
      c.fillRect(this.px(x) - cw / 2, this.py(y) - cw / 2, cw, cw);
    }
    // OS-style symbols: pointed trees for coniferous woods, round ones for broadleaf
    c.fillStyle = COLOURS.tree;
    const tr = Math.max(1.6, s / 380);
    for (let j = 0; j < N; j += 4) for (let i = (j / 4) % 2 ? 2 : 0; i < N; i += 4) {
      const kind = t.woods[j * N + i];
      if (!kind) continue;
      const X = this.px(i * CELL), Y = this.py(j * CELL);
      if (X < 0 || Y < 0 || X > s || Y > s) continue;
      if (kind === 1) {
        c.beginPath(); c.moveTo(X, Y - tr * 2); c.lineTo(X + tr, Y); c.lineTo(X - tr, Y); c.closePath(); c.fill();
      } else {
        c.beginPath(); c.arc(X, Y - tr * 0.6, tr, 0, Math.PI * 2); c.fill();
      }
      c.fillRect(X - tr * 0.18, Y, tr * 0.36, tr * 1.1);
    }

    // streams
    c.strokeStyle = COLOURS.water; c.lineCap = 'round';
    for (const g of this.terrain.streams.segs) {
      c.lineWidth = Math.min(3.2, 1.1 + Math.log2(g.w) * 0.5) * Math.max(0.7, s / 800);
      c.beginPath(); c.moveTo(this.px(g.x1), this.py(g.y1)); c.lineTo(this.px(g.x2), this.py(g.y2)); c.stroke();
    }

    // contours
    const thin = Math.max(0.7, s / 900), thick = thin * 2.1;
    for (const L of this.contours.levels) {
      c.strokeStyle = COLOURS.contour;
      c.lineWidth = L.index ? thick : thin;
      c.beginPath();
      const g = L.segs;
      for (let i = 0; i < g.length; i += 4) {
        c.moveTo(this.px(g[i]), this.py(g[i + 1]));
        c.lineTo(this.px(g[i + 2]), this.py(g[i + 3]));
      }
      c.stroke();
    }
    this.drawContourLabels(c, k);

    // grid: 1 km squares with made-up grid numbers
    c.strokeStyle = COLOURS.grid; c.lineWidth = Math.max(1, s / 700);
    c.fillStyle = COLOURS.gridText; c.font = `600 ${Math.round(s / 48)}px system-ui, sans-serif`;
    const e0 = GRID_E0, n0 = GRID_N0;
    // 100 m ticks along the edges, to help count tenths of a square for 6-figure grid references
    c.save(); c.lineWidth = 1.2;
    for (let k = 1; k < 30; k++) {
      if (k % 10 === 0) continue;
      const p = (k / 30) * s, len = k % 5 === 0 ? s / 70 : s / 120;
      c.beginPath();
      c.moveTo(p, 0); c.lineTo(p, len); c.moveTo(p, s); c.lineTo(p, s - len);
      c.moveTo(0, p); c.lineTo(len, p); c.moveTo(s, p); c.lineTo(s - len, p);
      c.stroke();
    }
    c.restore();
    for (let km = 0; km <= 3; km++) {
      const p = (km / 3) * s;
      c.beginPath(); c.moveTo(p, 0); c.lineTo(p, s); c.stroke();
      c.beginPath(); c.moveTo(0, p); c.lineTo(s, p); c.stroke();
      if (km < 3) {
        c.textAlign = 'left'; c.textBaseline = 'top';
        c.fillText(String(e0 + km), p + 4, 4);
        c.textBaseline = 'bottom';
        c.fillText(String(n0 + 3 - km - 1), 4, p + (s / 3) - 4);
      }
    }

    // summit trig pillar and spot heights
    this.peaks.forEach((p, i) => {
      const x = this.px(p.x), y = this.py(p.y);
      c.fillStyle = COLOURS.water; c.strokeStyle = COLOURS.water;
      const fs = Math.round(s / 55);
      c.font = `${fs}px system-ui, sans-serif`;
      if (i === 0) {
        const r = s / 90;
        c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r * 0.9, y + r * 0.6); c.lineTo(x - r * 0.9, y + r * 0.6); c.closePath();
        c.lineWidth = 1.5; c.stroke();
        c.beginPath(); c.arc(x, y + r * 0.1, r * 0.22, 0, Math.PI * 2); c.fill();
        c.fillStyle = COLOURS.black; c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillText(String(Math.round(p.h)), x + r + 3, y);
      } else {
        c.fillStyle = COLOURS.black;
        c.beginPath(); c.arc(x, y, s / 380 + 1, 0, Math.PI * 2); c.fill();
        c.textAlign = 'left'; c.textBaseline = 'middle';
        c.fillText(String(Math.round(p.h)), x + 5, y);
      }
    });

    // north arrow and scale bar
    this.drawNorthArrow(c, s - s * 0.06, s * 0.09, s * 0.035);
    this.drawScale(c, s);
    this.base = off;
  }

  drawContourLabels(c, k) {
    const s = this.size;
    const placed = [];
    const fs = Math.round(s / 62);
    c.font = `600 ${fs}px system-ui, sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const L of this.contours.levels) {
      if (!L.index) continue;
      const g = L.segs;
      const mine = [];
      for (let i = 0; i < g.length; i += 4 * 7) {
        const x = (g[i] + g[i + 2]) / 2, y = (g[i + 1] + g[i + 3]) / 2;
        const X = this.px(x), Y = this.py(y);
        if (X < 30 || Y < 30 || X > s - 30 || Y > s - 30) continue;
        if (mine.some((m) => Math.hypot(m[0] - X, m[1] - Y) < s * (this.labelSpacing || 0.28))) continue;
        if (placed.some((m) => Math.hypot(m[0] - X, m[1] - Y) < s * 0.07)) continue;
        let a = Math.atan2(this.py(g[i + 3]) - this.py(g[i + 1]), this.px(g[i + 2]) - this.px(g[i]));
        // OS convention: the top of the number faces uphill
        const upX = Math.sin(a), upY = -Math.cos(a);
        const probe = 15 / k; // ~15 px in metres
        const hUp = heightAt(this.terrain, x + upX * probe, y - upY * probe);
        if (hUp < L.level) a += Math.PI;
        c.save(); c.translate(X, Y); c.rotate(a);
        c.lineWidth = 4; c.strokeStyle = COLOURS.paper; c.strokeText(String(L.level), 0, 0);
        c.fillStyle = COLOURS.contourText; c.fillText(String(L.level), 0, 0);
        c.restore();
        mine.push([X, Y]); placed.push([X, Y]);
      }
    }
  }

  drawNorthArrow(c, x, y, r) {
    c.save(); c.translate(x, y);
    c.fillStyle = 'rgba(255,253,246,0.85)'; c.beginPath(); c.arc(0, 0, r * 1.5, 0, Math.PI * 2); c.fill();
    c.fillStyle = COLOURS.black;
    c.beginPath(); c.moveTo(0, -r); c.lineTo(r * 0.45, r * 0.7); c.lineTo(0, r * 0.35); c.lineTo(-r * 0.45, r * 0.7); c.closePath(); c.fill();
    c.font = `700 ${Math.round(r * 0.8)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'bottom';
    c.fillText('N', 0, -r - 1);
    c.restore();
  }

  drawScale(c, s) {
    const len = (500 / SPAN) * s, x = s * 0.04, y = s - s * 0.045, h = s / 110;
    c.fillStyle = 'rgba(255,253,246,0.9)'; c.fillRect(x - 6, y - h - s / 32, len * 2 + 12, h + s / 32 + 8);
    c.fillStyle = COLOURS.black; c.strokeStyle = COLOURS.black; c.lineWidth = 1;
    c.fillRect(x, y - h, len, h); c.strokeRect(x + len, y - h, len, h);
    c.font = `${Math.round(s / 60)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'bottom';
    c.fillText('0', x, y - h - 2); c.fillText('500 m', x + len, y - h - 2); c.fillText('1 km', x + len * 2, y - h - 2);
    c.textAlign = 'left'; c.textBaseline = 'top';
    c.fillText(`Contours every ${CONTOUR_INTERVAL} m`, x + len * 2 + 14, y - h);
  }

  pinColour(p) {
    if (!this.reveal) return PIN_COLOURS.neutral;
    return PIN_COLOURS[p.kind];
  }

  draw() {
    if (!this.terrain || !this.size) return;
    if (!this.base) this.drawBase();
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.base, 0, 0);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const s = this.size;
    if (this.sightLines) {
      const f = this.sightLines.from;
      c.save();
      c.setLineDash([8, 6]); c.lineWidth = Math.max(2, s / 350); c.strokeStyle = '#1d1d1b';
      for (const h of this.sightLines.hills) {
        c.beginPath(); c.moveTo(this.px(f.x), this.py(f.y)); c.lineTo(this.px(h.x), this.py(h.y)); c.stroke();
      }
      c.setLineDash([]);
      for (const h of this.sightLines.hills) {
        c.beginPath(); c.arc(this.px(h.x), this.py(h.y), s / 30, 0, Math.PI * 2);
        c.lineWidth = Math.max(3, s / 220); c.strokeStyle = '#1e8f3c'; c.stroke();
      }
      c.restore();
    }
    for (const p of this.pins) {
      if (this.hidePins && !this.reveal) continue; // "grid ref": no pins until the answer
      if (this.markOnly && !this.reveal && p !== this.markOnly) continue; // "find the view": only the marked pin
      const x = this.px(p.x), y = this.py(p.y), a = (p.heading * Math.PI) / 180;
      const col = this.pinColour(p);
      const r = s / 38;
      // view wedge for the pin being shown, else a direction arrow
      if (this.viewing === p) {
        const len = s * 0.3, half = (35 * Math.PI) / 180;
        c.fillStyle = col + '33'; c.strokeStyle = col; c.lineWidth = 1.5;
        c.beginPath(); c.moveTo(x, y);
        c.lineTo(x + Math.sin(a - half) * len, y - Math.cos(a - half) * len);
        c.lineTo(x + Math.sin(a + half) * len, y - Math.cos(a + half) * len);
        c.closePath(); c.fill(); c.stroke();
      }
      const showArrow = this.reveal || this.arrows !== false;
      const al = showArrow ? r * 2.6 : 0;
      const ex = x + Math.sin(a) * al, ey = y - Math.cos(a) * al;
      c.strokeStyle = col; c.fillStyle = col; c.lineWidth = Math.max(2.5, s / 260);
      c.beginPath(); c.moveTo(x, y); c.lineTo(ex, ey); c.stroke();
      const hw = showArrow ? r * 0.55 : 0;
      if (hw) {
        c.beginPath();
        c.moveTo(ex + Math.sin(a) * hw, ey - Math.cos(a) * hw);
        c.lineTo(ex + Math.sin(a + 2.2) * hw, ey - Math.cos(a + 2.2) * hw);
        c.lineTo(ex + Math.sin(a - 2.2) * hw, ey - Math.cos(a - 2.2) * hw);
        c.closePath(); c.fill();
      }
      // pin head
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
      c.fillStyle = col; c.fill();
      c.lineWidth = this.selected === p ? 4 : 2; c.strokeStyle = this.selected === p ? '#111' : '#fff'; c.stroke();
      c.fillStyle = '#fff'; c.font = `700 ${Math.round(r * 1.15)}px system-ui, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(this.markOnly && !this.reveal ? '?' : p.label, x, y + 1);
    }
  }

  pinAt(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    const X = clientX - r.left, Y = clientY - r.top;
    let best = null, bd = this.size / 18;
    for (const p of this.pins) {
      const d = Math.hypot(this.px(p.x) - X, this.py(p.y) - Y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
}
