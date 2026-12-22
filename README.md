# Contour Challenge

A browser game that teaches Scouts and Explorers to read contour lines. It shows a view of a landscape and an Ordnance Survey style map of the same ground. Four pins sit on the map: one is where the view was seen from, one is nearly right, and two are wrong. Players pick the pin whose position and arrow match the view.

Designed for a laptop on a projector. It runs fully offline: no internet needed once it's served.

## Playing

Pick a mode at the top: **Find pin** (see the view, pick the pin on the map), **Find view** (one marked pin on the map, pick which of four views you'd see from it), or **Grid ref** (no pins: you're given a 6-figure grid reference and a direction, and pick the view). Find view trains reading the map into a picture of the ground; Grid ref adds grid references. Every answer also gives the correct pin's grid reference, and the map edges have 100 m ticks for counting tenths.

Pick a track: **Scouts** (ages 10 to 14) or **Explorers** (14 to 18). Each track has seven levels, each teaching one landform (with a picture of its contours beside the same ground in 3D) before testing it: a single hill, valleys, spurs, saddles, steep and gentle slopes, cliffs, crags and lakes (OS-style black cliff lines with ticks hanging down the drop, blue lakes that contours run around), then everything together. A level is 5 rounds on one landscape, then shows a score and moves on.

Explorers get harder rounds: pins have no arrows and the direction is given as a compass bearing (all four pins face that bearing, so they must orient the map), the nearly-right and wrong pins look more like the real view, the ground is busier, there are fewer woods to use as landmarks, and fewer contours are labelled.


- Click a pin on the map, or press **A**, **B**, **C** or **D** to choose and the same letter again (or Enter) to lock it in.
- After answering, click any pin (or press its letter) to see the view from there and compare.
- After an answer the contour lines are drawn onto the 3D view (thicker every 50 m), so players can see how the map's lines sit on the real ground. **Hide contours** / **Show contours** (or **T**) toggles them. The thicker 50 m lines you can see are labelled with their height.
- **Next round** (or Enter) gives a new view on the same landscape. **New landscape** makes a fresh map.
- Each landscape has a name such as `fox-7731`, shown at the top and in the address (`#level=scouts-3&seed=fox-7731`). Share or bookmark it to replay the same landscape.

- **Give a clue** (or **H**) reveals one clue at a time before anyone answers: uphill or downhill, how steep, which hill is in view, where the woods are, and which way you face. The first clue is free; asking for more takes a point off the round.
- **Try again** at the end of a level gives new views on the same landscape.
- After an answer, the game explains why: what you'd see from the pin you picked, and what to look for from the right one. Dashed lines on the map show the hills you can see from the pin.

### Printable worksheet

**Print worksheet** (next to the landscape name above the map) makes a worksheet for the current track, level and landscape: four "find the pin" questions, one per A4 page, each with the view, the map with four pins (Explorers get a bearing instead of arrows), tick boxes for the pin and a space for its grid reference. The last page is an answer key for leaders with the right pin, its grid reference, the nearly-right pin and what to look for. In the print dialog choose **Save as PDF** to keep a copy. The same landscape always gives the same worksheet.

### Offline

Open the game once with internet (for example https://older-statler.github.io/contour-game/) and it saves itself in the browser; "✓ works offline" appears above the map. After that it loads and plays with no internet, e.g. in a scout hut. Chrome or Edge can also install it as an app (the install icon in the address bar), which opens it in its own window. Online it always fetches the latest version. Offline saving needs a trusted HTTPS certificate, so it works on github.io but not on the home server's self-signed address.

Developers: when releasing, bump `VERSION` in `sw.js` and add any new files to its `FILES` list.

### Troop scores

- **Teams** (top right): add your patrols. Adding the first one switches team play on; untick it to play without teams. Patrols take turns, one round each, and the game shows whose turn it is. Points go to that patrol.
- **Leader mode**: under Teams, pick *Every patrol answers every round*. Patrols decide together and hold up A, B, C or D (cards or fingers). The leader presses **Enter answers**, clicks or types each patrol's letter, then **Reveal** shows the answer and scores everyone at once.
- **Timer**: under Teams, choose a time to think, from 30 seconds to 3 minutes. It counts down in the corner of the view, with or without teams. Click it (or **P**) to pause. At zero it says time's up; it never answers for anyone.
- **Leaderboard** (or **L**): big standings for the projector, with points, rounds played and how often each patrol was spot on. The level-end card shows the standings too.
- **New session** (in Teams) resets the scores but keeps the names, and remembers the last winners.
- Scores are saved in this browser on this laptop (local storage), so they survive a refresh or a restart, and nothing is sent anywhere. A different browser or laptop starts with its own scores.

Scoring: 2 points for the correct pin, 1 for the nearly-right pin, 1 less if you used more than one clue.

## How it works

- `js/terrain.js` generates hills, spurs, valleys, streams and woods from the seed, traces contours (10 m interval, every 50 m thicker and labelled with the top of the number facing uphill, as on OS maps) and works out what can be seen from a spot.
- `js/rounds.js` picks the correct viewpoint (with the level's landform in view, looking up at it in some rounds and down or across in others), a nearly-right pin close by facing a similar way, and two wrong pins whose skylines clearly differ.
- `js/explain.js` works out what each pin would see (slope, contour spacing, hills in view, valleys, woods) and turns it into the feedback and clue sentences.
- `js/levels.js` holds the tracks, levels and lesson text. Edit the wording there.
- `js/lesson-pics.js` draws the two pictures on each lesson card: a simple example of the landform as contours, and the same ground as a 3D block.
- `js/worksheet.js` builds the printable worksheet pages (shown only when printing).
- `js/teams.js` keeps the patrols, turns and scores in local storage.
- `js/map.js` draws the map. The style imitates OS Explorer maps; it uses no OS data or branding.
- `js/view3d.js` draws the 3D view with three.js (vendored in `vendor/`, MIT licence): a 10 m mesh smoothed from the height grid, sun shadows, darker hollows and lighter ridges, field and moorland colours, conifer and broadleaf trees matching the map symbols, and a hazy ring of distant hills beyond the map.

## Running

Any static web server will do, for example:

```
python3 -m http.server 8000
```

then open http://localhost:8000. (Opening `index.html` directly from disk won't work, because browsers block JavaScript modules from `file://`.)

### Docker (home server dev copy)

```
docker compose up -d --build
```

serves it on port 8208.
