// The way back after a missed turn, at every turn instruction of a route: the car takes each other legal
// street there instead, drives ~80 m along it (never through a closed barrier), and asks for the way back
// as the phone would. Exits 1 if more than 1 in 100 of them (and more than one) get no way back, or if a way
// back drives through a closed barrier (gate, bollard, chain...; street files that list them, batumi-net.json).
//   node tests/wayback_check.mjs day.gpx data/batumi-net.json
import { readFileSync } from 'node:fs';
import { prepare, Navigator, findWayBack } from '../js/core.js';
const [gpxPath, netPath] = process.argv.slice(2);
const { route: R, net, proj } = prepare(readFileSync(gpxPath, 'utf8'), JSON.parse(readFileSync(netPath, 'utf8')));
if (!net) { console.log('FAIL the route is not inside the street data\'s box'); process.exit(1); }
const nav = new Navigator(R, net, proj);
const gates = net.gate;
const throughGate = (path) => { let k = 0; for (let i = 1; i < path.half.length; i++) if (net.gated(path.half[i - 1], path.half[i])) k++; return k; };
let tried = 0, found = 0, length = 0, viaGate = 0, aroundGate = 0;
const lost = [];
for (const m of R.maneuvers) {
  if (m.kind === 'uturn' || m.kind === 'roundabout' || m.kind === 'arrive') continue;
  const nd = R.node[m.i], inH = R.half[m.i - 1], outH = R.half[m.i];
  if (nd < 0) continue;
  for (let q = net.adjStart[nd]; q < net.adjStart[nd + 1]; q++) {
    const h0 = net.adj[q];
    if (h0 === outH || (inH >= 0 && h0 === (inH ^ 1)) || !net.allowed(h0)) continue;
    if (inH >= 0 && (net.banned(inH, h0) || net.gated(inH, h0))) continue;     // the car could not go that way
    let h = h0, run = net.sLen[h0 >> 1];
    while (run < 80) {                                   // carry on along the straightest legal street
      const v = net.head(h), b = net.halfBearing(h);
      let best = -1, bd = 1e9;
      for (let k = net.adjStart[v]; k < net.adjStart[v + 1]; k++) {
        const g = net.adj[k];
        if (g === (h ^ 1) || !net.allowed(g) || net.banned(h, g) || net.gated(h, g)) continue;
        const d = Math.abs(((net.halfBearing(g) - b + 540) % 360) - 180);
        if (d < bd) { bd = d; best = g; }
      }
      if (best < 0) break;
      h = best; run += net.sLen[h >> 1];
    }
    const v = net.head(h), car = [net.X[v], net.Y[v]];
    const starts = [{ h, remain: 0, x: car[0], y: car[1] }], goals = nav.goalsFor(m.along);
    tried++;
    const path = findWayBack(net, proj, car, net.halfBearing(h), goals, 8000, starts);
    if (path) { found++; length += path.total; viaGate += throughGate(path); }
    else lost.push(`${(m.along / 1000).toFixed(2)} km ${m.kind} ${m.name || '(no name)'}`);
    if (gates) {                                         // would it have gone through a barrier without the list?
      net.gate = null;
      const free = findWayBack(net, proj, car, net.halfBearing(h), goals, 8000, starts);
      net.gate = gates;
      if (free && throughGate(free)) aroundGate++;
    }
  }
}
const share = tried ? found / tried : 1;
console.log(`missed turns tried: ${tried}; way back found for ${found} (${(share * 100).toFixed(1)}%), on average ${(length / Math.max(1, found)).toFixed(0)} m long`);
if (gates) console.log(`ways back through a closed barrier: ${viaGate}; ways back kept off a barrier by the barrier list: ${aroundGate}`);
console.log(`no way back: ${lost.length}`);
for (const s of lost.slice(0, 20)) console.log('   ' + s);
const fails = [];
const allowed = Math.max(1, Math.floor(tried / 100));
if (lost.length > allowed) fails.push(`no way back for ${lost.length} of ${tried}: at most ${allowed} allowed (1 in 100)`);
if (viaGate) fails.push(`${viaGate} ways back through a closed barrier: must be none`);
for (const f of fails) console.log('FAIL ' + f);
process.exitCode = fails.length ? 1 : 0;
