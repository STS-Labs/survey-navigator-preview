// How far each day has got, every phone's drives together: the percentage on the day tiles and on the day's card, and
// where "continue" goes on (1.23). Since 1.26 the percentage is that same place: where the car that has come furthest
// stopped, not how much of the route the drives took (until 1.25 a street a car passed by held the day back).
// Where a drive stopped comes from its phone (js/notes.js), or for drives of versions before 1.23 from its lines, in the
// same 10 m pieces of the route the navigator ticks off while driving.
// No DOM in this file, so the same code runs on the phone and in the Node tests.
import { Navigator, PIECE } from './core.js';
import { MIN_GAP } from './sweep.js';

export const END = 30;           // m: a car this close to the route's end has come to it (an arrival stops within 15 m)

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

// How far a day has got, in metres along its route (1.26): the furthest place a car stopped on it, on whichever phone.
// own: this phone's own place (0: none), which counts at once; stops: where the day's other drives stopped. A street a car
// passed by doesn't hold it back: it stays on the missed list and red on the map, for a gap sweep.
export function reachOf(total, own, stops) {
  const at = Math.max(own || 0, ...stops);
  return at > total - END ? total : at;
}

// In whole percent: 100 once a car has come to the end, until then 99 at most
export const reachPct = (at, total) => (at > total - END ? 100 : Math.min(99, Math.round(at / total * 100)));
