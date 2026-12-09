// Coverage lines (1.17): a simulated drive of part of a day, its driven stretches as the map gets them, and the
// packed lines that go to the database (js/core.js: drivenRanges, packLine, unpackLine).
//   node tests/cover_check.mjs [day.gpx] [net.json]      (default: Batumi day 1)
import { readFileSync } from 'node:fs';
import { prepare, Navigator, slice, packLine, unpackLine } from '../js/core.js';
import { SimCar } from '../js/sim.js';

const [gpxPath = 'data/routes/batumi_day_01.gpx', netPath = 'data/batumi-net.json'] = process.argv.slice(2);
const { route, net, proj } = prepare(readFileSync(gpxPath, 'utf8'), JSON.parse(readFileSync(netPath, 'utf8')));
let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };

// metres from a point to a polyline, both [lon, lat]
const toXY = ([lon, lat]) => proj.toXY(lat, lon);
function distTo(p, line) {
  const [x, y] = toXY(p);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = toXY(line[i - 1]), [bx, by] = toXY(line[i]);
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
  }
  return best;
}

// Drive the first 6 km, one stretch missed on the way
const nav = new Navigator(route, net, proj);
nav.start(0);
const car = new SimCar(nav, { speed: 10, noise: 3, seed: 11 });
car.planMiss();
for (let s = 0; s < 20000 && car.along < 6000; s++) nav.update(car.step(0.25));
const cov = nav.coverage(), ranges = nav.drivenRanges();
const sum = ranges.reduce((t, [a, b]) => t + b - a, 0);
console.log(`   route ${(route.total / 1000).toFixed(1)} km; driven ${(cov.driven / 1000).toFixed(2)} km in ${ranges.length} stretches; missed ${cov.missed.length} (${Math.round(cov.missedMeters)} m)`);
check(cov.driven > 4000 && Math.abs(sum - cov.driven) < 0.5, 'the driven stretches add up to the driven metres');
check(ranges.every(([a, b], i) => b > a && (!i || a > ranges[i - 1][1])), 'in order along the route, apart from each other');
check(ranges.every(([a, b]) => !cov.missed.some(([x, y]) => a < y - 0.5 && b > x + 0.5)), 'no driven stretch overlaps a missed one');

// Packed and back: every corner of the route's own line stays within about 2 m, the ends within a metre
let worst = 0, endWorst = 0, points = 0, packedBytes = 0;
for (const [a, b] of ranges) {
  const raw = slice(route, proj, a, b), packed = packLine(raw);
  if (!packed) { check(b - a < 3, `a stretch of ${(b - a).toFixed(1)} m packs to nothing only when it is tiny`); continue; }
  const back = unpackLine(packed);
  points += back.length; packedBytes += JSON.stringify(packed).length;
  for (const p of raw) worst = Math.max(worst, distTo(p, back));
  endWorst = Math.max(endWorst, distTo(raw[0], [back[0], back[0]]), distTo(raw[raw.length - 1], [back[back.length - 1], back[back.length - 1]]));
}
console.log(`   packed: ${points} corners, ${(packedBytes / 1024).toFixed(1)} KB; furthest corner ${worst.toFixed(2)} m, ends ${endWorst.toFixed(2)} m`);
check(worst <= 2.2 && endWorst <= 1, 'packed lines keep to the route within about 2 m, the ends within a metre');

// The whole day, as if it were all driven: small enough to send every 2 minutes
const whole = packLine(slice(route, proj, 0, route.total)), bytes = JSON.stringify([whole]).length;
console.log(`   the whole day packed: ${unpackLine(whole).length} corners, ${(bytes / 1024).toFixed(1)} KB`);
check(bytes < 60000, 'a whole day packs to under 60 KB');

// Anything malformed is no line at all
const bad = [null, 'x', [1, 2], [1, 2, 3], [4163000, 4162000, 1.5, 2], [4163000, 4162000, 1, 'a'], [99999999, 1, 0, 0], new Array(40002).fill(0)];
check(bad.every((a) => unpackLine(a).length === 0), 'malformed lines from any phone are left out, not drawn');
check(packLine([[41.6, 41.6]]) === null && packLine([[41.6, 41.6], [41.6, 41.6]]) === null, 'a line of one spot is no line');

console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
