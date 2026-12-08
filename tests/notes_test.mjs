// Driver notes: kept on the phone, then sent to the database (js/notes.js), checked against the stand-in
// database in tests/mock_supabase.mjs. The clock is the test's own, so the waiting is instant.
//   node tests/notes_test.mjs
import { createNotes } from '../js/notes.js';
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

await api.close();
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
