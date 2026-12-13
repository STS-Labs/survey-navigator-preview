// How far a day has got and where "continue" goes on (js/done.js; 1.23, the percentage from 1.26): simulated drives of a
// day, packed the way they go to the database and back.
//   node tests/done_check.mjs [day.gpx] [net.json]      (default: Batumi day 1; every Batumi day is checked at the end)
import { readFileSync } from 'node:fs';
import { prepare, Navigator, slice, pointAt, packLine, unpackLine, PIECE } from '../js/core.js';
import { SimCar, seeded } from '../js/sim.js';
import { stopOf, reachOf, reachPct, END } from '../js/done.js';
import { PICKER_DAYS } from '../js/days.js';

const [gpxPath = 'data/routes/batumi_day_01.gpx', netPath = 'data/batumi-net.json'] = process.argv.slice(2);
const netDoc = JSON.parse(readFileSync(netPath, 'utf8'));
const day = prepare(readFileSync(gpxPath, 'utf8'), netDoc), { route, net, proj } = day, total = route.total;
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };
const km = (m) => (m / 1000).toFixed(2);

// What the database has of a drive: lines of the route, packed and unpacked
const lines = (ranges, d = day) => ranges.map(([a, b]) => packLine(slice(d.route, d.proj, a, b))).filter(Boolean).map((l) => unpackLine(JSON.parse(JSON.stringify(l))));
const metres = (cov) => cov.reduce((t, v, k) => t + (v ? Math.min(total, (k + 1) * PIECE) - k * PIECE : 0), 0);
// What the phone ticked off, with the holes of one or two pieces that the GPS left: no street is that short
function filled(cov) {
  const out = cov.slice();
  for (let k = 1; k < cov.length - 1; k++) if (!cov[k] && cov[k - 1] && (cov[k + 1] || cov[k + 2])) { out[k] = 1; if (!cov[k + 1]) out[k + 1] = 1; }
  return out;
}
const either = (a, b) => a.map((v, k) => (v || b[k] ? 1 : 0));
// How far the day has got, in percent: this phone's own place, and where the other drives stopped
const pct = (own, stops) => reachPct(reachOf(total, own, stops), total);

/* ---------------------------------------------------------------- how far a day has got (1.26) */

check(pct(0, []) === 0, 'a day nobody has driven: 0%');

// One car to km 20, with the app in the background twice on the way: as far as it came, the place "continue" goes on from,
// however much of it is on the missed list
const a = ride(day, 20000, { dark: [[4000, 4700], [9000, 10300]] }), ca = a.coverage();
check(ca.missedMeters > 1500 && Math.abs(a.drove - 20000) < 30 && pct(0, [a.drove]) === Math.round(a.drove / total * 100),
  `one car to km ${km(a.drove)}, ${Math.round(ca.missedMeters)} m of it on the missed list: ${pct(0, [a.drove])}% (the drive took ${km(ca.driven)} km of the route)`);
// A second car goes on from there to km 40: the one that came furthest, whichever stopped last
const b = new Navigator(route, net, proj); b.takeOver(a.drove); ride(day, 40000, { n: b, seed: 9 });
check(pct(0, [a.drove, b.drove]) === Math.round(b.drove / total * 100) && pct(0, [b.drove, a.drove]) === pct(0, [b.drove]), `a second car goes on from there to km ${km(b.drove)}: ${pct(0, [a.drove, b.drove])}%`);
// This phone's own place counts at once; a phone that is behind holds nobody back
check(pct(45000, [b.drove]) === Math.round(45000 / total * 100) && pct(12000, [b.drove]) === pct(0, [b.drove]), 'this phone further on: its own place; behind: the car that came furthest');
// The end, and the rounding
const all = ride(day, Infinity, { seed: 3 });
check(all.mode === 'done' && pct(0, [all.drove]) === 100 && pct(all.along, []) === 100, `driven to the end: ${pct(0, [all.drove])}% on every phone (it stopped ${(total - all.drove).toFixed(1)} m before the end), on its own too`);
check(pct(0, [total - END - 1]) === 99 && pct(0, [total - END + 1]) === 100 && reachOf(total, 0, [total - 5]) === total, `${END + 1} m before the end 99%, ${END - 1} m before it 100%`);
check(reachPct(total * 0.2523, total) === 25 && reachPct(total * 0.996, total) === 99 && reachPct(40, total) === 0, 'rounded to the nearest percent, and 99% until the end');

