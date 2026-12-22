// Picks the four pins for a round: one correct view, one nearly right, two wrong.

import { makeRng, hashSeed } from './rng.js';
import { MAP_MIN, MAP_MAX, N, CELL, skyline, heightAt, isWood, landformSeen } from './terrain.js';

const FOV = 70;

function inMap(x, y, margin) {
  if (x < MAP_MIN + 1900 && y < MAP_MIN + 380) return false; // keep pins off the scale bar
  return x > MAP_MIN + margin && x < MAP_MAX - margin && y > MAP_MIN + margin && y < MAP_MAX - margin;
}

// The view should look across ground that is on the map, so the scout can match it.
function looksIntoMap(x, y, heading) {
  const a = heading * Math.PI / 180;
  return inMap(x + Math.sin(a) * 1300, y + Math.cos(a) * 1300, 100);
}

const CX = (MAP_MIN + MAP_MAX) / 2;

// How far a spot is from the nearest map edge
function edgeDist(x, y) {
  return Math.min(x - MAP_MIN, MAP_MAX - x, y - MAP_MIN, MAP_MAX - y);
}

// Degrees between a heading and the direction to the middle of the map (0 = facing the middle)
function offCentre(x, y, heading) {
  const toC = Math.atan2(CX - x, CX - y) * 180 / Math.PI;
  return Math.abs(((heading - toC + 540) % 360) - 180);
}

// An "edge" pin stands in the outer band of the map and looks in across it,
// so the hills in the middle shape (and block) the view.
const EDGE_BAND = 750;
function isEdgeInward(x, y, heading) {
  return edgeDist(x, y) < EDGE_BAND && offCentre(x, y, heading) < 50;
}

// A random spot in the outer band, facing roughly towards the middle
function edgeSpot(rand, margin) {
  const side = Math.floor(rand(0, 4));
  const along = rand(MAP_MIN + margin, MAP_MAX - margin), inset = rand(margin, EDGE_BAND);
  const x = side === 0 ? MAP_MIN + inset : side === 1 ? MAP_MAX - inset : along;
  const y = side === 2 ? MAP_MIN + inset : side === 3 ? MAP_MAX - inset : along;
  const toC = Math.atan2(CX - x, CX - y) * 180 / Math.PI;
  return { x, y, heading: (toC + rand(-30, 30) + 360) % 360 };
}

// A random spot in the outer band where a fixed heading looks in across the map
function edgeSpotFacing(rand, margin, heading) {
  for (let k = 0; k < 20; k++) {
    const s = edgeSpot(rand, margin);
    if (offCentre(s.x, s.y, heading) < 50) return { x: s.x, y: s.y, heading };
  }
  return null;
}

function rms(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s / a.length);
}

