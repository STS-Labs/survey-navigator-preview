// Driver notes and day reports (1.14). Everything is kept on this phone first: the notes in localStorage,
// voice clips and GPX files in IndexedDB. From there it goes to the team's Supabase project whenever there
// is a connection (supabase/README.md). Since 1.15 the phones also read every phone's notes back (the notes
// map, and other cars' notes along the route): the last copy is kept here for when there is no connection.
//
// A note goes out about 16 s after its last change, so a quick delete (or its undo) never reaches the
// database. Its voice clip is uploaded first. Whatever fails is tried again: within minutes after a lost
// connection, less and less often (up to once an hour) when the server refuses it. Notes made on a practice
// drive are never sent, and are gone when the practice ends.
//
// Coverage (1.17): the stretches of each route this phone has driven, and those it passed by, as lines of the
// route itself (never the GPS track), for the map's coverage layer. Kept here, replaced as the drive goes on,
// sent a little after each change; every phone's is read back for the map.
//
// Since 1.19 any phone's note can be deleted on the map. This phone's own goes as before; another phone's is
// deleted for everyone at once (supabase/migrations/20261210120000_remove_notes.sql), and the phone that made it
// stops showing it too once it has read the notes again. The database keeps every deleted note.

// The types a driver can give a note. Since 1.26 the green "good place for a parking lot" (spot) is offered instead of
// roadworks (works), first and across the whole card: notes of roadworks are still read and shown, and older versions of
// the app still send it.
export const NOTE_KINDS = ['spot', 'closed', 'hidden', 'newlot', 'nolot', 'other'];
const DB_KIND = { closed: 'street_closed', spot: 'good_for_lot', works: 'roadworks', hidden: 'lot_not_visible', newlot: 'new_lot', nolot: 'no_lot', other: 'other' };

const CAT = Object.fromEntries(Object.entries(DB_KIND).map(([c, k]) => [k, c]));

const K = { notes: 'sn1.notes', reports: 'sn1.reports', last: 'sn1.lastreport', device: 'sn1.device', phone: 'sn1.phone', shared: 'sn1.shared',
  cover: 'sn1.cover', coverShared: 'sn1.covershared' };
const HOLD = 16000;             // ms after a note's last change before it goes out (the undo message shows for 15 s)
const KEEP_DAYS = 30;           // sent notes older than this are let go from the phone
const MAX_REPORTS = 10;         // day reports waiting to go out, at most (each holds the day's GPX files)
const TIMEOUT = 45000;          // ms for one request
const COVER_HOLD = 20000;       // ms after a drive's coverage last changed before it goes out
const MAX_COVER = 60;           // this phone's drives kept for the map (the oldest that went out are let go first)
const QUICK = 15000;            // ms for a request somebody is waiting for on the screen
const MAX_LIST = 2000;          // the database lists at most this many notes: a longer list is cut

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const iso = (t) => new Date(t).toISOString();

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = hex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// The file name and type a recording is stored under (the 'clips' bucket takes these types only)
export function clipFile(mime = '') {
  const m = String(mime).toLowerCase();
  if (m.includes('webm')) return { ext: 'webm', type: 'audio/webm' };
  if (m.includes('ogg')) return { ext: 'ogg', type: 'audio/ogg' };
  if (m.includes('mpeg') || m.includes('mp3')) return { ext: 'mp3', type: 'audio/mpeg' };
  if (m.includes('wav')) return { ext: 'wav', type: 'audio/wav' };
  return { ext: 'm4a', type: 'audio/mp4' };          // an iPhone records AAC in MP4
}

// Files too big for localStorage (voice clips, GPX), in IndexedDB. Kept as bytes plus type: older Safari
// versions could not store a Blob itself.
export function idbFiles(name = 'sn-files') {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  }));
  const run = (mode, fn) => open().then((db) => new Promise((res, rej) => {
    const tx = db.transaction('files', mode), q = fn(tx.objectStore('files'));
    tx.oncomplete = () => res(q.result);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  }));
  return {
    put: async (k, blob) => { const v = { type: blob.type, data: await blob.arrayBuffer() }; await run('readwrite', (st) => st.put(v, k)); },
    get: async (k) => { const v = await run('readonly', (st) => st.get(k)); return v ? new Blob([v.data], { type: v.type }) : null; },
    del: (k) => run('readwrite', (st) => st.delete(k)),
  };
}

