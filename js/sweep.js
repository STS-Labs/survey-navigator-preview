// The gap sweep (1.19): the stretches drives passed by and nobody has driven since, chained into one short drive.
//   openGaps       which stretches those are, from the coverage lines of every drive
//   followStreets  the streets a stretch runs along, in the direction it has to be driven
//   planSweep      the shortest legal way through all of them, written as a route like any day's (a GPX), with
//                  the parts of it that have to be driven; the rest is just the way from one to the next
// No DOM in this file, so the same code runs on the phone and in the Node tests.
import { projection, Network, Heap, bearing, angleDiff, onSeg, turnCost, streetCost } from './core.js';

export const MIN_GAP = 25;       // m: a shorter hole between two driven pieces is the GPS, not a street left out
const STEP = 5;                  // m: a missed line is looked at in pieces of about this length
const SIDE = 5, WITHIN = 35;     // two drives of one street the same way: within 5 m of each other, and 35 degrees
const HOLE = 20;                 // m: a driven piece this short inside a gap (a street crossing it) doesn't split it

/* ------------------------------------------------------------------ what is still missing */

// driven, missed: lines of [lon, lat] in the direction of driving, every phone's together. A missed stretch is
// still open where no drive went along it in that direction: a street driven only the other way has been filmed
// from the wrong kerb. The same stretch missed by two drives is one gap.
// -> [{ line, m, of, from, to }], the longest first: its length, and the missed line it is a part of (metres along it)
// (once = false: a stretch that is on the list twice stays on it twice, as on a day's own missed list).
export function openGaps(driven, missed, min = MIN_GAP, once = true) {
  const first = missed.find((l) => l.length > 1);
  if (!first) return [];
  const P = projection(first[0][1], first[0][0]);
  const flat = (l) => {
    const X = new Float64Array(l.length), Y = new Float64Array(l.length), A = new Float64Array(l.length);
    for (let i = 0; i < l.length; i++) {
      [X[i], Y[i]] = P.toXY(l[i][1], l[i][0]);
      if (i) A[i] = A[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]);
    }
    return { X, Y, A, len: A[l.length - 1] };
  };
  const at = (f, a) => {                                // the place `a` metres along a line
    let i = 1;
    while (i < f.A.length - 1 && f.A[i] < a) i++;
    const L = f.A[i] - f.A[i - 1] || 1, t = Math.min(1, Math.max(0, (a - f.A[i - 1]) / L));
    return { x: f.X[i - 1] + t * (f.X[i] - f.X[i - 1]), y: f.Y[i - 1] + t * (f.Y[i] - f.Y[i - 1]), i };
  };
  const M = missed.map((l, of) => (l.length > 1 ? Object.assign(flat(l), { of }) : null)).filter((f) => f && f.len > 0 && f.len >= min).sort((a, b) => b.len - a.len);

  // Each missed line in pieces of about 5 m, found again by place: a 10 m grid, and a 200 m one to pass by the
  // driven lines that are nowhere near
  const C = 10, B = 200, grid = new Map(), big = new Set();
  const cell = (x, y, c) => Math.floor(x / c) * 4194304 + Math.floor(y / c);
  M.forEach((f, j) => {
    f.n = Math.max(1, Math.round(f.len / STEP)); f.step = f.len / f.n;
    f.open = new Uint8Array(f.n).fill(1); f.px = new Float64Array(f.n); f.py = new Float64Array(f.n); f.pb = new Float32Array(f.n);
    for (let k = 0; k < f.n; k++) {
      const p = at(f, (k + 0.5) * f.step);
      f.px[k] = p.x; f.py[k] = p.y; f.pb[k] = bearing(f.X[p.i - 1], f.Y[p.i - 1], f.X[p.i], f.Y[p.i]);
      const key = cell(p.x, p.y, C);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(j, k);
      for (const dx of [-12, 12]) for (const dy of [-12, 12]) big.add(cell(p.x + dx, p.y + dy, B));
    }
  });
  // Close the pieces that this line drives along
  const close = (X, Y, self) => {
    for (let i = 1; i < X.length; i++) {
      const x0 = X[i - 1], y0 = Y[i - 1], dx = X[i] - x0, dy = Y[i] - y0, L = Math.hypot(dx, dy);
      if (L < 0.5) continue;
      const n = Math.ceil(L / C), b = bearing(x0, y0, X[i], Y[i]);
      for (let q = 0; q <= n; q++) {
        const x = x0 + dx * q / n, y = y0 + dy * q / n;
        if (!big.has(cell(x, y, B))) continue;
        for (let cx = -1; cx <= 1; cx++) for (let cy = -1; cy <= 1; cy++) {
          const list = grid.get(cell(x + cx * C, y + cy * C, C));
          if (!list) continue;
          for (let e = 0; e < list.length; e += 2) {
            const f = M[list[e]], k = list[e + 1];
            if (list[e] === self || !f.open[k]) continue;
            const ex = f.px[k] - x0, ey = f.py[k] - y0, u = (ex * dx + ey * dy) / L;
            if (u < -1 || u > L + 1 || Math.abs(ex * dy - ey * dx) / L > SIDE) continue;
            if (Math.abs(angleDiff(b, f.pb[k])) <= WITHIN) f.open[k] = 0;
          }
        }
      }
    }
  };
  for (const l of driven) if (l.length > 1) { const f = flat(l); close(f.X, f.Y, -1); }

  const out = [];
  M.forEach((f, j) => {
    let a = -1, last = -1;                              // the open run being read: its first and last piece
    const keep = () => {
      if (a < 0) return;
      const a0 = a * f.step, a1 = (last + 1) * f.step;
      if (a1 - a0 < min) return;
      const p = at(f, a0), q = at(f, a1), X = [p.x], Y = [p.y];
      for (let i = p.i; i < q.i; i++) if (f.A[i] > a0 + 0.1 && f.A[i] < a1 - 0.1) { X.push(f.X[i]); Y.push(f.Y[i]); }
      X.push(q.x); Y.push(q.y);
      out.push({ line: X.map((x, i) => { const [la, lo] = P.toLL(x, Y[i]); return [lo, la]; }), m: a1 - a0, of: f.of, from: a0, to: a1 });
      if (once) close(X, Y, j);                         // the same stretch on another drive's missed list is this one
    };
    for (let k = 0; k < f.n; k++) {
      if (!f.open[k]) continue;
      if (a >= 0 && (k - last - 1) * f.step > HOLE) { keep(); a = -1; }
      if (a < 0) a = k;
      last = k;
    }
    keep();
  });
  return out.sort((p, q) => q.m - p.m);
}

