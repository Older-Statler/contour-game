// Wires the map, the 3D view and the buttons together.

import { generateTerrain } from './terrain.js';
import { makeRound } from './rounds.js';
import { MapView } from './map.js';
import { LandscapeView } from './view3d.js';
import { randomSeed } from './rng.js';

const $ = (id) => document.getElementById(id);
const map = new MapView($('map'));
const view = new LandscapeView($('view'));

const state = { seed: null, round: 0, answered: false, score: 0, played: 0, pins: [] };

function seedFromUrl() {
  const m = location.hash.match(/seed=([\w-]+)/);
  return m ? m[1] : null;
}

function newLandscape(seed) {
  state.seed = seed || randomSeed();
  history.replaceState(null, '', '#seed=' + state.seed);
  $('seed').textContent = state.seed;
  const t = generateTerrain(state.seed);
  map.setTerrain(t);
  view.setTerrain(t);
  map.resize();
  view.resize();
  state.round = 0;
  newRound();
}

function newRound() {
  state.round += 1;
  state.answered = false;
  const r = makeRound(map.terrain, state.round);
  state.pins = r.pins;
  state.correct = r.correct;
  map.setPins(r.pins);
  view.showFrom(r.correct);
  $('view-label').textContent = 'The view you need to find';
  setFeedback('Which pin shows where this view was seen from, looking the way its arrow points?', '');
  $('next').hidden = true;
}

function setFeedback(text, kind) {
  const el = $('feedback');
  el.textContent = text;
  el.className = 'feedback ' + kind;
}

function answer(pin) {
  state.answered = true;
  state.played += 1;
  map.reveal = true;
  map.selected = pin;
  map.viewing = state.correct;
  const c = state.correct.label;
  if (pin.kind === 'correct') {
    state.score += 2;
    setFeedback(`Correct! Pin ${c} is the spot. +2 points`, 'good');
  } else if (pin.kind === 'near') {
    state.score += 1;
    setFeedback(`Close. Pin ${pin.label} is nearby and facing a similar way, but the view would be different. The answer was pin ${c}. +1 point`, 'near');
  } else {
    setFeedback(`Not this time. The answer was pin ${c}. Click any pin to see the view from there and compare.`, 'bad');
  }
  $('score').textContent = `${state.score} pts from ${state.played} round${state.played === 1 ? '' : 's'}`;
  map.draw();
  $('next').hidden = false;
}

function showViewFrom(pin) {
  map.viewing = pin;
  map.draw();
  view.showFrom(pin);
  const what = pin.kind === 'correct' ? 'the correct view' : pin.kind === 'near' ? 'nearly right' : 'wrong';
  $('view-label').textContent = `View from pin ${pin.label} (${what})`;
}

$('map').addEventListener('click', (e) => {
  const pin = map.pinAt(e.clientX, e.clientY);
  if (!pin) return;
  if (!state.answered) answer(pin);
  else showViewFrom(pin);
});
$('map').addEventListener('mousemove', (e) => {
  $('map').style.cursor = map.pinAt(e.clientX, e.clientY) ? 'pointer' : 'default';
});
$('next').addEventListener('click', newRound);
$('new-land').addEventListener('click', () => newLandscape());
document.addEventListener('keydown', (e) => {
  const k = e.key.toUpperCase();
  if (!state.answered && 'ABCD'.includes(k) && k.length === 1) {
    const pin = state.pins.find((p) => p.label === k);
    if (pin) answer(pin);
  } else if (state.answered && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault(); newRound();
  } else if (state.answered && 'ABCD'.includes(k) && k.length === 1) {
    const pin = state.pins.find((p) => p.label === k);
    if (pin) showViewFrom(pin);
  }
});
window.addEventListener('resize', () => { map.resize(); view.resize(); });
window.addEventListener('hashchange', () => {
  const s = seedFromUrl();
  if (s && s !== state.seed) newLandscape(s);
});

newLandscape(seedFromUrl());
