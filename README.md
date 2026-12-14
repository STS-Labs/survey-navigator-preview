# STS NAV (Survey Navigator)

Turn-by-turn navigation on an iPhone for street-coverage routes: the kind of GPX a survey car follows
when it has to drive every street of an area, passing the same junctions several times.

Ordinary apps (OsmAnd, Google Maps) draw the whole day's line at once, so at a junction the driver sees
three or four branches and cannot tell which one is now. This app shows only the road ahead, says each
turn, never jumps to another pass of the same street, brings the driver back to the exact spot when a
turn is missed, and keeps a record of what was really driven.

## For the driver

1. Open the app's web address in Safari, then Share → Add to Home Screen.
2. Open the app: the first time, the routes are shown as tiles with their length (and how far each has got, below).
   Tap one (now **ბათუმი 1** to **ბათუმი 13**, **Turnover ტესტი**, **Turnover 6.5 კმ** and **Turnover day 2**; the Tbilisi days are hidden, see `js/days.js`);
   its card opens. Later the app starts on the card of the route last chosen. Above the card, **მარშრუტები** puts the list of
   routes in its place (and the card back), and **რუკა** opens the map. A GPX file can't be opened by hand any more (1.24).
3. Mount the phone, connect the charger, tap **ნავიგაციის დაწყება** (start navigation).
   iPhone setting: Display & Brightness → Auto-Lock → Never.

The screens are in Georgian only. The spoken instructions are recorded in Georgian (40 short clips in
`audio/ka/`, joined like "200 მეტრში" + "მოუხვიეთ მარჯვნივ"; the list is in `js/voice.js`). If a clip is
missing, the iPhone's English voice says that line instead. On iPhones with iOS 16.4 or newer the voice
also plays with the ring / silent switch on silent.

