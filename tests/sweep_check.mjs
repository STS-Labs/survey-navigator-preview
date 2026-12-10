// The gap sweep (1.19): which missed stretches are still open, the streets they run along, the order to drive them
// in, and a simulated car that drives the plan (js/sweep.js, and the sweep's part of js/core.js).
//   node tests/sweep_check.mjs
import { readFileSync } from 'node:fs';
import { prepare, Navigator, slice, packLine, unpackLine, pointAt, projection } from '../js/core.js';
import { openGaps, followStreets, bestOrder, planSweep } from '../js/sweep.js';
import { SimCar, seeded } from '../js/sim.js';

let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };
const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

// 1. What is still open, on streets drawn by hand: metres east and north of a spot in Batumi
{
  const P = projection(41.64, 41.63);
  const L = (...pts) => pts.map(([x, y]) => { const [la, lo] = P.toLL(x, y); return [lo, la]; });
  const lens = (g) => g.map((x) => Math.round(x.m)).join(' ');
  const street = L([0, 0], [100, 0], [200, 5]), back = street.slice().reverse();
  let g = openGaps([], [street]);
  check(g.length === 1 && Math.abs(g[0].m - 200) < 2, `a missed street nobody drove is a gap (${lens(g)} m)`);
  check(!openGaps([L([-50, 0], [100, 1], [250, 6])], [street]).length, 'driven since, the same way: no gap any more');
  g = openGaps([back], [street]);
  check(g.length === 1 && g[0].m > 195, `driven only the other way: that filmed the other kerb, it stays a gap (${lens(g)} m)`);
  g = openGaps([L([-50, 0], [80, 0])], [street]);
  check(g.length === 1 && Math.abs(g[0].m - 120) < 8, `its first 80 m driven since: the rest stays (${lens(g)} m)`);
  g = openGaps([L([60, 0], [130, 1.5])], [street]);
  check(g.length === 2, `the middle driven since: a gap on either side (${lens(g)} m)`);
  g = openGaps([], [street, L([30, 2], [100, 1], [240, 7])]);
  check(Math.abs(sum(g, (x) => x.m) - 240) < 8, `missed by two drives: counted once (${lens(g)} m)`);
  g = openGaps([L([-50, 12], [100, 12], [250, 17])], [street]);
  check(g.length === 1 && g[0].m > 195, 'the other carriageway, 12 m away, does not count');
  g = openGaps([L([100, -80], [100, 80]), L([50, 90], [50, -90])], [street]);
  check(g.length === 1 && g[0].m > 195, 'streets crossing it do not split it');
  check(!openGaps([], [L([0, 0], [20, 0])]).length && !openGaps([street], []).length && !openGaps([], []).length, 'a hole of 20 m is the GPS, not a gap; nothing missed, no gaps');
  g = openGaps([], [L([0, 0], [10, 0])], 0);
  check(g.length === 1 && Math.round(g[0].m) === 10, 'with no smallest length every hole counts (the missed list)');
  g = openGaps([L([80, 0], [120, 1])], [L([500, 500], [520, 500]), street], 0);
  check(g.every((x) => x.of === (x.m < 25 ? 0 : 1)) && g.some((x) => Math.abs(x.from - 120) < 6 && Math.abs(x.to - 200) < 2),
    `each says which line it is a part of, and from where to where (${g.map((x) => `${x.of}: ${Math.round(x.from)}-${Math.round(x.to)}`).join(', ')})`);
}

