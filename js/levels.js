// The two tracks and their levels. Each level teaches one landform, then tests it.

const LESSONS = {
  hill: {
    name: 'A single hill',
    lesson: 'Contour lines join places at the same height. A hill shows as rings inside rings, with the highest ring at the top. Read the numbers: they get bigger as you climb.',
    tip: 'The hill is the ring of contours. Is it in front of you, left or right?',
  },
  valley: {
    name: 'Valleys',
    lesson: 'In a valley the contours make V or U shapes that point UP the hill, towards higher ground. A stream often runs along the bottom.',
    tip: 'Find the stream. Contour Vs pointing uphill mean a valley.',
  },
  spur: {
    name: 'Spurs',
    lesson: 'A spur is a finger of high ground sticking out from a hill. Its contours make U or V shapes that point DOWN the hill, the opposite of a valley.',
    tip: 'Spur contours point downhill. Valley contours point uphill.',
  },
  saddle: {
    name: 'Saddles',
    lesson: 'A saddle (or col) is the low dip between two summits. On the map you see two sets of rings with a gap between them, like an hourglass.',
    tip: 'Two hilltops with a dip between: which side of you is each one?',
  },
  steep: {
    name: 'Steep and gentle',
    lesson: 'Contours close together mean steep ground. Contours far apart mean a gentle slope. A hill can be steep on one side and gentle on the other.',
    tip: 'Bunched contours = steep. Spread out = gentle.',
  },
  crags: {
    name: 'Cliffs, crags and lakes',
    lesson: 'A cliff or crag is drawn as a black line with short ticks hanging down the drop. The contours squeeze together, or vanish under the cliff. Lakes are blue: the shore is level, so contours run around a lake, never across it.',
    tip: 'Black ticks point down the cliff. Contours go round lakes.',
  },
  mixed: {
    name: 'Put it all together',
    lesson: 'Now everything at once: hills, valleys, spurs and saddles. Start with the big shapes, then check the details: steep or gentle, uphill or downhill, woods and streams.',
    tip: 'Big shapes first, then details.',
  },
};

const ORDER = ['hill', 'valley', 'spur', 'saddle', 'steep', 'crags', 'mixed'];

export const TRACKS = {
  scouts: {
    name: 'Scouts',
    // nearly-right pin clearly off; wrong pins very different; plenty of woods as landmarks
    round: { near: 3.2, wrongMin: 4.5 },
    terrain: { noise: 12, woods: 0.42 },
    labels: 'all',
  },
  explorers: {
    name: 'Explorers',
    // closer decoys, fewer woods, busier ground, fewer contour labels
    round: { near: 2.4, wrongMin: 3.5, sameHeading: true },
    bearings: true, // a compass bearing instead of arrows on the pins
    loneTrees: true, // single trees in the hedgerows as extra landmarks in the 3D view
    terrain: { noise: 24, woods: 0.55, busy: true },
    labels: 'few',
  },
};

export const ROUNDS_PER_LEVEL = 5;

export function levelsFor(track) {
  return ORDER.map((form, i) => ({ number: i + 1, form, track, ...LESSONS[form] }));
}

export function parseLevel(str) {
  const m = /^(scouts|explorers)-(\d)$/.exec(str || '');
  if (!m) return null;
  const n = Math.min(ORDER.length, Math.max(1, Number(m[2])));
  return { track: m[1], number: n };
}