**ხმის ენა** (voice) on the start screen and in the menu switches the voice between **ქართული** (the
recordings, the default) and **English** (the iPhone's own English voice, "In 300 meters, turn right").
A tap plays a sample in the chosen voice; the choice is kept on the phone.

The survey days that have been reviewed and cleaned (`Parking_Routing/plan_clean` in Tbilisi-Parking-Study) are bundled unchanged in `data/routes/`; more are added as they are cleaned. They are cached with the app
after a successful online service-worker installation, so the day picker also works offline once
that download is complete. Each GPX keeps its own saved progress; choosing another day does not clear it.

The look is the night design approved in Figma on 14 Oct 2026 (file "Survey Navigator", page
"Design (night)"): navy map, glass cards, violet accent, fonts Inter (numbers, Latin) and Noto Sans
Georgian, both kept in `fonts/` so they work offline.

The driving screen: the instruction card top left (arrow, distance, what to do, street), and top right a
column of round buttons: menu, sound and pause (while paused it turns violet with a play sign: tap it to
continue). **Skip** (⏭) sits on its own in the bottom-left corner (bottom right when the phone is
sideways), away from the other buttons so that it is not tapped by accident; a message on the screen
pushes it up. It skips the next turn when the street is closed: the stretch goes on the missed list, the
voice says so and the message (**გამოვტოვეთ 160 მ**) offers the way back. Taps one after the other count up in that one message, and each
tap on **უკან დაბრუნება** takes the last one back (1.24). If the route passes there again later, or a sweep or another
route has driven it already, it does not go on the list and the message says so (1.19). Skip works whenever the app is leading the car
somewhere (the route, the way back to it, the way to the start or to where the drive stopped); it is grey
while waiting for GPS, while paused and on the last stretch. At the bottom a slim line with the time
left (green), km left and the time the day ends (violet), a GPS dot (green good, amber rough, red poor,
grey none) and the progress line (red marks = missed stretches). The card is orange with a tag after leaving the route, blue on the way to the
start, back to where the drive stopped or to the route after a skip (**მარშრუტისკენ**), grey while
waiting for GPS or paused.

On the map: **blue to violet** = the next 320 m, dimmer violet = the road after that, white arrow = the next
turn, **orange** = the way back after a missed turn (**blue** on the way to the start or to where the drive
stopped), **red dashes** = stretches missed so far (on a gap sweep: what is still to drive, on the right of the
street, green once driven). **Yellow areas** = the parking lots (**light blue** where the lot has EV chargers): in Tbilisi
all 3,259 lots of the survey, in Batumi the 1,103 car parks 2GIS has mapped (a **yellow dot** where 2GIS has
no outline, mostly an underground car park), always shown, drawn where they really are so the driver sees on which
side of the street each lot is. They are see-through, with a thin outline, so that the street shows under them (1.24),
and the route line goes over them. The map can be moved and zoomed with the fingers at any
time; the violet re-centre button (bottom right, shown only while the map is moved away) brings it back to
the car, and it also comes back by itself after 20 seconds.

Menu: pause navigation (a break: GPS off, nothing recorded; continue when ready), continue from where I am,
go back one turn, the day's notes (below), the missed list, **გამოტოვებულების გავლა** (sweep the gaps, below),
practice drive (simulation), finish the day and send the report, stop. The menu
closes with a tap above it or by pulling it down (a short pull springs back). Nothing has to be sent by hand: the driven and
missed streets go to the database by themselves, the GPS track with the day's report.

## The progress line (1.21)

It moves with every GPS reading, about once a second: the car's place along the day's route, not the metres driven.
One pixel is a long way: on an iPhone 240 m of a day of 87 km, 110 m of the 6.5 km Turnover day. The red marks are
drawn again every 10 s, as long as the missed stretches really are; stretches under 25 m are left out.

- **When the app saw nothing of the car** (closed, or another app in front) it looks for it on the route again: where
  it was, else where it can have come to in that time at its pace so far. Up to 15 minutes, on a loop 30; after
  longer it was a break. Right again within about 100 m of driving, in the rare case that the street comes twice in the plan after the
  next turn. **Pause** and stopping the navigation are breaks too, never driving.
- **When streets are left out**, the car is found anywhere on the rest of the route once it has followed it long
  enough: 150 m with a turn, or 500 m, within 3 km; up to 4 km of driving for a place far ahead, because a way round
  (lunch, fuel) uses streets the plan has for later. Before 1.21 nothing further than 3 km ahead was ever found, and
  the line stood still or ran a lap behind.
- **A loop driven several times** (the Turnover days; the app sees it by itself): the line is divided into laps and
  says which one it is, **წრე 3/6**. Each lap counts for itself, in the report and in the database too; before 1.21
  one lap counted as all of them. A whole lap more or less looks the same to the GPS: after a long time without it the app works
  the lap out from the time and says so, and in the menu **−** and **+** put it right.
- **The time left** counts the stops at lights and in traffic since 1.21 (not breaks over 3 minutes).

The progress is kept on the phone, every 8 s and when the app is closed, for each route; only starting the route again from
the beginning deletes it, never an update of the app. A phone keeps about 5 MB for the app. When that is full, the GPS
tracks of other days give up every second point, so that the progress and the notes are always kept (1.21).

## How far each day has got (1.23, 1.26)

The green percentage on a Batumi day's tile, and on its card once it is opened (**გავლილია 99%**, with the route green on the
small map up to there): the place **გაგრძელება** goes on from (next section), where the car that has come furthest along the
route stopped, on whichever phone. The same on every phone; this phone's own place counts at once.

- **Missed streets don't hold it back** (since 1.26, decided on 13 Dec 2026). Until then it was the part of the route the drives
  had taken, so every street a car passed by kept the day lower, and it didn't agree with where the day went on. Missed streets
  stay on the driver's missed list and red on the map, for a gap sweep.
- **100%** once a car has come to the route's end (within 30 m of it: a car that arrives stops within 15 m); until then 99% at
  most. Only the day's own drives count, by its name or its file; practice drives never do.
- **How fresh:** the start screen reads the drives when the app is opened or comes back to the front, and every 3 minutes. A
  phone on the road sends its own about every 2 minutes, and at once when the drive is stopped or paused or the app goes into
  the background. This phone's drives count at once. Without internet the last copy is
  shown, and a phone that has never read the database shows no percentage rather than 0%.
- **The Turnover loops** don't have it: in the database one lap looks like another. Their tiles show how far this phone is, in
  violet, as every tile did before 1.23. Nor do the Tbilisi days (driven before the database had the drives).
- A day added to `js/days.js` gets its percentage by itself. When a day's file is replaced under the same name, where a drive of
  the old file stopped is worked out on the new one from its lines.