// 2. The order: the exact one against every order there is; the improved one against the exact
{
  const rnd = seeded(8);
  const make = (n) => { const X = Array.from({ length: n }, () => [rnd() * 3000, rnd() * 3000]); const D = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) D[i * n + j] = i === j ? 0 : Math.hypot(X[i][0] - X[j][0], X[i][1] - X[j][1]) * (1 + rnd()); return { start: Float64Array.from(X, ([x, y]) => Math.hypot(x, y)), D, end: new Float64Array(n) }; };
  const cost = (o, { start, D, end }) => start[o[0]] + sum(o.slice(1), () => 0) + o.slice(1).reduce((t, j, q) => t + D[o[q] * o.length + j], 0) + end[o[o.length - 1]];
  const every = (n) => { const out = []; const go = (p, left) => { if (!left.length) out.push(p); left.forEach((x, i) => go([...p, x], [...left.slice(0, i), ...left.slice(i + 1)])); }; go([], Array.from({ length: n }, (_, i) => i)); return out; };
  let same = 0;
  const perms = every(6);
  for (let t = 0; t < 20; t++) { const m = make(6), best = Math.min(...perms.map((o) => cost(o, m))); if (cost(bestOrder(6, m.start, m.D, m.end), m) - best < 1e-6) same++; }
  check(same === 20, 'up to 11 gaps the order is the best one there is (20 of 20 checked against all 720)');
  const exact = (n, { start, D, end }) => {           // as bestOrder's, without its limit
    const full = 1 << n, c = new Float64Array(full * n).fill(Infinity);
    for (let j = 0; j < n; j++) c[(1 << j) * n + j] = start[j];
    for (let s = 1; s < full; s++) for (let i = 0; i < n; i++) if (c[s * n + i] < Infinity) for (let j = 0; j < n; j++) if (!(s & (1 << j))) { const k = (s | (1 << j)) * n + j; c[k] = Math.min(c[k], c[s * n + i] + D[i * n + j]); }
    return Math.min(...Array.from({ length: n }, (_, i) => c[(full - 1) * n + i] + end[i]));
  };
  let worst = 1, all = true;
  for (let t = 0; t < 12; t++) { const m = make(14), o = bestOrder(14, m.start, m.D, m.end); all = all && new Set(o).size === 14; worst = Math.max(worst, cost(o, m) / exact(14, m)); }
  check(all && worst < 1.02, `beyond that, close to it: 14 gaps at worst ${((worst - 1) * 100).toFixed(1)}% longer`);
}

/* ---------------------------------------------------------------- real streets */

const docs = { batumi: JSON.parse(readFileSync('data/batumi-net.json', 'utf8')), tbilisi: JSON.parse(readFileSync('data/tbilisi-net.json', 'utf8')) };
const load = (file, city) => prepare(readFileSync(`data/routes/${file}.gpx`, 'utf8'), docs[city]);
const lines = (p, ranges) => ranges.map(([a, b]) => packLine(slice(p.route, p.proj, a, b))).filter(Boolean).map(unpackLine);     // as the database has them

// 3. The streets of a stretch, from its line alone (simplified to about 2 m)
for (const [file, city] of [['batumi_day_01', 'batumi'], ['clean_day_08', 'tbilisi']]) {
  const p = load(file, city), rnd = seeded(5);
  let n = 0, good = 0, none = 0;
  for (let i = 0; i < 400; i++) {
    const len = [30, 80, 200, 600][i % 4], a = rnd() * (p.route.total - len), [line] = lines(p, [[a, a + len]]), f = followStreets(p.net, line);
    n++;
    if (!f) { none++; continue; }
    const L = sum(f.halves, (h) => p.net.sLen[h >> 1]) - f.from - (p.net.sLen[f.halves[f.halves.length - 1] >> 1] - f.to);
    const joined = f.halves.every((h, k) => !k || p.net.head(f.halves[k - 1]) === p.net.tail(h));
    if (joined && Math.abs(L - len) < 4 + len * 0.02) good++;
  }
  check(none === 0 && good >= n * 0.995, `${file}: ${good} of ${n} stretches found on the street map, as long as they are (${none} not found)`);
}

