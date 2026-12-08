// Printable worksheet: four "find the pin" questions on the current landscape, plus an answer key.
// Built as plain HTML pages that only show when printing, so "Save as PDF" in the print dialog makes the PDF.

import { gridRef, bearing3 } from './terrain.js';
import { makeRound } from './rounds.js';
import { MapView } from './map.js';
import { describe, explainCorrect, compassWord } from './explain.js';
import { TRACKS } from './levels.js';

export const WORKSHEET_QUESTIONS = 4;

const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// opts: { terrain, contours, peaks, view (LandscapeView), track, level (levels entry), levelNumber, seed }
export function buildWorksheet(box, opts) {
  const { terrain, view, track, level, levelNumber, seed } = opts;
  const T = TRACKS[track];
  const bearings = !!T.bearings;

  // a map drawn off screen at print resolution
  const cv = document.createElement('canvas');
  const mv = new MapView(cv);
  mv.terrain = terrain; mv.contours = opts.contours; mv.peaks = opts.peaks;
  mv.size = 900; mv.dpr = 2; cv.width = cv.height = 1800;
  mv.arrows = !bearings;

  const title = `${T.name} · Level ${levelNumber}: ${level.name}`;
  const pages = [];
  const key = [];
  for (let q = 1; q <= WORKSHEET_QUESTIONS; q++) {
    const r = makeRound(terrain, 100 + q, T.round);
    const pins = [...r.pins].sort((a, b) => a.label.localeCompare(b.label));
    mv.setPins(r.pins);
    const mapImg = cv.toDataURL('image/png');
    const viewImg = view.capture(r.correct, 1600, 900);
    const question = bearings
      ? `This view is looking on a bearing of ${bearing3(r.correct.heading)}. Which pin was it seen from?`
      : 'Which pin shows where this view was seen from, looking the way its arrow points?';
    pages.push(`
      <section class="ws-page">
        <div class="ws-head"><b>Contour Challenge</b> <span>${esc(title)}</span> <span>Landscape ${esc(seed)}</span></div>
        <div class="ws-name">Name or patrol: <span class="ws-line"></span></div>
        <h2>Question ${q} of ${WORKSHEET_QUESTIONS}</h2>
        <img class="ws-view" src="${viewImg}" alt="Landscape view for question ${q}">
        <p class="ws-q">${esc(question)}</p>
        <img class="ws-map" src="${mapImg}" alt="Map for question ${q}">
        <div class="ws-answer">
          <span>Pin: ${pins.map((p) => `<span class="ws-box">${p.label}</span>`).join(' ')}</span>
          <span>Grid ref of your pin: <span class="ws-line short"></span> <span class="ws-line short"></span></span>
        </div>
        <p class="ws-tip">Tip: ${esc(level.tip)} Map: 1 km grid squares, contours every 10 m.</p>
      </section>`);
    const f = describe(terrain, r.correct, opts.peaks);
    if (bearings) f.facing = `${bearing3(r.correct.heading)} (${compassWord(r.correct.heading)})`;
    const near = r.pins.find((p) => p.kind === 'near');
    key.push(`<tr><td>${q}</td><td><b>${r.correct.label}</b></td><td>${gridRef(r.correct.x, r.correct.y)}</td>
      <td>${near ? near.label : '-'}</td><td>${esc(explainCorrect(f, `From pin ${r.correct.label}`))}</td></tr>`);
  }
  pages.push(`
    <section class="ws-page ws-key">
      <div class="ws-head"><b>Contour Challenge</b> <span>${esc(title)}</span> <span>Landscape ${esc(seed)}</span></div>
      <h2>Answer key (for leaders)</h2>
      <p>2 points for the right pin, 1 for the nearly-right one, 1 more for a grid reference within 100 m.</p>
      <table>
        <thead><tr><th>Q</th><th>Pin</th><th>Grid ref</th><th>Nearly right</th><th>What to look for</th></tr></thead>
        <tbody>${key.join('')}</tbody>
      </table>
      <p class="ws-tip">Play the same landscape on screen: ${esc(location.origin + location.pathname)}#level=${esc(track)}-${levelNumber}&amp;seed=${esc(seed)}</p>
    </section>`);
  box.innerHTML = pages.join('');
}
