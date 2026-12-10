// The parking lots, shown on the map at all times so the driver sees where each lot is and on which side of
// the street: in Tbilisi all 3,259 lots of the parking survey (data/tbilisi-lots.json, tools/build_lots.py),
// in Batumi the 1,103 car parks 2GIS has mapped (data/batumi-lots.json, tools/build_batumi_lots.py, (1.16)).

export const LOTS_FILES = ['data/tbilisi-lots.json', 'data/batumi-lots.json'];

// A compact file back to GeoJSON, with ev = EV chargers at the lot (0 for none). Corners are in millionths
// of a degree; a ring is its first corner from the origin, then the steps between corners, not closed.
// A row is a lot's outline [ev, x0, y0, dx1, dy1, ...], or (Batumi) a lot without an outline [ev, x, y],
// drawn as a dot, or a lot with a hole [ev, [outline], [hole], ...].
// Several lots on one outline (the floors of one car park) are all in it, and all but one marked 'again': drawn one over
// the other, their see-through colours would add up to a solid block (1.24).
export function lotsToGeoJSON(data) {
  const Q = 1e6, ox = Math.round(data.o[0] * Q), oy = Math.round(data.o[1] * Q);
  const ring = (r, i) => {
    let x = ox + r[i], y = oy + r[i + 1];
    const pts = [[x / Q, y / Q]];
    for (i += 2; i < r.length; i += 2) {
      x += r[i]; y += r[i + 1];
      pts.push([x / Q, y / Q]);
    }
    pts.push(pts[0]);
    return pts;
  };
  const drawn = new Set();
  const features = data.lots.map((row) => {
    const geometry = Array.isArray(row[1]) ? { type: 'Polygon', coordinates: row.slice(1).map((r) => ring(r, 0)) }
      : row.length === 3 ? { type: 'Point', coordinates: [(ox + row[1]) / Q, (oy + row[2]) / Q] }
      : { type: 'Polygon', coordinates: [ring(row, 1)] };
    const where = String(row.slice(1)), again = drawn.has(where) ? { again: 1 } : {};
    drawn.add(where);
    return { type: 'Feature', properties: { ev: row[0], ...again }, geometry };
  });
  return { type: 'FeatureCollection', features };
}

// Both cities in one collection; a file that can't be read leaves the other city's lots on the map
export async function loadLots() {
  const got = await Promise.allSettled(LOTS_FILES.map(async (file) => {
    const r = await fetch(file);
    if (!r.ok) throw new Error(file + ': HTTP ' + r.status);
    return lotsToGeoJSON(await r.json());
  }));
  const ok = got.filter((g) => g.status === 'fulfilled');
  if (!ok.length) throw got[0].reason;
  for (const g of got) if (g.status === 'rejected') console.warn('parking lots:', g.reason);
  return { type: 'FeatureCollection', features: ok.flatMap((g) => g.value.features) };
}
