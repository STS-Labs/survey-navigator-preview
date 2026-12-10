// The parking-lot files as the app reads them (js/lots.js): every lot inside its city's box, every ring
// closed, Batumi's holes wound against their outline (MapLibre draws them as holes only then). With 2GIS's
// GeoJSON (Data's export) it also checks each Batumi lot corner by corner against it, to 0.1 m.
// Exits 1 on any failure.
//   node tests/lots_check.mjs [parkings_2gis.geojson]
import { readFileSync } from 'node:fs';
import { lotsToGeoJSON } from '../js/lots.js';

const fails = [];
const check = (ok, what) => { if (!ok) fails.push(what); };
const read = (f) => lotsToGeoJSON(JSON.parse(readFileSync(new URL('../' + f, import.meta.url), 'utf8')));
const area2 = (r) => { let a = 0; for (let i = 0; i + 1 < r.length; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return a; };
const within = ([w, s, e, n]) => ([x, y]) => x > w && x < e && y > s && y < n;

function city(name, file, box, want) {
  const fc = read(file), inBox = within(box);
  const polys = fc.features.filter((f) => f.geometry.type === 'Polygon');
  const dots = fc.features.filter((f) => f.geometry.type === 'Point');
  const holed = polys.filter((f) => f.geometry.coordinates.length > 1);
  const ev = fc.features.filter((f) => f.properties.ev > 0);
  const again = fc.features.filter((f) => f.properties.again);               // the other floors of a car park already drawn
  const got = { lots: fc.features.length, outlines: polys.length, holed: holed.length, dots: dots.length, ev: ev.length, again: again.length };
  for (const k of Object.keys(want)) check(got[k] === want[k], `${name}: ${got[k]} ${k}, expected ${want[k]}`);
  for (const f of polys) {
    f.geometry.coordinates.forEach((r, i) => {
      const [a, b] = [r[0], r[r.length - 1]];
      check(r.length >= 4 && a[0] === b[0] && a[1] === b[1], `${name}: a ring not closed or under 3 corners`);
      check(r.every(inBox), `${name}: a lot outside the city's box`);
      if (i > 0) check(Math.sign(area2(r)) === -Math.sign(area2(f.geometry.coordinates[0])), `${name}: a hole wound like its outline`);
    });
  }
  for (const f of dots) check(inBox(f.geometry.coordinates), `${name}: a dot outside the city's box`);
  console.log(`${name}: ${got.lots} lots, ${got.outlines} outlines (${got.holed} with a hole), ${got.dots} dots, ${got.ev} with EV`);
  return fc;
}

city('Tbilisi', 'data/tbilisi-lots.json', [44.60, 41.60, 45.10, 41.86], { lots: 3259, outlines: 3259, dots: 0, again: 0 });
const batumi = city('Batumi', 'data/batumi-lots.json', [41.53, 41.50, 41.77, 41.75], { lots: 1103, outlines: 983, holed: 3, dots: 120, ev: 5, again: 9 });

// Corner by corner against 2GIS: the lots in the source's order, bicycle parkings left out
const src = process.argv[2];
if (src) {
  const lots = JSON.parse(readFileSync(src, 'utf8')).features.filter((f) => f.properties.purpose !== 'bike');
  check(lots.length === batumi.features.length, `2GIS has ${lots.length} car parks, the file ${batumi.features.length}`);
  const near = (p, q) => Math.abs(p[0] - q[0]) <= 0.51e-6 && Math.abs(p[1] - q[1]) <= 0.51e-6;
  const same = (a, b) => a.length === b.length && a.every((p, i) => near(p, b[i]));
  let worst = 0;
  lots.forEach((s, k) => {
    const g = batumi.features[k].geometry, id = s.properties.id;
    if (s.geometry.type === 'Point') { check(g.type === 'Point' && near(g.coordinates, s.geometry.coordinates), `lot ${id}: the dot moved`); return; }
    check(g.type === 'Polygon' && g.coordinates.length === s.geometry.coordinates.length, `lot ${id}: rings lost`);
    s.geometry.coordinates.forEach((r, i) => {
      const mine = g.coordinates[i] || [];
      const dedup = r.filter((p, j) => j === 0 || !near(p, r[j - 1]));
      check(same(mine, dedup) || same(mine, [...dedup].reverse()), `lot ${id}: ring ${i} differs from 2GIS`);
      for (const p of mine) worst = Math.max(worst, ...dedup.map((q) => (near(p, q) ? Math.hypot(p[0] - q[0], p[1] - q[1]) : 0)));
    });
    check(batumi.features[k].properties.ev === ((s.properties.sp_ev || 0) > 0 || s.properties.access === 'emobile_only' ? 1 : 0), `lot ${id}: EV flag`);
  });
  console.log(`against 2GIS: ${lots.length} lots compared, corners within ${(worst * 111000).toFixed(2)} m`);
}

for (const f of fails.slice(0, 20)) console.log('FAIL ' + f);
if (fails.length > 20) console.log(`... and ${fails.length - 20} more`);
console.log(fails.length ? `${fails.length} FAIL` : 'PASS');
process.exitCode = fails.length ? 1 : 0;
