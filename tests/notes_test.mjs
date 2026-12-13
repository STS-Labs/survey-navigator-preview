// Driver notes: kept on the phone, then sent to the database (js/notes.js), checked against the stand-in
// database in tests/mock_supabase.mjs. The clock is the test's own, so the waiting is instant.
//   node tests/notes_test.mjs
import { unpackLine } from '../js/core.js';
import { createNotes, uuid } from '../js/notes.js';
import { startMock } from './mock_supabase.mjs';

let failures = 0;
const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) failures++; };

const api = await startMock();
let clock = Date.UTC(2026, 11, 7, 9, 0, 0), online = true;
const tick = (ms) => { clock += ms; };
const memStorage = () => {
  const m = new Map();
  return { get: (k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d), set: (k, v) => { m.set(k, JSON.stringify(v)); return true; } };
};
const memFiles = () => {
  const m = new Map();
  return { m, put: async (k, b) => { m.set(k, b); }, get: async (k) => m.get(k) || null, del: async (k) => { m.delete(k); } };
};
const phone = ({ storage = memStorage(), files = memFiles(), url = api.url, key = api.key } = {}) => ({
  storage, files,
  box: createNotes({ url, key, storage, files, fetch, online: () => online, now: () => clock, later: () => 0, cancel: () => {} }),
});
const sent = (id) => api.state.notes.get(id);
const calls = (part) => api.state.log.filter((e) => e.path.includes(part));
const voice = (n = 4000) => new Blob([new Uint8Array(n).fill(7)], { type: 'audio/mp4' });
const settle = () => new Promise((r) => setTimeout(r, 60));           // what was started without waiting for it
const ROUTE = { rh: 'day8', route: 'დღე 8' };
const PLACE = { lat: 41.691234, lon: 44.801567, acc: 5, brg: 92, speed: 8.3, km: 22.55, street: 'გიორგი ლეონიძის ქუჩა' };

// ---------------------------------------------------------------- one note, the whole way
{
  const { box } = phone();
  box.setPhone('მანქანა 2');
  const n = box.add({ ...ROUTE, ...PLACE });
  check(n.n === 1 && n.pending && /^[0-9a-f-]{36}$/.test(n.id), 'a new note: number 1, waiting while recorded, a uuid');
  await box.flush();
  check(!sent(n.id) && api.state.log.length === 0, 'nothing goes out while the note is being recorded');
  box.update(n.id, { cat: 'hidden' });
  await box.finish(n.id, { blob: voice(), dur: 7 });
  tick(5000); await box.flush();
  check(!sent(n.id) && box.state().notes === 1, 'nothing goes out in the 16 s the driver has to undo');
  tick(12000); await box.flush();
  const log = api.state.log.map((e) => e.path);
  check(log.length === 2 && log[0] === `/storage/v1/object/clips/${n.id}.m4a` && log[1] === '/rest/v1/rpc/save_note', 'after that: the voice clip first, then the note');
  const row = sent(n.id) || {};
  check(row.kind === 'lot_not_visible' && row.route === 'დღე 8' && row.street === PLACE.street && row.route_km === 22.55, 'type, route, street and km arrive');
  check(row.lat === PLACE.lat && row.lon === PLACE.lon && row.speed_kmh === 29.9 && row.heading_deg === 92 && row.accuracy_m === 5, 'place, speed (km/h), heading and accuracy arrive');
  check(row.clip_path === `${n.id}.m4a` && row.clip_seconds === 7 && row.phone === 'მანქანა 2', 'the clip, its length and the phone name arrive');
  check(row.created_at === new Date(n.t).toISOString(), 'the time of the tap arrives, not the time of sending');
  check(api.state.files.get(`clips/${n.id}.m4a`).type === 'audio/mp4', 'the clip is stored as audio/mp4');
  check(box.state().notes === 0 && box.isSent(n.id), 'nothing left to send');

  // typed text later: the same row again, the clip not uploaded twice
  box.update(n.id, { text: 'სატვირთო ფარავს' });
  tick(17000); await box.flush();
  check(sent(n.id).body === 'სატვირთო ფარავს' && sent(n.id).saves === 2 && calls('/storage/').length === 1, 'an edit updates the same row, without a second upload');

  // delete, then undo within the 15 s: the server never hears of it
  box.remove(n.id);
  check(!box.byId(n.id) && box.all.length === 0, 'a deleted note is gone from the phone\'s lists');
  tick(4000);
  check(box.restore(n.id) && box.byId(n.id), 'undo brings it back');
  tick(20000); await box.flush();
  check(calls('delete_note').length === 0 && sent(n.id).saves === 2, 'a delete undone in time sends nothing at all');

  // delete for real
  box.remove(n.id);
  tick(17000); await box.flush();
  check(calls('delete_note').length === 1 && sent(n.id).deleted_at, 'a sent note deleted on the phone is marked deleted on the server (kept there)');
  check(box.all.length === 0 && box.state().notes === 0, 'and is let go on the phone');
}

