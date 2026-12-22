// Wires the map, the 3D view, the levels and the buttons together.

import { generateTerrain, gridRef, bearing3 } from './terrain.js';
import { makeRound } from './rounds.js';
import { MapView } from './map.js';
import { LandscapeView } from './view3d.js';
import { randomSeed } from './rng.js';
import { describe, explainCorrect, explainDifference, clues, compassWord } from './explain.js';
import { TRACKS, ROUNDS_PER_LEVEL, levelsFor, parseLevel } from './levels.js';
import { Teams } from './teams.js';
import { drawLesson } from './lesson-pics.js';
import { buildWorksheet } from './worksheet.js';

const $ = (id) => document.getElementById(id);
const map = new MapView($('map'));
const view = new LandscapeView($('view'));
const teams = new Teams();

const state = {
  mode: (() => { try { const m = localStorage.getItem('contour-mode'); return ['view', 'grid'].includes(m) ? m : 'pin'; } catch { return 'pin'; } })(),
  track: 'scouts', level: 1, seed: null,
  round: 0, answered: false, levelScore: 0, pins: [],
};

const picks = new Map(); // leader mode: team -> the letter they held up this round
const MEDALS = ['🥇', '🥈', '🥉'];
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
  for (const b of document.querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === state.mode);
}

// ---------- levels ----------
// attempt: 0 the first time; "Try again" counts up, for new views on the same landscape
function startLevel(track, number, seed, attempt = 0) {
  state.track = track; state.level = number;
  state.seed = seed || randomSeed();
  state.round = 0; state.levelScore = 0;
  state.attempt = attempt;
  stopTimer();
  $('answers').hidden = true;
  buildLevelMenu();
  writeUrl();
  $('seed').textContent = state.seed;
  const tr = TRACKS[track];
  const t = generateTerrain(state.seed, { form: currentLevel().form, ...tr.terrain });
  map.labelSpacing = tr.labels === 'few' ? 0.55 : 0.28;
  map.setTerrain(t);
  view.setTerrain(t, { loneTrees: !!tr.loneTrees });
  map.resize();
  view.resize();
  newRound();
  showLesson();
}

function showLesson() {
  const lv = currentLevel();
  $('card-title').textContent = `${TRACKS[state.track].name} · Level ${lv.number}: ${lv.name}`;
  $('card-body').textContent = lv.lesson;
  $('card-sub').textContent = `${ROUNDS_PER_LEVEL} rounds. 2 points for the right pin, 1 for the nearly-right one. The first clue is free. The purple line is the same contour in both pictures.`;
  $('card-go').textContent = 'Start ▶';
  $('card-again').hidden = true;
  $('card').classList.add('lesson');
  $('card-pics').hidden = false;
  $('card').hidden = false;
  drawLesson(lv.form, $('pic-map'), $('pic-block'));
  $('card-go').onclick = () => { $('card').hidden = true; startTimer(); };
}

