// The two pictures on a lesson card: a landform as contours on a map, and the same ground as a 3D block.
// One contour is picked out in purple on both, so players can see it is the same line.
// These are simple made-up shapes, not the level's own landscape, so they don't give any answers away.

const GRID = 72;        // cells per side
const STEP = 20;        // metres between contours
const CONTOUR = '#c46f2c', PICK = '#6a2c91', INK = '#1d1d1b', WATER = '#3a8fd6', LAKE = '#a9d3f2';

const bump = (x, y, cx, cy, sx, sy = sx) => Math.exp(-0.5 * (((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2));
const ramp = (v) => 1 / (1 + Math.exp(-v));

// Each picture covers x and y from -1 to 1 (y up the map, away from the viewer) and gives heights in metres.
// pick: the purple contour; labels: [x, y, text]; numbers: [x, y, height] on a contour; arrow: [from, to]; stream: points down a valley.
const cragEdge = (x) => 0.2 + 0.12 * Math.cos(x * 2.4);
const LAKE_AT = { x: 0, y: -0.42, rx: 0.46, ry: 0.24, h: 45 };
const PICS = {
  hill: {
    h: (x, y) => 30 + 190 * bump(x, y, 0, 0, 0.42, 0.38),
    pick: 120, labels: [[0, 0, 'top']],
    numbers: [[0, -0.73, 60], [0, -0.465, 120], [0, -0.261, 180]],
    alt: 'A hill: rings of contours, one inside another, beside the hill they show.',
  },
  valley: {
    h: (x, y) => 75 + 45 * y + 85 * (Math.sqrt(x * x + 0.012) - 0.1),
    pick: 80, stream: [[0, 0.98], [0, -1]], arrow: [[0.17, -0.55], [0.17, 0.3]], labels: [[0.42, -0.2, 'uphill']],
    alt: 'A valley: V-shaped contours pointing uphill along a stream, beside the valley they show.',
  },
  spur: {
    h: (x, y) => 30 + 170 * bump(x, y, 0, 0.95, 0.62, 0.42) + 105 * bump(x, 0, 0, 0, 0.2) * ramp((y + 0.45) / 0.13) * (1 - 0.6 * ramp((y - 0.5) / 0.15)),
    pick: 100, arrow: [[0, 0.35], [0, -0.5]], labels: [[0.42, -0.42, 'downhill']],
    alt: 'A spur: U-shaped contours pointing downhill, beside the finger of high ground they show.',
  },
  saddle: {
    h: (x, y) => 30 + 165 * bump(x, y, -0.52, 0, 0.25, 0.32) + 150 * bump(x, y, 0.52, 0, 0.25, 0.32) + 45 * bump(x, y, 0, 0, 0.4, 0.22),
    pick: 120, labels: [[-0.52, 0, 'top'], [0.52, 0, 'top'], [0, 0, 'saddle']],
    alt: 'A saddle: two sets of rings with a gap between, beside the two hilltops and the dip they show.',
  },
  steep: {
    h: (x, y) => 30 + 180 * bump(x, y, -0.35, 0, x < -0.35 ? 0.15 : 0.52, 0.42),
    pick: 100, labels: [[-0.62, -0.12, 'steep'], [0.42, -0.12, 'gentle']],
    alt: 'A hill with bunched contours on its steep side and spread-out contours on its gentle side.',
  },
  crags: {
    h: (x, y) => {
      const e = Math.hypot((x - LAKE_AT.x) / LAKE_AT.rx, (y - LAKE_AT.y) / LAKE_AT.ry);
      const land = 67 + 100 * ramp((y - cragEdge(x)) / 0.025) * bump(x, 0, 0, 0, 0.55) + 50 * bump(x, y, 0, 0.8, 0.7, 0.4);
      return e <= 1 ? LAKE_AT.h : land + (LAKE_AT.h - land) * Math.exp(-(((e - 1) / 0.25) ** 2));
    },
    pick: 60, cliff: true, labels: [[0, 0.52, 'cliff'], [0, -0.42, 'lake']],
    alt: 'A cliff drawn as a black line with ticks down the drop, and a blue lake with contours running round it.',
  },
  mixed: {
    h: (x, y) => 30 + 170 * bump(x, y, -0.45, 0.35, 0.26, 0.28) + 125 * bump(x, y, 0.5, 0.4, 0.25, 0.27)
      + 50 * bump(x, y, 0, 0.38, 0.35, 0.18) + 85 * bump(x, y, -0.45, -0.3, 0.11, 0.3) + 25 * bump(x, y, 0.5, -0.2, 0.3),
    pick: 80, labels: [[-0.45, 0.38, 'top'], [0.5, 0.42, 'top'], [0.03, 0.38, 'saddle'], [-0.45, -0.4, 'spur']],
    alt: 'Two hilltops with a saddle between them, and a spur running down from one of them.',
  },
};

// contour pieces crossing one cell, as [level, x1, y1, x2, y2]
function cellContours(H, i, j) {
  const w = GRID + 1, k = j * w + i, v = [H[k], H[k + 1], H[k + w + 1], H[k + w]];
  const lo = Math.min(...v), hi = Math.max(...v), out = [];
  for (let L = Math.ceil(lo / STEP) * STEP; L <= hi; L += STEP) {
    const pts = [];
    for (let e = 0; e < 4; e++) {
      const a = v[e], b = v[(e + 1) % 4];
      if ((a < L) === (b < L)) continue;
      const f = (L - a) / (b - a);
      pts.push(e === 0 ? [i + f, j] : e === 1 ? [i + 1, j + f] : e === 2 ? [i + 1 - f, j + 1] : [i, j + 1 - f]);
    }
    for (let m = 0; m + 1 < pts.length; m += 2) out.push([L, at(pts[m][0]), at(pts[m][1]), at(pts[m + 1][0]), at(pts[m + 1][1])]);
  }
  return out;
}
const at = (i) => (i / GRID) * 2 - 1;

// canvas at screen resolution, drawn in CSS pixels
function open(canvas) {
  const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  c.lineCap = c.lineJoin = 'round';
  return { c, w: r.width, h: r.height };
}

function line(c, a, b, colour, width) {
  c.strokeStyle = colour; c.lineWidth = width;
  c.beginPath(); c.moveTo(a[0], a[1]); c.lineTo(b[0], b[1]); c.stroke();
}

// labels and arrow, the same on both pictures; put() turns a place into a point on the picture
function annotate(c, pic, put, size) {
  if (pic.arrow) {
    const a = put(...pic.arrow[0]), b = put(...pic.arrow[1]);
    const t = Math.atan2(b[1] - a[1], b[0] - a[0]), head = size * 0.8;
    for (const [col, wd] of [['#fff', 7], [INK, 3]]) {
      line(c, a, b, col, wd);
      for (const s of [-1, 1]) line(c, b, [b[0] - Math.cos(t + s * 0.5) * head, b[1] - Math.sin(t + s * 0.5) * head], col, wd);
    }
  }
  c.textAlign = 'center'; c.textBaseline = 'middle';
  const write = (x, y, text, colour, px) => {
    const p = put(x, y);
    c.font = `800 ${px}px system-ui, sans-serif`;
    c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = px * 0.35; c.strokeText(text, p[0], p[1]);
    c.fillStyle = colour; c.fillText(text, p[0], p[1]);
  };
  for (const [x, y, m] of pic.numbers || []) write(x, y, String(m), m === pic.pick ? PICK : '#9a4f16', size * 0.8);
  for (const [x, y, text] of pic.labels) write(x, y, text, INK, size);
}

function drawMap(canvas, pic, cells, size) {
  const { c, w, h } = open(canvas);
  const put = (x, y) => [((x + 1) / 2) * w, ((1 - y) / 2) * h];
  c.fillStyle = '#fffdf6'; c.fillRect(0, 0, w, h);
  if (pic.cliff) {
    c.beginPath();
    c.ellipse(...put(LAKE_AT.x, LAKE_AT.y), (LAKE_AT.rx * w) / 2, (LAKE_AT.ry * h) / 2, 0, 0, Math.PI * 2);
    c.fillStyle = LAKE; c.fill(); c.strokeStyle = WATER; c.lineWidth = 1.5; c.stroke();
  }
  if (pic.stream) line(c, put(...pic.stream[0]), put(...pic.stream[1]), WATER, 2.5);
  for (const cell of cells) for (const [L, x1, y1, x2, y2] of cell.lines) {
    if (cell.cliff) continue; // contours vanish under a cliff
    line(c, put(x1, y1), put(x2, y2), L === pic.pick ? PICK : CONTOUR, L === pic.pick ? 3.5 : 1.3);
  }
  if (pic.cliff) {
    for (let x = -0.7; x < 0.7; x += 0.05) {
      const y = cragEdge(x) + 0.05;
      line(c, put(x, y), put(x + 0.05, cragEdge(x + 0.05) + 0.05), INK, 2.5);
      line(c, put(x, y), put(x, y - 0.13), INK, 1.3);
    }
  }
  annotate(c, pic, put, size);
}

function drawBlock(canvas, pic, cells, size) {
  const { c, w, h } = open(canvas);
  const sky = c.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#bcd6ec'); sky.addColorStop(1, '#eef4f8');
  c.fillStyle = sky; c.fillRect(0, 0, w, h);
  // seen from the bottom edge of the map, a little above it; the far side is drawn narrower
  const up = (h * 0.42) / 220;
  const spot = (x, y, m) => [w / 2 + x * w * 0.48 * (1 - 0.13 * (y + 1)), h * 0.9 - (y + 1) * h * 0.2 - m * up];
  const put = (x, y) => spot(x, y, pic.h(x, y));
  // furthest cells first, so nearer ground hides what is behind it
  for (const { i, j, shade, cliff, lake, lines } of cells) {
    const x0 = at(i), x1 = at(i + 1), y0 = at(j), y1 = at(j + 1);
    const q = [put(x0, y0), put(x1, y0), put(x1, y1), put(x0, y1)];
    c.fillStyle = lake ? LAKE : cliff ? `hsl(30 6% ${22 + shade * 30}%)` : `hsl(95 34% ${20 + shade * 38}%)`;
    c.strokeStyle = c.fillStyle; c.lineWidth = 0.7; // hides hairline gaps between cells
    c.beginPath(); q.forEach((p, k) => (k ? c.lineTo(...p) : c.moveTo(...p))); c.closePath(); c.fill(); c.stroke();
    if (pic.stream && x0 <= 0 && x1 > 0) line(c, put(0, y0), put(0, y1), WATER, 2.5);
    if (cliff) continue;
    for (const [L, ax, ay, bx, by] of lines) {
      line(c, spot(ax, ay, L), spot(bx, by, L), L === pic.pick ? PICK : '#f0a45c', L === pic.pick ? 3.5 : 1.3);
    }
  }
  // the cut front edge of the block
  c.fillStyle = '#8a6b4a';
  c.beginPath(); c.moveTo(...spot(-1, -1, -25));
  for (let i = 0; i <= GRID; i++) c.lineTo(...put(at(i), -1));
  c.lineTo(...spot(1, -1, -25)); c.closePath(); c.fill();
  annotate(c, pic, put, size);
}

export function drawLesson(form, mapCanvas, blockCanvas) {
  const pic = PICS[form], n = GRID + 1;
  const H = new Float32Array(n * n);
  // the tiny offset keeps heights off exact contour levels
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = pic.h(at(i), at(j)) + 0.013;
  const cells = [];
  for (let j = GRID - 1; j >= 0; j--) for (let i = 0; i < GRID; i++) {
    const k = j * n + i, d = 2 / GRID;
    // light from the left and a little in front; heights are exaggerated so shapes show
    const gx = (H[k + 1] - H[k]) / d / 260, gy = (H[k + n] - H[k]) / d / 260;
    const shade = Math.max(0, (gx * 0.6 + gy * 0.35 + 0.72) / Math.hypot(gx, gy, 1));
    const x = at(i + 0.5), y = at(j + 0.5);
    const lake = !!pic.cliff && Math.hypot((x - LAKE_AT.x) / LAKE_AT.rx, (y - LAKE_AT.y) / LAKE_AT.ry) < 1;
    const cliff = !!pic.cliff && !lake && Math.abs(y - cragEdge(x)) < 0.075 && Math.abs(x) < 0.72;
    cells.push({ i, j, shade: Math.min(1, shade), lake, cliff, lines: cellContours(H, i, j) });
  }
  const size = Math.max(11, mapCanvas.getBoundingClientRect().width * 0.068);
  drawMap(mapCanvas, pic, cells, size);
  drawBlock(blockCanvas, pic, cells, size);
  mapCanvas.setAttribute('aria-label', pic.alt);
}