// ---------------------------------------------------------------- notes that must never go out
{
  const before = api.state.log.length;
  const { box, files } = phone();
  const a = box.add({ ...ROUTE, ...PLACE });
  await box.finish(a.id, { blob: voice(), dur: 3 });
  tick(2000); box.remove(a.id);
  tick(20000); await box.flush();
  check(api.state.log.length === before && !sent(a.id), 'a note deleted before it went out never reaches the server');
  check(!files.m.has('clip:' + a.id), 'and its clip is let go');

  const p = box.add({ ...ROUTE, ...PLACE, sim: true });
  await box.finish(p.id, { blob: voice(), dur: 4 });
  tick(20000); await box.flush();
  check(api.state.log.length === before && box.state().notes === 0, 'a practice drive\'s note is never sent, nor counted as waiting');
  check(box.dropPractice().length === 1 && box.all.length === 0, 'and goes when the practice ends');
}

// ---------------------------------------------------------------- bad connections
{
  const { box } = phone();
  const n = box.add({ ...ROUTE, ...PLACE });
  await box.finish(n.id, {});
  tick(17000);
  api.state.fail = { mode: 'net', count: 1 };
  await box.flush();
  check(!sent(n.id) && box.state().err === 'net' && box.state().notes === 1, 'a lost connection: the note waits');
  const tries = api.state.log.length;
  await box.flush();
  check(api.state.log.length === tries, 'the next try waits a little (no hammering)');
  tick(16000); await box.flush();
  check(sent(n.id) && box.state().err === null, '15 s later it goes');

  const m = box.add({ ...ROUTE, ...PLACE, km: 23.1 });
  await box.finish(m.id, {});
  tick(17000);
  api.state.fail = { mode: 'status', status: 503, count: 1 };
  await box.flush();
  check(!sent(m.id) && box.state().err === 'net', 'the server in trouble (503) is waited out the same way');
  box.wake();
  await new Promise((r) => setTimeout(r, 50));
  check(sent(m.id), 'back online (or the app opened again): it goes at once');

  online = false;
  const o = box.add({ ...ROUTE, ...PLACE });
  await box.finish(o.id, {});
  tick(17000); await box.flush();
  check(box.state().offline && !sent(o.id), 'no network at all: it waits for one');
  online = true;
  box.wake();
  await new Promise((r) => setTimeout(r, 50));
  check(sent(o.id), 'and goes when there is one');
}

// ---------------------------------------------------------------- refusals hold back only what they are about
{
  const { box } = phone({ key: 'sb_publishable_wrong_key_000000000000' });
  const n = box.add({ ...ROUTE, ...PLACE });
  await box.finish(n.id, {});
  tick(17000); await box.flush();
  check(!sent(n.id) && box.state().err === 'refused' && box.state().notes === 1, 'a refused note (a wrong key here) is kept');
  const tries = api.state.log.length;
  tick(30000); await box.flush();
  check(api.state.log.length === tries, 'and tried again only after a minute');
  tick(31000); await box.flush();
  check(api.state.log.length === tries + 1, 'then again, less often each time');
}

