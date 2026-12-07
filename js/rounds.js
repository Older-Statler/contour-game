// Picks the four pins for a round: one correct view, one nearly right, two wrong.

import { makeRng } from './rng.js';
import { MAP_MIN, MAP_MAX, skyline, heightAt, isWood } from './terrain.js';

const FOV = 70;

function inMap(x, y, margin) {
  return x > MAP_MIN + margin && x < MAP_MAX - margin && y > MAP_MIN + margin && y < MAP_MAX - margin;
}

// The view should look across ground that is on the map, so the scout can match it.
function looksIntoMap(x, y, heading) {
  const a = heading * Math.PI / 180;
  return inMap(x + Math.sin(a) * 1300, y + Math.cos(a) * 1300, 100);
}

function rms(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s / a.length);
}

// How readable a view is. Good views look across open ground to hills a few hundred metres
// or more away, ideally from a little height. A wall of hillside right in front is no use.
function interest(t, x, y, heading, sky) {
  let min = Infinity, max = -Infinity, wiggle = 0;
  const d = Array.from(sky.dist).sort((a, b) => a - b);
  for (let i = 0; i < sky.length; i++) {
    min = Math.min(min, sky[i]); max = Math.max(max, sky[i]);
    if (i) wiggle += Math.abs(sky[i] - sky[i - 1]);
  }
  if (max > 14) return -1;               // facing straight into a slope
  if (max - min < 1.0) return -1;        // nothing to see
  const medianDist = d[d.length >> 1];
  if (isWood(t, x, y)) return -1;        // can't see out of a wood
  if (d[Math.floor(d.length * 0.3)] < 250) return -1; // a big slope fills the frame
  if (medianDist < 600) return -1;       // skyline is just the nearby ground
  // how far the viewer stands above the land in front
  const a = heading * Math.PI / 180;
  let ahead = 0;
  for (let k = 1; k <= 8; k++) ahead += heightAt(t, x + Math.sin(a) * k * 150, y + Math.cos(a) * k * 150);
  const lift = Math.min(60, sky.eye - ahead / 8);
  if (lift < 8) return -1;               // stand on a slope looking across, not in a hollow
  return (max - min) * 0.6 + wiggle * 0.3 + lift * 0.12 + Math.min(medianDist, 1500) / 600;
}

export function makeRound(t, roundSeed) {
  const rng = makeRng('round:' + t.seed + ':' + roundSeed);
  const rand = (a, b) => a + rng() * (b - a);

  // 1. The correct viewpoint: the most interesting of a batch of random spots.
  let correct = null;
  for (let tries = 0; tries < 150 || (!correct && tries < 2000); tries++) {
    const x = rand(MAP_MIN + 300, MAP_MAX - 300), y = rand(MAP_MIN + 300, MAP_MAX - 300);
    const heading = rand(0, 360);
    if (!looksIntoMap(x, y, heading)) continue;
    const sky = skyline(t, x, y, heading, FOV);
    const score = interest(t, x, y, heading, sky);
    if (score < 0) continue;
    const s2 = score + rng() * 1.5;
    if (!correct || s2 > correct.score) correct = { x, y, heading, sky, score: s2 };
  }

  // 2. Nearly right: close by and facing roughly the same way, but the view is noticeably different.
  let near = null, nearFallback = null;
  for (let tries = 0; tries < 120; tries++) {
    const ang = rand(0, Math.PI * 2), dist = rand(260, 480);
    const x = correct.x + Math.cos(ang) * dist, y = correct.y + Math.sin(ang) * dist;
    const heading = (correct.heading + rand(-30, 30) + 360) % 360;
    if (!inMap(x, y, 180) || !looksIntoMap(x, y, heading)) continue;
    const sky = skyline(t, x, y, heading, FOV);
    if (interest(t, x, y, heading, sky) < 0) continue;
    const diff = rms(sky, correct.sky);
    const cand = { x, y, heading, sky, diff };
    if (diff >= 1.0 && diff <= 3.5) {
      if (!near || Math.abs(diff - 1.8) < Math.abs(near.diff - 1.8)) near = cand;
    } else if (diff > 0.6 && (!nearFallback || diff < nearFallback.diff)) nearFallback = cand;
  }
  near = near || nearFallback;

  // 3. Two wrong pins: well away from the others, with views that clearly do not match.
  const pins = [correct, near].filter(Boolean);
  const wrong = [];
  for (let tries = 0; tries < 3000 && wrong.length < 2; tries++) {
    const relaxed = tries > 1200; // fall back to looser rules on awkward landscapes
    const x = rand(MAP_MIN + 250, MAP_MAX - 250), y = rand(MAP_MIN + 250, MAP_MAX - 250);
    const heading = rand(0, 360);
    if (!looksIntoMap(x, y, heading)) continue;
    if ([...pins, ...wrong].some((p) => Math.hypot(p.x - x, p.y - y) < (relaxed ? 450 : 650))) continue;
    const sky = skyline(t, x, y, heading, FOV);
    if (!relaxed && interest(t, x, y, heading, sky) < 0) continue;
    if (relaxed && isWood(t, x, y)) continue;
    const diff = rms(sky, correct.sky);
    if (diff < (relaxed ? 2.5 : 3)) continue;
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