function showLevelEnd() {
  $('card').classList.remove('lesson');
  $('card-pics').hidden = true;
  const lv = currentLevel();
  const levels = levelsFor(state.track);
  const max = ROUNDS_PER_LEVEL * 2;
  const s = state.levelScore;
  const verdict = s >= max * 0.8 ? 'Excellent map reading!' : s >= max * 0.5 ? 'Good work.' : 'Worth another go.';
  const last = lv.number === levels.length;
  $('card-title').textContent = teams.together ? `Level ${lv.number} done` : `Level ${lv.number} done: ${s} of ${max} points`;
  $('card-body').textContent = `${teams.together ? '' : verdict + ' '}Remember: ${lv.tip}`;
  $('card-sub').textContent = last
    ? (state.track === 'scouts' ? 'That was the last Scouts level. Ready for the Explorers track?' : 'That was the last level. Try a new landscape for more practice.')
    : `Next: Level ${lv.number + 1}, ${levels[lv.number].name}.`;
  if (teams.enabled) {
    $('card-sub').textContent += '  Team standings: ' + teams.ranked()
      .map((t, i) => `${MEDALS[i] || (i + 1) + '.'} ${t.name} ${t.score}`).join(',  ');
  }
  $('card-again').hidden = false;
  $('card-again').onclick = () => { $('card').hidden = true; startLevel(state.track, state.level, state.seed, state.attempt + 1); };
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
  state.chosen = null;
  picks.clear();
  const r = makeRound(map.terrain, state.round + state.attempt * 1000, TRACKS[state.track].round);
  state.pins = r.pins;
  state.correct = r.correct;
  const bearings = !!TRACKS[state.track].bearings;
  state.facts = new Map(r.pins.map((p) => {
    const f = describe(map.terrain, p, map.peaks);
    if (bearings) f.facing = `${bearing3(p.heading)} (${f.facing})`;
    return [p, f];
  }));
  state.clues = clues(state.facts.get(r.correct));
  state.cluesShown = 0;
  $('clue').hidden = false;
  $('clue').textContent = 'Give a clue';
  setContours(false);
  $('contours').hidden = true;
  map.markOnly = state.mode === 'view' ? r.correct : null;
  map.hidePins = state.mode === 'grid';
  map.arrows = !bearings;
  map.setPins(r.pins);
  view.showFrom(r.correct);
  const facing = bearings ? `looking on a bearing of ${bearing3(r.correct.heading)}` : `facing ${compassWord(r.correct.heading)}`;
  const tip = 'Tip: ' + currentLevel().tip;
  if (state.mode === 'grid') {
    $('view-label').textContent = 'Four views: which one do you see?';
    setFeedback(`You're standing at grid ref ${gridRef(r.correct.x, r.correct.y)}, ${facing}. Which view do you see?`, '',
      'Tip: eastings first (along the corridor), then northings (up the stairs). Each square is 1 km; the edge ticks are every 100 m.');
    buildThumbs();
  } else if (state.mode === 'view') {
    $('view-label').textContent = 'Four views: which one is from the marked pin?';
    setFeedback(bearings
      ? `Look at the ? pin on the map. You're ${facing}. Which view do you see?`
      : 'Look at the ? pin on the map and its arrow. Which view would you see from there?', '', tip);
    buildThumbs();
  } else {
    $('thumbs').hidden = true;
    $('view-label').textContent = 'The view you need to find';
    setFeedback(bearings
      ? `This view is ${facing}. Which pin was it seen from?`
      : 'Which pin shows where this view was seen from, looking the way its arrow points?', '', tip);
  }
  showTurn();
  $('next').hidden = true;
  updateStatus();
}

// "Find the view": draw the view from each pin as one of four choices
function buildThumbs() {
  const box = $('thumbs');
  box.innerHTML = '';
  box.hidden = false;
  const sorted = [...state.pins].sort((a, b) => a.label.localeCompare(b.label));
  const canvases = sorted.map((p) => {
    const d = document.createElement('div');
    d.className = p === state.chosen ? 'thumb chosen' : 'thumb';
    d.dataset.label = p.label;
    const cv = document.createElement('canvas');
    const b = document.createElement('b'); b.textContent = p.label;
    d.append(cv, b);
    d.addEventListener('click', () => { if (!state.answered) pick(p); });
    box.appendChild(d);
    return [p, cv];
  });
  for (const [p, cv] of canvases) view.snapshot(p, cv);
  view.showFrom(state.correct, false);
}

function showTurn() {
  const t = teams.current();
  const all = teams.together;
  $('turn').hidden = !t && !all;
  if (t) $('turn').textContent = `${t.name}, it's your turn`;
  if (all) $('turn').textContent = 'All teams: decide together, then hold up A, B, C or D';
  $('enter-answers').hidden = !all;
  updateStatus();
}

function updateStatus() {
  $('round').textContent = `Round ${state.round} of ${ROUNDS_PER_LEVEL}`;
  $('score').hidden = teams.together; // each team has its own score on the leaderboard
  $('score').textContent = `${state.levelScore} ${state.levelScore === 1 ? 'pt' : 'pts'}`;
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
  $('clue').textContent = state.cluesShown >= state.clues.length ? 'No more clues'
    : clueCost() ? 'Another clue' : 'Another clue (−1 point)';
}