// ---------------------------------------------------------------- an upload whose answer got lost
{
  const { box } = phone();
  const n = box.add({ ...ROUTE, ...PLACE });
  await box.finish(n.id, { blob: voice(), dur: 5 });
  api.state.files.set(`clips/${n.id}.m4a`, { type: 'audio/mp4', data: Buffer.alloc(4000) });     // it did arrive, last time
  tick(17000); await box.flush();
  check(sent(n.id) && sent(n.id).clip_path === `${n.id}.m4a`, 'a clip already there counts as uploaded (the database refuses to replace it)');
}

// ---------------------------------------------------------------- reopening the app
{
  const storage = memStorage(), files = memFiles();
  const first = phone({ storage, files }).box;
  const n = first.add({ ...ROUTE, ...PLACE });                         // the app closes while this is being recorded
  const again = phone({ storage, files }).box;
  check(again.byId(n.id) && !again.byId(n.id).pending, 'a note left recording when the app closed is kept (the place, no voice)');
  tick(17000); await again.flush();
  const old = phone().box, other = old.add({ ...ROUTE, ...PLACE });
  await old.finish(other.id, {}); tick(17000); await old.flush();
  check(sent(n.id) && sent(n.id).device_hash !== sent(other.id).device_hash, 'it goes out, from the same phone as before (another phone has another key)');
  const s2 = again.add({ rh: 'day9', route: 'დღე 9', ...PLACE });
  check(s2.n === 1, 'each route counts its notes from 1');
}

// ---------------------------------------------------------------- the day report
{
  const { box, files } = phone();
  const r = await box.addReport({ rh: 'day8', route: 'დღე 8', started: clock - 6 * 3600e3, finished: clock, how: 'arrived',
    routeKm: 61.2, drivenKm: 59.87, coveredPct: 97.83, missedCount: 2, missedM: 420, notesCount: 3 },
  { driven: '<gpx>driven</gpx>', missed: '<gpx>missed</gpx>' });
  await new Promise((res) => setTimeout(res, 50));
  const row = api.state.reports.get(r.id) || {};
  check(api.state.files.has(`tracks/${r.id}-driven.gpx`) && api.state.files.has(`tracks/${r.id}-missed.gpx`), 'the report\'s two GPX files go up');
  check(row.track_path === `${r.id}-driven.gpx` && row.missed_path === `${r.id}-missed.gpx` && row.finished_how === 'arrived', 'then the report, pointing at them');
  check(row.covered_pct === 97.83 && row.missed_count === 2 && row.notes_count === 3 && row.route === 'დღე 8', 'with the day\'s numbers');
  check(box.state().reports === 0 && box.state().last.id === r.id && !files.m.has(`gpx:${r.id}-driven`), 'nothing left waiting; the GPX copies on the phone are let go');

  const r2 = await box.addReport({ rh: 'day8', route: 'დღე 8', finished: clock, how: 'by_hand', routeKm: 61.2, drivenKm: 10, coveredPct: 16.3, missedCount: 0, missedM: 0, notesCount: 0 },
    { driven: '<gpx>driven</gpx>', missed: null });
  await new Promise((res) => setTimeout(res, 50));
  check(api.state.reports.get(r2.id) && api.state.reports.get(r2.id).missed_path === null && !api.state.files.has(`tracks/${r2.id}-missed.gpx`), 'nothing missed: no missed-stretches file');
}

// ---------------------------------------------------------------- no database set up yet
{
  const before = api.state.log.length;
  const { box } = phone({ url: '', key: '' });
  const n = box.add({ ...ROUTE, ...PLACE });
  await box.finish(n.id, { blob: voice(), dur: 2 });
  tick(20000); await box.flush(true);
  check(!box.configured && box.byId(n.id) && api.state.log.length === before, 'without the address and key, notes are kept on the phone and nothing is sent');
}

