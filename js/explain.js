// Works out what a scout would notice from a pin, in plain words, so the game can explain answers.

import { heightAt, isWood, canSee, relBearing, CELL, N, EYE_HEIGHT } from './terrain.js';

const POINTS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const compassWord = (deg) => POINTS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

const side = (rel) => (rel < -12 ? 'on your left' : rel > 12 ? 'on your right' : 'straight ahead');

// Everything we might say about one pin's view.
export function describe(t, pin, peaks) {
  const g = heightAt(t, pin.x, pin.y);
  const eye = g + EYE_HEIGHT;
  const a = (pin.heading * Math.PI) / 180;
  const sx = Math.sin(a), sy = Math.cos(a);
  const along = (d) => heightAt(t, pin.x + sx * d, pin.y + sy * d);

  // steepness where you stand, from the gradient (and so how far apart the 10 m contours are)
  const gx = (heightAt(t, pin.x + 30, pin.y) - heightAt(t, pin.x - 30, pin.y)) / 60;
  const gy = (heightAt(t, pin.x, pin.y + 30) - heightAt(t, pin.x, pin.y - 30)) / 60;
  const grad = Math.hypot(gx, gy);
  const spacing = grad > 0.001 ? Math.round(10 / grad / 5) * 5 : Infinity;
  const steep = grad > 0.16 ? 'steep' : grad > 0.09 ? 'moderate' : 'gentle';

  // which way the ground goes in front of you
  const rise = along(300) - g;
  const trend = rise > 12 ? 'uphill' : rise < -12 ? 'downhill' : 'level';

  // a valley ahead: ground dips below you then climbs again
  let low = Infinity, lowD = 0;
  for (let d = 150; d <= 1500; d += 50) { const h = along(d); if (h < low) { low = h; lowD = d; } }
  const beyond = Math.max(along(lowD + 300), along(lowD + 600));
  const valley = low < g - 10 && beyond > low + 25 && lowD < 1300 ? { d: lowD, depth: g - low } : null;

  // hills you can actually see
  const hills = [];
  peaks.forEach((p, i) => {
    const rel = relBearing(pin, p.x, p.y);
    const dist = Math.hypot(p.x - pin.x, p.y - pin.y);
    if (Math.abs(rel) > 33 || dist < 150 || p.h < eye - 15) return; // ignore low bumps below you
    if (!canSee(t, pin.x, pin.y, eye, p.x, p.y, p.h, 350)) return;
    // on a rounded hill you often see the hill but not its very top
    const topSeen = canSee(t, pin.x, pin.y, eye, p.x, p.y, p.h);
    hills.push({ ...p, topSeen, rel, dist, summit: i === 0, where: side(rel), above: p.h > eye });
  });
  hills.sort((p, q) => q.h - p.h);

  // things in view: woods, lakes and crags, and which side they're on
  const scan = (test, lift, need) => {
    const count = { left: 0, ahead: 0, right: 0 };
    for (let d = 100; d <= 1400; d += 40) {
      for (let r = -33; r <= 33; r += 6) {
        const b = a + (r * Math.PI) / 180;
        const x = pin.x + Math.sin(b) * d, y = pin.y + Math.cos(b) * d;
        if (!test(x, y)) continue;
        if (!canSee(t, pin.x, pin.y, eye, x, y, heightAt(t, x, y) + lift)) continue;
        count[r < -12 ? 'left' : r > 12 ? 'right' : 'ahead'] += 1;
      }
    }
    return Object.keys(count).filter((k) => count[k] >= need);
  };
  const cellFlag = (arr) => (x, y) => {
    const i = Math.round(x / CELL), j = Math.round(y / CELL);
    return i >= 0 && j >= 0 && i < N && j < N && arr && arr[j * N + i] > 0;
  };
  const woodSides = scan((x, y) => isWood(t, x, y), 12, 4);
  const lakeSides = scan(cellFlag(t.lake), 0.5, 2);
  const cragSides = scan(cellFlag(t.cliff), 3, 2);

  // the landform this level teaches, if it's in view (hills, lakes and crags have their own phrases)
  let landform = null;
  if (t.landform.form === 'spur' || t.landform.form === 'saddle') {
    const seen = t.landform.spots.map((p) => ({ rel: relBearing(pin, p.x, p.y), d: Math.hypot(p.x - pin.x, p.y - pin.y), p }))
      .filter((q) => Math.abs(q.rel) <= 33 && q.d > 200 && canSee(t, pin.x, pin.y, eye, q.p.x, q.p.y, heightAt(t, q.p.x, q.p.y) + 2, 100))
      .sort((p, q) => p.d - q.d)[0];
    if (seen) landform = `${t.landform.form === 'spur' ? 'a spur' : 'the saddle'} ${side(seen.rel)}`;
  }

  return { pin, landform, height: Math.round(g), facing: compassWord(pin.heading), steep, spacing, trend, rise, valley, hills, woodSides, lakeSides, cragSides };
}

