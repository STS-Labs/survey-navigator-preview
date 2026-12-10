// How much of a day's route has been driven, every phone's drives together (1.23): the percentage on the day tiles and
// on the day's card; and where a drive stopped, for "continue". From the lines of the drives in the database
// (js/notes.js), in the same 10 m pieces of the route the navigator ticks off while driving.
// No DOM in this file, so the same code runs on the phone and in the Node tests.
import { Navigator, PIECE } from './core.js';
import { MIN_GAP } from './sweep.js';

// day: { route, net, proj }. The rest are lines of [lon, lat] in the direction of driving: own, driven on this route;
// passed, what those drives left out; others, driven on every other route.
// Two drives over the same streets count once, and a street driven only the other way doesn't. What another route's drive
// took counts where this route's own drives had left it out, as on the missed list (a gap sweep, mostly), and nowhere
// else: the days share streets, and a day nobody has started is at 0.
// -> { metres, ranges: [[a, b], ...] along the route }
export function doneOf({ route, net, proj }, own, passed = [], others = []) {
  const n = new Navigator(route, net, proj);
  const tick = (lines) => { n.cov = new Uint8Array(n.pieces); for (const l of lines) n.markLine(l); return n.cov; };
  const done = tick(own), left = passed.length && others.length ? tick(passed) : null;
  if (left && left.some((v, k) => v && !done[k])) tick(others).forEach((v, k) => { if (v && left[k]) done[k] = 1; });
  // A hole too short to be a street is the GPS: nobody will be sent to drive it, so it doesn't keep a day from 100%
  for (let k = 0, from = 0; k <= n.pieces; k++) {
    if (k < n.pieces && !done[k]) continue;
    if ((k - from) * PIECE < MIN_GAP && k - from < n.pieces) done.fill(1, from, k);
    from = k + 1;
  }
  n.cov = done;
  return { metres: n.coverage().driven, ranges: n.drivenRanges() };
}

// Where a drive that began at the beginning stopped, in metres along the route, worked out from what it drove and what it
// left out: for drives of versions before 1.23, whose phones didn't say. Every piece of the route behind the car is one
// or the other, so it has come as far as the first place that is neither; a street driven further on is one that the
// route comes by twice. (So where the next street had been driven before, this is the end of that)
export function stopOf({ route, net, proj }, driven, missed) {
  const n = new Navigator(route, net, proj);
  for (const l of driven) n.markLine(l);
  const done = n.cov.slice();
  for (const l of missed) n.markLine(l);
  let end = 0;
  for (let k = 0, open = 0; k < n.pieces && open * PIECE < MIN_GAP; k++) {
    if (done[k]) end = k + 1;
    open = n.cov[k] ? 0 : open + 1;
  }
  return Math.min(end * PIECE, route.total);
}

// In whole percent; 100 only once there is nothing left to drive
export const donePct = (metres, total) => (metres >= total - 0.5 ? 100 : Math.min(99, Math.round(metres / total * 100)));