// ---------------------------------------------------------------- "send now"
{
  const { box } = phone();
  const n = box.add({ ...ROUTE, ...PLACE });
  await box.finish(n.id, {});
  await box.flush(true);
  check(sent(n.id), '"send now" sends a note at once, undo window or not');
}

// ---------------------------------------------------------------- every phone's notes, read back (1.15)
{
  const a = phone(), b = phone();
  a.box.setPhone('მანქანა 1');
  const n = a.box.add({ ...ROUTE, ...PLACE });
  a.box.update(n.id, { cat: 'newlot', text: 'ახალი ავტოსადგომი ეზოში' });
  await a.box.finish(n.id, { blob: voice(), dur: 6 });
  await a.box.flush(true);
  const gone = a.box.add({ ...ROUTE, ...PLACE, km: 30 });
  await a.box.finish(gone.id, {});
  await a.box.flush(true);
  a.box.remove(gone.id);
  await a.box.flush(true);                                             // sent, then deleted
  check(b.box.others.length === 0 && b.box.sharedState().at === 0, 'before reading, a phone knows no other notes');
  await b.box.fetchShared();
  const seen = b.box.others.find((x) => x.id === n.id) || {};
  check(seen.cat === 'newlot' && seen.text === 'ახალი ავტოსადგომი ეზოში' && seen.phone === 'მანქანა 1' && seen.route === 'დღე 8',
    'another phone reads the note: its type, text, phone name and route');
  check(seen.lat === PLACE.lat && seen.lon === PLACE.lon && seen.km === PLACE.km && seen.street === PLACE.street && seen.t === n.t && seen.shared,
    'and its place, km, street and time');
  check(seen.clip && seen.clip.dur === 6 && seen.clip.url === `${api.url}/storage/v1/object/public/clips/${n.id}.m4a`, 'and where its voice clip plays from');
  const res = await fetch(seen.clip.url);
  check(res.ok && (await res.arrayBuffer()).byteLength === 4000, 'the clip plays from that address, without the key');
  check(!b.box.others.some((x) => x.id === gone.id) && !b.box.sharedById(gone.id), 'a note deleted after it went out is not read back');
  await a.box.fetchShared();
  check(a.box.sharedState().count > 0 && !a.box.others.some((x) => x.id === n.id) && !a.box.sharedById(n.id),
    'the phone that made a note keeps showing its own copy, not the one read back');
  const old = { ...api.state.notes.get(n.id), id: '00000000-0000-4000-8000-000000000400', created_at: new Date(Date.now() - 400 * 864e5).toISOString() };
  api.state.notes.set(old.id, old); await b.box.fetchShared();
  check(b.box.others.some((x) => x.id === old.id), 'a note of 400 days ago is read back too (1.24)'); api.state.notes.delete(old.id);

  const later = a.box.add({ ...ROUTE, ...PLACE, km: 31 });
  await a.box.finish(later.id, {});
  await a.box.flush(true);
  await a.box.fetchShared();                                           // read back while this phone still holds it
  a.box.remove(later.id);
  await a.box.flush(true);                                             // the delete goes out: the phone lets it go
  check(!a.box.byId(later.id) && !a.box.others.some((x) => x.id === later.id),
    'a note this phone deleted is not shown as another phone\'s before the next read');

  api.state.fail = { mode: 'net', count: 1 };
  await b.box.fetchShared();
  check(b.box.sharedState().err === 'net' && b.box.others.some((x) => x.id === n.id), 'no connection: the last copy stays');
  const again = phone({ storage: b.storage, files: b.files }).box;
  check(again.others.some((x) => x.id === n.id) && again.sharedState().at > 0, 'and is still there when the app is opened again');
  api.state.fail = { mode: 'status', status: 404, count: 1 };          // a database without list_notes yet
  await again.fetchShared();
  check(again.sharedState().err === 'refused' && again.others.some((x) => x.id === n.id), 'a refusal (no list_notes yet) keeps the copy too');
  await again.fetchShared();
  check(again.sharedState().err === null, 'and the next read works again');

  const none = phone({ url: '', key: '' }).box;
  await none.fetchShared();
  check(none.others.length === 0 && none.sharedState().at === 0, 'without the address and key, nothing is read');
}