// 4. A drive with turns missed on purpose, the sweep planned from where it ended, and a car that drives the sweep
const speedOf = {};
for (const [file, city, seed, km] of [['batumi_day_01', 'batumi', 5, 30], ['clean_day_08', 'tbilisi', 5, 30], ['clean_day_03', 'tbilisi', 9, 30]]) {
  const p = load(file, city), nav = new Navigator(p.route, p.net, p.proj), rnd = seeded(seed * 3);
  nav.start(0);
  const car = new SimCar(nav, { speed: 10, noise: 4, seed });
  let next = 1500;
  for (let s = 0; s < 12000 && car.along < km * 1000; s++) {
    if (car.mode === 'route' && !car.missAt && car.along > next) { car.planMiss(); next = car.along + 2500; }
    if (car.mode === 'follow' && rnd() < 0.5 && nav.back) car.detourTo(nav.back.anchor + 300 + rnd() * 700);      // ignores the way back
    nav.update(car.step(1));
  }
  const driven = lines(p, nav.drivenRanges()), missed = lines(p, nav.coverage().missed), gaps = openGaps(driven, missed);
  const [lat, lon] = p.proj.toLL(car.x, car.y);
  const t0 = performance.now();
  let parts = 0;
  const plan = await planSweep({ netDoc: docs[city], gaps, from: { lat, lon, heading: car.heading }, name: 'გამოტოვებულები & <ტესტი>', rest: async () => { parts++; } });
  const ms = performance.now() - t0, q = prepare(plan.text, docs[city]);
  q.route.need = plan.need;
  console.log(`   ${file}: ${gaps.length} gaps (${Math.round(sum(gaps, (g) => g.m))} m) in ${km} km; sweep ${(plan.total / 1000).toFixed(1)} km, ${plan.toStart} m to its start, planned in ${ms.toFixed(0)} ms (${plan.text.length >> 10} KB)`);
  check(gaps.length >= 5 && plan.gaps === gaps.length && !plan.lost && Math.abs(sum(plan.need, ([a, b]) => b - a) - plan.metres) < 5 * gaps.length && Math.abs(plan.metres - sum(gaps, (g) => g.m)) < 0.01, `${file}: every gap is in the sweep, whole`);
  check(plan.need.length === gaps.length, 'each gap is in one place of the drive');
  check(q.gpx.name === 'გამოტოვებულები & <ტესტი>' && Math.abs(q.route.total - plan.total) < 1 && q.route.matched > 0.9999 && parts > 1, 'opened as a route, it is the same drive, metre for metre');
  // the parts to drive are where the gaps are, going the same way
  const far = plan.need.map(([a, b, gi]) => { const g = gaps[gi], at = (x) => { const [X, Y] = pointAt(q.route, x); return q.proj.toLL(X, Y); };
    return Math.max(...[a + 1, (a + b) / 2, b - 1].map((x) => { const [la, lo] = at(x), [px, py] = q.proj.toXY(la, lo); let best = 1e9; for (let i = 1; i < g.line.length; i++) { const [ax, ay] = q.proj.toXY(g.line[i - 1][1], g.line[i - 1][0]), [bx, by] = q.proj.toXY(g.line[i][1], g.line[i][0]); const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(ax + t * dx - px, ay + t * dy - py)); } return best; })); });
  check(Math.max(...far) < 4, `the parts that have to be driven lie on the gaps (furthest ${Math.max(...far).toFixed(1)} m)`);
  // the way between the gaps is legal: no one-way street the wrong way, no banned turn, no closed barrier
  let wrong = 0;
  const inNeed = (a) => plan.need.some(([x, y]) => a > x - 30 && a < y + 30);
  for (let k = 0; k < q.route.half.length; k++) {
    const h = q.route.half[k], h0 = k ? q.route.half[k - 1] : -1, a = q.route.along[k];
    if (h < 0 || inNeed(a) || inNeed(a + 5)) continue;
    if (!q.net.allowed(h) || (h0 >= 0 && h0 !== h && q.net.head(h0) === q.net.tail(h) && q.net.banned(h0, h))) wrong++;
  }
  check(wrong === 0, `between the gaps only legal streets and turns (${wrong} wrong)`);

  for (const [what, noise, every, dice] of [['with a perfect GPS', 0, 0, 3], ['with 8 m of GPS noise', 8, 0, 3], ['with 8 m of it, another time', 8, 0, 4],
    ['missing every 4th turn', 4, 4, 3], ['missing every 4th turn, another time', 4, 4, 4], ['missing every 3rd turn', 4, 3, 5]]) {
    const sn = new Navigator(q.route, q.net, q.proj), sc = new SimCar(sn, { speed: 10, noise, seed: dice }), tried = new Set(), seen = {};
    sn.start(0);
    [sc.x, sc.y] = q.proj.toXY(lat, lon); sc.heading = car.heading; sc.mode = 'follow';       // from where the day's drive ended
    const first = sn.openNeed();
    let done = false, misses = 0, undrawn = 0;
    const metres = (r) => sum(r, ([a, b]) => b - a), all = metres(sn.openRanges());
    for (let s = 0; s < 20000 && !done; s++) {
      if (every && sc.mode === 'route' && !sc.missAt) { const k = sn.nextManeuverIndex(sc.along); if (k % every === every - 1 && !tried.has(k)) { tried.add(k); if (sc.planMiss()) misses++; } }
      const snap = sn.update(sc.step(1));
      for (const e of snap.events) seen[e.type] = (seen[e.type] || 0) + 1;
      done = snap.mode === 'done';
      // what the map draws red (still to drive) and green (driven since) is together the gaps, all the way; but for a
      // last piece or two that the GPS didn't confirm
      if (s % 100 === 0) { const rest = all - metres(sn.openRanges()) - metres(sn.sweptRanges()); if (rest < -1 || rest > 20 * gaps.length) undrawn++; }
    }
    // Every gap is driven. Only where a turn was missed inside a gap and the car came back a little further on, the
    // corner it cut can be left: it stays on the list, and the map shows the same (about 1 such sweep in 7, 1.21)
    const left = sn.openNeed(), extra = sc.driven - plan.total - plan.toStart, cut = every ? 2 : 0, m = Math.round(sum(left.list, (g) => g.left));
    check(done && first.gaps === gaps.length && left.gaps <= cut && m <= cut * 60 && (seen.skip || 0) <= cut && (!every || misses > 2),
      `drives it to the end ${what}: ${first.gaps} gaps to ${left.gaps}${m ? ` (${m} m, on the list)` : ''}${every ? `, ${misses} turns missed, ${(extra / 1000).toFixed(1)} km more` : ''}`);
    check(all > 0 && !undrawn && metres(sn.sweptRanges()) > all * 0.9, '   on the way the map draws all of them, red before and green after');
    // and with that drive on the map, nothing else is left of the gaps
    const after = openGaps([...driven, ...lines(q, sn.drivenRanges())], [...missed, ...lines(q, sn.coverage().missed)]);
    check(after.length <= cut && sum(after, (g) => g.m) <= cut * 60, `   the map shows ${after.length || 'no gaps any more'}${after.length ? ` (${Math.round(sum(after, (g) => g.m))} m)` : ''}`);
  }
  // the way between two gaps is only a way: coming back further on, before the next gap, skips nothing
  const k = plan.need.findIndex(([a], i) => i && a - plan.need[i - 1][1] > 500);
  if (k > 0) {
    const sn = new Navigator(q.route, q.net, q.proj), from = plan.need[k - 1][1] + 60, to = plan.need[k][0] - 120;
    sn.start(from);
    for (const [a, b] of plan.need.slice(0, k)) sn.markRange(a - 5, b + 5);
    const step = (a, t) => { const [x, y] = pointAt(q.route, a), [x2, y2] = pointAt(q.route, a + 2); return sn.update({ x, y, t: t * 1000, acc: 4, speed: 10, heading: (Math.atan2(x2 - x, y2 - y) * 180 / Math.PI + 360) % 360 }); };
    const evs = [];
    let t = 0;
    for (let i = 0; i < 4; i++) evs.push(...step(from + i * 10, t++).events);
    for (let i = 0; i < 6; i++) evs.push(...sn.update({ x: 9e4, y: 9e4 + i * 10, t: t++ * 1000, acc: 4, speed: 10, heading: 0 }).events);       // somewhere else entirely
    for (let i = 0; i < 30 && to + i * 4 < plan.need[k][0] - 10; i++) evs.push(...step(to + i * 4, t++).events);
    const types = evs.map((e) => e.type).filter((x) => x !== 'prompt');
    check(sn.mode === 'route' && sn.along > to - 5 && types.includes('rejoin') && !types.includes('skip') && sn.openNeed().gaps === new Set(plan.need.slice(k).map((x) => x[2])).size,
      `   back on it ${Math.round(to - from)} m further on, before the next gap: nothing skipped (${types.join(', ')})`);
  }
}