// the first clue is free; asking for more takes a point off the round
const clueCost = () => (state.cluesShown > 1 ? 1 : 0);
const pointsFor = (pin) => Math.max(0, (pin.kind === 'correct' ? 2 : pin.kind === 'near' ? 1 : 0) - clueCost());
const pointsText = (n) => `+${n} ${n === 1 ? 'point' : 'points'}`;

// A letter key only chooses; the same letter again (or Enter) locks it in, so a stray key press can't answer.
function choose(pin) {
  if (teams.together) { openAnswers(); return; }
  if (pin === state.chosen) { answer(pin); return; }
  state.chosen = pin;
  const thing = state.mode === 'pin' ? 'Pin' : 'View';
  setFeedback(`${thing} ${pin.label}? Press ${pin.label} again or Enter to lock it in.`, '', $('explain').textContent);
  if (state.mode === 'pin') { map.selected = pin; map.draw(); }
  for (const d of $('thumbs').children) d.classList.toggle('chosen', d.dataset.label === pin.label);
}

// a click answers straight away, unless all the teams are answering
function pick(pin) { if (teams.together) openAnswers(); else answer(pin); }

// Leader mode: every team has answered. Show the answer, then who gets what.
function revealAll() {
  $('answers').hidden = true;
  const byLabel = (l) => state.pins.find((p) => p.label === l);
  const results = teams.list.map((team) => {
    const pin = byLabel(picks.get(team));
    return { team, pin, points: pin ? pointsFor(pin) : 0, correct: pin?.kind === 'correct' };
  });
  // explain the wrong answer most teams gave, as well as the right one
  const votes = (p) => results.filter((r) => r.pin === p).length;
  const missed = state.pins.filter((p) => p !== state.correct && votes(p)).sort((a, b) => votes(b) - votes(a))[0];
  const right = results.filter((r) => r.correct).length;
  answer(missed || state.correct, { right, missed });
  teams.recordAll(results);
  $('turn').textContent = results.map((r) => `${r.team.name} ${r.pin ? r.pin.label : '–'} +${r.points}`).join('  ·  ')
    + (clueCost() ? '  (1 off for clues)' : '');
  $('turn').hidden = false;
}

function openAnswers() {
  if (state.answered || !teams.together) return;
  for (const t of picks.keys()) if (!teams.list.includes(t)) picks.delete(t);
  renderAnswers();
  $('answers').hidden = false;
}

function renderAnswers() {
  const box = $('answer-rows');
  box.innerHTML = '';
  const next = teams.list.find((t) => !picks.has(t));
  for (const t of teams.list) {
    const row = document.createElement('div');
    row.className = t === next ? 'answer-row next' : 'answer-row';
    const name = document.createElement('span'); name.textContent = t.name;
    row.append(name);
    for (const l of 'ABCD') {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = l; b.setAttribute('aria-label', `${t.name}: ${l}`);
      b.classList.toggle('on', picks.get(t) === l);
      b.setAttribute('aria-pressed', picks.get(t) === l);
      b.addEventListener('click', () => { if (picks.get(t) === l) picks.delete(t); else picks.set(t, l); renderAnswers(); });
      row.append(b);
    }
    box.append(row);
  }
  box.querySelector('.next')?.scrollIntoView({ block: 'nearest' });
  $('answers-reveal').disabled = picks.size === 0;
}

function answersKey(e) {
  const k = e.key.toUpperCase();
  if (e.key === 'Escape') $('answers').hidden = true;
  else if (k.length === 1 && 'ABCD'.includes(k)) {
    const t = teams.list.find((x) => !picks.has(x));
    if (t) { picks.set(t, k); renderAnswers(); }
  } else if (e.key === 'Backspace') {
    const t = [...teams.list].reverse().find((x) => picks.has(x));
    if (t) { picks.delete(t); renderAnswers(); }
  } else if (e.key === 'Enter' && picks.size === teams.list.length) revealAll();
  else return;
  e.preventDefault();
}

