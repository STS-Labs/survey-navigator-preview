// How far a route is, every phone's drives together, and where "continue" goes on (1.23, js/done.js): simulated drives of
// a day, packed the way they go to the database and back, against what the navigators themselves ticked off.
//   node tests/done_check.mjs [day.gpx] [net.json]      (default: Batumi day 1; every Batumi day is checked at the end)
import { readFileSync } from 'node:fs';
import { prepare, Navigator, slice, pointAt, packLine, unpackLine, PIECE } from '../js/core.js';
import { SimCar, seeded } from '../js/sim.js';
import { doneOf, donePct, stopOf } from '../js/done.js';
import { PICKER_DAYS } from '../js/days.js';

const [gpxPath = 'data/routes/batumi_day_01.gpx', netPath = 'data/batumi-net.json'] = process.argv.slice(2);
const netDoc = JSON.parse(readFileSync(netPath, 'utf8'));
const day = prepare(readFileSync(gpxPath, 'utf8'), netDoc), { route, net, proj } = day, total = route.total;
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };
const km = (m) => (m / 1000).toFixed(2);

// What the database has of a drive: lines of the route, packed and unpacked
const lines = (ranges, d = day) => ranges.map(([a, b]) => packLine(slice(d.route, d.proj, a, b))).filter(Boolean).map((l) => unpackLine(JSON.parse(JSON.stringify(l))));
// A drive from one place of the route to another, at 10 m/s with noisy GPS
function drive(from, to, seed = 5) {
  const n = new Navigator(route, net, proj);
  n.start(from);
  const car = new SimCar(n, { speed: 10, noise: 3, seed, startAlong: from });
  for (let s = 0; s < 60000 && n.mode !== 'done'; s++) {
    n.update(car.step(1));
    if (n.mode === 'route' && n.along >= to) break;
  }
  return sent(n);
}
const sent = (n) => ({ n, cov: filled(n.cov), own: lines(n.drivenRanges()), passed: lines(n.coverage().missed) });
// What the phone ticked off, with the holes of one or two pieces that the GPS left: no street is that short
function filled(cov) {
  const out = cov.slice();
  for (let k = 1; k < cov.length - 1; k++) if (!cov[k] && cov[k - 1] && (cov[k + 1] || cov[k + 2])) { out[k] = 1; if (!cov[k + 1]) out[k + 1] = 1; }
  return out;
}
const metres = (cov) => cov.reduce((t, v, k) => t + (v ? Math.min(total, (k + 1) * PIECE) - k * PIECE : 0), 0);
const either = (a, b) => a.map((v, k) => (v || b[k] ? 1 : 0));
const near = (got, want, by = 0.004) => Math.abs(got - want) <= total * by;       // within 0.4 of a percent of the route

// Nobody yet
const none = doneOf(day, []);
check(none.metres === 0 && !none.ranges.length && donePct(none.metres, total) === 0, 'a day nobody has driven: 0%');

// One car, part of the way
const a = drive(0, 20000), doneA = doneOf(day, a.own, a.passed);
console.log(`   the car's own count ${km(metres(a.cov))} km, from the database ${km(doneA.metres)} km of ${km(total)}`);
check(near(doneA.metres, metres(a.cov)), `one car, the first 20 km: ${donePct(doneA.metres, total)}%, as the car itself counted`);
check(doneA.ranges.every(([p, q], i) => q > p && (!i || p > doneA.ranges[i - 1][1])), 'the driven stretches come in order, apart from each other');

// Two cars over some of the same streets, and the same drive a second time: once each
const b = drive(15000, 32000, 9), both = doneOf(day, [...a.own, ...b.own], [...a.passed, ...b.passed]);
const sum = metres(a.cov) + metres(b.cov), want = metres(either(a.cov, b.cov));
console.log(`   two cars: ${km(metres(a.cov))} + ${km(metres(b.cov))} km, together ${km(want)} km; from the database ${km(both.metres)} km`);
check(near(both.metres, want) && sum - both.metres > 2000, `a second car from km 15 to 32: what both drove counts once (${donePct(both.metres, total)}%, not ${donePct(sum, total)}%)`);
const again = drive(0, 12000, 21), restarted = doneOf(day, [...a.own, ...again.own], [...a.passed, ...again.passed]);
check(near(restarted.metres, doneA.metres, 0.002) && restarted.metres >= doneA.metres, 'the route started again from the beginning: nothing is lost, and nothing counts twice');

// The whole day, with the GPS as it is: 100%
const all = drive(0, Infinity, 3), whole = doneOf(day, all.own, all.passed);
check(all.n.mode === 'done' && donePct(whole.metres, total) === 100, `driven to the end: ${donePct(whole.metres, total)}%`);

