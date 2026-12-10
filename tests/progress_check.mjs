// Is the bar at the bottom right? (1.21) A car with a phone's real GPS (an error that drifts, stops, slow turns) drives
// the Batumi days with the app's own navigator, and everything that used to put the bar wrong happens to it: the app
// closed or in the background while the car drives on, streets left out, a lap driven on, a way of its own.
//   node tests/progress_check.mjs [tries of each, 20]
import { readFileSync, readdirSync } from 'node:fs';
import { prepare, Navigator, findLap, findWayBack, pointAt, bearing, indexAt } from '../js/core.js';
import { seeded } from '../js/sim.js';

const TRIES = +process.argv[2] || 20;
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; return ok; };
const read = (f) => readFileSync(new URL('../data/' + f, import.meta.url), 'utf8');
const nets = { batumi: JSON.parse(read('batumi-net.json')), tbilisi: JSON.parse(read('tbilisi-net.json')) };
const load = (file) => prepare(read(`routes/${file}.gpx`), nets[file.startsWith('batumi') ? 'batumi' : 'tbilisi']);

// A car on a line { X, Y, along, total, maneuvers }: slower into turns, a stop now and then, sigma metres of GPS error
class Car {
  constructor(line, { seed = 1, sigma = 5, at = 0, t = 1.7e12 } = {}) {
    Object.assign(this, { line, rng: seeded(seed), sigma, along: at, t, v: 0, halt: 0, ex: 0, ey: 0 });
    this.nextStop = at + 200 + this.rng() * 600;
  }
  gauss() { let u = 0; while (!u) u = this.rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rng()); }
  move() {
    const R = this.line; this.t += 1000;
    if (this.halt > 0) { this.halt--; this.v = 0; } else {
      const m = R.maneuvers.find((x) => x.along > this.along + 1), want = m && m.along - this.along < 45 ? 4.5 : 9;
      this.v += Math.max(-3, Math.min(2, want - this.v));
      if (this.along >= this.nextStop) { this.halt = 5 + this.rng() * 45; this.nextStop = this.along + 300 + this.rng() * 900; }
      this.along = Math.min(R.total, this.along + this.v);
    }
    const a = Math.exp(-1 / 20), s = this.sigma * Math.sqrt(1 - a * a);
    this.ex = this.ex * a + this.gauss() * s; this.ey = this.ey * a + this.gauss() * s;
  }
  fix() {
    const R = this.line, [x, y] = pointAt(R, this.along), a = pointAt(R, Math.max(0, this.along - 2)), b = pointAt(R, Math.min(R.total, this.along + 4));
    return { x: x + this.ex + this.gauss() * 0.7, y: y + this.ey + this.gauss() * 0.7, t: this.t, acc: Math.max(4, this.sigma * 1.4),
      speed: Math.max(0, this.v + this.gauss() * 0.3), heading: this.v > 0.8 ? (bearing(a[0], a[1], b[0], b[1]) + this.gauss() * 4 + 360) % 360 : null };
  }
}
// the app closed and opened again, as app.js saves and reads it; open: closed in the middle of a drive
const reopen = (p, nav, open = true) => {
  const n = new Navigator(p.route, p.net, p.proj);
  n.restore({ ...JSON.parse(JSON.stringify(nav.serialize())), at: Date.now(), open });
  n.start(n.along);
  return n;
};
// over the streets, as a driver would, from one place of the route to another; then: where on the route it ends
function ownWay(p, from, to) {
  const R = p.route;
  let j = indexAt(R, to); while (j < R.X.length - 1 && !(R.node[j] >= 0 && R.half[j] >= 0)) j++;
  const w = findWayBack(p.net, p.proj, pointAt(R, from), R.segB[indexAt(R, from)], R.half[j], 25000);
  return w && { line: { X: w.X, Y: w.Y, along: w.along, total: w.total, maneuvers: [] }, then: R.along[j] + w.total - w.along[w.X.length - 2] };
}