// ---------- thinking timer ----------
// Counts down in the corner of the view. It never answers for anyone: at 0 it just says time's up.
const timer = { left: 0, id: null, paused: false };
function stopTimer() { clearInterval(timer.id); timer.id = null; $('timer').hidden = true; }
function startTimer() {
  stopTimer();
  if (!teams.timer || state.answered) return;
  timer.left = teams.timer; timer.paused = false;
  let last = performance.now();
  timer.id = setInterval(() => {
    const now = performance.now();
    // waits while a leader has a panel open over the game
    if (!timer.paused && !overlayOpen() && $('answers').hidden) timer.left = Math.max(0, timer.left - (now - last) / 1000);
    last = now;
    showTimer();
  }, 200);
  showTimer();
}
function showTimer() {
  const s = Math.ceil(timer.left), el = $('timer');
  const text = s ? `${timer.paused ? '⏸ ' : ''}${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : "Time's up!";
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('low', s <= 10);
  el.classList.toggle('paused', timer.paused);
  el.hidden = false;
  if (!s) { clearInterval(timer.id); timer.id = null; }
}
function pauseTimer() { if (timer.id) { timer.paused = !timer.paused; showTimer(); } }

// group (leader mode): { right: how many teams got it, missed: the wrong pin to explain }
function answer(pin, group = null) {
  state.answered = true;
  stopTimer();
  $('enter-answers').hidden = true;
  map.reveal = true;
  map.selected = group ? null : pin;
  map.viewing = state.correct;
  const c = state.correct.label;
  const cf = state.facts.get(state.correct);
  const viewMode = state.mode !== 'pin';
  const spot = state.mode === 'grid' ? `grid ref ${gridRef(state.correct.x, state.correct.y)}` : 'the marked pin';
  const thing = viewMode ? 'view' : 'pin';
  const ref = `(grid ref ${gridRef(state.correct.x, state.correct.y)})`;
  const why = viewMode ? explainCorrect(cf, `From ${spot} (pin ${c})`) : explainCorrect(cf, `From pin ${c} ${ref}`);
  const diff = (p) => viewMode
    ? explainDifference(state.facts.get(p), cf, `View ${p.label} was taken where`, `from ${spot}`)
    : explainDifference(state.facts.get(p), cf);
  map.markOnly = null;
  map.hidePins = false;
  $('thumbs').hidden = true;
  if (viewMode) $('view-label').textContent = `View ${c}: the view from ${spot}`;
  map.sightLines = { from: state.correct, hills: cf.hills };
  $('clue').hidden = true;
  const team = teams.current();
  const who = team ? `${team.name}: ` : '';
  const points = pointsFor(pin);
  const note = clueCost() && pin.kind !== 'wrong' ? ' (1 off for clues)' : '';
  if (!group) {
    state.levelScore += points;
    teams.record(points, pin.kind === 'correct');
  }
  if (group) {
    const n = teams.list.length;
    setFeedback(`The answer was ${thing} ${c}. ${group.right === n ? 'Every team got it!' : `${group.right} of ${n} teams got it.`}`,
      group.right ? 'good' : 'bad', group.missed ? `${diff(group.missed)} ${why}` : why);
  } else if (pin.kind === 'correct') {
    setFeedback(`${who}Correct! ${viewMode ? `View ${c} is what you'd see.` : `Pin ${c} is the spot.`} ${pointsText(points)}${note}`, 'good', why);
  } else if (pin.kind === 'near') {
    setFeedback(`${who}Close! The answer was ${thing} ${c}. ${pointsText(points)}${note}`, 'near', `${diff(pin)} ${why}`);
  } else {
    setFeedback(`${who}Not this time. The answer was ${thing} ${c}.`, 'bad', `${diff(pin)} ${why}`);
  }
  $('turn').hidden = true;
  setContours(true);
  $('contours').hidden = false;
  updateStatus();
  map.draw();
  $('next').textContent = state.round >= ROUNDS_PER_LEVEL ? 'Finish level ▶' : 'Next round ▶';
  $('next').hidden = false;
}

// contour lines drawn on the 3D view, shown once the answer is in
function setContours(on) {
  state.contours = on;
  view.setContours(on);
  $('contours').textContent = on ? 'Hide contours' : 'Show contours';
}

function next() {
  if (!state.answered) return;
  if (state.round >= ROUNDS_PER_LEVEL) showLevelEnd();
  else { newRound(); startTimer(); }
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

// ---------- teams and leaderboard ----------
function renderTeams() {
  $('teams-on').checked = teams.s.enabled;
  $('style-together').checked = !!teams.s.together;
  $('style-turns').checked = !teams.s.together;
  $('timer-length').value = String(teams.timer);
  const ul = $('team-list');
  ul.innerHTML = '';
  teams.list.forEach((t, i) => {
    const li = document.createElement('li');
    const input = document.createElement('input');
    input.value = t.name; input.maxLength = 24; input.setAttribute('aria-label', 'Team name');
    input.addEventListener('change', () => { teams.rename(i, input.value); renderTeams(); });
    const score = document.createElement('span');
    score.textContent = `${t.score} pts`;
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'remove'; del.textContent = '✕'; del.title = 'Remove ' + t.name;
    del.addEventListener('click', () => { teams.remove(i); renderTeams(); });
    li.append(input, score, del);
    ul.appendChild(li);
  });
  $('new-session').textContent = 'New session (reset scores)';
  $('new-session').dataset.armed = '';
}

function renderBoard() {
  const rows = $('board-rows');
  rows.innerHTML = '';
  const ranked = teams.ranked();
  ranked.forEach((t, i) => {
    const tr = document.createElement('tr');
    if (i === 0 && t.score > 0) tr.className = 'top';
    const pct = t.played ? Math.round((100 * t.correct) / t.played) + '%' : '-';
    for (const [cls, txt] of [['rank', MEDALS[i] || String(i + 1)], ['', t.name], ['pts', t.score], ['', t.played], ['', pct]]) {
      const td = document.createElement('td'); td.className = cls; td.textContent = txt; tr.appendChild(td);
    }
    rows.appendChild(tr);
  });
  $('board-empty').hidden = ranked.length > 0;
  const h = teams.history.slice(0, 3);
  $('board-history').textContent = h.length
    ? 'Past winners: ' + h.map((x) => `${x.winner} (${x.score} pts, ${new Date(x.date).toLocaleDateString('en-GB')})`).join(';  ')
    : '';
}

const overlayOpen = () => !$('teams-panel').hidden || !$('board').hidden;
function closeOverlays() { $('teams-panel').hidden = true; $('board').hidden = true; if (!state.answered) showTurn(); }

$('open-teams').addEventListener('click', () => { $('answers').hidden = true; renderTeams(); $('teams-panel').hidden = false; $('team-name').focus(); });
$('close-teams').addEventListener('click', closeOverlays);
$('open-board').addEventListener('click', () => { renderBoard(); $('board').hidden = false; });
$('close-board').addEventListener('click', closeOverlays);
$('teams-on').addEventListener('change', (e) => { teams.enabled = e.target.checked; });
for (const id of ['style-turns', 'style-together']) {
  $(id).addEventListener('change', () => { teams.together = $('style-together').checked; });
}
// a new length starts counting now if a round is waiting for an answer
$('timer-length').addEventListener('change', (e) => {
  teams.timer = e.target.value;
  if (!teams.timer) stopTimer(); else if ($('card').hidden) startTimer();
});
$('enter-answers').addEventListener('click', openAnswers);
$('answers-back').addEventListener('click', () => { $('answers').hidden = true; });
$('answers-reveal').addEventListener('click', revealAll);
$('timer').addEventListener('click', pauseTimer);
$('team-add').addEventListener('submit', (e) => {
  e.preventDefault();
  if (teams.add($('team-name').value)) {
    $('team-name').value = '';
    if (teams.list.length === 1) teams.enabled = true; // first team switches team play on
    renderTeams();
  }
  $('team-name').focus();
});
$('new-session').addEventListener('click', (e) => {
  const b = e.currentTarget;
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Sure? Click again to reset'; return; }
  teams.newSession();
  renderTeams();
});
for (const o of ['teams-panel', 'board']) {
  $(o).addEventListener('click', (e) => { if (e.target.id === o) closeOverlays(); });
}

// ---------- events ----------
$('map').addEventListener('click', (e) => {
  if (!$('card').hidden || overlayOpen()) return;
  const pin = map.pinAt(e.clientX, e.clientY);
  if (!pin || !$('answers').hidden) return;
  if (!state.answered) { if (state.mode === 'pin') pick(pin); }
  else showViewFrom(pin);
});
$('map').addEventListener('mousemove', (e) => {
  $('map').style.cursor = map.pinAt(e.clientX, e.clientY) ? 'pointer' : 'default';
});
$('next').addEventListener('click', next);
$('print-ws').addEventListener('click', () => {
  const b = $('print-ws');
  b.disabled = true; b.textContent = 'Making worksheet…';
  // let the button text paint before the heavy drawing
  setTimeout(() => {
    try {
      buildWorksheet($('worksheet'), {
        terrain: map.terrain, contours: map.contours, peaks: map.peaks, view,
        track: state.track, level: currentLevel(), levelNumber: state.level, seed: state.seed,
      });
      const imgs = [...$('worksheet').querySelectorAll('img')];
      Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; })))).then(() => window.print());
    } finally {
      b.disabled = false; b.textContent = 'Print worksheet';
    }
  }, 30);
});
$('clue').addEventListener('click', giveClue);
$('contours').addEventListener('click', () => setContours(!state.contours));
$('new-land').addEventListener('click', () => startLevel(state.track, state.level));
$('level').addEventListener('change', (e) => { e.target.blur(); startLevel(state.track, Number(e.target.value)); });
for (const b of document.querySelectorAll('[data-mode]')) {
  b.addEventListener('click', () => {
    if (b.dataset.mode === state.mode) return;
    state.mode = b.dataset.mode;
    try { localStorage.setItem('contour-mode', state.mode); } catch { /* ignore */ }
    startLevel(state.track, state.level); // a fresh landscape for the new game
  });
}
for (const b of document.querySelectorAll('[data-track]')) {
  b.addEventListener('click', () => { if (b.dataset.track !== state.track) startLevel(b.dataset.track, 1); });
}
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return;
  if (overlayOpen()) { if (e.key === 'Escape') closeOverlays(); return; }
  if (!$('answers').hidden) { answersKey(e); return; }
  if (e.key.toUpperCase() === 'L' && $('card').hidden) { renderBoard(); $('board').hidden = false; return; }
  if (!$('card').hidden) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('card-go').click(); }
    return;
  }
  const k = e.key.toUpperCase();
  if (k === 'P') { pauseTimer(); return; }
  if (k === 'H') { giveClue(); return; }
  if (k === 'T') { if (state.answered) setContours(!state.contours); return; }
  if (k.length === 1 && 'ABCD'.includes(k)) {
    const pin = state.pins.find((p) => p.label === k);
    if (!pin) return;
    if (!state.answered) choose(pin); else showViewFrom(pin);
  } else if (!state.answered && state.chosen && e.key === 'Enter') {
    e.preventDefault(); answer(state.chosen);
  } else if (state.answered && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault(); next();
  }
});
// Resizing fires many events a second (dragging a window, plugging in a projector);
// redraw the map and the 3D view(s) once per frame at most rather than for every event.
let resizeQueued = false;
function queueResize() {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    map.resize(); view.resize();
    if (!$('card').hidden && !$('card-pics').hidden) drawLesson(currentLevel().form, $('pic-map'), $('pic-block'));
    if (!$('thumbs').hidden) buildThumbs();
  });
}
window.addEventListener('resize', queueResize);
// a longer explanation makes the footer taller, which leaves less room for the map
let mapSpace = null;
new ResizeObserver(([{ contentRect: r }]) => {
  const space = `${Math.round(r.width)}x${Math.round(r.height)}`;
  if (mapSpace && space !== mapSpace) queueResize(); // nothing to do the first time, or if only the text changed
  mapSpace = space;
}).observe($('map').parentElement);
window.addEventListener('hashchange', () => {
  const { lv, seed } = readUrl();
  if (lv && seed && (seed !== state.seed || lv.track !== state.track || lv.number !== state.level)) startLevel(lv.track, lv.number, seed);
});

const start = readUrl();
startLevel(start.lv?.track || 'scouts', start.lv?.number || 1, start.seed);

// Offline: save the game files in the browser so it still works with no internet.
// Needs HTTPS with a trusted certificate (fine on github.io); elsewhere it quietly does nothing.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    $('offline').hidden = false;
  }).catch(() => {});
}
