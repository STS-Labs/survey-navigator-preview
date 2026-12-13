// A stand-in for the team's Supabase project, for checking how the app sends driver notes without touching the
// real one. It answers the eight functions and the two buckets the way supabase/migrations/ sets them up:
// the same checks on every field, uploads only under the allowed names and types, no replacing a file
// (a second upload is refused as a duplicate), a note or report changed only by the phone that sent it, every
// phone's notes readable through list_notes, and the voice clips playable from their public address. The
// coverage (1.17): save_coverage and list_coverage. Deleting any phone's note, and its undo (1.19): remove_note
// and restore_note. startMock({ missing: [...] }) plays a database whose newer migrations haven't run (those
// functions are not found).
//
//   node tests/mock_supabase.mjs [appPort] [apiPort]
// serves the app on http://localhost:<appPort> (default 8765) with js/config.js pointing at the stand-in on
// <apiPort> (default 8766). What arrived: GET /__mock/state. Make the next requests fail:
// POST /__mock/fail {"mode": "net" | "status", "status": 503, "count": 1}.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MOCK_KEY = 'sb_publishable_mock_0123456789abcdefghij';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const BUCKETS = {
  clips: { public: true, limit: 5242880, types: ['audio/mp4', 'audio/aac', 'audio/x-m4a', 'audio/webm', 'audio/ogg', 'audio/mpeg', 'audio/wav'], name: new RegExp(`^${UUID}\\.(m4a|mp4|aac|webm|ogg|mp3|wav)$`) },
  tracks: { limit: 20971520, types: ['application/gpx+xml', 'application/xml', 'text/xml'], name: new RegExp(`^${UUID}-(driven|missed)\\.gpx$`) },
};
const KINDS = ['street_closed', 'roadworks', 'lot_not_visible', 'new_lot', 'no_lot', 'other', 'good_for_lot'];       // good_for_lot: 20261213120000
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, x-upsert, cache-control',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

class PgError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const hashOf = (key) => {
  if (typeof key !== 'string' || key.length < 32 || key.length > 128) throw new PgError(400, '22023', 'The phone key must be 32 to 128 characters.');
  return createHash('sha256').update(key, 'utf8').digest('hex');
};
const check = (ok, what) => { if (!ok) throw new PgError(400, '23514', `new row violates check constraint "${what}"`); };
const len = (v, max) => v == null || String(v).length <= max;
const num = (v) => v == null || (typeof v === 'number' && Number.isFinite(v));