/* ---------------------------------------------------------------- which days are laps of one loop */
const loops = readdirSync(new URL('../data/routes/', import.meta.url)).filter((f) => f.endsWith('.gpx')).map((f) => [f, findLap(load(f.slice(0, -4)).route)]).filter(([, l]) => l);
check(loops.map(([f, l]) => `${f} ${l.laps}x${Math.round(l.len)}`).sort().join(', ') === 'batumi_turnover_6_5km.gpx 6x6527, batumi_turnover_test.gpx 8x2561',
  `only the Turnover days are one loop driven several times (${loops.map(([f, l]) => `${f}: ${l.laps} laps of ${(l.len / 1000).toFixed(2)} km`).join(', ')})`);

const DAYS = ['batumi_day_01', 'batumi_turnover_6_5km', 'batumi_turnover_test'], P = Object.fromEntries(DAYS.map((d) => [d, load(d)]));

/* ---------------------------------------------------------------- an ordinary drive */
for (const d of DAYS) {
  const p = P[d], R = p.route, lap = R.lap, nav = new Navigator(R, p.net, p.proj), car = new Car(R, { seed: 7 }), off = [], laps = [], guess = [];
  nav.start(0);
  let wrongLap = 0;
  while (car.along < R.total - 1 && nav.mode !== 'done') {
    const before = car.along;
    car.move(); nav.update(car.fix()); off.push(Math.abs(nav.along - car.along));
    if (lap) {
      const k = Math.floor(car.along / lap.len), inIt = car.along - k * lap.len;
      if (inIt > 60 && inIt < lap.len - 60 && nav.lapNow() !== k + 1) wrongLap++;
      if (Math.floor(before / lap.len) < k) laps.push(nav.coverage().driven / lap.len);
    }
    if (Math.floor(before / R.total * 10) < Math.floor(car.along / R.total * 10)) guess.push([car.t, (R.total - nav.along) / nav.pace()]);
  }
  off.sort((a, b) => a - b);
  check(nav.mode === 'done' && off[off.length - 1] < 60, `${d}: the bar is where the car is all the way (off by ${off[off.length >> 1].toFixed(0)} m, ${off[off.length - 1].toFixed(0)} m at most)`);
  const err = guess.slice(0, 8).map(([t, s]) => s / ((car.t - t) / 1000) - 1);
  check(Math.max(...err.map(Math.abs)) < 0.25, `   the time left is right from the first tenth on (${err.map((e) => `${e > 0 ? '+' : ''}${(e * 100).toFixed(0)}%`).join(' ')})`);
  // (with 5 m of GPS error a few metres in a hundred are not confirmed, on any route)
  if (lap) check(!wrongLap && laps.every((n, i) => n < i + 1.02 && n > (i + 1) * 0.85), `   the lap is right, and each one counts for itself (${laps.map((n) => n.toFixed(2)).join(', ')} laps driven)`);
}