/* ---------------------------------------------------------------- where a drive stopped */

// A phone on a day's route from `from`, or going on with what it has (n), to `to`: at 10 m/s with noisy GPS. dark: the app
// in the background there, [[at, to], ...] in metres: the car (and its camera) drives on, the app sees nothing of it.
function ride(d, to, { n = null, from = 0, dark = [], seed = 5 } = {}) {
  if (!n) { n = new Navigator(d.route, d.net, d.proj); n.start(from); } else n.start(n.along);
  const car = new SimCar(n, { speed: 10, noise: 3, seed, startAlong: n.along });
  for (let s = 0; s < 20000 && car.along < to && n.mode !== 'done'; s++) {
    const f = { ...car.step(1), t: 1.7e12 + s * 1000 };
    if (!dark.some(([a, b]) => car.along >= a && car.along < b)) n.update(f);
  }
  return n;
}
const closed = (n, d = day) => { const m = new Navigator(d.route, d.net, d.proj); m.restore(JSON.parse(JSON.stringify(n.serialize()))); return m; };       // the app closed and opened again
// What the phone says itself (1.23): where the car was last driving the route. Nothing but driving moves that
const d1 = ride(day, 17000), was1 = d1.drove;
check(Math.abs(was1 - d1.along) < 15 && Math.abs(closed(d1).drove - was1) <= 1, `a drive that stopped at km ${km(d1.along)} says so, also once the app has been closed and opened again`);
for (let i = 0; i < 30; i++) d1.jump(1);
check(d1.along > 19000 && d1.drove === was1 && closed(d1).drove === Math.round(was1), `"skip this turn" tapped 30 times at a desk: its own place is km ${km(d1.along)} now, but the others still go on at km ${km(d1.drove)}`);
const d2 = ride(day, 17000), spot = pointAt(route, 41000);
d2.update({ x: spot[0], y: spot[1], t: 1.8e12, acc: 6, speed: 0, heading: null }); d2.continueHere();
const here = d2.along;
check(Math.abs(d2.drove - was1) < 1 && here > 17100, `"continue from where I am", standing somewhere else (km ${km(here)}): not yet either`);
ride(day, here + 600, { n: d2, seed: 4 });
check(d2.drove > here + 500, `   but once it has driven on from there: km ${km(d2.drove)}`);

// A phone updated in the middle of a day: what 1.22 saved doesn't say. Nothing is claimed until it has driven on
const of122 = JSON.parse(JSON.stringify(ride(day, 17000).serialize())); for (const k of ['drove', 'given', 'again']) delete of122[k];
const u1 = new Navigator(route, net, proj); u1.restore(of122);
const u2 = closed(closed(u1));
check(u1.drove === null && u2.drove === null && Math.abs(u2.along - 17000) < 15, `progress saved by 1.22: not known where the car last drove, however often the app is closed and opened (${u1.drove}, ${u2.drove}), while this phone goes on at km ${km(u2.along)}`);
ride(day, 17600, { n: u2, seed: 6 });
check(Math.abs(u2.drove - u2.along) < 15, `   after 600 m more: km ${km(u2.drove)}`);

// Worked out from the lines alone, as for the drives of versions before 1.23; where the next street had been driven
// before, it is the end of that
const worked = (n, d = day) => stopOf(d, lines(n.drivenRanges(), d), lines(n.coverage().missed, d));
const ahead = (n) => { let k = Math.floor(Math.max(n.along, n.maxProgress) / PIECE), e = k; for (; k < n.pieces && k - e < 3; k++) if (n.cov[k]) e = k + 1; return e * PIECE; };

const p1 = ride(day, 17000);
check(stopOf(day, [], []) === 0, 'nothing driven: the beginning');
check(Math.abs(worked(p1) - ahead(p1)) <= PIECE && Math.abs(worked(p1) - p1.along) < 120, `a drive that stopped at km ${km(p1.along)}: km ${km(worked(p1))}`);
const p2 = ride(day, 17000, { dark: [[4000, 4400], [9000, 9900], [15300, 16800]] }), left2 = p2.coverage().missedMeters;
check(left2 > 2000 && Math.abs(worked(p2) - worked(p1)) <= 2 * PIECE, `the app in the background on the way, the last time just before the end (${Math.round(left2)} m on the missed list): still km ${km(worked(p2))}, not back to one of those`);
check(worked(all) >= total - PIECE, 'driven to the end: the end');

/* ---------------------------------------------------------------- another phone goes on from there */