// How readable a view is. Good views look across open ground to hills a few hundred metres
// or more away, ideally from a little height. A wall of hillside right in front is no use.
// relax: looking up at a crag or across a lake is allowed to face uphill a little
// lookUp: the view shows the level's landform, so looking up at it from lower ground is the point
function interest(t, x, y, heading, sky, relax = false, lookUp = false) {
  let min = Infinity, max = -Infinity, wiggle = 0;
  const d = Array.from(sky.dist).sort((a, b) => a - b);
  for (let i = 0; i < sky.length; i++) {
    min = Math.min(min, sky[i]); max = Math.max(max, sky[i]);
    if (i) wiggle += Math.abs(sky[i] - sky[i - 1]);
  }
  if (max > (lookUp ? 19 : relax ? 17 : 14)) return -1;               // facing straight into a slope
  if (max - min < 1.0) return -1;        // nothing to see
  const medianDist = d[d.length >> 1];
  if (isWood(t, x, y)) return -1;        // can't see out of a wood
  if (d[Math.floor(d.length * 0.4)] < 350) return -1; // a big slope fills the frame
  if (medianDist < 600) return -1;       // skyline is just the nearby ground
  // a slope rising sharply beside you would fill that part of the frame
  let walled = 0;
  for (let r = -33; r <= 33; r += 6) {
    const b = (heading + r) * Math.PI / 180;
    if (heightAt(t, x + Math.sin(b) * 150, y + Math.cos(b) * 150) - sky.eye > 18) walled += 1;
  }
  if (walled >= 3) return -1;
  // trees close in front would hide the view
  let treesNear = 0, samples = 0;
  for (let r = -30; r <= 30; r += 10) for (let dd = 30; dd <= 210; dd += 30) {
    const b = (heading + r) * Math.PI / 180;
    samples++;
    if (isWood(t, x + Math.sin(b) * dd, y + Math.cos(b) * dd)) treesNear++;
  }
  if (treesNear > samples * 0.12) return -1;
  // how far the viewer stands above the land in front
  const a = heading * Math.PI / 180;
  let ahead = 0;
  for (let k = 1; k <= 8; k++) ahead += heightAt(t, x + Math.sin(a) * k * 150, y + Math.cos(a) * k * 150);
  const lift = Math.min(60, sky.eye - ahead / 8);
  if (lift < (lookUp ? -90 : relax ? -5 : 8)) return -1; // stand on a slope looking across, not in a hollow
  return (max - min) * 0.6 + wiggle * 0.3 + Math.max(-5, lift) * 0.12 + Math.min(medianDist, 1500) / 600;
}

// How much lake and crag can be seen in the view (visible cells, roughly)
export function featuresSeen(t, x, y, heading, eye) {
  if (!t.lake || !t.cliff) return 0;
  let seen = 0;
  for (let r = -FOV / 2 + 3; r <= FOV / 2 - 3; r += 4) {
    const b = (heading + r) * Math.PI / 180, sx = Math.sin(b), sy = Math.cos(b);
    let maxAng = -Infinity;
    for (let d = 60; d <= 1800; d += 30) {
      const px = x + sx * d, py = y + sy * d;
      const h = heightAt(t, px, py), ang = (h - eye) / d;
      if (ang >= maxAng) {
        maxAng = ang;
        const i = Math.round(px / CELL), j = Math.round(py / CELL);
        if (i >= 0 && j >= 0 && i < N && j < N && (t.lake[j * N + i] || t.cliff[j * N + i])) seen++;
      }
    }
  }
  return seen;
}

// Does the ground climb in front of you?
function facesUphill(t, x, y, heading) {
  const a = heading * Math.PI / 180;
  return heightAt(t, x + Math.sin(a) * 300, y + Math.cos(a) * 300) - heightAt(t, x, y) > 12;
}