// ---------- turning facts into sentences ----------
const listJoin = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
function sidePhrase(what, sides) {
  if (!sides || !sides.length) return null;
  if (sides.length === 3) return `${what} right across the view`;
  const map = { left: 'on your left', right: 'on your right', ahead: 'ahead' };
  return `${what} ` + sides.map((s) => map[s]).join(' and ');
}
const woodPhrase = (sides) => sidePhrase('woods', sides);

function hillPhrase(h) {
  return `the ${Math.round(h.h)} m ${!h.topSeen ? 'hill' : h.summit ? 'summit' : 'hilltop'} ${h.where}`;
}

function groundPhrase(f) {
  if (f.trend === 'uphill') return 'looking uphill';
  if (f.trend === 'downhill') return f.valley ? 'looking downhill into a valley' : 'looking downhill';
  return f.valley ? 'looking out across a valley' : 'looking across fairly level ground';
}

function contourPhrase(f) {
  if (f.steep === 'steep') return `the contours are bunched about ${f.spacing} m apart, so the slope is steep`;
  if (f.steep === 'gentle') return 'the contours are spread well apart, so the ground is gentle';
  return `the contours are about ${f.spacing} m apart, a moderate slope`;
}

// Main sentence for the correct pin: what to match in the view.
export function explainCorrect(f, from = `From pin ${f.pin.label}`) {
  const bits = f.hills.slice(0, 1).map(hillPhrase);
  if (f.landform) bits.push(f.landform);
  const lp = sidePhrase('a lake', f.lakeSides), cp = sidePhrase('crags', f.cragSides);
  if (lp) bits.push(lp);
  if (cp) bits.push(cp);
  const wp = woodPhrase(f.woodSides);
  if (wp && bits.length < 3) bits.push(wp);
  let s = `${from} you stand at about ${f.height} m facing ${f.facing}, ${groundPhrase(f)}.`;
  if (bits.length) s += ` Look for ${listJoin(bits)}.`;
  return s;
}

// Why a chosen pin doesn't match: find the clearest difference from the correct view.
export function explainDifference(f, c, from = `From pin ${f.pin.label}`, there = 'in the view') {
  const reasons = [];
  if (f.trend !== c.trend) {
    reasons.push(`you'd be ${groundPhrase(f)}, but ${there} you're ${groundPhrase(c)}`);
  }
  const fTop = f.hills[0], cTop = c.hills[0];
  if (cTop && (!fTop || Math.round(fTop.h) !== Math.round(cTop.h))) {
    const seen = f.hills.find((h) => Math.round(h.h) === Math.round(cTop.h));
    if (!seen && fTop) reasons.push(`you'd see the ${Math.round(fTop.h)} m hill ${fTop.where}, not the ${Math.round(cTop.h)} m one you see ${there}`);
    else if (!seen) reasons.push(`you couldn't see the ${Math.round(cTop.h)} m hill you see ${there}`);
    else if (seen.where !== cTop.where) reasons.push(`the ${Math.round(cTop.h)} m hill would be ${seen.where}, not ${cTop.where}`);
  } else if (cTop && fTop && fTop.where !== cTop.where) {
    reasons.push(`the ${Math.round(cTop.h)} m hill would be ${fTop.where}, not ${cTop.where}`);
  }
  const fw = f.woodSides.join(), cw = c.woodSides.join();
  if (fw !== cw && reasons.length < 2) {
    reasons.push(f.woodSides.length ? `you'd see ${woodPhrase(f.woodSides)}` : `you wouldn't see the woods you see ${there}`);
  }
  if ((c.lakeSides.length > 0) !== (f.lakeSides.length > 0) && reasons.length < 2) {
    reasons.push(f.lakeSides.length ? `you'd see ${sidePhrase('a lake', f.lakeSides)}` : `you wouldn't see the lake you see ${there}`);
  }
  if ((c.cragSides.length > 0) !== (f.cragSides.length > 0) && reasons.length < 2) {
    reasons.push(f.cragSides.length ? `you'd see ${sidePhrase('crags', f.cragSides)}` : `you wouldn't see the crags you see ${there}`);
  }
  if (Math.abs(f.height - c.height) >= 40 && reasons.length < 2) {
    reasons.push(`you'd be ${f.height > c.height ? 'higher up' : 'lower down'} (about ${f.height} m instead of ${c.height} m)`);
  }
  if (!reasons.length) reasons.push('the hills on the skyline would line up differently');
  return `${from} ${reasons.slice(0, 2).join(', and ')}.`;
}

// Progressive clues a leader can reveal before anyone answers.
export function clues(c) {
  const out = [];
  out.push(`You are ${groundPhrase(c)}.`);
  out.push(`Where you stand, ${contourPhrase(c)}.`);
  if (c.hills[0]) out.push(`You can see ${hillPhrase(c.hills[0])}.`);
  if (c.landform) out.push(`You can see ${c.landform}.`);
  const wp = woodPhrase(c.woodSides);
  if (wp) out.push(`There are ${wp}.`);
  const lp = sidePhrase('a lake', c.lakeSides);
  if (lp) out.push(`You can see ${lp}.`);
  const cp = sidePhrase('crags', c.cragSides);
  if (cp) out.push(`You can see ${cp}.`);
  out.push(`You are facing ${c.facing}.`);
  return out;
}

export { contourPhrase };