const q = new Navigator(route, net, proj), from = p2.along;
q.takeOver(from); ride(day, 31000, { n: q, seed: 8, dark: [[22000, 22700]] });
const cq = q.coverage();
check(q.along > 30950 && cq.missed.every(([a]) => a >= from - PIECE) && cq.missedMeters > 500 && cq.missedMeters < 900, `a second phone takes over there and drives to km ${km(q.along)}: on its missed list only what it left out itself (${Math.round(cq.missedMeters)} m)`);
const behind = metres(either(filled(p2.cov), filled(q.cov)).map((v, k) => (v && k * PIECE < 31000 ? 1 : 0))), open2 = [...p2.coverage().missed, ...cq.missed].reduce((t, [a, b]) => t + b - a, 0);
check(behind + open2 > 31000 - 60, `   nothing falls between the two: ${km(behind)} km driven and ${km(open2)} km on the two missed lists, of 31`);
// Then the first one again, closed and opened in between
const back1 = closed(p2); back1.takeOver(q.along);
const p3 = closed(back1); ride(day, 40000, { n: p3, seed: 11 });
const c2 = p2.coverage(), c3 = p3.coverage();
check(p3.along > 39950 && c3.driven > c2.driven + 8000 && Math.abs(c3.missedMeters - c2.missedMeters) < 150 && !c3.missed.some(([a, b]) => b > from + 200 && a < q.along - 200),
  `the first phone goes on from there to km ${km(p3.along)}: its own drive and missed list are as they were (${Math.round(c2.missedMeters)} and ${Math.round(c3.missedMeters)} m), with nothing of the second phone's part`);
check(metres(either(filled(p3.cov), filled(q.cov))) > metres(either(filled(p2.cov), filled(q.cov))) + 7000 && closed(p3).coverage().missedMeters === c3.missedMeters, '   and stay so when the app is closed');
// It comes from somewhere else: what it knew of its car is of the place it stopped at itself
const st = { ...JSON.parse(JSON.stringify(p2.serialize())), open: true, at: 1.7e12 }, w = new Navigator(route, net, proj); w.restore(st); w.takeOver(31000); w.start(w.along);
const [x9, y9] = [route.X[0] + 900, route.Y[0] + 900]; let ev = [];
for (let i = 0; i < 6; i++) { w.update({ x: x9 + i * 8, y: y9, t: 1.7e12 + 300000 + i * 1000, acc: 6, speed: 8, heading: 90 }); ev.push(...w.events.map((e) => e.type)); }
check(w.mode === 'back' && w.back.why === 'resume' && Math.abs(w.back.target.along - 31000) < 200 && ev.includes('resume'), `closed in the middle of a drive, and the other phone's stop taken 5 minutes later: led to km 31, not looked for further on (${ev.join(', ')})`);

// Every Batumi day: driven to the end 100%, to half way 50%, also from its lines alone (as for drives before 1.23); and
// wherever a drive with the app in the background now and then has stopped, that is found again from its lines
for (const { name, file, number } of PICKER_DAYS) {
  const d = prepare(readFileSync(file, 'utf8'), netDoc), T = d.route.total, half = Math.round(T / 2 / PIECE) * PIECE;
  if (d.route.lap) { console.log(`   ${name}: a loop, left out`); continue; }
  const whole = stopOf(d, lines([[0, T]], d), []), first = stopOf(d, lines([[0, half]], d), []);
  const rnd = seeded(number), off = [];
  for (let i = 0; i < 4; i++) {
    const to = 3000 + rnd() * (T - 4000), dark = Array.from({ length: 6 }, () => { const a = 500 + rnd() * (to - 1000); return [a, a + 100 + rnd() * 1500]; });
    const m = ride(d, to, { seed: i + 2, dark });
    off.push(Math.abs(worked(m, d) - ahead(m)));
  }
  check(Math.max(...off) <= PIECE, `${name}: four drives stopped somewhere, with holes: found again within ${Math.max(...off)} m`);
  // (from the lines alone a drive that stopped where the next street had been driven before is at the end of that one)
  check(reachPct(reachOf(T, 0, [whole]), T) === 100 && first >= half - PIECE && Math.abs(reachPct(reachOf(T, 0, [first]), T) - 50) <= 1,
    `${name}: all of it ${reachPct(reachOf(T, 0, [whole]), T)}%, to half way ${reachPct(reachOf(T, 0, [first]), T)}% (km ${km(first)} of ${km(T)})`);
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