## Going on where the last drive stopped (1.23)

On a Batumi day **გაგრძელება** goes on from the white dot on the small map (until 1.24 the button said the kilometre too).
That is where the car that has come furthest was last driving the route, on whichever phone. So it works on another phone too,
and on one that has lost its progress. The app leads to that place, and the route goes on from there.

- **Never back to a missed stretch:** the camera may have filmed it while the app was in the background. Missed stretches stay on
  the list and red on the map, where they can be driven as a gap sweep.
- **The percentage is this place** since 1.26. Until then they didn't agree: on 10 Dec ბათუმი 1 was left at km 17.1 of 87.1
  (20% of the way) with 25% of it driven, because the route comes back later to streets the car had already been along.
- **Two places** are offered when another phone has come at least 300 m further than this one: first where the last car stopped,
  under it where this phone did. What lies between was the other phone's to drive, so it isn't on this phone's missed list.
- **Started again from the beginning:** after 100 m the phone's own new drive comes first and the last car's place second. A
  restart by mistake loses nothing, and takes no other phone back.
- **Only driving moves it:** skipping turns, or **გაგრძელება იქიდან, სადაც ვარ** with the car standing, changes nothing for the others.
- **What the app can't know** is where the car went after the app was put in the background for good. The button then leads to
  the last place the app saw. If the car filmed further than that, drive to where it really stopped and choose **გაგრძელება
  იქიდან, სადაც ვარ** in the menu; the stretch between goes on the missed list.
- **How other phones know:** each drive in the database says where its car last was (`supabase/README.md`). For drives made before
  1.23 it is worked out from their lines: the first place on the route that is neither driven nor on the missed list. Without
  internet the last copy is used.
- **The Turnover loops** and the Tbilisi days go on from this phone's own progress only, as before.

## Driver notes

The driver can leave a note at a spot on the route: a closed street, a good place for a parking lot (green, since
1.26 instead of roadworks, first on the card), a parking lot that can't be seen, a new lot, no lot, or anything
else. The office gets it within seconds, with the place, the voice and the type, and searches all notes in Supabase
(see `supabase/README.md`). Roadworks notes made before stay as they are. The green type needs the database's 1.26
update; until it has run, such a note waits on the phone and goes out by itself afterwards.

- **The pink pin button** (bottom right) drops a pin where the car is (on the route line while the car is on
  the route) and starts recording. Talk; it saves by itself after 8 seconds of quiet (at most 30 seconds),
  or tap **შენახვა**. A type can be tapped while talking. **წაშლა** throws the note away. Without the
  microphone (refused, or no answer in 12 seconds) the note is kept with its place and type only.
- After saving, **შენიშვნა N შენახულია** offers **წაშლა** for 15 seconds, and a delete offers
  **აღდგენა** (undo) for 15 seconds.
- A tap on a pin, or on the note in the menu, opens the note: its voice, its text, the km and the street.
  **ტექსტის დამატება** (typing) works only while the car stands still or navigation is paused; it
  closes when the car moves off, keeping what was typed.
- Coming back to a note's spot later in the day (another pass of the same street), a pink chip under the
  turn card shows the note's type and how far it is, with one soft chime. A tap plays the note.