// storage: { get(key, fallback), set(key, value) -> bool } holding JSON; files: { put, get, del } as above.
// The clock and timers can be swapped for the automated checks.
export function createNotes({ url = '', key = '', storage, files, fetch: request, online = () => true, now = () => Date.now(),
  later = (fn, ms) => setTimeout(fn, ms), cancel = (t) => clearTimeout(t) }) {
  const base = String(url).trim().replace(/\/+$/, ''), apikey = String(key).trim();
  const configured = !!(base && apikey);
  const listeners = new Set(), inflight = new Set();
  const status = { busy: false, offline: false, err: null, okAt: 0 };
  let timer = null, pauseUntil = 0, backoff = 0;

  // This phone's own key: only the phone holding it can change or delete the notes it sent
  let device = storage.get(K.device, null);
  if (typeof device !== 'string' || device.length < 32) { device = hex(crypto.getRandomValues(new Uint8Array(32))); storage.set(K.device, device); }
  let phone = String(storage.get(K.phone, '') || '');
  let last = storage.get(K.last, null);                  // the last day report that went out: { id, route, rh, at }
  let reports = storage.get(K.reports, []);
  if (!Array.isArray(reports)) reports = [];
  let notes = storage.get(K.notes, []);
  notes = (Array.isArray(notes) ? notes : []).filter((n) => n && n.id && !n.sim);    // a practice drive's notes never outlive it
  for (const n of notes) if (n.pending) { n.pending = false; n.v = (n.v || 0) + 1; n.at = now(); }   // closed while recording: the place stays
  let shared = storage.get(K.shared, null);              // every phone's notes, as last read: { at, list }
  if (!shared || !Array.isArray(shared.list)) shared = { at: 0, list: [] };
  const sharedStatus = { busy: false, err: null };
  let cover = storage.get(K.cover, []);                  // this phone's drives: { id, rh, route, driven, missed, ... }
  if (!Array.isArray(cover)) cover = [];
  let coverShared = storage.get(K.coverShared, null);    // every phone's, as last read: { at, upTo, list }
  if (!coverShared || !Array.isArray(coverShared.list)) coverShared = { at: 0, upTo: null, list: [] };
  const coverStatus = { busy: false, err: null, missing: false };
  let coverVersion = 0;                                  // goes up whenever there is something new to draw

  const saveNotes = () => storage.set(K.notes, notes);
  const saveReports = () => storage.set(K.reports, reports);
  // When the phone's storage is full, the oldest drives that went out make room (the database has them)
  function saveCover() {
    while (!storage.set(K.cover, cover)) {
      const i = cover.findIndex((c) => c.sv >= c.v);
      if (i < 0) return;
      cover.splice(i, 1);
    }
  }
  const emit = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.warn(e); } } };
  const changed = () => { saveNotes(); plan(); emit(); };
  const find = (id) => notes.find((n) => n.id === id);

  // ---------------------------------------------------------------- notes on this phone

  // A new note, at once (the place is kept whatever happens next); it waits while it is being recorded
  function add(fields) {
    const t = now();
    const n = 1 + notes.reduce((m, x) => (!x.del && x.rh === fields.rh ? Math.max(m, x.n || 0) : m), 0);
    const note = { id: uuid(), n, t, cat: null, text: '', clip: null, ...fields, pending: true, v: 1, sv: 0, cu: false, at: t };
    notes.push(note);
    changed();
    return note;
  }

  function update(id, fields) {
    const n = find(id);
    if (!n || n.del) return null;
    Object.assign(n, fields);
    n.v = (n.v || 0) + 1; n.at = now();
    changed();
    return n;
  }

  // The recording is over: keep its sound (if any) and let the note go out
  async function finish(id, { blob = null, dur = 0 } = {}) {
    if (!find(id)) return null;
    let clip = null;
    if (blob && blob.size) {
      try { await files.put('clip:' + id, blob); clip = { mime: blob.type || 'audio/mp4', dur: Math.round(dur), size: blob.size }; }
      catch (e) { console.warn('voice clip not kept', e); }
    }
    return update(id, { pending: false, clip, cu: false });
  }

  // Deleted notes stay a moment, so the undo can bring them back; one that was sent is then deleted
  // on the server too (kept there, marked deleted)
  function remove(id) {
    const n = find(id);
    if (!n || n.del) return;
    n.del = true; n.at = now();
    changed();
  }
  function restore(id) {
    const n = find(id);
    if (!n || !n.del) return null;
    n.del = false; n.at = now();
    changed();
    return n;
  }

  // The practice drive is over: its notes go
  function dropPractice() {
    const gone = notes.filter((n) => n.sim);
    if (!gone.length) return [];
    for (const n of gone) files.del('clip:' + n.id).catch(() => {});
    notes = notes.filter((n) => !n.sim);
    changed();
    return gone.map((n) => n.id);
  }

  // A finished day: the numbers, plus the driven track and the missed stretches as GPX
  async function addReport(fields, gpx = {}) {
    const r = { id: uuid(), ...fields, files: { driven: false, missed: false }, up: { driven: false, missed: false }, at: now() };
    for (const part of ['driven', 'missed']) {
      if (!gpx[part]) continue;
      try { await files.put(`gpx:${r.id}-${part}`, new Blob([gpx[part]], { type: 'application/gpx+xml' })); r.files[part] = true; }
      catch (e) { console.warn('GPX not kept', e); }
    }
    reports.push(r);
    while (reports.length > MAX_REPORTS) dropReportFiles(reports.shift());
    saveReports(); emit();
    flush();
    return r;
  }
  const dropReportFiles = (r) => { for (const part of ['driven', 'missed']) files.del(`gpx:${r.id}-${part}`).catch(() => {}); };

  // A drive's coverage, new or grown: { id (one per drive of a route), rh, route, routeKm, drivenKm, started,
  // driven, missed (packed lines), drivenM, missedM, stop (where the car last was, in metres along the route; null if
  // not known) }. Nothing changes if the metres haven't.
  function putCoverage(fields) {
    let c = cover.find((x) => x.id === fields.id);
    if (c && c.drivenM === fields.drivenM && c.missedM === fields.missedM && c.route === fields.route && (c.stop ?? null) === (fields.stop ?? null)) {
      if (fields.pat > (c.pat || 0)) { c.pat = fields.pat; saveCover(); }
      return c;
    }
    if (!c) { c = { id: fields.id, v: 0, sv: 0 }; cover.push(c); }
    Object.assign(c, fields, { v: c.v + 1, at: now(), asap: false });
    cover.sort((a, b) => a.at - b.at);
    while (cover.length > MAX_COVER) {
      const i = cover.findIndex((x) => x.sv >= x.v);
      if (i < 0) break;
      cover.splice(i, 1);
    }
    coverVersion++;
    saveCover(); plan(); emit();
    return c;
  }

  // The drive has stopped, or the app is going out of sight: what waits goes out now, not in 20 s. The phone may be put
  // away next, and another one is to go on from where this one stopped (1.23)
  function sendCoverage() {
    const waiting = cover.filter((c) => c.sv < c.v);
    if (!waiting.length) return;
    for (const c of waiting) c.asap = true;
    flush();
  }

  // Notes deleted before they ever went out, and old notes long since sent, are let go
  function cleanup() {
    const t = now(), old = t - KEEP_DAYS * 864e5;
    const keep = notes.filter((n) => {
      const gone = (n.del && !n.sv && !inflight.has(n.id) && t - n.at > HOLD) || (!n.del && !n.pending && n.t < old && n.sv >= n.v);
      if (gone) files.del('clip:' + n.id).catch(() => {});
      return !gone;
    });
    if (keep.length !== notes.length) { notes = keep; saveNotes(); }
  }

  // ---------------------------------------------------------------- sending

  const wants = (n) => !n.sim && !n.pending && (n.del ? n.sv > 0 : n.sv < n.v);
  const dueAt = (n) => Math.max(n.at + HOLD, n.retryAt || 0);
  const clipName = (n) => `${n.id}.${clipFile(n.clip && n.clip.mime).ext}`;

  async function call(path, { body, type, headers = {}, timeout = TIMEOUT }) {
    const h = { apikey, ...headers };
    if (apikey.startsWith('eyJ')) h.Authorization = `Bearer ${apikey}`;      // an older project's anon key (a JWT) goes in both
    if (type) h['Content-Type'] = type;
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const tm = ac && setTimeout(() => ac.abort(), timeout);
    let r;
    try { r = await request(base + path, { method: 'POST', headers: h, body, cache: 'no-store', signal: ac ? ac.signal : undefined }); }
    catch (e) { throw Object.assign(new Error('no connection (' + ((e && e.message) || e) + ')'), { net: true }); }
    finally { clearTimeout(tm); }
    if (r.ok) return r;
    const text = await r.text().catch(() => '');
    const err = Object.assign(new Error(`HTTP ${r.status}: ${text.slice(0, 300)}`), { status: r.status, body: text });
    if (r.status >= 500 || r.status === 408 || r.status === 429) err.net = true;     // the server's trouble: soon again
    throw err;
  }
  const rpc = (fn, args, timeout) => call(`/rest/v1/rpc/${fn}`, { body: JSON.stringify(args), type: 'application/json', timeout });
  async function upload(bucket, name, blob, type) {
    try { await call(`/storage/v1/object/${bucket}/${name}`, { body: blob, type }); }
    catch (e) {
      // Already there (sent before, the answer got lost): that is what we wanted
      if (e.status === 409 || (e.status === 400 && /duplicate|already exists/i.test(e.body || ''))) return;
      throw e;
    }
  }

  const noteRow = (n) => ({
    id: n.id, created_at: iso(n.t), phone: phone || null, route: String(n.route || '-').slice(0, 120),
    route_km: n.km ?? null, street: n.street ? String(n.street).slice(0, 200) : null,
    lat: n.lat, lon: n.lon, accuracy_m: n.acc ?? null, heading_deg: n.brg ?? null,
    speed_kmh: n.speed == null ? null : Math.round(n.speed * 36) / 10,
    kind: DB_KIND[n.cat] || null, body: n.text ? String(n.text).slice(0, 2000) : null,
    clip_path: n.cu ? clipName(n) : null, clip_seconds: n.cu && n.clip ? n.clip.dur : null,
  });

  async function sendNote(n, force) {
    if (!wants(n) || (!force && dueAt(n) > now())) return;     // changed or deleted meanwhile
    inflight.add(n.id);
    try {
      if (n.del) {
        await rpc('delete_note', { note_id: n.id, device_key: device });
        notes = notes.filter((x) => x !== n);
        files.del('clip:' + n.id).catch(() => {});
        decided.set(n.id, { at: now(), note: null });
        forgetShared(n.id);                              // not shown again as another phone's before the next read
        return;
      }
      const v = n.v;
      if (n.clip && !n.cu && !n.clip.lost) {
        const blob = await files.get('clip:' + n.id).catch(() => null);
        if (blob && blob.size) { await upload('clips', clipName(n), blob, clipFile(n.clip.mime).type); n.cu = true; saveNotes(); }
        else n.clip.lost = true;                         // the phone lost it: the note goes without
        if (n.del) return;                               // deleted while the sound went up
      }
      await rpc('save_note', { note: noteRow(n), device_key: device });
      n.sv = Math.max(n.sv || 0, v); n.sat = now();
    } finally { inflight.delete(n.id); }
  }

  const reportRow = (r) => ({
    id: r.id, phone: phone || null, route: String(r.route || '-').slice(0, 120),
    started_at: r.started ? iso(r.started) : null, finished_at: iso(r.finished), finished_how: r.how,
    route_km: r.routeKm ?? null, driven_km: r.drivenKm ?? null, covered_pct: r.coveredPct ?? null,
    missed_count: r.missedCount ?? null, missed_m: r.missedM ?? null, notes_count: r.notesCount ?? null,
    track_path: r.up.driven ? `${r.id}-driven.gpx` : null, missed_path: r.up.missed ? `${r.id}-missed.gpx` : null,
  });

  async function sendReport(r) {
    for (const part of ['driven', 'missed']) {
      if (!r.files[part] || r.up[part]) continue;
      const blob = await files.get(`gpx:${r.id}-${part}`).catch(() => null);
      if (blob && blob.size) { await upload('tracks', `${r.id}-${part}.gpx`, blob, 'application/gpx+xml'); r.up[part] = true; }
      else r.files[part] = false;                        // the phone lost it: the report goes without
      saveReports();
    }
    await rpc('save_day_report', { report: reportRow(r), device_key: device });
    reports = reports.filter((x) => x !== r);
    dropReportFiles(r);
    last = { id: r.id, route: r.route, rh: r.rh, at: now() };
    storage.set(K.last, last);
  }

  const coverRow = (c) => ({
    id: c.id, phone: phone || null, route: String(c.route || '-').slice(0, 120), route_hash: c.rh ? String(c.rh).slice(0, 40) : null,
    route_km: c.routeKm ?? null, driven_km: c.drivenKm ?? null, started_at: c.started ? iso(c.started) : null,
    // where it stopped goes with the missed lines (1.23): the table has no column for it, and older apps pass over it
    driven: c.driven || [], missed: [...(c.missed || []), ...(c.stop == null ? [] : [{ stop: c.stop }])],
  });
  const coverDue = (c) => Math.max(c.asap ? 0 : (c.at || 0) + COVER_HOLD, c.retryAt || 0);
  async function sendCover(c) {
    const v = c.v;
    await rpc('save_coverage', { cov: coverRow(c), device_key: device });
    c.sv = Math.max(c.sv || 0, v);
    coverStatus.missing = false;
  }
  // A database that doesn't have the coverage functions yet (its migration hasn't been run)
  const noFunction = (e) => !!e && e.status === 404 && /PGRST202|Could not find the function/.test(e.body || e.message || '');

  // Send whatever is due, one thing after another. A lost connection stops the round (and the next one
  // waits 15 s, then longer, up to 5 min); a refusal only holds back the note or report it was about.
  // force ("send now"): everything waiting, at once.
  async function flush(force = false) {
    if (!configured || status.busy) return;
    cancel(timer); timer = null;
    cleanup();
    status.offline = !online();
    if (status.offline && !force) { pauseUntil = Math.max(pauseUntil, now() + 30000); plan(); emit(); return; }
    if (!force && now() < pauseUntil) { plan(); return; }
    status.busy = true; emit();
    let lost = false, refused = false, sent = false;
    const jobs = [
      ...notes.filter((n) => wants(n) && (force || dueAt(n) <= now())).map((n) => [n, sendNote]),
      ...reports.filter((r) => force || (r.retryAt || 0) <= now()).map((r) => [r, sendReport]),
      // coverage goes last, and quietly: a refusal there never shows as notes not sent
      ...cover.filter((c) => c.sv < c.v && (force || coverDue(c) <= now())).map((c) => [c, sendCover, true]),
    ];
    for (const [item, go, quiet] of jobs) {
      try { await go(item, force); item.tries = 0; item.retryAt = 0; item.err = null; sent = true; }
      catch (e) {
        if (e.net) { lost = true; break; }
        if (quiet) { if (noFunction(e)) coverStatus.missing = true; } else refused = true;
        item.tries = (item.tries || 0) + 1;
        item.retryAt = now() + Math.min(3600000, 60000 * 2 ** Math.min(6, item.tries - 1));
        item.err = String((e && e.message) || e).slice(0, 300);
        console.warn('STS NAV: not sent', item.id, item.err);
      }
    }
    status.busy = false;
    if (lost) { backoff = Math.min(300000, backoff ? backoff * 2 : 15000); pauseUntil = now() + backoff; } else backoff = 0;
    status.err = lost ? 'net' : refused ? 'refused' : null;
    if (sent) status.okAt = now();
    cleanup(); saveNotes(); saveReports(); saveCover(); plan(); emit();
  }

  // ---------------------------------------------------------------- every phone's notes, read back

  // One note as the database gives it, in the shape the app draws (shared: from the database, not this phone)
  const fromRow = (r) => ({
    id: r.id, t: Date.parse(r.created_at), cat: CAT[r.kind] || null, text: r.body || '', street: r.street || '',
    km: r.route_km == null ? null : Number(r.route_km), lat: r.lat, lon: r.lon, phone: r.phone || '', route: r.route || '',
    clip: r.clip_path ? { dur: r.clip_seconds || 0, url: `${base}/storage/v1/object/public/clips/${encodeURIComponent(r.clip_path)}` } : null,
    done: r.status === 'done', shared: true,
  });
  function forgetShared(id) {
    if (!shared.list.some((x) => x.id === id)) return;
    shared = { ...shared, list: shared.list.filter((x) => x.id !== id) };
    storage.set(K.shared, shared);
  }
  // Deleted or brought back from this phone, { at, note (null: deleted) }: a read that was already under way then
  // doesn't know it yet, and must not undo it
  const decided = new Map();
  const usable = (r) => r && typeof r.id === 'string' && Number.isFinite(r.lat) && Number.isFinite(r.lon) && !Number.isNaN(Date.parse(r.created_at));

  // Read every phone's notes, from the first on (until 1.24 those of the last 90 days). A failure keeps the last copy (and
  // says why: no connection, or refused).
  async function fetchShared() {
    if (!configured || sharedStatus.busy) return;
    sharedStatus.busy = true; emit();
    try {
      const began = now();
      const r = await call('/rest/v1/rpc/list_notes', { body: JSON.stringify({ since: iso(0) }), type: 'application/json' });
      const rows = await r.json();
      if (!Array.isArray(rows)) throw new Error('not a list of notes');
      let list = rows.filter(usable).map(fromRow);
      for (const [id, d] of decided) {
        if (d.at < began) { decided.delete(id); continue; }                  // this read knows it
        list = list.filter((n) => n.id !== id);
        if (d.note) list.push(d.note);
      }
      shared = { at: now(), list: list.sort((a, b) => b.t - a.t) };
      storage.set(K.shared, shared);
      if (rows.length < MAX_LIST) noticeGone(began);
      sharedStatus.err = null;
    } catch (e) {
      sharedStatus.err = e && e.net ? 'net' : 'refused';
      console.warn('STS NAV: notes not read', (e && e.message) || e);
    } finally {
      sharedStatus.busy = false; emit();
    }
  }

  // A note of this phone that was sent, and that the database no longer lists, has been deleted on another phone's
  // map (or in the office): it goes from here too, and comes back if it is brought back there (1.19)
  function noticeGone(began) {
    const listed = new Set(shared.list.map((n) => n.id));
    let any = false;
    for (const n of notes) {
      if (n.sim || n.pending || n.del || !n.sv || (n.sat || 0) >= began) continue;
      const gone = !listed.has(n.id);
      if (gone !== !!n.gone) { n.gone = gone; any = true; }
    }
    if (any) saveNotes();
  }

  // Another phone's note, deleted for everyone (1.19): at once, or not at all. Says how it went: 'ok'; 'gone', it
  // was deleted already; 'net', no connection; 'old', the database doesn't have the function yet; 'refused'.
  async function removeShared(id) {
    const n = shared.list.find((x) => x.id === id);
    if (!n) return 'gone';
    try {
      const was = await (await rpc('remove_note', { note_id: id, device_key: device, phone_name: phone || null }, QUICK)).json();
      removed.set(id, n);
      decided.set(id, { at: now(), note: null });
      forgetShared(id); emit();
      return was === true ? 'ok' : 'gone';
    } catch (e) {
      console.warn('STS NAV: not deleted', id, (e && e.message) || e);
      return e && e.net ? 'net' : noFunction(e) ? 'old' : 'refused';
    }
  }
  const removed = new Map();                             // the notes deleted that way, for the undo
  async function restoreShared(id) {
    const n = removed.get(id);
    if (!n) return false;
    try { if (await (await rpc('restore_note', { note_id: id, device_key: device }, QUICK)).json() !== true) return false; }
    catch (e) { console.warn('STS NAV: not brought back', id, (e && e.message) || e); return false; }
    removed.delete(id);
    decided.set(id, { at: now(), note: n });
    shared = { ...shared, list: [...shared.list.filter((x) => x.id !== id), n].sort((a, b) => b.t - a.t) };
    storage.set(K.shared, shared);
    emit();
    return true;
  }

  // ---------------------------------------------------------------- every phone's coverage, read back (1.17)

  const coverUsable = (r) => r && typeof r.id === 'string' && Array.isArray(r.driven) && !Number.isNaN(Date.parse(r.updated_at));
  const coverFromRow = (r) => ({
    id: r.id, phone: r.phone || '', route: r.route || '', rh: r.route_hash || '',
    routeKm: r.route_km == null ? null : Number(r.route_km), drivenKm: r.driven_km == null ? null : Number(r.driven_km),
    started: r.started_at ? Date.parse(r.started_at) : null, at: Date.parse(r.updated_at),
    driven: r.driven, missed: Array.isArray(r.missed) ? r.missed.filter(Array.isArray) : [], shared: true,
    stop: stopIn(r.missed),
  });
  // where the drive stopped, in metres along its route; null from a version before 1.23
  const stopIn = (missed) => { const s = Array.isArray(missed) && missed.find((m) => m && m.stop >= 0); return s && Number.isFinite(s.stop) ? s.stop : null; };

  // Everything (full), or only what changed since the last read. A failure keeps the last copy.
  async function fetchCoverage(full = false) {
    if (!configured || coverStatus.busy) return;
    coverStatus.busy = true; emit();
    try {
      const since = full ? null : coverShared.upTo;
      const r = await call('/rest/v1/rpc/list_coverage', { body: JSON.stringify({ changed_since: since }), type: 'application/json' });
      const rows = await r.json();
      if (!Array.isArray(rows)) throw new Error('not a list of drives');
      const byId = new Map(since ? coverShared.list.map((c) => [c.id, c]) : []);
      let upTo = since, changedAny = !since;
      for (const row of rows) {
        if (!coverUsable(row)) continue;
        byId.set(row.id, coverFromRow(row)); changedAny = true;
        if (!upTo || Date.parse(row.updated_at) > Date.parse(upTo)) upTo = row.updated_at;
      }
      coverShared = { at: now(), upTo, list: [...byId.values()] };
      storage.set(K.coverShared, coverShared);            // a full phone keeps it in memory only
      if (changedAny) coverVersion++;
      coverStatus.err = null; coverStatus.missing = false;
    } catch (e) {
      coverStatus.err = e && e.net ? 'net' : 'refused';
      if (noFunction(e)) coverStatus.missing = true;
      console.warn('STS NAV: coverage not read', (e && e.message) || e);
    } finally {
      coverStatus.busy = false; emit();
    }
  }

  // The next time something is worth trying
  function plan() {
    cancel(timer); timer = null;
    if (!configured) return;
    let next = Infinity;
    for (const n of notes) if (wants(n)) next = Math.min(next, dueAt(n));
    for (const r of reports) next = Math.min(next, r.retryAt || 0);
    for (const c of cover) if (c.sv < c.v) next = Math.min(next, coverDue(c));
    if (next === Infinity) return;
    const wait = Math.max(next, pauseUntil) - now();
    timer = later(() => flush(), Math.min(3600000, Math.max(300, wait)));
  }

  // Back online, or the app is open again: try at once, whatever the last failure said
  function wake() { pauseUntil = 0; backoff = 0; flush(); }

  function state() {
    const live = notes.filter((n) => !n.sim && !n.pending && !n.del && !n.gone);
    return {
      configured, busy: status.busy, offline: status.offline, err: status.err, okAt: status.okAt, last,
      notes: live.filter((n) => n.sv < n.v).length, reports: reports.length,
    };
  }

  cleanup();
  plan();
  return {
    configured,
    get all() { return notes.filter((n) => !n.del && !n.gone); },
    // every other phone's notes (and this phone's own that it no longer holds), as last read
    get others() { const mine = new Set(notes.map((n) => n.id)); return shared.list.filter((n) => !mine.has(n.id)); },
    sharedById: (id) => (find(id) ? null : shared.list.find((n) => n.id === id) || null),
    sharedState: () => ({ at: shared.at, busy: sharedStatus.busy, err: sharedStatus.err, count: shared.list.length }),
    fetchShared, removeShared, restoreShared,
    // coverage (1.17): this phone's drives, and every other phone's as last read
    get coverMine() { return cover; },
    get coverOthers() { const mine = new Set(cover.map((c) => c.id)); return coverShared.list.filter((c) => !mine.has(c.id)); },
    coverState: () => ({ at: coverShared.at, busy: coverStatus.busy, err: coverStatus.err, missing: coverStatus.missing,
      version: coverVersion, waiting: cover.filter((c) => c.sv < c.v).length }),
    putCoverage, sendCoverage, fetchCoverage,
    forRoute: (rh) => notes.filter((n) => !n.del && !n.gone && n.rh === rh),
    byId: (id) => { const n = find(id); return n && !n.del && !n.gone ? n : null; },
    isSent: (id) => { const n = find(id); return !!n && n.sv >= n.v; },
    clip: (id) => files.get('clip:' + id).catch(() => null),
    add, update, finish, remove, restore, dropPractice, addReport,
    flush, wake, state,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    get phone() { return phone; },
    setPhone(v) { phone = String(v || '').trim().slice(0, 60); storage.set(K.phone, phone); },
  };
}