/* ------------------------------------------------------------------ which streets a stretch runs along */

const NEAR = 4;                  // m: a coverage line keeps within about this of its street (it is simplified to 2 m)

// The half-edges a line of [lon, lat] follows, in order: { halves, from, to } with the metres into the first one
// where the line starts and into the last one where it ends. The line passes the street network's nodes one after
// the other, as far apart as the streets between them are long; the chain of them that fits best is the answer.
// null when the line doesn't follow the streets.
export function followStreets(net, line) {
  const X = [], Y = [], A = [];
  for (const [lon, lat] of line) {
    const [x, y] = net.proj.toXY(lat, lon), n = X.length;
    if (n && Math.hypot(x - X[n - 1], y - Y[n - 1]) < 0.05) continue;
    A.push(n ? A[n - 1] + Math.hypot(x - X[n - 1], y - Y[n - 1]) : 0); X.push(x); Y.push(y);
  }
  const N = X.length, L = A[N - 1];
  if (N < 2 || L < 3) return null;
  const slack = (len) => 3 + 0.08 * len;
  const along = (a) => { let i = 1; while (i < N - 1 && A[i] < a) i++; const t = Math.min(1, Math.max(0, (a - A[i - 1]) / (A[i] - A[i - 1]))); return [X[i - 1] + t * (X[i] - X[i - 1]), Y[i - 1] + t * (Y[i] - Y[i - 1])]; };

  // Every node the line passes, with where along it (a node near a corner, or passed twice, more than once)
  const nodes = new Set();
  for (let i = 1; i < N; i++) {
    const n = Math.ceil((A[i] - A[i - 1]) / 20);
    for (let q = 0; q <= n; q++) net.forCells(X[i - 1] + (X[i] - X[i - 1]) * q / n, Y[i - 1] + (Y[i] - Y[i - 1]) * q / n, 16, (s) => { nodes.add(net.sA[s]); nodes.add(net.sB[s]); });
  }
  const V = [], byNode = new Map();
  for (const n of nodes) {
    for (let i = 1; i < N; i++) {
      const q = onSeg(net.X[n], net.Y[n], X[i - 1], Y[i - 1], X[i], Y[i]);
      if (q.d <= NEAR) V.push({ n, a: A[i - 1] + q.t * (A[i] - A[i - 1]), d: q.d, cost: Infinity, prev: null, h: -1, from: 0 });
    }
  }
  V.sort((p, q) => p.a - q.a);
  for (const v of V) { if (!byNode.has(v.n)) byNode.set(v.n, []); byNode.get(v.n).push(v); }

  // The streets the line's two ends lie on, going its way: { h, at: metres along it }
  const lies = (x, y, b) => {
    const out = [];
    net.forCells(x, y, NEAR + 1, (s) => {
      for (const h of [2 * s, 2 * s + 1]) {
        const a = net.tail(h), z = net.head(h), q = onSeg(x, y, net.X[a], net.Y[a], net.X[z], net.Y[z]);
        if (q.d <= NEAR && Math.abs(angleDiff(b, net.halfBearing(h))) <= 50 && !out.some((o) => o.h === h)) out.push({ h, at: q.t * net.sLen[s], d: q.d });
      }
    });
    return out;
  };
  const S = lies(X[0], Y[0], bearing(X[0], Y[0], X[1], Y[1])), E = lies(X[N - 1], Y[N - 1], bearing(X[N - 2], Y[N - 2], X[N - 1], Y[N - 1]));

  // The cheapest chain to each node passed. The cost: metres of the line left out, and how badly a street fits.
  const off = (want, is, d) => { const e = Math.abs(want - is); return e > slack(is) ? Infinity : e * 0.5 + d * 0.5; };
  for (const v of V) {
    v.cost = v.a + v.d * 0.5;                           // start here: what came before is left out
    for (const s of S) {
      const rest = net.sLen[s.h >> 1] - s.at;
      if (rest < 0.5 || net.head(s.h) !== v.n) continue;
      const c = off(v.a, rest, s.d + v.d);
      if (c < v.cost) { v.cost = c; v.h = s.h; v.from = s.at; }
    }
  }
  for (let pass = 0, again = true; again && pass < 6; pass++) {            // nodes closer than the line is exact can come in either order
    again = false;
    for (const v of V) {
      for (let k = net.adjStart[v.n]; k < net.adjStart[v.n + 1]; k++) {
        const h = net.adj[k] ^ 1, len = net.sLen[h >> 1];                 // arrives at v
        for (const u of byNode.get(net.tail(h)) || []) {
          if (u === v || u.cost >= v.cost) continue;
          let c = u.cost + off(v.a - u.a, len, v.d);
          if (c >= v.cost - 1e-9) continue;
          if (len > 16) {                                                  // a long street must run along the line, not just end on it
            const [mx, my] = along((u.a + v.a) / 2), t = net.tail(h);
            const d = Math.hypot(mx - (net.X[t] + net.X[v.n]) / 2, my - (net.Y[t] + net.Y[v.n]) / 2);
            if (d > NEAR + 0.05 * len) continue;
          }
          v.cost = c; v.prev = u; v.h = h; again = true;
        }
      }
    }
  }
  let best = { cost: Infinity };
  for (const v of V) {
    const here = v.cost + (L - v.a);
    if (v.h >= 0 && here < best.cost) best = { cost: here, v, end: null };
    for (const e of E) {
      if (e.at < 0.5 || net.tail(e.h) !== v.n) continue;
      const c = v.cost + off(L - v.a, e.at, e.d);
      if (c < best.cost) best = { cost: c, v, end: e };
    }
  }
  for (const s of S) for (const e of E) {               // all of it on one street between two nodes
    if (s.h !== e.h) continue;
    const c = off(L, e.at - s.at, s.d + e.d);
    if (c < best.cost) best = { cost: c, one: true, s, e };
  }
  if (best.cost > Math.max(12, 0.15 * L)) return null;
  if (best.one) return { halves: [best.s.h], from: best.s.at, to: best.e.at };
  const halves = best.end ? [best.end.h] : [];
  let from = 0;
  for (let v = best.v, guard = 0; v && guard < 100000; v = v.prev, guard++) { if (v.h >= 0) halves.push(v.h); if (!v.prev) from = v.h >= 0 ? v.from : 0; }
  halves.reverse();
  return { halves, from, to: best.end ? best.end.at : net.sLen[halves[halves.length - 1] >> 1] };
}

