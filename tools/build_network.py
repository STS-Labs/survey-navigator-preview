"""Build a city's street data (data/tbilisi-net.json, data/batumi-net.json): the drivable OpenStreetMap
street network the navigator snaps routes to.

Usage:  uv run --with osmium python -I tools/build_network.py <georgia.osm.pbf> data/tbilisi-net.json
        uv run --with osmium python -I tools/build_network.py <georgia.osm.pbf> data/batumi-net.json --area batumi
        (or --bbox W,S,E,N for any other box)

Keeps every way a car can use (plus service roads, which survey routes do drive), with
name, one-way, roundabout and access flags, the node-via turn restrictions inside the box, and the
nodes a car cannot drive through (gates, lift gates, bollards, chains, blocks...; see BARRIERS).
"""
import argparse, json, os
import osmium

AREAS = {                                        # S, W, N, E
    "tbilisi": (41.60, 44.60, 41.86, 45.10),     # Tbilisi, generous
    "batumi": (41.50, 41.53, 41.75, 41.77),      # Batumi with Kobuleti road, Makhinjauri and Gonio
}
CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
           "living_street", "service", "motorway_link", "trunk_link", "primary_link",
           "secondary_link", "tertiary_link", "road"]
CLS = {c: i for i, c in enumerate(CLASSES)}
NO_ACCESS = {"no", "private"}
RESTR = {"no_left_turn": 1, "no_right_turn": 2, "no_straight_on": 3, "no_u_turn": 4,
         "only_left_turn": 5, "only_right_turn": 6, "only_straight_on": 7, "no_entry": 8, "no_exit": 9}
# Barrier nodes that close the street to a car: the way back after a missed turn never drives through one
# (it may still turn round in front of it). Open only where the node itself lets cars through.
BARRIERS = {"gate", "lift_gate", "swing_gate", "bollard", "chain", "block", "jersey_barrier"}
CAR_OPEN = {"yes", "permissive", "designated"}

ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
ap.add_argument("pbf")
ap.add_argument("out")
ap.add_argument("--area", choices=sorted(AREAS), default="tbilisi")
ap.add_argument("--bbox", help="W,S,E,N in degrees (instead of --area)")
args = ap.parse_args()
if args.bbox:
    W, S, E, N = (float(v) for v in args.bbox.split(","))
else:
    S, W, N, E = AREAS[args.area]
pbf, out = args.pbf, args.out
ways, restr, barrier_nodes = [], [], {}


def closed_to_cars(t):
    """A barrier node closes the street unless its most specific access tag lets cars through."""
    for key in ("motorcar", "motor_vehicle", "vehicle", "access"):
        if key in t:
            return t[key] not in CAR_OPEN
    return True


class Reader(osmium.SimpleHandler):
    def node(self, n):
        kind = n.tags.get("barrier")
        if kind in BARRIERS:
            barrier_nodes[n.id] = closed_to_cars(n.tags)

    def way(self, w):
        hw = w.tags.get("highway")
        if hw not in CLS:
            return
        try:
            locs = [(n.ref, round(n.location.lat, 7), round(n.location.lon, 7)) for n in w.nodes]
        except osmium.InvalidLocationError:
            return
        if len(locs) < 2 or not any(S <= la <= N and W <= lo <= E for _, la, lo in locs):
            return
        t = w.tags
        ow = t.get("oneway", "")
        junction = t.get("junction", "")
        if ow in ("yes", "1", "true"):
            oneway = 1
        elif ow in ("-1", "reverse"):
            oneway = -1
        elif ow == "no":
            oneway = 0
        else:
            oneway = 1 if (hw == "motorway" or junction in ("roundabout", "circular")) else 0
        denied = (t.get("access") in NO_ACCESS or t.get("motor_vehicle") in NO_ACCESS
                  or t.get("motorcar") in NO_ACCESS or t.get("vehicle") in NO_ACCESS)
        minor = hw == "service" and t.get("service") in ("parking_aisle", "driveway", "drive-through")
        ways.append({"id": w.id, "cls": CLS[hw], "oneway": oneway,
                     "round": junction in ("roundabout", "circular"), "denied": denied, "minor": minor,
                     "name": t.get("name", ""), "en": t.get("name:en", ""), "ref": t.get("ref", ""),
                     "nodes": locs})

    def relation(self, r):
        kind = r.tags.get("restriction") or r.tags.get("restriction:motorcar")
        if r.tags.get("type") != "restriction" or kind not in RESTR:
            return
        frm = [m.ref for m in r.members if m.role == "from" and m.type == "w"]
        to = [m.ref for m in r.members if m.role == "to" and m.type == "w"]
        via = [m.ref for m in r.members if m.role == "via" and m.type == "n"]
        if len(frm) == 1 and len(to) == 1 and len(via) == 1:   # via-way restrictions are rare; skipped
            restr.append((frm[0], via[0], to[0], RESTR[kind]))


Reader().apply_file(pbf, locations=True)

# Number the nodes we keep, then write everything as small integers.
node_idx, node_xy = {}, []
for w in ways:
    for ref, la, lo in w["nodes"]:
        if ref not in node_idx:
            node_idx[ref] = len(node_xy)
            node_xy.append((round(lo * 1e6), round(la * 1e6)))
flat, px, py = [], 0, 0
for x, y in node_xy:
    flat += [x - px, y - py]
    px, py = x, y

names = [""]
name_id = {"": 0}
def nid(s):
    if s not in name_id:
        name_id[s] = len(names)
        names.append(s)
    return name_id[s]

way_index = {}
way_rows = []
for i, w in enumerate(ways):
    way_index[w["id"]] = i
    flags = (w["cls"] | ((w["oneway"] + 1) << 4) | (int(w["round"]) << 6)
             | (int(w["denied"]) << 7) | (int(w["minor"]) << 8))
    refs = [node_idx[ref] for ref, _, _ in w["nodes"]]
    deltas, prev = [], 0
    for r in refs:
        deltas.append(r - prev)
        prev = r
    way_rows.append([flags, nid(w["name"]), nid(w["en"]), nid(w["ref"])] + deltas)

restr_rows = [[way_index[f], node_idx[v], way_index[t], k] for f, v, t, k in restr
              if f in way_index and t in way_index and v in node_idx]

# Closed barriers on the kept streets: sorted node numbers, each written as the step from the one before
closed = sorted(node_idx[ref] for ref, shut in barrier_nodes.items() if shut and ref in node_idx)
open_kept = sum(1 for ref, shut in barrier_nodes.items() if not shut and ref in node_idx)
closed_set = set(closed)
gated_ways = sum(1 for w in ways if any(node_idx[ref] in closed_set for ref, _, _ in w["nodes"]))
barrier_rows, prev = [], 0
for n in closed:
    barrier_rows.append(n - prev)
    prev = n

doc = {
    "v": 1,
    "source": f"OpenStreetMap contributors (ODbL), Geofabrik extract {os.path.basename(pbf)}",
    "bbox": [W, S, E, N],
    "classes": CLASSES,
    "restrictionKinds": {v: k for k, v in RESTR.items()},
    "nodes": flat,
    "names": names,
    "ways": way_rows,
    "restrictions": restr_rows,
    "barriers": barrier_rows,
}
with open(out, "w", encoding="utf-8") as f:
    json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
print(f"{len(ways)} ways, {len(node_xy)} nodes, {len(names)} names, {len(restr_rows)} restrictions, "
      f"{len(closed)} closed barriers on {gated_ways} streets ({open_kept} barriers tagged open to cars kept open), "
      f"{os.path.getsize(out) / 1e6:.2f} MB")