/* ---------------------------------------------------------------- what used to put it wrong */
// [what, what happens, metres on the plan until the bar has to be right, how many of 100 tries may take longer]
const away = (secs, how) => (p, car, nav) => { for (let i = 0; i < secs; i++) car.move(); return how === 'closed' ? reopen(p, nav) : nav; };
const CASES = [
  ['in the background for 1 minute', away(60), 1500, 3], ['in the background for 10 minutes', away(600), 1500, 3], ['in the background for 20 minutes', away(1200), 3000, 5],
  ['closed and opened again after 1 minute', away(60, 'closed'), 1500, 3], ['closed and opened again after 5 minutes', away(300, 'closed'), 1500, 3],
  ['closed and opened again after 10 minutes', away(600, 'closed'), 1500, 3],
  ['400 m left out', 400, 2000, 3], ['1 km left out', 1000, 2000, 5], ['2.5 km left out', 2500, 2500, 5], ['4 km left out', 4000, 3000, 5],
];
for (const d of DAYS) for (const [what, how, within, may] of CASES) {
  const p = P[d], R = p.route;
  if (R.lap && typeof how === 'number' && how > R.lap.len / 2) continue;          // that is as good as a lap: the driver has to say
  const took = [], longLoop = R.lap && what.includes('20 minutes');
  let late = 0, untold = 0;
  for (let s = 1; s <= TRIES; s++) {
    const rng = seeded(s * 17 + 3), at = 600 + rng() * R.total * 0.55;
    let nav = new Navigator(R, p.net, p.proj), car = new Car(R, { seed: s * 17 + 3, at });
    nav.start(at);
    for (let i = 0; i < 60; i++) { car.move(); nav.update(car.fix()); }
    if (typeof how === 'function') nav = how(p, car, nav);
    else {
      const w = ownWay(p, car.along, car.along + how);
      if (!w) continue;
      const c = new Car(w.line, { seed: s, t: car.t });
      c.nextStop = Infinity;
      while (c.along < w.line.total - 0.5) { c.move(); nav.update(c.fix()); }
      car.along = w.then; car.t = c.t; car.nextStop = car.along + 400;
    }
    const from = car.along;
    let good = 0, told = false;
    while (car.along < R.total - 30 && good < 10 && car.along - from < 8000) {
      car.move();
      const snap = nav.update(car.fix());
      good = snap.mode === 'route' && Math.abs(nav.along - car.along) < 60 ? good + 1 : 0;
      if (snap.events.some((e) => e.type === 'lap')) told = true;
    }
    took.push(good >= 10 ? car.along - from : Infinity);
    if (!(took[took.length - 1] <= within)) { late++; if (!told) untold++; }
  }
  took.sort((a, b) => a - b);
  // After 20 minutes on a loop the lap is worked out from the time, and can be one off: then the driver is asked to look
  const ok = longLoop ? late <= took.length * 0.25 && !untold : late <= Math.ceil(took.length * may / 100);
  check(took.length > TRIES / 2 && ok, `${d}, ${what}: right again after ${Math.round(took[took.length >> 1])} m, ${late} of ${took.length} later than ${within} m${longLoop && late ? ' (the driver was told which lap the app took it for)' : ''}`);
}

/* ---------------------------------------------------------------- what must not move it */
for (const d of ['batumi_turnover_6_5km', 'batumi_turnover_test']) {
  const p = P[d], R = p.route, L = R.lap.len;
  let paused = 0, stopped = 0, parked = 0;
  for (let s = 1; s <= TRIES; s++) {
    const rng = seeded(s * 31), at = L * 0.2 + rng() * L * 2, run = (nav, car, n) => { for (let i = 0; i < n; i++) { car.move(); nav.update(car.fix()); } };
    const fresh = () => { const nav = new Navigator(R, p.net, p.proj), car = new Car(R, { seed: s, at }); nav.start(at); run(nav, car, 90); return [nav, car]; };
    const right = (nav, car) => { car.t += 25 * 60000; car.halt = 0; run(nav, car, 90); return Math.abs(nav.along - car.along) < 60; };
    { const [nav, car] = fresh(); nav.start(nav.along); if (right(nav, car)) paused++; }                             // pause, 25 minutes, continue
    { const [nav, car] = fresh(); if (right(reopen(p, nav, false), car)) stopped++; }                                // the navigation stopped, started again
    { const [nav, car] = fresh(); car.halt = 30; run(nav, car, 25); if (right(reopen(p, nav), car)) parked++; }        // parked, the app closed, opened again there
  }
  check(paused === TRIES && stopped === TRIES && parked === TRIES, `${d}: a break of 25 minutes is no lap (paused ${paused}, stopped ${stopped}, parked and closed ${parked} of ${TRIES})`);
}
// a way of its own, for lunch or fuel, to a street 1 to 4 km away and back another way, over streets the plan has for
// later; then on from where it left
for (const d of DAYS) {
  const p = P[d], R = p.route, net = p.net;
  let n = 0, right = 0, far = 0;
  for (let s = 1; n < TRIES * 2 && s < TRIES * 6; s++) {
    const rng = seeded(s * 101 + 7), at = 800 + rng() * R.total * 0.7, car = new Car(R, { seed: s, at }), nav = new Navigator(R, p.net, p.proj);
    nav.start(at);
    for (let i = 0; i < 60; i++) { car.move(); nav.update(car.fix()); }
    const i0 = indexAt(R, car.along), home = pointAt(R, car.along);
    let j = i0 + 1; while (j < R.X.length - 1 && !(R.node[j] >= 0 && R.half[j] >= 0)) j++;
    const street = ([x, y], lo, hi) => { for (let k = 0; k < 4000; k++) { const h = Math.floor(rng() * net.sLen.length) * 2, a = net.tail(h), q = Math.hypot(net.X[a] - x, net.Y[a] - y); if (q > lo && q < hi && net.allowed(h) && !net.isService(h)) return h; } return -1; };
    const go = (from, hdg, h) => (h >= 0 ? findWayBack(net, p.proj, from, hdg, h, 25000) : null), end = (w) => [w.X[w.X.length - 1], w.Y[w.Y.length - 1]];
    const w1 = go(home, R.segB[i0], street(home, 1000, 4000)), w2 = w1 && go(end(w1), null, street(home, 0, 2500)), w3 = w2 && go(end(w2), null, R.half[j]);
    if (!w3) continue;
    n++;
    const left = nav.along;
    let t = car.t, most = 0;
    for (const w of [w1, w2, w3]) {
      const c = new Car({ X: w.X, Y: w.Y, along: w.along, total: w.total, maneuvers: [] }, { seed: s * 3, t });
      while (c.along < w.total - 1) { c.move(); nav.update(c.fix()); if (nav.mode === 'route') most = Math.max(most, nav.along - left); }
      t = c.t;
    }
    if (most > 3500) far++;
    car.along = R.along[j] + w3.total - w3.along[w3.X.length - 2]; car.t = t; car.nextStop = car.along + 500;
    for (let i = 0; i < 300; i++) { car.move(); nav.update(car.fix()); }
    if (Math.abs(nav.along - car.along) < 60) right++;
  }
  check(n >= TRIES && right >= n * 0.9 && far <= n * 0.1, `${d}: away for lunch and back: right again in ${right} of ${n}, and on the way far ahead by mistake in ${far}`);
}