// 5. A car standing in a yard the street map doesn't join up, or far away, doesn't cost any gaps
{
  const p = load('batumi_day_01', 'batumi'), gaps = openGaps([], lines(p, [[5000, 5200], [9000, 9300], [15000, 15100]]));
  const base = await planSweep({ netDoc: docs.batumi, gaps, name: 'x' });
  const away = await planSweep({ netDoc: docs.batumi, gaps, from: { lat: 41.7151, lon: 44.793, heading: null }, name: 'x' });      // in Tbilisi
  const sea = await planSweep({ netDoc: docs.batumi, gaps, from: { lat: 41.66, lon: 41.62, heading: 90 }, name: 'x' });
  check(base.gaps === 3 && base.toStart === null && away.gaps === 3 && away.text === base.text && sea.gaps === 3 && sea.toStart === null, 'without a useful position the sweep starts where it is shortest');
  const p2 = p.proj.toLL(...pointAt(p.route, 15300)), near = await planSweep({ netDoc: docs.batumi, gaps, from: { lat: p2[0], lon: p2[1], heading: null }, name: 'x' });
  check(near.gaps === 3 && near.toStart !== null && near.toStart < 2500, `with one, it starts near the car (${near.toStart} m away)`);
  check(await planSweep({ netDoc: docs.batumi, gaps: [], name: 'x' }) === null && await planSweep({ netDoc: docs.batumi, gaps: [{ line: [[41.3, 41.3], [41.31, 41.31]], m: 1300 }], name: 'x' }) === null, 'nothing to drive, or nothing on the street map: no plan');
  const some = await planSweep({ netDoc: docs.batumi, gaps: [...gaps, { line: [[41.6, 41.7], [41.601, 41.7]], m: 83 }], name: 'x' });
  check(some.gaps === 3 && some.lost === 1, 'a gap that is not on the street map is left out, and said so');
}

// 6. A whole city's worth at once
{
  const gaps = [];
  for (const n of ['01', '02', '05', '07', '09']) {
    const p = load('clean_day_' + n, 'tbilisi'), rnd = seeded(+n);
    for (let i = 0; i < 16; i++) { const a = rnd() * (p.route.total - 400); gaps.push([a, a + 40 + rnd() * 300, p]); }
  }
  const open = openGaps([], gaps.flatMap(([a, b, p]) => lines(p, [[a, b]]))), t0 = performance.now();
  const plan = await planSweep({ netDoc: docs.tbilisi, gaps: open, name: 'x' }), ms = performance.now() - t0;
  check(plan.gaps + plan.lost === open.length && plan.lost <= 1 && ms < 6000, `${open.length} gaps across Tbilisi: ${(plan.total / 1000).toFixed(0)} km, planned in ${(ms / 1000).toFixed(1)} s`);
}

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