- **სახელი** (the phone's name) on the start screen (e.g. "მანქანა 2") goes with every note and report, so that
  the office knows which car it came from.
- Notes made on a practice drive are never sent, and go when the practice ends.

Every phone's notes (1.15). Each phone also reads back what the other phones sent, so that every car sees
every note:

- **რუკა** (the map; until 1.17 the notes map) is at the top of the start screen, next to **მარშრუტები**. It opens the map
  without a route, with every note on it (below), the parking lots and the coverage (next section). A tap
  on a pin opens the note to read and listen to: its type, the phone that made it, when, the route, km and
  street. Notes are changed only while driving their route, on the phone that made them. The arrow goes back.
- **Deleting a note on the map** (1.19): a note put by accident, or not needed any more. Tap its pin, then
  **წაშლა**; **აღდგენა** (undo) is offered for 15 seconds. Any phone can delete any note. Another phone's goes
  from everyone's map at once, so that needs the internet. Nothing is lost: the database keeps a deleted note,
  with the phone that deleted it, and the office can bring it back (`supabase/README.md`). Other phones' notes
  can be deleted once the database has its 1.19 update; until then the card says so.
- The map shows every note there is, however old (1.24; the newest 2,000, should there ever be more), this phone's
  in pink, other phones' in a lighter pink, those the office marked done fainter.
- While driving, other phones' notes along the route (from the last 30 days) are lighter pins, and come up
  under the turn card like the phone's own, but not those marked done. A tap plays the note's voice.
- The notes are read when the app opens, when the map opens, and every 3 minutes while driving or on the
  map. Without a connection the last copy is shown; the voice of a note not heard before then needs the
  internet.
- Decided on 8 Dec 2026: anyone with the app can see the notes. The app and its key are public, so anyone
  who finds the app can read the notes and play their voice, and since 1.19 mark them deleted (never remove
  them for good); the database still gives out nothing else (`supabase/README.md`).

The map (1.17). Everything on one map, each a layer:

- **Layers.** The button at the top right opens the layers card: **შენიშვნები** (notes), **ავტოსადგომები** (the
  parking lots: yellow, light blue with EV chargers), **დაფარვა** (coverage) and **მარშრუტი** (a route, 1.27), each
  with what it holds in the city in view: the notes, the lots, the km driven (a street driven twice, or both ways,
  counts once), and the route chosen. One tap
  anywhere on a row switches it on or off; the choice is kept on the phone. A tap on the map or on the button closes
  the card. Only when the notes or the coverage could not be read does it say so. While driving, the lots are
  always shown and the coverage never, whatever the map screen's choice.
- **Coverage.** Green: the stretches of a route a phone has driven; dashed red: the stretches a drive passed
  by and no drive has driven since. Every phone's drives together. Since 1.19 each drive lies on its own side
  of the street, the right-hand kerb, the one the camera sees: a street driven both ways is green on both
  sides, and one driven only the other way stays red. A drive of less than 100 m (the app tried at a desk)
  leaves no red. Each phone sends its coverage about every 2 minutes while driving and when the drive
  stops (practice drives never). Only lines of the planned route are sent, never the GPS track, so the way to
  the start or home is never in it. Days driven before 1.17 are worked out once from the phone's saved
  progress. Without the database (or before its coverage part is set up, `supabase/README.md`) a phone
  shows its own drives only, and says so in the layers card.
- **Route** (1.27). With **მარშრუტი** on, the layers card lists the days; a tap on one closes the card and shows
  that day's whole route: blue, with arrows the way it is driven, a blue dot where it starts and a white one where it
  ends. The choice is kept, and while the layer is on the map opens on that route. Nothing is driven or changed by it.
- **თბილისი** / **ბათუმი** at the top go to that city. The map opens on the city last looked at, or on the route.

Sending. Each note goes out 16 seconds after its last change (so that an undo never reaches the office),
voice clip first. Without a connection it waits: 15 seconds, then less often, up to every 5 minutes, and at
once when the connection comes back or the app is opened again. Nothing is lost when the app is closed: the
notes are in the phone's storage, the voice clips in its database (IndexedDB). The menu shows what is still
waiting (**გასაგზავნია: 2 · ინტერნეტის მოლოდინი**) and offers **ახლავე გაგზავნა** (send now).
**დღის დასრულება და ანგარიშის გაგზავნა** (menu) sends the day report: driven km, coverage, the missed
stretches, the number of notes, and the driven track and missed stretches as GPX. It also goes by itself
when the route is driven to the end.

Where they go is set in `js/config.js`: the Supabase project's address and its publishable key, now those of
the project **sts-nav**. Both are public by design (the key can send, and read back the notes, nothing more).
Without them, notes stay on the phone and the menu says so. Each phone makes up its own secret key on first use, so that
only that phone can change what it sent; drivers don't sign in.

## The gap sweep (1.19)

**გამოტოვებულების გავლა** turns the missed stretches into one short drive, with the turns and the voice of any
day's route. It is offered in three places:

- **In the driving menu**, under the missed list (at the top of the menu once the day is driven): this day's
  gaps. The drive ends where the day goes on, if it isn't over.
- **On the start screen**: a tap on the day's red line (**გამოტოვებული მონაკვეთები: …**) opens the map with
  the same plan on it.
- **On the map**, the button at the bottom: every gap on the screen, every phone's drives together. Zoom out
  for a whole district (at most 150 gaps at once).

The plan comes first: how many stretches and metres, how long the drive is, about how much time it takes, and how
far away it starts. **დაწყება** starts it. The dashed red lies on the right of the street and turns green behind
the car; the red chip under the turn card says how many gaps are left and how far the next one is. Between two
gaps only the next gap matters: taking another street there, or skipping a turn, leaves nothing out. A gap that
is skipped stays on the list. Once the last one is driven, the sweep is over and its report goes out. The menu
and the start screen then lead back to the day (**დაბრუნება: …**), which goes on where it stopped.

What counts as a gap:

- at least 25 m of a route that a drive passed by, and that no drive has driven since **in the same
  direction**: driven the other way, the camera saw the other kerb;
- on a day's own list, not what the rest of the day passes again, and not what a sweep or another route has
  driven. Other drives of the same day don't count there: a day driven again is wanted whole. The map counts
  every drive, and knows nothing of what the day will still do;
- the app knows where the car drove, not what the camera recorded: a street driven with the camera off is
  green.

A sweep started on a practice drive is practice too: nothing of it is kept or sent.

## How it works

| Step | What happens | Where |
| --- | --- | --- |
| Read the GPX | track points (or route points) in file order | `js/core.js` `parseGpx` |
| Match to streets | every point is placed on the OpenStreetMap street network; gaps between points are filled along the streets | `buildRoute` |
| Turn list | at each junction: turn if the route turns and another street leaves there; *keep left/right* at forks; roundabouts get one instruction with the exit number; U-turns at the turn-back point | `detectManeuvers` |
| Where am I | each GPS fix is matched only to the part of the route the car could have reached since the last fix, so a later pass of the same street never wins; past a U-turn (a dead end, turning round in a street) only once the car has been seen driving up to it, so the way out of a lane is not mistaken for the way in | `Navigator.update` |
| Missed a turn | legal way back (one-way streets, OSM turn bans, closed gates and bollards where the street data lists them, U-turns discouraged) to the junction where the car left; a car that drove up a one-way to a closed barrier turns round there and goes back out against the one-way to the junction it came in by (only there, at most 60 m) | `findWayBack` |
| Coverage | the route is kept in 10 m pieces, ticked off from the car's own GPS track; anything behind the car not ticked is on the missed list | `Navigator.coverage` |
| Gap sweep | each gap's streets are found again on the street network, put in order (the shortest order there is up to 11 gaps, close to it beyond) and joined by the shortest legal ways; the result is a GPX like any day's, with a note of which parts have to be driven | `js/sweep.js` |
| How far a day has got | where each of its drives stopped, as the phone said or worked out from the drive's lines; the furthest of them, or this phone's own place if that is further | `reachOf` in `js/done.js`, `reachHere` in `js/app.js` |
| Going on where the last drive stopped | the furthest place where a phone's car was last surely driving the route, from its drive in the database; a phone that takes over there leaves what lies before it to the other one | `stops` in `js/app.js`, `stopOf` in `js/done.js`, `Navigator.takeOver` |
| Coverage for the map | the ticked pieces joined into stretches, as lines of the route kept within 2 m and packed in 1e-5 degree steps (a whole day: 5-10 KB) | `drivenRanges`, `packLine` |

Street data, one file per city: `data/tbilisi-net.json` (3.9 MB, 1.3 MB compressed) and
`data/batumi-net.json` (1.3 MB, 0.44 MB compressed), all drivable OpenStreetMap streets with names, one-way
flags and turn restrictions. A route uses the file whose box holds all of it (`NETS` in `js/app.js`, the same
boxes as the files' own `bbox`); only that city's file is kept in memory. The Batumi file also lists the
closed barriers (gates, lift gates, bollards, chains, blocks, swing gates, jersey barriers, unless the node is
tagged open to cars): the way back after a missed turn never drives through one, except where the day's own
route does (the plan takes the car through there anyway). Files without the list (Tbilisi's) work as before.
Map tiles: OpenFreeMap. All of it is kept on the phone by `sw.js`, so a dead spot does not stop navigation.
Outside both boxes the app still works, with arrows from the line's shape only.

## Rebuilding the parking lots

```bash
unzip parking-lots-navigator-app.kmz doc.kml -d /tmp/lots
python3 -I tools/build_lots.py /tmp/lots/doc.kml data/tbilisi-lots.json
```

The KML is Zuka's `Export_Output_Dissolve` (26 Nov 2026): lot polygons by EL_DAMTENI (EV chargers), the
dissolve's sliver LineStrings dropped. The output keeps every corner to 0.1 m (136 KB, 52 KB compressed).

```bash
unzip batumi_parking_2gis_2026-11-30.zip -d /tmp/batumi-lots
python3 -I tools/build_batumi_lots.py /tmp/batumi-lots/batumi_parking_2gis_2026-11-30/parkings_2gis.geojson data/batumi-lots.json
```

Batumi's lots are Data's export of 2GIS (Places API, 30 Nov 2026; on Drop, 8 Dec 2026): 983 outlines (three
with a building cut out) and 120 lots 2GIS knows only as a point, drawn as dots; the 26 bicycle parkings are
left out. Light blue where 2GIS lists EV charging spaces or the lot is for electric cars only (5 lots). Six outlines
hold more than one lot (the floors of a car park, one of them five): all are counted, and the outline is drawn once. Same
format as Tbilisi's, every corner to 0.1 m (58 KB, 24 KB compressed). The app loads both cities' lots.

## Rebuilding the street data

```bash
uv run --with osmium python -I tools/build_network.py <georgia.osm.pbf> data/tbilisi-net.json
uv run --with osmium python -I tools/build_network.py <georgia.osm.pbf> data/batumi-net.json --area batumi
```

`--area` picks the box (`tbilisi`, the default: lon 44.60–45.10, lat 41.60–41.86; `batumi`: lon 41.53–41.77,
lat 41.50–41.75); `--bbox W,S,E,N` gives any other. A new box also goes into `NETS` in `js/app.js` and the
file into `sw.js`. Get the extract from https://download.geofabrik.de/europe/georgia-latest.osm.pbf.
`batumi-net.json` (7 Dec 2026) is built from `georgia-261116.osm.pbf` (sha256 9bfac973…cdfd20), the extract
the Batumi route planner uses, so the planned route points sit on its nodes: 13,046 ways, 93,455 nodes,
676 turn restrictions, 823 closed barriers on 826 streets. `tbilisi-net.json` is older (georgia-latest).

## Making a test route

```bash
node tools/make_route.mjs places.json test.gpx
```

`places.json` lists the stops in order: `{"name": "...", "points": [{"name": "...", "lat": 41.72, "lon": 44.71, "street": "optional OSM street name"}]}`.
Each stop is placed on the nearest drivable street (or on the named one), and the legs between stops follow
legal turns on real streets: no U-turns in the street, service roads and yards only where a stop is.

## Checks

```bash
node tests/route_check.mjs day.gpx data/tbilisi-net.json      # matching and turn-list numbers
node tests/plan_check.mjs day.gpx data/tbilisi-net.json       # wrong-way, banned turns, private streets, U-turns
timeout 300 node tests/drive_test.mjs day.gpx data/tbilisi-net.json   # whole-day simulated drives, pass/fail
node tests/wayback_check.mjs day.gpx data/tbilisi-net.json    # a way back from every wrong street, pass/fail
node tests/junction_sheet.mjs day.gpx data/tbilisi-net.json out.html all   # one drawing per instruction
node tests/notes_test.mjs                                     # driver notes: kept, sent, retried, deleted, read back, day reports, coverage
node tests/cover_check.mjs [day.gpx] [net.json]              # coverage lines for the map: driven stretches, packed and back
node tests/done_check.mjs [day.gpx] [net.json]               # how far a day has got and where it goes on: several cars, the app in the background, every Batumi day
node tests/sweep_check.mjs                                    # the gap sweep: what is missing, the plan, and simulated drives of it
node tests/progress_check.mjs [tries]                         # the progress line: the app closed, streets left out, laps, breaks
node tests/lots_check.mjs [parkings_2gis.geojson]           # both cities' lot files; with 2GIS's file, Batumi corner by corner
```

(`data/batumi-net.json` for a Batumi day.) `route_check` exits 1 unless the whole route is matched to the
streets; `plan_check` exits 1 if the plan drives the wrong way, on a private street, through a banned turn or
(Batumi file) a closed barrier, or off the street map; both print a `FAIL` line at the end then, and nothing
more when they pass. `wayback_check` leaves the route along every other street at each instruction and asks
for the way back: it fails if more than 1 in 100 (and more than one) get none, or if one goes through a closed
barrier. `drive_test` can take long on some routes: run it with a timeout.

`drive_test` drives the whole day in simulation: clean GPS, 9 m GPS noise, a missed turn every 20
instructions, two-minute GPS gaps, and a driver who ignores the way back. The test that matters most is the
coverage audit: every metre of the route must be either really driven or on the missed list.

## Cleaning a route

The planner's routes send the car into streets only to turn round and come back. The route cleaner shows
every U-turn of a day on the map and lets you edit the route until it is smoother:

```bash
node tools/cleaner_server.mjs            # then open http://127.0.0.1:8791/cleaner/
node tests/edit_test.mjs                 # the cleaner's engine, checked on every file in data/routes
node tests/server_test.mjs               # the cleaner's server
```

Pick a day; its U-turns are listed by km and marked on the map: **dead end** (grey: the car had to turn
round at the end of a cul-de-sac), **spur** (amber: it turned round at a junction after an out-and-back)
and **mid-street** (red: it turned round on the street, or through a gap in a divided road). For each
one the tool says what the out-and-back stretch costs and whether cutting it would lose a street that no
other pass of the day covers (coverage is counted per mapped street piece, either direction).

Four modes: **Select** (inspect; `n` / `p` step through), **Cut** (click a spur to remove the out-and-back
stretch), **Reroute** (click A, then B further along: the stretch between is replaced by a legal path along
real streets with no U-turn, previewed in green with what it loses in red, `←` `→` choose another pass
of the same street for B), **Points** (click a point to select it, drag it to move it onto a street, click on the line to add a point;
Delete removes the selection and closes the gap along the street, Alt+Delete fills it with a legal detour).
In Cut mode the click lands where the car will turn back, so a spur can be shortened instead of dropped. The **Satellite** button (or `s`) puts Esri imagery under the street names, to see whether a spur
is a street, a yard or a car park. **Parking** (or `k`) draws the city's parking bays from
`data/parking.geojson` (pink: zone A, paid; teal: ALL) with the address and number of spaces of the bay
under the cursor; rebuild that file from the Tbilisi-Parking-Study shapefile with
`sh tools/build_parking.sh [path/to/parking_09.shp]` (needs GDAL). The tool warns about lost coverage, wrong-way pieces and banned turns but never blocks an edit;
every edit can be undone. **Save** writes `data/routes/<name>_clean.gpx` (the original is never changed):
a GPX with the planned points regenerated at every instruction and the track, which the app drives like
any other file. The OsmAnd routing block of the originals is not reproduced.

The editing logic is in `js/edit.js` and has no DOM: the document is the list of vertices as the engine
snapped them to the streets, and every edit is a new vertex list plus a rebuild (65 ms for a 177 km day).
Reroutes can only use streets within about 2.7 km of the day's bounding box.

## Running it locally

Any static server, e.g. `python3 -m http.server 8790`, then http://localhost:8790. The phone needs the
app on an `https://` address for GPS and the microphone (any static host works; the app itself runs nothing
on a server, and only the driver notes go to Supabase).

To try the notes without the real database:

```bash
node tests/mock_supabase.mjs 8765 8766
```

serves the app on http://localhost:8765, sending to a stand-in for the Supabase project on port 8766 that
answers with the same checks and rules (and gives the notes back to every phone, as the notes map and the
route read them); http://localhost:8766/__mock/state shows what arrived.
`tests/notes_test.mjs` uses the same stand-in.

## Credits

Street data © OpenStreetMap contributors, available under the Open Database License (ODbL).
Batumi parking lots © 2GIS (2GIS Places API, downloaded 30 Nov 2026).
Map tiles: OpenFreeMap, OpenMapTiles. Map library: MapLibre GL JS (BSD-3-Clause, `vendor/`).
Fonts: Inter and Noto Sans Georgian (SIL Open Font License 1.1, `fonts/`).
In the app, whose map data it is and the version number stand on the loading screen, as the app or a route opens (1.24; before,
at the end of the start screen and behind an (i) on the map). OpenStreetMap's licence asks for that line: keep it somewhere.