export function startMock({ port = 0, key = MOCK_KEY, duplicateStatus = 400, missing = [] } = {}) {
  const state = { notes: new Map(), reports: new Map(), coverage: new Map(), files: new Map(), log: [], fail: null };
  let lastStamp = 0;                                     // now(), never the same twice (Postgres has microseconds)
  const stamp = () => { lastStamp = Math.max(Date.now(), lastStamp + 1); return new Date(lastStamp).toISOString(); };

  const rpc = {
    save_note({ note: r, device_key }) {
      const h = hashOf(device_key);
      check(r && new RegExp(`^${UUID}$`).test(r.id), 'id is a uuid');
      check(!Number.isNaN(Date.parse(r.created_at)), 'created_at');
      check(typeof r.route === 'string' && r.route.length > 0 && r.route.length <= 120, 'route');
      check(typeof r.lat === 'number' && r.lat >= -90 && r.lat <= 90 && typeof r.lon === 'number' && r.lon >= -180 && r.lon <= 180, 'lat/lon');
      check(r.kind == null || KINDS.includes(r.kind), 'notes_kind_check');
      check(len(r.body, 2000) && len(r.street, 200) && len(r.phone, 60) && len(r.clip_path, 80), 'lengths');
      check(r.clip_seconds == null || (r.clip_seconds >= 0 && r.clip_seconds <= 600), 'clip_seconds');
      check(num(r.route_km) && num(r.accuracy_m) && num(r.heading_deg) && num(r.speed_kmh), 'numbers');
      const old = state.notes.get(r.id);
      if (old && old.device_hash !== h) throw new PgError(401, '42501', 'This note was sent from another phone.');
      const row = old
        ? { ...old, phone: r.phone, kind: r.kind, body: r.body, clip_path: r.clip_path ?? old.clip_path, clip_seconds: r.clip_seconds ?? old.clip_seconds, updated_at: new Date().toISOString(), saves: old.saves + 1 }
        : { ...r, device_hash: h, received_at: new Date().toISOString(), status: 'new', deleted_at: null, saves: 1 };
      state.notes.set(r.id, row);
    },
    // newest first, deleted ones left out, from the last 90 days unless asked otherwise; never the phone's hash
    list_notes({ since = null } = {}) {
      const from = since == null ? Date.now() - 90 * 864e5 : Date.parse(since);
      if (Number.isNaN(from)) throw new PgError(400, '22007', `invalid input syntax for type timestamp with time zone: "${since}"`);
      return [...state.notes.values()]
        .filter((n) => !n.deleted_at && Date.parse(n.created_at) >= from)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
        .slice(0, 2000)
        .map((n) => ({ id: n.id, created_at: n.created_at, phone: n.phone ?? null, route: n.route, route_km: n.route_km ?? null,
          street: n.street ?? null, lat: n.lat, lon: n.lon, kind: n.kind ?? null, body: n.body ?? null,
          clip_path: n.clip_path ?? null, clip_seconds: n.clip_seconds ?? null, status: n.status }));
    },
    delete_note({ note_id, device_key }) {
      const h = hashOf(device_key), n = state.notes.get(note_id);
      if (n && n.device_hash === h && !n.deleted_at) Object.assign(n, { deleted_at: new Date().toISOString(), deleted_by: h, deleted_phone: n.phone ?? null });
    },
    // any phone's note (1.19); the phone that deleted it can bring it back within the hour
    remove_note({ note_id, device_key, phone_name = null }) {
      const h = hashOf(device_key), n = state.notes.get(note_id);
      if (!n || n.deleted_at) return false;
      Object.assign(n, { deleted_at: new Date().toISOString(), deleted_by: h, deleted_phone: String(phone_name ?? '').trim().slice(0, 60) || null });
      return true;
    },
    restore_note({ note_id, device_key }) {
      const h = hashOf(device_key), n = state.notes.get(note_id);
      if (!n || !n.deleted_at || n.deleted_by !== h || Date.now() - Date.parse(n.deleted_at) >= 3600000) return false;
      Object.assign(n, { deleted_at: null, deleted_by: null, deleted_phone: null });
      return true;
    },
    save_day_report({ report: r, device_key }) {
      const h = hashOf(device_key);
      check(r && new RegExp(`^${UUID}$`).test(r.id), 'id is a uuid');
      check(typeof r.route === 'string' && r.route.length > 0 && r.route.length <= 120, 'route');
      check(!Number.isNaN(Date.parse(r.finished_at)), 'finished_at');
      check(r.finished_how == null || ['arrived', 'by_hand'].includes(r.finished_how), 'finished_how');
      check(r.covered_pct == null || (r.covered_pct >= 0 && r.covered_pct <= 100), 'covered_pct');
      check(len(r.track_path, 80) && len(r.missed_path, 80) && len(r.phone, 60), 'lengths');
      const old = state.reports.get(r.id);
      if (old && old.device_hash !== h) throw new PgError(401, '42501', 'This report was sent from another phone.');
      state.reports.set(r.id, { ...r, device_hash: h, received_at: new Date().toISOString() });
    },
    // one row per phone and drive; the same id updates it, only from the phone that sent it
    save_coverage({ cov: c, device_key }) {
      const h = hashOf(device_key);
      if (JSON.stringify(c ?? null).length * 1.15 > 300000) throw new PgError(400, '22023', 'This coverage is too large.');
      check(c && new RegExp(`^${UUID}$`).test(c.id), 'id is a uuid');
      check(typeof c.route === 'string' && c.route.length > 0 && c.route.length <= 120, 'route');
      check(len(c.phone, 60) && len(c.route_hash, 40), 'lengths');
      check(Array.isArray(c.driven) && (c.missed == null || Array.isArray(c.missed)), 'coverage_driven_check');
      check(num(c.route_km) && num(c.driven_km) && (c.started_at == null || !Number.isNaN(Date.parse(c.started_at))), 'numbers');
      const old = state.coverage.get(c.id);
      if (old && old.device_hash !== h) throw new PgError(401, '42501', 'This coverage was sent from another phone.');
      const row = { id: c.id, phone: c.phone ?? null, route: c.route, route_hash: c.route_hash ?? null, route_km: c.route_km ?? null,
        driven_km: c.driven_km ?? null, started_at: c.started_at ?? null, driven: c.driven, missed: c.missed ?? [] };
      const at = stamp();
      state.coverage.set(c.id, old ? { ...old, ...row, updated_at: at, saves: old.saves + 1 } : { ...row, device_hash: h, received_at: at, updated_at: at, saves: 1 });
    },
    // oldest change first, all or only what changed after a time; never the phone's hash
    list_coverage({ changed_since = null } = {}) {
      const from = changed_since == null ? -Infinity : Date.parse(changed_since);
      if (Number.isNaN(from)) throw new PgError(400, '22007', `invalid input syntax for type timestamp with time zone: "${changed_since}"`);
      return [...state.coverage.values()]
        .filter((c) => Date.parse(c.updated_at) > from)
        .sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at))
        .slice(0, 1000)
        .map((c) => ({ id: c.id, phone: c.phone, route: c.route, route_hash: c.route_hash, route_km: c.route_km, driven_km: c.driven_km,
          started_at: c.started_at, updated_at: c.updated_at, driven: c.driven, missed: c.missed }));
    },
  };
  for (const name of missing) delete rpc[name];

  const send = (res, status, body) => {
    res.writeHead(status, { ...CORS, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (req.method === 'OPTIONS') { res.writeHead(200, CORS); res.end(); return; }
    if (url.pathname === '/__mock/state') {
      return send(res, 200, { notes: [...state.notes.values()], reports: [...state.reports.values()], coverage: [...state.coverage.values()],
        files: [...state.files.entries()].map(([k, f]) => ({ path: k, type: f.type, size: f.data.length })), log: state.log });
    }
    if (url.pathname === '/__mock/fail') { state.fail = JSON.parse(body.toString() || 'null'); return send(res, 200, { ok: true }); }

    const entry = { method: req.method, path: url.pathname, at: Date.now() };
    state.log.push(entry);
    if (state.fail && state.fail.count > 0) {
      state.fail.count--;
      entry.result = 'failed: ' + state.fail.mode;
      if (state.fail.mode === 'net') { req.socket.destroy(); return; }
      return send(res, state.fail.status || 503, { message: 'Service Unavailable' });
    }
    // A public bucket's files, by their address alone (no key), as the phones play the voice clips
    const pub = url.pathname.match(/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
    if (pub && req.method === 'GET') {
      const [, bucket, name] = pub, f = state.files.get(`${bucket}/${decodeURIComponent(name)}`);
      entry.file = `${bucket}/${name}`;
      if (!BUCKETS[bucket] || !BUCKETS[bucket].public) { entry.result = 400; return send(res, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }); }
      if (!f) { entry.result = 400; return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' }); }
      entry.result = 200;
      res.writeHead(200, { ...CORS, 'Content-Type': f.type, 'Content-Length': f.data.length, 'Accept-Ranges': 'none' });
      res.end(f.data);
      return;
    }
    if (req.headers.apikey !== key) { entry.result = 401; return send(res, 401, { message: 'Invalid API key' }); }
    if (req.method !== 'POST') { entry.result = 405; return send(res, 405, { message: 'POST only here' }); }

    const fn = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (fn) {
      if (!rpc[fn[1]]) { entry.result = 404; return send(res, 404, { code: 'PGRST202', message: `Could not find the function public.${fn[1]}` }); }
      try {
        const args = JSON.parse(body.toString() || '{}');
        entry.args = args;
        const out = rpc[fn[1]](args);
        entry.result = out === undefined ? 204 : 200;
        return out === undefined ? send(res, 204) : send(res, 200, out);
      } catch (e) {
        entry.result = e.status || 400;
        return send(res, e.status || 400, { code: e.code || '22P02', message: e.message, details: null, hint: null });
      }
    }
    const obj = url.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
    if (obj) {
      const [, bucket, name] = obj, b = BUCKETS[bucket], type = String(req.headers['content-type'] || '').split(';')[0].trim();
      entry.file = `${bucket}/${name}`;
      if (!b) { entry.result = 400; return send(res, 400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' }); }
      if (!b.name.test(name)) { entry.result = 403; return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }); }
      if (!b.types.includes(type)) { entry.result = 400; return send(res, 400, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${type} is not supported` }); }
      if (body.length > b.limit) { entry.result = 413; return send(res, 413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' }); }
      if (state.files.has(entry.file)) {
        entry.result = duplicateStatus;
        return send(res, duplicateStatus, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      }
      state.files.set(entry.file, { type, data: body });
      entry.result = 200;
      return send(res, 200, { Key: entry.file, Id: crypto.randomUUID() });
    }
    entry.result = 404;
    send(res, 404, { message: 'no such address' });
  });

  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${server.address().port}`;
    resolve({ url, key, state, server, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) });
  }));
}

// The app itself, from this repository, with js/config.js pointing at the stand-in
export function startApp({ port, apiUrl, key = MOCK_KEY }) {
  const root = normalize(join(fileURLToPath(new URL('.', import.meta.url)), '..'));
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.gpx': 'application/gpx+xml', '.m4a': 'audio/mp4', '.svg': 'image/svg+xml' };
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path === '/js/config.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      res.end(`export const SUPABASE_URL = ${JSON.stringify(apiUrl)};\nexport const SUPABASE_KEY = ${JSON.stringify(key)};\n`);
      return;
    }
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch { res.writeHead(404); res.end('not found'); }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const appPort = Number(process.argv[2]) || 8765, apiPort = Number(process.argv[3]) || 8766;
  const api = await startMock({ port: apiPort });
  await startApp({ port: appPort, apiUrl: api.url });
  console.log(`app: http://localhost:${appPort}   stand-in database: ${api.url}/__mock/state`);
}