// opts.near: how different the nearly-right view is (skyline difference in degrees, higher = easier to rule out)
// opts.wrongMin: how different the wrong views must be
// Every other round (2nd and 4th of a level) puts the answer near the map edge looking in;
// the other rounds keep one of the wrong pins there, so each round mixes middle and edge pins.
// The answer shows the landform the level teaches, and so does a wrong pin where possible, so facing it
// doesn't give the answer away. Two rounds in five prefer an answer that looks uphill.
export function makeRound(t, roundSeed, opts = {}) {
  const nearTarget = opts.near ?? 3.0;
  const nearLo = nearTarget - 0.8, nearHi = nearTarget + 1.2;
  const wrongMin = opts.wrongMin ?? 4;
  const rng = makeRng('round:' + t.seed + ':' + roundSeed);
  const rand = (a, b) => a + rng() * (b - a);
  const edgeRound = roundSeed % 2 === 0; // game rounds count 1-5, so rounds 2 and 4

  const uphillRound = [0, 2].includes((roundSeed + hashSeed(String(t.seed))) % 5);
  const spots = t.landform.spots;
  // turn to look at a random part of the landform
  const aimAt = (x, y) => {
    const p = spots[Math.floor(rng() * spots.length)];
    return ((Math.atan2(p.x - x, p.y - y) * 180 / Math.PI) + rand(-20, 20) + 360) % 360;
  };

  // 1. The correct viewpoint: the most interesting of a batch of random spots.
  // On the crags level, half the spots are chosen to look towards a lake or crag.
  let correct = null, plain = null; // plain: the best view without the landform, in case none shows it
  // an edge round tries edge spots first and only falls back to anywhere if none is readable
  const findCorrect = (edgeOnly) => {
    const targets = [];
    if (t.lakeLevel !== undefined) {
      for (let k = 0; k < N * N; k++) if (t.lake[k] || t.cliff[k]) targets.push(k);
    }
    for (let tries = 0; tries < 320 || (!correct && !plain && tries < (edgeOnly ? 1500 : 2000)); tries++) {
      let x = rand(MAP_MIN + 300, MAP_MAX - 300), y = rand(MAP_MIN + 300, MAP_MAX - 300);
      let heading = rand(0, 360), aimed = false;
      if (edgeOnly) ({ x, y, heading } = edgeSpot(rand, 300));
      if (targets.length && tries % 2 === 0) {
        const k = targets[Math.floor(rng() * targets.length)];
        const tx = (k % N) * CELL, ty = Math.floor(k / N) * CELL, a = rand(0, Math.PI * 2), d = rand(350, 1300);
        x = tx + Math.sin(a) * d; y = ty + Math.cos(a) * d;
        heading = ((Math.atan2(tx - x, ty - y) * 180 / Math.PI) + rand(-22, 22) + 360) % 360;
        aimed = inMap(tx, ty, 50);
      }
      if (spots.length && tries % 4) {
        if (!edgeOnly && tries % 4 !== 1) { // stand a fair distance from it
          const p = spots[Math.floor(rng() * spots.length)], a = rand(0, Math.PI * 2), d = rand(400, 1700);
          x = p.x + Math.sin(a) * d; y = p.y + Math.cos(a) * d;
        }
        heading = aimAt(x, y);
      }
      if (!inMap(x, y, 300) || (!aimed && !looksIntoMap(x, y, heading))) continue;
      if (edgeOnly && !isEdgeInward(x, y, heading)) continue;
      if (isWood(t, x, y)) continue; // can't see out of a wood (cheap check before the skyline)
      const sky = skyline(t, x, y, heading, FOV);
      const seen = t.lakeLevel !== undefined ? featuresSeen(t, x, y, heading, sky.eye) : 0;
      // looking in from the edge often means looking up at the hills: that's the point, so allow it
      const form = seen >= 10 ? 1 : landformSeen(t, x, y, heading, sky.eye);
      const score = interest(t, x, y, heading, sky, edgeOnly || seen >= 10, form > 0);
      if (score < 0) continue;
      const up = facesUphill(t, x, y, heading) === uphillRound ? 4 : 0;
      const cand = { x, y, heading, sky, form, score: score + rng() * 1.5 + Math.min(seen, 40) * 0.5 + form * 2 + up };
      if (!form) { if (!plain || cand.score > plain.score) plain = cand; }
      else if (!correct || cand.score > correct.score) correct = cand;
    }
  };
  if (edgeRound) findCorrect(true);
  if (!correct) findCorrect(false);
  correct = correct || plain;

  // 2. Nearly right: close by and facing roughly the same way, but the view is noticeably different.
  let near = null, nearFallback = null;
  for (let tries = 0; tries < 200; tries++) {
    const ang = rand(0, Math.PI * 2), dist = rand(320, 600);
    const x = correct.x + Math.cos(ang) * dist, y = correct.y + Math.sin(ang) * dist;
    const heading = opts.sameHeading ? correct.heading : (correct.heading + rand(-40, 40) + 360) % 360;
    if (!inMap(x, y, 180) || !looksIntoMap(x, y, heading) || isWood(t, x, y)) continue;
    const sky = skyline(t, x, y, heading, FOV);
    if (interest(t, x, y, heading, sky, false, landformSeen(t, x, y, heading, sky.eye) > 0) < 0) continue;
    const diff = rms(sky, correct.sky);
    const cand = { x, y, heading, sky, diff };
    if (diff >= nearLo && diff <= nearHi) {
      if (!near || Math.abs(diff - nearTarget) < Math.abs(near.diff - nearTarget)) near = cand;
    } else if (diff > 1.2 && (!nearFallback || Math.abs(diff - nearTarget) < Math.abs(nearFallback.diff - nearTarget))) nearFallback = cand;
  }
  near = near || nearFallback;

  // 3. Two wrong pins: well away from the others, with views that clearly do not match.
  const pins = [correct, near].filter(Boolean);
  const wrong = [];
  // make sure at least one pin in the round is out near the edge looking in
  const needEdge = () => ![...pins, ...wrong].some((p) => isEdgeInward(p.x, p.y, p.heading));
  // and one that looks at the landform too, just from somewhere else
  const needForm = () => spots.length > 0 && correct.form > 0 && !wrong.some((p) => p.form > 0);
  for (let tries = 0; tries < 3000 && wrong.length < 2; tries++) {
    const relaxed = tries > 1200; // fall back to looser rules on awkward landscapes
    const edgeWanted = tries < 800 && needEdge();
    const formWanted = tries < 800 && needForm();
    let x = rand(MAP_MIN + 250, MAP_MAX - 250), y = rand(MAP_MIN + 250, MAP_MAX - 250);
    let heading = opts.sameHeading ? correct.heading : rand(0, 360);
    if (edgeWanted) {
      const s = opts.sameHeading ? edgeSpotFacing(rand, 250, heading) : edgeSpot(rand, 250);
      if (!s) continue;
      ({ x, y, heading } = s);
    }
    if (formWanted && !opts.sameHeading) heading = aimAt(x, y);
    if (!inMap(x, y, 250) || !looksIntoMap(x, y, heading)) continue;
    if (isWood(t, x, y)) continue;
    if ([...pins, ...wrong].some((p) => Math.hypot(p.x - x, p.y - y) < (relaxed ? 450 : 650))) continue;
    const sky = skyline(t, x, y, heading, FOV);
    const form = landformSeen(t, x, y, heading, sky.eye);
    if (formWanted && !form) continue;
    if (!relaxed && interest(t, x, y, heading, sky, edgeWanted, form > 0) < 0) continue;
    const diff = rms(sky, correct.sky);
    if (diff < (relaxed ? wrongMin - 0.8 : wrongMin)) continue;
    wrong.push({ x, y, heading, sky, form, diff });
  }

  // last resort on very plain landscapes: any open spot well away from the others
  for (let tries = 0; tries < 2000 && pins.length + wrong.length < 4; tries++) {
    const x = rand(MAP_MIN + 200, MAP_MAX - 200), y = rand(MAP_MIN + 200, MAP_MAX - 200);
    const heading = opts.sameHeading ? correct.heading : rand(0, 360);
    if (isWood(t, x, y) || !inMap(x, y, 200) || !looksIntoMap(x, y, heading)) continue;
    if ([...pins, ...wrong].some((p) => Math.hypot(p.x - x, p.y - y) < 400)) continue;
    const sky = skyline(t, x, y, heading, FOV);
    const diff = rms(sky, correct.sky);
    if (diff < Math.max(2, (near?.diff ?? 2) + 0.8)) continue;
    wrong.push({ x, y, heading, sky, diff });
  }

  const all = [
    { ...correct, kind: 'correct' },
    ...(near ? [{ ...near, kind: 'near' }] : []),
    ...wrong.map((w) => ({ ...w, kind: 'wrong' })),
  ];
  // shuffle and label A-D
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  all.forEach((p, i) => { p.label = 'ABCD'[i]; });
  return { pins: all, correct: all.find((p) => p.kind === 'correct') };
}

export { FOV };
