// Wires the map, the 3D view, the levels and the buttons together.

import { generateTerrain } from './terrain.js';
import { makeRound } from './rounds.js';
import { MapView } from './map.js';
import { LandscapeView } from './view3d.js';
import { randomSeed } from './rng.js';
import { describe, explainCorrect, explainDifference, clues } from './explain.js';
import { TRACKS, ROUNDS_PER_LEVEL, levelsFor, parseLevel } from './levels.js';

const $ = (id) => document.getElementById(id);
const map = new MapView($('map'));
const view = new LandscapeView($('view'));

const state = {
  track: 'scouts', level: 1, seed: null,
  round: 0, answered: false, levelScore: 0, pins: [],
};

const currentLevel = () => levelsFor(state.track)[state.level - 1];

function readUrl() {
  const lv = parseLevel((location.hash.match(/level=([\w-]+)/) || [])[1]);
  const seed = (location.hash.match(/seed=([\w-]+)/) || [])[1] || null;
  return { lv, seed };
}

function writeUrl() {
  history.replaceState(null, '', `#level=${state.track}-${state.level}&seed=${state.seed}`);
}

// ---------- header controls ----------
function buildLevelMenu() {
  const sel = $('level');
  sel.innerHTML = '';
  for (const lv of levelsFor(state.track)) {
    const o = document.createElement('option');
    o.value = lv.number; o.textContent = `Level ${lv.number}: ${lv.name}`;
    sel.appendChild(o);
  }
  sel.value = state.level;
  for (const b of document.querySelectorAll('[data-track]')) b.classList.toggle('on', b.dataset.track === state.track);
}

// ---------- levels ----------
function startLevel(track, number, seed) {
  state.track = track; state.level = number;
  state.seed = seed || randomSeed();
  state.round = 0; state.levelScore = 0;
  buildLevelMenu();
  writeUrl();
  $('seed').textContent = state.seed;
  const tr = TRACKS[track];
  const t = generateTerrain(state.seed, { form: currentLevel().form, ...tr.terrain });
  map.labelSpacing = tr.labels === 'few' ? 0.55 : 0.28;
  map.setTerrain(t);
  view.setTerrain(t);
  map.resize();
  view.resize();
  newRound();
  showLesson();
}

function showLesson() {
  const lv = currentLevel();
  $('card-title').textContent = `${TRACKS[state.track].name} · Level ${lv.number}: ${lv.name}`;
  $('card-body').textContent = lv.lesson;
  $('card-sub').textContent = `${ROUNDS_PER_LEVEL} rounds. 2 points for the right pin, 1 for the nearly-right one. Look at the map now, then start.`;
  $('card-go').textContent = 'Start ▶';
  $('card-again').hidden = true;
  $('card').hidden = false;
  $('card-go').onclick = () => { $('card').hidden = true; };
}

function showLevelEnd() {
  const lv = currentLevel();
  const levels = levelsFor(state.track);
  const max = ROUNDS_PER_LEVEL * 2;
  const s = state.levelScore;
  const verdict = s >= max * 0.8 ? 'Excellent map reading!' : s >= max * 0.5 ? 'Good work.' : 'Worth another go.';
  const last = lv.number === levels.length;
  $('card-title').textContent = `Level ${lv.number} done: ${s} of ${max} points`;
  $('card-body').textContent = `${verdict} Remember: ${lv.tip}`;
  $('card-sub').textContent = last
    ? (state.track === 'scouts' ? 'That was the last Scouts level. Ready for the Explorers track?' : 'That was the last level. Try a new landscape for more practice.')
    : `Next: Level ${lv.number + 1}, ${levels[lv.number].name}.`;
  $('card-again').hidden = false;
  $('card-again').onclick = () => { $('card').hidden = true; startLevel(state.track, state.level); };
  let go;
  if (last && state.track === 'scouts') { $('card-go').textContent = 'Explorers track ▶'; go = () => startLevel('explorers', 1); }
  else if (last) { $('card-go').textContent = 'New landscape ▶'; go = () => startLevel(state.track, state.level); }
  else { $('card-go').textContent = 'Next level ▶'; go = () => startLevel(state.track, state.level + 1); }
  $('card-go').onclick = () => { $('card').hidden = true; go(); };
  $('card').hidden = false;
}

// ---------- rounds ----------
function newRound() {
  state.round += 1;
  state.answered = false;
  const r = makeRound(map.terrain, state.round, TRACKS[state.track].round);
  state.pins = r.pins;
  state.correct = r.correct;
  state.facts = new Map(r.pins.map((p) => [p, describe(map.terrain, p, map.peaks)]));
  state.clues = clues(state.facts.get(r.correct));
  state.cluesShown = 0;
  $('clue').hidden = false;
  $('clue').textContent = 'Give a clue';
  map.setPins(r.pins);
  view.showFrom(r.correct);
  $('view-label').textContent = 'The view you need to find';
  setFeedback('Which pin shows where this view was seen from, looking the way its arrow points?', '',
    'Tip: ' + currentLevel().tip);
  $('next').hidden = true;
  updateStatus();
}