/* ------------------------------------------------------------------ the shortest way through all of them */

const FAR = 60000, NO_WAY = 1e6; // metres of driving: no longer looked for; no legal way at all
const NEIGHBOURS = 12;           // from each stretch, the ways to this many of the nearest ones are worked out first

// The cost of getting from the given half-edges to the start of each stretch, on legal moves only (the rules of
// the way back to the route). goals: half-edge -> index. It can stop once `enough` of them are reached, `must` among
// them: the rest stay at Infinity, and cost at least `upTo`. Returns the costs, and how to trace the way to a goal.
function reach(net, starts, goals, count, work, enough = count, must = -1) {
  const nH = net.segCount * 2, enter = new Float64Array(count).fill(Infinity), via = new Int32Array(count).fill(-1);
  const { dist, prev } = work, heap = new Heap();
  for (const h of work.touched) dist[h] = Infinity;
  work.touched.length = 0;
  const see = (h, c, p) => { if (dist[h] === Infinity) work.touched.push(h); dist[h] = c; prev[h] = p; heap.push(c, h); };
  for (const st of starts) if (st.c < dist[st.h]) see(st.h, st.c, -1);
  const sure = new Uint8Array(count);
  let found = 0, upTo = 0;
  let all = true;                                       // everything there is to reach has been
  while (heap.size) {
    if (found >= enough && (must < 0 || sure[must])) { all = found >= count; break; }
    const h = heap.pop(), c = heap.lastKey;
    if (c > FAR) break;
    upTo = c;
    if (h >= nH) { if (!sure[h - nH]) { sure[h - nH] = 1; found++; } continue; }      // nothing cheaper can come any more
    if (c > dist[h]) continue;
    const v = net.head(h);
    for (let k = net.adjStart[v]; k < net.adjStart[v + 1]; k++) {
      const g = net.adj[k], goal = goals.get(g), ok = net.allowed(g);
      if ((!ok && goal === undefined) || net.banned(h, g) || net.gated(h, g)) continue;
      const t = c + turnCost(net, h, g);
      if (goal !== undefined && t < enter[goal]) { enter[goal] = t; via[goal] = h; heap.push(t, nH + goal); }
      if (!ok) continue;
      const nc = t + streetCost(net, g);
      if (nc < dist[g]) see(g, nc, h);
    }
  }
  for (let g = 0; g < count; g++) if (!sure[g]) enter[g] = Infinity;
  return { enter, upTo, all, path: (goal) => { const out = []; for (let h = via[goal]; h >= 0; h = prev[h]) out.push(h); return out.reverse(); } };
}