// With streets left out it isn't, until a sweep or a car on another route has taken them, the same way
const s = new Navigator(route, net, proj);
s.cov = all.n.cov.slice(); s.start(0); s.maxProgress = total;
for (const [p, q] of [[30000, 31200], [52000, 52500]]) s.cov.fill(0, p / PIECE, q / PIECE);
const part = sent(s), open = new Navigator(route, net, proj);
for (const l of part.own) open.markLine(l);             // the route may drive some of it a second time
const left = total - metres(filled(open.cov)), donePart = doneOf(day, part.own, part.passed), theirs = lines(s.coverage().missed);
check(left > 500 && near(donePart.metres, total - left, 0.0005) && donePct(donePart.metres, total) < 100, `streets left out (${Math.round(left)} m): ${donePct(donePart.metres, total)}%, not 100`);
check(donePct(doneOf(day, part.own, part.passed, theirs).metres, total) === 100, 'and once another route\'s drive has taken them: 100%');
const back = doneOf(day, part.own, part.passed, theirs.map((l) => l.slice().reverse()));
check(donePct(back.metres, total) < 100, `not if it drove them the other way (${Math.round(total - back.metres)} m still to drive)`);

// Another route's drives count nowhere else
const other = lines([[40000, 60000]]);
check(doneOf(day, [], [], other).metres === 0, 'another route over the same streets doesn\'t start a day');
check(Math.abs(doneOf(day, a.own, a.passed, other).metres - doneA.metres) < 300, 'nor does it count ahead of where the day\'s own drive has got to');
// The longest street that the route drives once, and one way only
let one = null;
for (let i = 0, at = 0; i < route.X.length - 1; i++) {
  if (i && Math.abs(((route.segB[i] - route.segB[i - 1] + 540) % 360) - 180) > 5) at = i;
  const p = Math.ceil(route.along[at] / PIECE) * PIECE, q = Math.floor(route.along[i + 1] / PIECE) * PIECE;
  if (q - p < 100 || (one && q - p <= one.m)) continue;
  const there = lines([[p, q]]), way = (ls) => doneOf(day, ls).metres;
  if (way(there) === q - p && way(there.map((l) => l.slice().reverse())) === 0) one = { m: q - p, at: p };
}
check(one && one.m >= 200, `a street of ${one && one.m} m at km ${one && km(one.at)}: done when driven the route's way, not when driven the other way`);

// In whole percent
check(donePct(total - 30, total) === 99 && donePct(total * 0.9999, total) === 99 && donePct(total, total) === 100, '99% until nothing is left');
check(donePct(total * 0.2523, total) === 25 && donePct(40, total) === 0, 'rounded to the nearest percent');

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
check(worked(all.n) >= total - PIECE, 'driven to the end: the end');

/* ---------------------------------------------------------------- another phone goes on from there */

const q = new Navigator(route, net, proj), from = p2.along, cover = (...list) => doneOf(day, list.flatMap((n) => lines(n.drivenRanges())), list.flatMap((n) => lines(n.coverage().missed)));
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
check(cover(p3, q).metres > cover(p2, q).metres + 7000 && closed(p3).coverage().missedMeters === c3.missedMeters, '   and stay so when the app is closed');
// It comes from somewhere else: what it knew of its car is of the place it stopped at itself
const st = { ...JSON.parse(JSON.stringify(p2.serialize())), open: true, at: 1.7e12 }, w = new Navigator(route, net, proj); w.restore(st); w.takeOver(31000); w.start(w.along);
const [x9, y9] = [route.X[0] + 900, route.Y[0] + 900]; let ev = [];
for (let i = 0; i < 6; i++) { w.update({ x: x9 + i * 8, y: y9, t: 1.7e12 + 300000 + i * 1000, acc: 6, speed: 8, heading: 90 }); ev.push(...w.events.map((e) => e.type)); }
check(w.mode === 'back' && w.back.why === 'resume' && Math.abs(w.back.target.along - 31000) < 200 && ev.includes('resume'), `closed in the middle of a drive, and the other phone's stop taken 5 minutes later: led to km 31, not looked for further on (${ev.join(', ')})`);

// Every Batumi day: all of it is 100%, its first half about 50%; and wherever a drive with the app in the background now and
// then has stopped, that is found again from its lines
for (const { name, file, number } of PICKER_DAYS) {
  const d = prepare(readFileSync(file, 'utf8'), netDoc), T = d.route.total, half = Math.round(T / 2 / PIECE) * PIECE;
  if (d.route.lap) { console.log(`   ${name}: a loop, left out`); continue; }
  const full = doneOf(d, lines([[0, T]], d)), first = doneOf(d, lines([[0, half]], d)), n = new Navigator(d.route, d.net, d.proj);
  // a street the route drives again in its second half is done there too, as on the phone
  for (let q = 0; q < half; q += 5) { const l = slice(d.route, d.proj, q, q + 2); if (l.length > 1) n.markLine(l); }
  const ticked = n.coverage().driven;
  const rnd = seeded(number), off = [];
  for (let i = 0; i < 4; i++) {
    const to = 3000 + rnd() * (T - 4000), dark = Array.from({ length: 6 }, () => { const a = 500 + rnd() * (to - 1000); return [a, a + 100 + rnd() * 1500]; });
    const m = ride(d, to, { seed: i + 2, dark });
    off.push(Math.abs(worked(m, d) - ahead(m)));
  }
  check(Math.max(...off) <= PIECE, `${name}: four drives stopped somewhere, with holes: found again within ${Math.max(...off)} m`);
  check(donePct(full.metres, T) === 100 && first.metres >= half - 1 && Math.abs(first.metres - ticked) < T * 0.02, `${name}: all of it ${donePct(full.metres, T)}%, its first half ${donePct(first.metres, T)}%`);
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