// ---------------------------------------------------------------- a good place for a parking lot, in roadworks' place (1.26)
{
  const a = phone(), b = phone();
  const n = a.box.add({ ...ROUTE, ...PLACE, km: 40 });
  a.box.update(n.id, { cat: 'spot' });
  await a.box.finish(n.id, {});
  await a.box.flush(true);
  check(sent(n.id) && sent(n.id).kind === 'good_for_lot', 'a good place for a parking lot goes out as good_for_lot');
  const works = { ...sent(n.id), id: '00000000-0000-4000-8000-000000000126', kind: 'roadworks' };      // from a phone on 1.25
  api.state.notes.set(works.id, works);
  await b.box.fetchShared();
  const kinds = Object.fromEntries(b.box.others.filter((x) => x.id === n.id || x.id === works.id).map((x) => [x.id, x.cat]));
  check(kinds[n.id] === 'spot' && kinds[works.id] === 'works', 'and is read back as one; a roadworks note of an older version still as roadworks');
  api.state.notes.delete(works.id);
}

// ---------------------------------------------------------------- deleting any phone's note on the map (1.19)
{
  const made = async (ph, extra = {}) => { const n = ph.box.add({ ...ROUTE, ...PLACE, ...extra }); await ph.box.finish(n.id, {}); await ph.box.flush(true); return n.id; };
  const A = phone(), B = phone(), C = phone();
  A.box.setPhone('მანქანა 1'); B.box.setPhone('მანქანა 2');
  const id = await made(A), other = await made(A, { km: 40 });
  tick(1000);
  for (const x of [A, B, C]) await x.box.fetchShared();
  check(B.box.others.some((n) => n.id === id) && C.box.others.some((n) => n.id === id), 'two other phones show the note');

  check(await B.box.removeShared(id) === 'ok', 'one of them deletes it on its map');
  const row = sent(id);
  check(row.deleted_at && row.deleted_by && row.deleted_by !== row.device_hash && row.deleted_phone === 'მანქანა 2' && row.route === 'დღე 8',
    'the database keeps it, marked deleted, and says which phone deleted it');
  check(!B.box.others.some((n) => n.id === id) && B.box.others.some((n) => n.id === other), 'it goes from that phone at once; the other notes stay');
  tick(1000); await B.box.fetchShared(); await C.box.fetchShared();
  check(!B.box.others.some((n) => n.id === id) && !C.box.others.some((n) => n.id === id), 'and from every other phone with its next read');
  check(A.box.byId(id), 'the phone that made it still shows it until it reads the notes again');
  tick(1000); await A.box.fetchShared();
  check(!A.box.byId(id) && !A.box.all.some((n) => n.id === id) && !A.box.forRoute('day8').some((n) => n.id === id) && A.box.byId(other),
    'then it goes there too: from the map, the route and the menu (its other note stays)');
  check(A.box.state().notes === 0, 'and nothing is left to send');
  check(!phone({ storage: A.storage, files: A.files }).box.byId(id), 'also after the app is opened again');

  check(await C.box.restoreShared(id) === false, 'only the phone that deleted it can undo it');
  check(await B.box.restoreShared(id) === true && B.box.others.some((n) => n.id === id) && !sent(id).deleted_at, 'the undo brings it back, on the phone and in the database');
  tick(1000); await A.box.fetchShared(); await C.box.fetchShared();
  check(A.box.byId(id) && C.box.others.some((n) => n.id === id), 'and on the other phones with their next read, the one that made it included');
  check(await B.box.restoreShared(id) === false, 'an undo works once');

  // the office brings a note back by emptying deleted_at
  await B.box.removeShared(id); tick(1000); await A.box.fetchShared();
  const hidden = !A.box.byId(id);
  sent(id).deleted_at = null; tick(1000); await A.box.fetchShared(); await B.box.fetchShared();
  check(hidden && A.box.byId(id) && B.box.others.some((n) => n.id === id), 'a note the office brings back shows again everywhere');

  // two phones delete the same note
  await B.box.removeShared(id);
  check(await C.box.removeShared(id) === 'gone' && !C.box.others.some((n) => n.id === id), 'deleted on two phones: the second hears it was gone already');

  // a read that was under way while the note was deleted (or brought back) doesn't turn that around
  let hold = null;
  const slow = createNotes({ url: api.url, key: api.key, storage: memStorage(), files: memFiles(), online: () => true, now: () => clock, later: () => 0, cancel: () => {},
    fetch: async (u, o) => { const r = await fetch(u, o); if (hold && String(u).includes('list_notes')) { const body = await r.text(); await hold; return new Response(body, { status: r.status }); } return r; } });
  await slow.fetchShared();
  let go; hold = new Promise((r) => { go = r; });
  tick(1000); const reading = slow.fetchShared();
  await new Promise((r) => setTimeout(r, 60));                            // the database has answered; the answer is on its way
  tick(500); const took = await slow.removeShared(other);
  tick(500); go(); await reading; hold = null;
  check(took === 'ok' && !slow.others.some((n) => n.id === other), 'a read already under way does not bring a deleted note back');
  hold = new Promise((r) => { go = r; });
  tick(1000); const reading2 = slow.fetchShared();
  await new Promise((r) => setTimeout(r, 60));
  tick(500); const undone = await slow.restoreShared(other);
  tick(500); go(); await reading2; hold = null;
  check(undone && slow.others.some((n) => n.id === other), 'nor does it take a note away that was just brought back');
  tick(1000); await slow.fetchShared();
  check(slow.others.some((n) => n.id === other), 'and the next read agrees');

  // a note just made, while a read is under way, is not taken for a deleted one
  let hold3 = null;
  const own = { storage: memStorage(), files: memFiles() };
  const busy = createNotes({ url: api.url, key: api.key, ...own, online: () => true, now: () => clock, later: () => 0, cancel: () => {},
    fetch: async (u, o) => { const r = await fetch(u, o); if (hold3 && String(u).includes('list_notes')) { const body = await r.text(); await hold3; return new Response(body, { status: r.status }); } return r; } });
  hold3 = new Promise((r) => { go = r; });
  const reading3 = busy.fetchShared();
  await new Promise((r) => setTimeout(r, 60));
  tick(500); const fresh = await made({ box: busy }, { km: 41 });
  tick(500); go(); await reading3; hold3 = null;
  check(sent(fresh) && busy.byId(fresh), 'a note sent while a read was under way stays');

  // no connection; a database without the new functions
  api.state.fail = { mode: 'net', count: 1 };
  check(await C.box.removeShared(other) === 'net' && C.box.others.some((n) => n.id === other) && !sent(other).deleted_at, 'without a connection the note stays, and the phone says so');
  const old = await startMock({ missing: ['remove_note', 'restore_note'] });
  const D = phone({ url: old.url, key: old.key }), E = phone({ url: old.url, key: old.key });
  const n = D.box.add({ ...ROUTE, ...PLACE }); await D.box.finish(n.id, {}); await D.box.flush(true);
  tick(1000); await D.box.fetchShared(); await E.box.fetchShared();
  check(await E.box.removeShared(n.id) === 'old' && E.box.others.some((x) => x.id === n.id), 'a database that does not have the functions yet: the note stays, and the phone says why');
  D.box.remove(n.id); tick(17000); await D.box.flush();
  check(old.state.notes.get(n.id).deleted_at && !D.box.byId(n.id), 'a phone\'s own note can be deleted there all the same');
  await old.close();
}