// The cheapest order to visit n stretches: start[j] to get to the first, D[i * n + j] from one to the next, end[i]
// after the last. Exact up to 11; beyond that the best of many improved orders (the same every time).
export function bestOrder(n, start, D, end) {
  if (n <= 1) return n ? [0] : [];
  if (n <= 11) {
    const full = 1 << n, cost = new Float64Array(full * n).fill(Infinity), from = new Int8Array(full * n).fill(-1);
    for (let j = 0; j < n; j++) cost[(1 << j) * n + j] = start[j];
    for (let set = 1; set < full; set++) for (let i = 0; i < n; i++) {
      const c = cost[set * n + i];
      if (c === Infinity) continue;
      for (let j = 0; j < n; j++) {
        if (set & (1 << j)) continue;
        const to = (set | (1 << j)) * n + j, nc = c + D[i * n + j];
        if (nc < cost[to]) { cost[to] = nc; from[to] = i; }
      }
    }
    let at = 0;
    for (let i = 1; i < n; i++) if (cost[(full - 1) * n + i] + end[i] < cost[(full - 1) * n + at] + end[at]) at = i;
    const out = [];
    for (let set = full - 1; at >= 0;) { out.push(at); const p = from[set * n + at]; set &= ~(1 << at); at = p; }
    return out.reverse();
  }
  // As a round trip with one more stop, 0, standing for the start and the end
  const m = n + 1, W = new Float64Array(m * m);
  for (let i = 0; i < n; i++) { W[i + 1] = start[i]; W[(i + 1) * m] = end[i]; for (let j = 0; j < n; j++) W[(i + 1) * m + j + 1] = D[i * n + j]; }
  const w = (a, b) => W[a * m + b];
  const length = (t) => { let c = 0; for (let i = 0; i < m; i++) c += w(t[i], t[(i + 1) % m]); return c; };
  // Swap two neighbouring pieces of the trip (either can be a single stop) while that makes it shorter
  const improve = (t) => {
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < m - 2; i++) for (let j = i + 1; j < m - 1; j++) {
        const a = t[i], b = t[i + 1], gain = w(a, b) + w(t[j], t[j + 1]) - w(a, t[j + 1]);
        if (gain <= 1e-7) continue;                     // nothing to be had here, wherever the second piece ends
        const c = t[j];
        for (let k = j + 1; k < m; k++) {
          const e = t[k], f = t[(k + 1) % m];
          if (w(e, b) + w(c, f) < gain + w(e, f) - 1e-7) {
            t = [...t.slice(0, i + 1), ...t.slice(j + 1, k + 1), ...t.slice(i + 1, j + 1), ...t.slice(k + 1)];
            again = true; break;
          }
        }
        if (again && t[i + 1] !== b) break;             // the trip has changed from here on: look again from this place
      }
    }
    return t;
  };
  let near = [0];                                       // the nearest next one, each time
  for (const left = new Set(Array.from({ length: n }, (_, i) => i + 1)); left.size;) {
    const a = near[near.length - 1];
    let pick = -1;
    for (const j of left) if (pick < 0 || w(a, j) < w(a, pick)) pick = j;
    near.push(pick); left.delete(pick);
  }
  // Shake it up and improve it again, many times; a little longer is let pass at first, less and less as it goes on
  let seed = 12345;
  const chance = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const rnd = (k) => Math.floor(chance() * k), rounds = Math.min(2000, Math.max(12, Math.round(3e7 / n ** 3)));
  let best = improve(near), bestC = length(best), now = best, nowC = bestC;
  for (let r = 0; r < rounds; r++) {
    const [i, j, k] = [1 + rnd(m - 1), 1 + rnd(m - 1), 1 + rnd(m)].sort((p, q) => p - q);
    const t = improve([...now.slice(0, i), ...now.slice(j, k), ...now.slice(i, j), ...now.slice(k)]), c = length(t);
    if (c < nowC || chance() < Math.exp((nowC - c) / (bestC / m * (1 - r / rounds) + 1e-9))) { now = t; nowC = c; }
    if (c < bestC - 1e-7) { best = t; bestC = c; }
  }
  return best.slice(1).map((x) => x - 1);
}

