"""Build data/batumi-lots.json: the parking lots of Batumi, for the map layer.

Usage:  python3 -I tools/build_batumi_lots.py <parkings_2gis.geojson> data/batumi-lots.json

The GeoJSON is Data's export of 2GIS (batumi_parking_2gis_2026-11-30.zip, on Drop, 8 Dec 2026): every
parking lot 2GIS has mapped from Sarpi to Mtsvane Kontskhi, from the 2GIS Places API on 30 Nov 2026.
Data (c) 2GIS. One feature per lot: its outline where 2GIS has one, otherwise its marker (mostly the
entrance of an underground car park). Bicycle parkings are left out: the map is for drivers.

Output: the format of data/tbilisi-lots.json (tools/build_lots.py), with two more kinds of row:
  [ev, x, y]                               a lot without an outline, drawn as a dot
  [ev, [x0, y0, dx1, dy1, ...], [...]]     a lot with a building cut out: one list per ring, the outline first
ev = 1 where 2GIS lists EV charging spaces or the lot is for electric cars only, otherwise 0.
Outlines are wound anticlockwise and holes clockwise: MapLibre takes a ring wound against the outline as a hole.
"""
import json, sys

Q = 1e6

src, out = sys.argv[1], sys.argv[2]
with open(src, encoding="utf-8") as f:
    features = json.load(f)["features"]


def ring_of(coords):
    ring = []
    for c in coords:
        p = (round(c[0] * Q), round(c[1] * Q))
        if not ring or ring[-1] != p:
            ring.append(p)
    if ring[0] == ring[-1]:
        ring.pop()
    if len(ring) < 3:
        raise SystemExit("a lot with fewer than 3 corners")
    return ring


def area2(ring):
    """Twice the signed area: above 0 when the ring runs anticlockwise."""
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))


def inside(p, ring):
    x, y, hit = p[0], p[1], False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            hit = not hit
    return hit


lots, bikes = [], 0
for f in features:
    p, g = f["properties"], f["geometry"]
    if p.get("purpose") == "bike":
        bikes += 1
        continue
    ev = 1 if (p.get("sp_ev") or 0) > 0 or p.get("access") == "emobile_only" else 0
    if g["type"] == "Point":
        lots.append((ev, [[(round(g["coordinates"][0] * Q), round(g["coordinates"][1] * Q))]]))
    elif g["type"] == "Polygon":
        rings = [ring_of(r) for r in g["coordinates"]]
        rings = [r if (area2(r) > 0) == (i == 0) else r[::-1] for i, r in enumerate(rings)]
        for hole in rings[1:]:
            mx = sum(x for x, _ in hole) / len(hole)
            my = sum(y for _, y in hole) / len(hole)
            if not inside((mx, my), rings[0]):
                raise SystemExit(f"lot {p.get('id')}: a hole outside its outline")
        lots.append((ev, rings))
    else:
        raise SystemExit(f"lot {p.get('id')}: a {g['type']}, not expected")

ox = min(x for _, rings in lots for r in rings for x, _ in r)
oy = min(y for _, rings in lots for r in rings for _, y in r)


def flat(ring):
    row = [ring[0][0] - ox, ring[0][1] - oy]
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        row += [x2 - x1, y2 - y1]
    return row


rows = []
for ev, rings in lots:
    rows.append([ev] + flat(rings[0]) if len(rings) == 1 else [ev] + [flat(r) for r in rings])

with open(out, "w") as f:
    f.write('{"o":[%s,%s],"lots":[\n' % (ox / Q, oy / Q))
    f.write(",\n".join(json.dumps(r, separators=(",", ":")) for r in rows))
    f.write("\n]}\n")

dots = sum(1 for _, rings in lots if len(rings[0]) == 1)
holed = sum(1 for _, rings in lots if len(rings) > 1)
print(f"{len(lots)} lots: {len(lots) - dots} outlines ({holed} with a hole), {dots} dots, "
      f"{sum(ev for ev, _ in lots)} with EV; {bikes} bicycle parkings left out")
