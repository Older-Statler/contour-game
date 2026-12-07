// Patrol / team scores, kept in this browser's local storage so they survive a refresh.

const KEY = 'contour-challenge-teams-v1';

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && Array.isArray(s.teams)) return s;
  } catch { /* fall through to a fresh start */ }
  return { enabled: false, teams: [], turn: 0, started: new Date().toISOString(), history: [] };
}

export class Teams {
  constructor() { this.s = load(); }
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.s)); } catch { /* private mode: scores last until the page closes */ } }

  get enabled() { return this.s.enabled && this.s.teams.length > 0; }
  set enabled(v) { this.s.enabled = !!v; this.save(); }
  get list() { return this.s.teams; }
  get history() { return this.s.history; }

  add(name) {
    name = (name || '').trim().slice(0, 24);
    if (!name || this.s.teams.some((t) => t.name.toLowerCase() === name.toLowerCase())) return false;
    this.s.teams.push({ name, score: 0, played: 0, correct: 0 });
    this.save();
    return true;
  }
  remove(i) {
    this.s.teams.splice(i, 1);
    if (this.s.turn >= this.s.teams.length) this.s.turn = 0;
    this.save();
  }
  rename(i, name) {
    name = (name || '').trim().slice(0, 24);
    if (name) { this.s.teams[i].name = name; this.save(); }
  }

  current() { return this.enabled ? this.s.teams[this.s.turn % this.s.teams.length] : null; }

  // record the current team's answer and pass the turn on
  record(points, correct) {
    const t = this.current();
    if (!t) return;
    t.score += points; t.played += 1; if (correct) t.correct += 1;
    this.s.turn = (this.s.turn + 1) % this.s.teams.length;
    this.save();
  }

  ranked() { return [...this.s.teams].sort((a, b) => b.score - a.score || b.correct - a.correct); }

  // clear scores but keep the names; remember who won the last session
  newSession() {
    const top = this.ranked()[0];
    if (top && top.played) {
      this.s.history.unshift({ date: this.s.started, winner: top.name, score: top.score });
      this.s.history = this.s.history.slice(0, 10);
    }
    for (const t of this.s.teams) { t.score = 0; t.played = 0; t.correct = 0; }
    this.s.turn = 0;
    this.s.started = new Date().toISOString();
    this.save();
  }
}