/* ---------------------------------------------------------------- the driver puts the lap right; an older version's progress */
{
  const p = P.batumi_turnover_6_5km, R = p.route, L = R.lap.len, nav = new Navigator(R, p.net, p.proj), car = new Car(R, { seed: 3, at: 1000 });
  nav.start(1000);
  const on = (n) => { for (let i = 0; i < n; i++) { car.move(); nav.update(car.fix()); } };
  on(60);
  check(nav.lapNow() === 1 && !nav.canShiftLap(-1) && nav.shiftLap(1) && nav.shiftLap(1) && nav.lapNow() === 3, 'the lap can be set from 1 to 3, not below 1');
  car.along += 2 * L; on(60);
  const again = reopen(p, nav); car.move(); again.update(car.fix()); car.move(); again.update(car.fix());
  check(nav.mode === 'route' && Math.abs(nav.along - car.along) < 60 && again.lapNow() === 3, 'the drive goes on in that lap, after closing the app too');
  while (nav.canShiftLap(1)) nav.shiftLap(1);
  check(nav.lapNow() === 6 && nav.shiftLap(-1) && nav.lapNow() === 5, 'and up to the last one, and back');
  nav.shiftLap(-1); nav.shiftLap(-1); car.along = 2 * L + 2000; on(60); nav.start(car.along + 300); car.move(); nav.lastFix = null; nav.update(car.fix()); nav.continueHere();
  check(nav.lapNow() === 3 && Math.abs(nav.along - car.along) < 60, '"continue from where I am" stays in the same lap, also when that is a little behind');
  check(!new Navigator(P.batumi_day_01.route, P.batumi_day_01.net, P.batumi_day_01.proj).canShiftLap(1), 'a day that is no loop has no laps');
}
{
  const p = P.batumi_day_01, R = p.route, nav = new Navigator(R, p.net, p.proj), car = new Car(R, { seed: 4, at: 5000 });
  nav.start(5000);
  for (let i = 0; i < 120; i++) { car.move(); nav.update(car.fix()); }
  const { along, maxProgress, startAlong, skips, cov } = nav.serialize(), old = new Navigator(R, p.net, p.proj);
  old.restore({ along, maxProgress, startAlong, skips, cov, at: car.t, run: 'x' }); old.start(old.along);          // as 1.20 saved it
  for (let i = 0; i < 30; i++) { car.move(); old.update(car.fix()); }
  check(Math.abs(old.along - car.along) < 60 && old.coverage().driven >= nav.coverage().driven, 'the progress an older version saved goes on from where it was');
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