const xml = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// One drive through the gaps (as openGaps gives them), as a route the app opens like any day's.
//   from  where the car is, { lat, lon, heading (or null) }: the nearest gaps first; null: start at whichever gap suits best
//   end   where the car should end up, { lat, lon, heading }, e.g. where the day stopped (or null: anywhere)
//   rest  called now and then, to let the screen draw: await rest(part done, 0..1)
// -> { text (GPX), line ([lon, lat] of the whole drive), need: [[a, b, gap], ...] in metres along it, total, gaps and
//      metres: how many gaps it drives and their length, lost: how many it couldn't, toStart: metres from the car to
//      its start, or null }, or null when none can be driven.
export async function planSweep({ netDoc, gaps, from = null, end = null, name = '', rest = null }) {
  if (!gaps.length) return null;
  const all = gaps.flatMap((g) => g.line);
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const [lo, la] of all) { if (la < s) s = la; if (la > n) n = la; if (lo < w) w = lo; if (lo > e) e = lo; }
  const proj = projection((s + n) / 2, (w + e) / 2);
  const close = (p) => p && p.lat > s - 0.14 && p.lat < n + 0.14 && p.lon > w - 0.18 && p.lon < e + 0.18;     // about 15 km
  const [car, stop] = [close(from) ? from : null, close(end) ? end : null];
  for (const p of [car, stop]) if (p) { s = Math.min(s, p.lat); n = Math.max(n, p.lat); w = Math.min(w, p.lon); e = Math.max(e, p.lon); }
  const net = new Network(netDoc, proj, [s - 0.014, w - 0.018, n + 0.014, e + 0.018]);      // about 1.5 km around
  if (rest) await rest(0.05);

  // Which streets, and how much of each: a half-edge can belong to more than one gap
  const runs = [], wanted = new Map();
  gaps.forEach((g, gi) => {
    const f = followStreets(net, g.line);
    if (!f) return;
    runs.push({ gi, ...f });
    f.halves.forEach((h, i) => {
      if (!wanted.has(h)) wanted.set(h, []);
      wanted.get(h).push({ gi, lo: i ? 0 : f.from, hi: i === f.halves.length - 1 ? f.to : net.sLen[h >> 1] });
    });
    // The plan drove through here, whatever a barrier on the street map says
    for (let i = 1; i < f.halves.length; i++) if (f.halves[i] !== (f.halves[i - 1] ^ 1)) net.openGate(f.halves[i - 1], f.halves[i]);
  });
  if (!runs.length) return null;

  // Streets that follow one another in a gap stay together; each is driven once. A ring is cut where it starts.
  const next = new Map(), prev = new Map(), group = new Map();
  const root = (h) => { let r = h; while (group.has(r)) r = group.get(r); while (group.has(h)) { const q = group.get(h); group.set(h, r); h = q; } return r; };
  for (const { halves } of runs) for (let i = 1; i < halves.length; i++) {
    const a = halves[i - 1], b = halves[i];
    if (next.has(a) || prev.has(b) || root(a) === root(b)) continue;
    next.set(a, b); prev.set(b, a); group.set(root(a), root(b));
  }
  let chains = [...wanted.keys()].filter((h) => !prev.has(h)).map((h) => { const c = [h]; while (next.has(c[c.length - 1])) c.push(next.get(c[c.length - 1])); return c; });

  // From each chain's end (and the car) to every chain's start (and the place to end up)
  const work = { dist: new Float64Array(net.segCount * 2).fill(Infinity), prev: new Int32Array(net.segCount * 2), touched: [] };
  const where = (p) => {
    if (!p) return [];
    const [x, y] = proj.toXY(p.lat, p.lon), q = net.snapCar(x, y, p.heading ?? null, 80);
    if (!q) return [];
    const len = net.sLen[q.h >> 1], out = [{ h: q.h, c: q.remain }];
    if (p.heading == null && net.allowed(q.h ^ 1)) out.push({ h: q.h ^ 1, c: len - q.remain });      // standing still: either way
    return out;
  };
  const starts = where(car), stops = where(stop);
  const leave = (c) => [{ h: c[c.length - 1], c: 0 }], xy = (n) => [net.X[n], net.Y[n]];
  const stopXY = stop && proj.toXY(stop.lat, stop.lon);
  // Not worked out (yet): no nearer than the ones that were, and about twice as far as the crow flies
  const guess = (p, q, upTo) => Math.max(upTo, 2 * Math.hypot(p[0] - q[0], p[1] - q[1]));
  let order, drawn = Date.now();
  const breathe = async (part) => { if (rest && Date.now() - drawn > 60) { await rest(part); drawn = Date.now(); } };
  for (;;) {
    const K = chains.length, goals = new Map(), D = new Float64Array(K * K), startC = new Float64Array(K), endC = new Float64Array(K);
    chains.forEach((c, i) => goals.set(c[0], i));
    let extra = K;                                      // the place to end up is one more to look for
    const stopAt = stops.map((q) => { if (goals.has(q.h)) return goals.get(q.h); goals.set(q.h, extra); return extra++; });
    const heads = chains.map((c) => xy(net.tail(c[0]))), tails = chains.map((c) => xy(net.head(c[c.length - 1])));
    // Row i of D, and how far it is from there to the end: worked out, or (for now) a guess. Once worked out, it stays.
    const known = new Uint8Array(K * (K + 1));
    const row = (i, enough, must = -1) => {
      const r = reach(net, leave(chains[i]), goals, extra, work, enough, must);
      const cost = (c, at) => (c < Infinity ? c : r.all ? NO_WAY : guess(tails[i], at, r.upTo));
      for (let j = 0; j < K; j++) {
        if (i === j || known[i * (K + 1) + j]) continue;
        D[i * K + j] = cost(r.enter[j], heads[j]);
        if (r.all || r.enter[j] < Infinity) known[i * (K + 1) + j] = 1;
      }
      if (!stopAt.length || known[i * (K + 1) + K]) return;
      const end = Math.min(...stopAt.map((g) => r.enter[g]));
      endC[i] = cost(end, stopXY);
      if (r.all || end < Infinity) known[i * (K + 1) + K] = 1;
    };
    if (starts.length) {
      const r = reach(net, starts, goals, extra, work);
      for (let j = 0; j < K; j++) startC[j] = Math.min(NO_WAY, r.enter[j]);
      // No way to any of them from where the car stands (a yard the street map doesn't join up): start wherever is best
      if (startC.every((c) => c >= NO_WAY)) { starts.length = 0; startC.fill(0); }
    }
    for (let i = 0; i < K; i++) { row(i, K > NEIGHBOURS + 2 ? NEIGHBOURS : extra); await breathe(0.05 + 0.6 * (i + 1) / K); }
    for (let round = 0; ; round++) {                    // a hop the order uses but was only guessed: work it out, and look again
      order = bestOrder(K, startC, D, endC);
      const open = order.map((i, q) => [i, q < K - 1 ? order[q + 1] : K]).filter(([i, j]) => !known[i * (K + 1) + j] && (j < K || stopAt.length));
      if (!open.length) break;
      for (const [i, j] of open) { row(i, NEIGHBOURS, j < K ? j : stopAt[0]); await breathe(0.65 + 0.3 * (1 - 1 / (round + 2))); }
    }
    // A street no legal way leads to is left out, and the rest planned again
    const bad = order.findIndex((j, q) => (q ? D[order[q - 1] * K + j] : startC[j]) >= NO_WAY);
    if (bad < 0 || K === 1) break;
    const i = order[Math.max(0, bad - 1)], j = order[bad];
    // which of the two is cut off? the one that fewer of the others can be reached from, or can reach
    const links = (x) => chains.reduce((c, _, y) => c + (y !== x && D[x * K + y] < NO_WAY ? 1 : 0) + (y !== x && D[y * K + x] < NO_WAY ? 1 : 0), 0);
    const drop = chains[bad && links(i) < links(j) ? i : j];
    chains = chains.filter((c) => c !== drop);
  }

  // The whole drive, street by street: each chain, then the way to the next
  const halves = [], own = [];
  const drive = (list, chain) => { for (const h of list) { halves.push(h); own.push(chain); } };
  order.forEach((j, i) => {
    if (i) drive(reach(net, leave(chains[order[i - 1]]), new Map([[chains[j][0], 0]]), 1, work).path(0).slice(1), false);
    drive(chains[j], true);
  });
  let toStart = null;
  if (starts.length) {
    const way = reach(net, starts, new Map([[halves[0], 0]]), 1, work).path(0), first = starts.find((q) => q.h === way[0]);
    toStart = way.length ? Math.round(way.slice(1).reduce((t, h) => t + net.sLen[h >> 1], first ? first.c : 0)) : null;
  }

  // What has to be driven of it: each gap's part of each of its streets, where the drive comes for it (not where it
  // happens to pass on its way to another, or one gap would be in two places); a street that was left out, if it
  // is passed all the same
  const need = [], done = new Set(), lastOf = new Map(), planned = new Set(chains.flat());
  let a = 0;
  for (const [i, h] of halves.entries()) {
    const len = net.sLen[h >> 1];
    if (wanted.has(h) && !done.has(h) && (own[i] || !planned.has(h))) {
      done.add(h);
      for (const { gi, lo, hi } of wanted.get(h)) {
        const last = lastOf.get(gi);
        if (last && a + lo - last[1] < 1) last[1] = Math.max(last[1], a + hi);
        else if (hi - lo > 0.5) { const q = [a + lo, a + hi, gi]; need.push(q); lastOf.set(gi, q); }
      }
    }
    a += len;
  }
  need.sort((p, q) => p[0] - q[0]);
  const driven = new Set(need.map((q) => q[2]));

  const line = [net.tail(halves[0]), ...halves.map((h) => net.head(h))].map((p) => { const [la, lo] = proj.toLL(net.X[p], net.Y[p]); return [+lo.toFixed(6), +la.toFixed(6)]; });
  const text = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="STS NAV gap sweep" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${xml(name)}</name></metadata>\n<trk><name>${xml(name)}</name><trkseg>\n`
    + line.map(([lo, la]) => `<trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}"/>`).join('\n')
    + '\n</trkseg></trk>\n</gpx>\n';
  if (rest) await rest(1);
  return { text, line, need: need.map(([p, q, g]) => [Math.round(p * 10) / 10, Math.round(q * 10) / 10, g]), total: a,
    gaps: driven.size, metres: gaps.reduce((t, g, i) => t + (driven.has(i) ? g.m : 0), 0), lost: gaps.length - driven.size, toStart };
}