// ---------------------------------------------------------------- coverage (1.17)
{
  const line = [4163000, 4162000, 120, 40, 95, -30, 200, 10];             // a packed line of the route
  const A = phone(), B = phone(), id = uuid();
  A.box.setPhone('მანქანა 1');
  const drive = (m, extra = {}) => ({ id, rh: 'b1', route: 'ბათუმი 1', routeKm: 48.2, drivenKm: m / 1000, started: clock - 3600e3,
    driven: [line], missed: [], drivenM: m, missedM: 0, pat: clock, ...extra });
  A.box.putCoverage(drive(1500));
  check(A.box.coverMine.length === 1 && A.box.coverState().waiting === 1, 'a drive\'s coverage is kept on the phone at once, waiting to go out');
  await A.box.flush();
  check(!api.state.coverage.get(id), 'nothing goes out in the 20 s after a change (it changes again while driving)');
  tick(21000); await A.box.flush();
  const row = api.state.coverage.get(id) || {};
  check(row.route === 'ბათუმი 1' && row.phone === 'მანქანა 1' && row.route_hash === 'b1' && row.driven_km === 1.5
    && JSON.stringify(row.driven) === JSON.stringify([line]) && row.started_at === new Date(clock - 21000 - 3600e3).toISOString(), 'then it arrives: route, phone, km, start and the lines');
  check(A.box.coverState().waiting === 0 && A.box.state().notes === 0 && A.box.state().err === null, 'nothing left to send, and the notes\' status is untouched');
  const sends = calls('save_coverage').length;
  A.box.putCoverage(drive(1500));
  tick(21000); await A.box.flush();
  check(calls('save_coverage').length === sends, 'the same metres again: nothing goes out');

  A.box.putCoverage(drive(4200, { driven: [line, [4163500, 4162000, 60, 60]] }));
  tick(21000); await A.box.flush();
  const grown = api.state.coverage.get(id);
  check(grown.saves === 2 && grown.driven_km === 4.2 && grown.driven.length === 2, 'as the drive goes on, the same row is updated');

  await B.box.fetchCoverage(true);
  const got = B.box.coverOthers;
  check(got.length === 1 && got[0].id === id && got[0].phone === 'მანქანა 1' && got[0].driven.length === 2 && got[0].drivenKm === 4.2
    && got[0].route === 'ბათუმი 1', 'another phone reads every phone\'s coverage');
  await A.box.fetchCoverage(true);
  check(A.box.coverOthers.length === 0 && A.box.coverMine.length === 1, 'a phone\'s own drive is not counted twice');

  A.box.putCoverage(drive(6000));
  tick(21000); await A.box.flush();
  await B.box.fetchCoverage(false);
  const read = calls('list_coverage').at(-1);
  check(read.args.changed_since != null && B.box.coverOthers.length === 1 && B.box.coverOthers[0].drivenKm === 6, 'the next read asks only for what changed, and replaces the drive');
  const v = B.box.coverState().version;
  await B.box.fetchCoverage(false);
  check(B.box.coverState().version === v && B.box.coverOthers.length === 1, 'a read with nothing new changes nothing');
  const reopened = phone({ storage: B.storage, files: B.files }).box;
  check(reopened.coverOthers.length === 1 && reopened.coverState().at > 0, 'the last copy is still there when the app is opened again');

  // stopped, or the app put away (1.23): the phone may be locked within those 20 s
  A.box.putCoverage(drive(6100)); await A.box.flush();
  const held = api.state.coverage.get(id).driven_km;
  A.box.sendCoverage(); await settle();
  check(held === 6 && api.state.coverage.get(id).driven_km === 6.1 && A.box.coverState().waiting === 0, 'the drive has stopped: what waits goes out at once');
  A.box.sendCoverage(); A.box.putCoverage(drive(6200)); await A.box.flush(); await settle();
  check(api.state.coverage.get(id).driven_km === 6.1, 'driving on: 20 s after a change, as before');
  online = false; A.box.sendCoverage(); await settle(); online = true;
  check(api.state.coverage.get(id).driven_km === 6.1 && A.box.coverState().waiting === 1, 'stopped without internet: it waits on the phone');
  A.box.wake(); await settle();
  check(api.state.coverage.get(id).driven_km === 6.2 && A.box.coverState().waiting === 0, 'and goes out when there is some again');

  // where the car last was goes with the missed lines (1.23): the table has no column for it
  A.box.putCoverage(drive(6000, { missed: [line], missedM: 40, stop: 6120 }));
  tick(21000); await A.box.flush(); await B.box.fetchCoverage(false);
  const kept = api.state.coverage.get(id), seenB = B.box.coverOthers[0];
  check(kept.missed.length === 2 && kept.missed[1].stop === 6120 && seenB.stop === 6120 && JSON.stringify(seenB.missed) === JSON.stringify([line]), 'where the drive stopped goes out with it, and every phone reads it');
  check(unpackLine(kept.missed[1]).length === 0, 'to a phone with a version before 1.23 it is no line to draw');
  A.box.putCoverage(drive(6000, { missed: [line], missedM: 40, stop: 6500 }));
  tick(21000); await A.box.flush(); await B.box.fetchCoverage(false);
  check(B.box.coverOthers[0].stop === 6500, 'driven on over streets it had driven before (the same metres): the new place goes out');
  A.box.putCoverage(drive(6000, { missed: [line], missedM: 40, stop: null }));
  tick(21000); await A.box.flush(); await B.box.fetchCoverage(false);
  check(api.state.coverage.get(id).missed.length === 1 && B.box.coverOthers[0].stop === null, 'not known: nothing is said');
  const odd = [{ stop: 'x' }, { stop: -5 }, { stop: null }, 7, null].map((m) => ({ ...api.state.coverage.get(id), id: uuid(), missed: [line, m], updated_at: new Date(clock += 1000).toISOString() }));
  for (const r of odd) api.state.coverage.set(r.id, r);
  await B.box.fetchCoverage(true);
  check(odd.every((r) => { const c = B.box.coverOthers.find((x) => x.id === r.id); return c && c.stop === null && c.missed.length === 1; }), 'anything malformed there is passed over');
  for (const r of odd) api.state.coverage.delete(r.id);

  const other = phone().box;
  other.putCoverage(drive(1, { route: 'x' }));
  tick(21000); await other.flush();
  check(api.state.coverage.get(id).driven_km === 6 && other.coverState().waiting === 1 && other.state().err === null && !other.coverState().missing,
    'another phone can\'t change a drive (refused quietly, tried again later)');

  // a database whose coverage migration hasn't run yet
  const old = await startMock({ missing: ['save_coverage', 'list_coverage'] });
  const C = phone({ url: old.url, key: old.key });
  const n = C.box.add({ ...ROUTE, ...PLACE });
  await C.box.finish(n.id, {});
  C.box.putCoverage(drive(800, { id: uuid() }));
  tick(21000); await C.box.flush();
  check(old.state.notes.has(n.id) && C.box.state().err === null && C.box.coverState().missing && C.box.coverState().waiting === 1,
    'without the coverage functions the notes still go, and the coverage waits on the phone');
  await C.box.fetchCoverage(true);
  check(C.box.coverState().missing && C.box.coverMine.length === 1 && C.box.coverOthers.length === 0, 'and the map keeps this phone\'s own');
  await old.close();

  const none = phone({ url: '', key: '' }).box;
  none.putCoverage(drive(500, { id: uuid() }));
  await none.flush(); await none.fetchCoverage(true);
  check(none.coverMine.length === 1 && none.coverState().at === 0, 'without the address and key the coverage stays on the phone');
}

await api.close();
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