function updateStatus() {
  $('round').textContent = `Round ${state.round} of ${ROUNDS_PER_LEVEL}`;
  $('score').textContent = `${state.levelScore} pts`;
}

function setFeedback(text, kind, explain = '') {
  const el = $('feedback');
  el.textContent = text;
  el.className = 'feedback ' + kind;
  $('explain').textContent = explain;
}

function giveClue() {
  if (state.answered || state.cluesShown >= state.clues.length) return;
  state.cluesShown += 1;
  $('explain').textContent = state.clues.slice(0, state.cluesShown).map((c, i) => `Clue ${i + 1}: ${c}`).join('  ');
  $('clue').textContent = state.cluesShown < state.clues.length ? 'Another clue' : 'No more clues';
}

function answer(pin) {
  state.answered = true;
  map.reveal = true;
  map.selected = pin;
  map.viewing = state.correct;
  const c = state.correct.label;
  const cf = state.facts.get(state.correct);
  const why = explainCorrect(cf);
  map.sightLines = { from: state.correct, hills: cf.hills };
  $('clue').hidden = true;
  if (pin.kind === 'correct') {
    state.levelScore += 2;
    setFeedback(`Correct! Pin ${c} is the spot. +2 points`, 'good', why);
  } else if (pin.kind === 'near') {
    state.levelScore += 1;
    setFeedback(`Close! The answer was pin ${c}. +1 point`, 'near',
      `${explainDifference(state.facts.get(pin), cf)} ${why}`);
  } else {
    setFeedback(`Not this time. The answer was pin ${c}.`, 'bad',
      `${explainDifference(state.facts.get(pin), cf)} ${why}`);
  }
  updateStatus();
  map.draw();
  $('next').textContent = state.round >= ROUNDS_PER_LEVEL ? 'Finish level ▶' : 'Next round ▶';
  $('next').hidden = false;
}

function next() {
  if (!state.answered) return;
  if (state.round >= ROUNDS_PER_LEVEL) showLevelEnd();
  else newRound();
}

function showViewFrom(pin) {
  map.viewing = pin;
  view.showFrom(pin);
  const what = pin.kind === 'correct' ? 'the correct view' : pin.kind === 'near' ? 'nearly right' : 'wrong';
  $('view-label').textContent = `View from pin ${pin.label} (${what})`;
  const f = state.facts.get(pin);
  map.sightLines = { from: pin, hills: f.hills };
  map.draw();
  $('explain').textContent = pin.kind === 'correct'
    ? explainCorrect(f)
    : explainDifference(f, state.facts.get(state.correct));
}

// ---------- events ----------
$('map').addEventListener('click', (e) => {
  if (!$('card').hidden) return;
  const pin = map.pinAt(e.clientX, e.clientY);
  if (!pin) return;
  if (!state.answered) answer(pin);
  else showViewFrom(pin);
});
$('map').addEventListener('mousemove', (e) => {
  $('map').style.cursor = map.pinAt(e.clientX, e.clientY) ? 'pointer' : 'default';
});
$('next').addEventListener('click', next);
$('clue').addEventListener('click', giveClue);
$('new-land').addEventListener('click', () => startLevel(state.track, state.level));
$('level').addEventListener('change', (e) => { e.target.blur(); startLevel(state.track, Number(e.target.value)); });
for (const b of document.querySelectorAll('[data-track]')) {
  b.addEventListener('click', () => { if (b.dataset.track !== state.track) startLevel(b.dataset.track, 1); });
}
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT') return;
  if (!$('card').hidden) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('card-go').click(); }
    return;
  }
  const k = e.key.toUpperCase();
  if (k === 'H') { giveClue(); return; }
  if (k.length === 1 && 'ABCD'.includes(k)) {
    const pin = state.pins.find((p) => p.label === k);
    if (!pin) return;
    if (!state.answered) answer(pin); else showViewFrom(pin);
  } else if (state.answered && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault(); next();
  }
});
window.addEventListener('resize', () => { map.resize(); view.resize(); });
window.addEventListener('hashchange', () => {
  const { lv, seed } = readUrl();
  if (lv && seed && (seed !== state.seed || lv.track !== state.track || lv.number !== state.level)) startLevel(lv.track, lv.number, seed);
});

const start = readUrl();
startLevel(start.lv?.track || 'scouts', start.lv?.number || 1, start.seed);
