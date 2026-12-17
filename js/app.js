// STS NAV (Survey Navigator): the phone app around js/core.js (screens, map, GPS, voice, saving progress).
import { prepare, parseGpx, Navigator, slice, pointAt, hashText, bearing, angleDiff, packLine, unpackLine } from './core.js';
import { SimCar } from './sim.js';
import { STR, speech } from './i18n.js';
import { arrowSvg, UI, CAR_SVG, pinSvg, glyphSvg } from './icons.js';
import { SURVEY_DAYS, PICKER_DAYS, RETIRED_FILES, loadSurveyDay } from './days.js';
import { VOICE_DIR, VOICE_CLIPS, clipsFor, gapAfter } from './voice.js';
import { loadLots } from './lots.js';
import { openGaps, planSweep, MIN_GAP } from './sweep.js';
import { stopOf, reachOf, reachPct, END } from './done.js';
import { createNotes, idbFiles, NOTE_KINDS, uuid } from './notes.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const APP_VERSION = '1.28.0 (17 Dec 2026)';
// Street data by city: a route uses the file whose box holds all of it (each box as in its file's "bbox",
// built by tools/build_network.py: W, S, E, N); a route outside every box gets arrows from its shape only
// The two cities: their street data, and where the map screen looks when there is nothing of theirs to show
const NETS = [
  { id: 'tbilisi', url: 'data/tbilisi-net.json', bbox: [44.60, 41.60, 45.10, 41.86], centre: [44.7930, 41.7151], zoom: 12 },
  { id: 'batumi', url: 'data/batumi-net.json', bbox: [41.53, 41.50, 41.77, 41.75], centre: [41.6400, 41.6240], zoom: 12.4 },
];
const cityAt = (lon, lat) => NETS.find(({ bbox: [W, S, E, N] }) => lon >= W && lon <= E && lat >= S && lat <= N) || null;
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';      // recoloured to the night design on load
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const NEAR = 320, AHEAD = 1500;          // metres of route drawn bold / drawn at all ahead of the car

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/* ------------------------------------------------------------------ saved state (this phone only) */

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  // v: the value, or a function giving it as it stands after room was made
  set(k, v) {
    for (;;) {
      try { localStorage.setItem(k, JSON.stringify(typeof v === 'function' ? v() : v)); return true; }
      catch { if (REREAD.includes(k) || !makeRoom()) return false; }
    }
  },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
const K = { route: 'sn1.route', settings: 'sn1.settings', prog: (h) => 'sn1.prog.' + h, trace: (h) => 'sn1.trace.' + h, dayMeta: 'sn1.daymeta', back: 'sn1.back' };
const REREAD = ['sn1.shared', 'sn1.covershared'];      // every phone's notes and drives as last read (js/notes.js): the database has them

// A phone keeps 5 MB for the app here, some iPhones half of that: two to five days of GPS tracks. Once it was full a
// new day's progress could not be kept, and was gone without a word when the app was closed. Now the tracks make room
// (1.21): the longest one of the other days gives up every second point, again and again if need be, and after them
// the day's own, but for its last half hour. No track is ever deleted. False: nothing left to give.
const SHORT_TRACK = 100000;      // characters: 7 hours with a point every 10 s
const thinned = (t, keep) => t.filter((p, i) => i % 2 === 0 || i >= t.length - keep);
function makeRoom() {
  try {
    const own = day && K.trace(day.hash);
    let longest = null, size = SHORT_TRACK;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i), n = k.startsWith(K.trace('')) && k !== own ? localStorage.getItem(k).length : 0;
      if (n > size) { longest = k; size = n; }
    }
    if (longest) { localStorage.setItem(longest, JSON.stringify(thinned(JSON.parse(localStorage.getItem(longest)), 1))); return true; }
    if (!own || sim || trace.length < 4000) return false;
    trace = thinned(trace, 1800);
    try { localStorage.setItem(own, JSON.stringify(trace)); } catch { /* still too long: asked again */ }
    return true;
  } catch { return false; }
}

// Screens in Georgian only. The voice is a choice (since 1.5.4): the recorded Georgian clips ('ka', the
// default) or the phone's own English voice ('en'). The older 'voice' setting of 1.3 is not used any more.
const settings = Object.assign({ muted: false, mapCity: null, mapRoute: null }, store.get(K.settings, {}), { lang: 'ka' });
settings.layers = { notes: true, lots: true, cov: true, route: false, ...(settings.layers || {}) };    // the map's layers (1.17; route 1.27)
delete settings.voice;
if (settings.voiceLang !== 'en') settings.voiceLang = 'ka';
const saveSettings = () => store.set(K.settings, settings);
const T = STR.ka;

// Driver notes: kept on this phone, sent to the team's database when there is a connection (js/notes.js)
const notes = createNotes({
  url: SUPABASE_URL, key: SUPABASE_KEY, storage: store, files: idbFiles(),
  fetch: (...a) => fetch(...a), online: () => navigator.onLine !== false,
});

/* ------------------------------------------------------------------ app state */

let netCache = { url: null, promise: null };    // one city's street data in memory at a time
let day = null;                 // { text, hash, name, proj, net, route, sweep (a gap sweep's own facts, 1.19) }
let nav = null;
let map = null, mapLoaded = null, mapReady = false, carMarker = null, lots = null;
let screen = 'home', follow = true, followTimer = null;
let watchId = null, wakeLock = null, gpsBlocked = false;
let sim = null, simTimer = null, simMult = 4, simClock = 0, simFed = -1, simBackup = null;
let lastSnap = null, lastRawFix = null, lastFixReal = 0, covAt = 0, saveAt = 0, traceAt = 0;
let trace = [], unkept = false;  // the GPS track of the day in hand; whether its progress could not be saved
let toastTimer = null, paused = false, easeUntil = 0;
let dayPickerOpen = false;
// Of each bundled day's file, as this app reads it: { hash, total (m), lap (a turnover loop), done (how much of it is driven, below) }
let dayMeta = store.get(K.dayMeta, null) || {};
let rec = null, panel = null;   // the note being recorded; the note card on screen ({ mode, id, edit })

/* ------------------------------------------------------------------ street map + route */

// The city whose street data covers the whole route (null: none does)
function netFor(text) {
  let s = Infinity, w = Infinity, n = -Infinity, e = -Infinity;
  for (const [la, lo] of parseGpx(text).points) {      // (throws 'no-points' as prepare would)
    if (la < s) s = la; if (la > n) n = la;
    if (lo < w) w = lo; if (lo > e) e = lo;
  }
  return NETS.find(({ bbox: [W, S, E, N] }) => s >= S && n <= N && w >= W && e <= E) || null;
}

// The street data of one city. Only the last city asked for is kept in memory: switching between a
// Tbilisi and a Batumi day reads the other file again (from the offline copy) instead of holding both.
function loadNetwork(city) {
  if (!city) return Promise.resolve(null);
  if (netCache.url !== city.url || !netCache.promise) {
    const promise = fetch(city.url)
      .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .catch((e) => {
        console.warn('street network not available', city.url, e);
        if (netCache.promise === promise) netCache = { url: null, promise: null };
        return null;
      });
    netCache = { url: city.url, promise };
  }
  return netCache.promise;
}

// A route read and matched to the streets; nothing on the phone changes yet
async function readDay(text, name = null, sweep = null) {
  const p = prepare(text, await loadNetwork(netFor(text)));
  if (sweep) p.route.need = sweep.need;                // a gap sweep: only its gaps have to be driven (1.19)
  return { text, hash: hashText(text), name: name || p.gpx.name || T.appName, proj: p.proj, net: p.net, route: p.route, sweep };
}
// From now on it is the route in hand; persist: after a restart of the app too
function setDay(d, persist) {
  dayPickerOpen = false;                               // a route taken: the start screen shows its card, not the list (1.24)
  if (persist) dropOldSweep(d);
  day = d;
  $('toast').hidden = true;                            // a message about the other route, and its undo
  nav = null; trace = store.get(K.trace(d.hash), []) || [];
  lastSnap = null; lastRawFix = null;                  // those were in the other route's metres
  if (persist) store.set(K.route, { text: d.text, name: d.name, at: Date.now(), ...(d.sweep ? { sweep: d.sweep } : {}) });
  warmOffline(d.route.bbox);
}
async function openDay(text, persist = true, name = null, sweep = null) { setDay(await readDay(text, name, sweep), persist); return day; }

// One sweep is kept at a time: when another route takes its place, its progress and its track go (its coverage
// stays, as every drive's). With a day's route opened, so does the text of the day it was to go back to.
function dropOldSweep(d) {
  const old = store.get(K.route, null);
  if (!d.sweep) store.del(K.back);
  if (!old || !old.sweep || !old.text) return;
  const h = hashText(old.text);
  if (h !== d.hash) { store.del(K.prog(h)); store.del(K.trace(h)); }
}

function savedProgress() { return day ? store.get(K.prog(day.hash), null) : null; }

function makeNav(restore = true) {
  const n = new Navigator(day.route, day.net, day.proj), prog = restore ? savedProgress() : null;
  n.restore(prog);
  n.run = (prog && prog.run) || uuid();              // this drive of the route, for the coverage (1.17)
  return n;
}

/* ------------------------------------------------------------------ start screen */

const brandHtml = () => '<header class="brand"><img src="icons/logo.png" alt="STS NAV" width="172" height="99"></header>';
// Under the logo, side by side: the routes, and the map (1.24). idle: while something loads they only keep their place
const topHtml = (idle = false) => `<nav class="topbtns"${idle ? ' inert' : ''}>
  <button class="topbtn" ${idle ? '' : 'id="hChooseDay" aria-controls="dayChoices"'} aria-expanded="${dayPickerOpen}">${UI.route}<span>${T.routes}</span></button>
  <button class="topbtn" ${idle ? '' : 'id="hMap"'}>${UI.map}<span>${T.map}</span></button></nav>`;
const errHtml = (msg) => (msg ? `<div class="errnote" role="alert"><b>!</b><span>${esc(msg)}</span></div>` : '');
// Whose map data it is (the licences ask for it), and the app's version: only here, for the moment the app or a route opens (1.24)
const CREDITS = '© OpenStreetMap · OpenMapTiles · OpenFreeMap · 2GIS';
const loadingHtml = (text) => `<div class="wrap">${brandHtml()}${topHtml(true)}<div class="loading" role="status"><span class="spinner"></span><span>${text}</span></div></div>
  <p class="credits">${T.appName} ${APP_VERSION}<br>${CREDITS}</p>`;

function renderHome(msg = '') {
  if (screen === 'map') leaveMap();
  screen = 'home';
  const h = $('home');
  h.hidden = false; $('navUi').hidden = true;
  if (!day) dayPickerOpen = true;                    // nothing loaded: the routes are the first thing to see
  // the route in hand, or in its place the list of the routes
  const card = () => {
    const r = day.route, sw = day.sweep;
    return `<div class="daycard" id="dayCard" ${dayPickerOpen ? 'hidden' : ''}>
        <div><h2>${esc(day.name)}</h2>
          <p class="meta">${T.km((r.total / 1000).toFixed(1))}${sw ? ` · ${T.gapsN(sw.gaps)}` : ''}</p>
          ${sw || day.net ? '' : `<p class="meta small warn">${T.notMatched}</p>`}</div>
        <canvas class="mini-map" id="miniMap"></canvas>
        <div class="go" id="hGo">${goHtml()}</div>
      </div>`;
  };
  h.innerHTML = `<div class="wrap">${brandHtml()}${topHtml()}${errHtml(msg)}${day ? card() : ''}
    <section id="dayChoices" aria-label="${T.routes}" ${dayPickerOpen ? '' : 'hidden'}>${dayTiles()}</section>${voiceRow()}${phoneRow()}</div>`;
  if (day) { drawMiniMap($('miniMap')); bindGo(); }
  $('hChooseDay').onclick = () => {
    if (!day) return;                                  // no route in hand yet to go back to
    dayPickerOpen = !dayPickerOpen;
    $('dayChoices').hidden = !dayPickerOpen; $('dayCard').hidden = dayPickerOpen;
    $('hChooseDay').setAttribute('aria-expanded', String(dayPickerOpen));
    if (!dayPickerOpen) drawMiniMap($('miniMap'));     // hidden, it had no size to be drawn to
  };
  $('hMap').onclick = () => openMap();
  bindVoiceRow(h);
  const phone = $('hPhone');
  if (phone) {
    phone.onchange = () => notes.setPhone(phone.value);
    phone.onkeydown = (e) => { if (e.key === 'Enter') phone.blur(); };
  }
  h.querySelectorAll('[data-day]').forEach((button) => {
    button.onclick = () => chooseSurveyDay(Number(button.dataset.day));
  });
  fillDayTiles();
  countDone();
  refreshCover();
}

// Where "continue" goes on, in metres along the route (1.23). own: where this phone stopped. on: where the drive that has
// come furthest stopped, from the drives in the database, when this phone hasn't come that far (or has lost its
// progress). first: which of them the first button takes: that one, unless this phone started the route again from the
// beginning; its own is offered too then, so that nobody's progress is ever out of reach. Never a missed stretch: the
// camera may have filmed it while the app was in the background. over: another phone has come to the route's end.
// Only on the days that have a percentage: the laps of a loop are this phone's alone.
const FURTHER = 300;             // m: another phone's stop less further on than this is no other place
function stops(n = nav || makeNav()) {
  const along = n.along > 20 ? n.along : null;
  let on = countedHere() ? furthest(day, drivesOf(day.name, day.hash), n.run) : 0;
  if (on < (along || 0) + FURTHER) on = null;
  const over = on != null && on > day.route.total - END, own = on == null || n.coverage().driven >= DRIVE_MIN ? along : null;       // (a few metres are no drive to go back to)
  return { own, on: over ? null : on, over, first: on != null && !over && !(own != null && n.again) ? on : own };
}
// Where a drive of a day stopped (d: the day in hand, or another as prepare reads it): as its phone says, or worked out
// (one of an older version; or of another file of the same day, where the metres are others)
const worked = new Map();
const trusted = (c, hash) => c.stop != null && c.rh === hash;
function stopOfDrive(c, d = day) {
  if (trusted(c, d.hash)) return Math.min(c.stop, d.route.total);
  const key = `${d.hash}:${c.id}:${c.at}`;
  if (!worked.has(key)) worked.set(key, stopOf(d, runLines(c).driven, runLines(c).missed));
  return worked.get(key);
}
// The furthest place the drives of a day have come to, but for this phone's drive `run` (its own place counts instead)
const furthest = (d, drives, run = null) => Math.max(0, ...drives.filter((c) => c.id !== run && isDrive(c)).map((c) => stopOfDrive(c, d)));
const goOn = (s = stops(), at = s.first) => ({ takeOver: at != null && at === s.on ? at : null });       // for startNav

// How far the day in hand has got, and the buttons to drive on: the part of its card that other phones' drives change
let going = null, goShown = '';  // the stops its buttons go on from; what it was last drawn as
function goHtml() {
  const r = day.route, sw = day.sweep, n = nav || makeNav(), s = going = stops(n), km = (m) => (m / 1000).toFixed(1);
  const back = (first) => (sw && sw.back ? `<button class="btn${first ? ' primary' : ''}" id="hBack">${esc(T.sweepBack(sw.back.name))}</button>` : '');
  if (sw) {                                            // a gap sweep: what is left of it, and the way back to its day (1.19)
    const left = n.openNeed();
    return goShown = `<div class="prog-missed${left.gaps ? '' : ' done'}">${T.sweepLeft(left.gaps, T.dist(left.metres))}</div>${homeSendHtml()}
      ${left.gaps ? `<button class="btn primary" id="hStart">${s.own ? T.continueNav : T.start}</button>` : ''}${back(!left.gaps)}
      ${left.gaps && s.own ? `<button class="btn" id="hRestart">${T.restart}</button>` : ''}`;
  }
  // how far this phone is, where there is no percentage of every phone's (two on one card would not agree); its missed list
  const all = counted(day.name, r.lap), ended = s.over || s.own > r.total - END;
  const where = s.own && !all ? T.progress(km(s.own), km(r.total), Math.round(s.own / r.total * 100)) : ended ? T.done : '';
  let mine = '';
  if (s.own && n.cov.some((v) => v)) {
    const missed = missedOf(n), text = T.missedSummary(missed.length, T.dist(metresOf(missed)).replace(' ', '\u00a0'));
    mine = day.net && longEnough(missed).length ? `<button class="prog-missed go" id="hMissed">${text}${UI.chev}</button>`       // to the map, where they can be swept
      : `<div class="prog-missed${missed.length ? '' : ' none'}">${text}</div>`;
  }
  const button = (id, at, note) => `<button class="btn${id === 'hStart' && !s.over ? ' primary' : ''}" id="${id}">${
    at == null ? T.start : T.continueNav}${note ? `<small>${note}</small>` : ''}</button>`;
  const both = s.own != null && s.on != null, note = (at) => (both ? (at === s.on ? T.stopLast : T.stopOwn) : ''), second = s.first === s.on ? s.own : s.on;
  return goShown = `${doneHtml(reachHere(n))}${where || mine ? `<div>${where ? `<div class="prog-line">${where}</div>` : ''}${mine}</div>` : ''}${homeSendHtml()}
    ${s.over && s.own == null ? '' : button('hStart', s.first, note(s.first))}${both ? button('hStart2', second, note(second)) : ''}
    ${s.own != null || s.on != null || s.over ? `<button class="btn" id="hRestart">${T.restart}</button>` : ''}`;
}
function bindGo() {
  const s = going, on = (id, fn) => { if ($(id)) $(id).onclick = fn; };
  on('hStart', () => startNav(goOn(s)));
  on('hStart2', () => startNav(goOn(s, s.first === s.on ? s.own : s.on)));
  on('hBack', () => leaveSweep());
  on('hMissed', () => openMap(true));
  on('hRestart', () => { if (confirm(s.own != null ? T.restartConfirm : T.restartDriven(((s.on ?? day.route.total) / 1000).toFixed(1)))) startNav({ restart: true }); });
}

// The bundled days as tiles: length, and how far each has got, every phone together (1.23; since 1.26 where the car that
// came furthest stopped); of a turnover loop, how far this phone got
function dayTiles() {
  return `<div class="days">${PICKER_DAYS.map((entry) => {
    const m = dayMeta[entry.number];
    return `<button class="tile${day && m && m.hash === day.hash ? ' current' : ''}" data-day="${entry.number}">
      <span class="t-name">${esc(nameOf(entry))}</span>${tileInfo(entry, m)}</button>`;
  }).join('')}</div>`;
}
const nameOf = ({ number, name }) => name || T.dayNumber(number);

function tileInfo(entry, m) {
  if (!m) return '<span class="t-km"></span>';
  const all = counted(nameOf(entry), m.lap), prog = all ? null : store.get(K.prog(m.hash), null);
  const at = all ? reachOn(entry, m) : m.lap != null && prog && prog.along > 20 ? prog.along : null;
  const pct = at == null ? null : all ? reachPct(at, m.total) : Math.min(100, Math.round(at / m.total * 100));
  return `<span class="t-km">${T.km((m.total / 1000).toFixed(1))}</span>`
    + (pct == null ? '' : `<span class="t-prog${all ? ' all' : ''}${pct ? '' : ' none'}"><span class="tb"><i style="width:${pct}%"></i></span><span>${pct}%</span></span>`);
}
function showTile(entry) {
  const tile = document.querySelector(`.tile[data-day="${entry.number}"]`), m = dayMeta[entry.number];
  if (!tile || !m) return;
  tile.querySelectorAll('.t-km, .t-prog').forEach((el) => el.remove());
  tile.insertAdjacentHTML('beforeend', tileInfo(entry, m));
  tile.classList.toggle('current', !!(day && m.hash === day.hash));
}

// Lengths come from the app's own reading of each day (the files also carry other lines), worked out
// once per file version in the background and remembered on this phone
let tilesChecked = false;
async function fillDayTiles() {
  if (tilesChecked) return;
  tilesChecked = true;
  for (const entry of PICKER_DAYS) {
    const { number } = entry;
    try {
      const text = await loadSurveyDay(number);
      const hash = hashText(text), m = dayMeta[number];
      if (!m || m.hash !== hash || m.lap == null) {
        const city = netFor(text), netDoc = await loadNetwork(city);
        if (city && !netDoc) { tilesChecked = false; return; }
        rememberDay(number, hash, prepare(text, netDoc).route);
      }
      showTile(entry);
    } catch (e) { console.warn('day', number, e); }
    await new Promise((res) => setTimeout(res, 0));
  }
  countDone();
  if (screen !== 'nav') backfillCoverage();          // with every day's file version known
}

function rememberDay(number, hash = day.hash, route = day.route, done = null) {
  const was = dayMeta[number] && dayMeta[number].hash === hash ? dayMeta[number] : null;
  dayMeta[number] = { hash, total: Math.round(route.total), lap: !!route.lap, done: done || (was && was.done) || undefined };
  store.set(K.dayMeta, dayMeta);
}

/* ------------------------------------------------------------------ how far each day has got (1.23, 1.26) */

// How far a Batumi day has got, every phone together: on its tile, and once it is opened on its card, green on the small
// map up to there. Since 1.26 it is the place "continue" goes on from: where the car that has come furthest stopped, on
// whichever phone (js/done.js); until then it was how much of the route the drives had taken, which a street passed by
// held back. This phone's own place counts at once, without a connection too. Not for a turnover loop, of which one lap
// looks like another in the database: there the tile goes on showing how far this phone is. Nor for a file opened by hand,
// or for the Tbilisi days (numbers under 200), most of them driven before the database had the drives.
// (lap: whether the route is a loop; undefined in what an older version remembered of a day, until fillDayTiles has looked)
const counted = (name, lap) => !lap && lap !== undefined && PICKER_DAYS.some((x) => x.number > 200 && nameOf(x) === name);
// The day in hand is such a day (and its street data is loaded: a drive's lines lie on the streets, not on the file's points)
const countedHere = () => !!day && !day.sweep && !!day.net && counted(day.name, day.route.lap);

// The drives of a day, every phone's: by its file's fingerprint or by its name (a day whose file is replaced keeps them)
const drivesOf = (name, hash) => coverRuns().filter((c) => c.rh === hash || c.route === name);
// The same for as long as how far they have come is (run: this phone's drive of the day, whose own place counts instead)
const reachKey = (hash, run, drives) => hashText([hash, run || '', ...drives.map((c) => `${c.id}:${c.at}`)].join());
// Nobody has driven it: 0, once the database has been read at all
const untouched = () => (!notes.configured || notes.coverState().at ? 0 : null);
// This phone's own place on a day (its navigator, or its saved progress): 0 where it hasn't driven it
const ownAt = (p) => (p && p.along > 20 ? p.along : 0);

// How far the day in hand has got, in metres along it; null: not such a day, or not known yet (the database never read)
function reachHere(n = nav || makeNav()) {
  if (!countedHere()) return null;
  const drives = drivesOf(day.name, day.hash), own = ownAt(n);
  return drives.length ? reachOf(day.route.total, own, [furthest(day, drives, n.run)]) : own || untouched();
}
function doneHtml(at) {
  if (at == null) return '';
  const pct = reachPct(at, day.route.total);
  return `<div class="done-line${pct ? '' : ' none'}" id="hDone"><span>${T.donePct(pct)}</span><span class="tb"><i style="width:${pct}%"></i></span></div>`;
}
const inHand = (entry, m) => !!day && day.hash === m.hash && day.name === nameOf(entry);
// How far a day has got, for its tile. Of a day not in hand as last worked out (countDone brings that up to date), and
// this phone's own place at once
function reachOn(entry, m) {
  if (inHand(entry, m)) return reachHere();
  const own = ownAt(store.get(K.prog(m.hash), null));
  if (!drivesOf(nameOf(entry), m.hash).length) return own || untouched();
  const on = m.done && m.done.stop != null ? m.done.stop : null;     // (what 1.23-1.25 remembered was metres driven)
  return on == null ? own || null : reachOf(m.total, own, [on]);
}

// The days whose drives have changed: how far they have come, one day after the other in the background, on the start
// screen only. A drive whose phone didn't say where it stopped (of a version before 1.23, or of another file of the day)
// is worked out from its lines, which needs the day's route
let counting = false, countAgain = false;
async function countDone() {
  if (counting) { countAgain = true; return; }
  counting = true;
  try {
    do {
      countAgain = false;
      for (const entry of PICKER_DAYS) {
        if (screen !== 'home') return;
        const m = dayMeta[entry.number];
        if (!m || !counted(nameOf(entry), m.lap)) continue;
        const drives = drivesOf(nameOf(entry), m.hash), prog = store.get(K.prog(m.hash), null), run = prog && prog.run;
        const key = drives.length ? reachKey(m.hash, run, drives) : null;
        if (!key || (m.done && m.done.key === key && m.done.stop != null)) continue;
        let d = inHand(entry, m) ? day : { hash: m.hash, route: { total: m.total } };      // enough where every drive says
        if (d !== day && drives.some((c) => c.id !== run && isDrive(c) && !trusted(c, m.hash))) {
          const text = await loadSurveyDay(entry.number);
          if (hashText(text) !== m.hash) continue;       // a new file: fillDayTiles sees to it first
          const city = netFor(text), netDoc = await loadNetwork(city);
          if (screen !== 'home' || (city && !netDoc)) return;
          d = { hash: m.hash, ...prepare(text, netDoc) };
        }
        dayMeta[entry.number] = { ...m, done: { key, stop: Math.round(furthest(d, drives, run)) } };
        store.set(K.dayMeta, dayMeta);
        showTile(entry);
        await new Promise((res) => setTimeout(res, 30));
      }
    } while (countAgain);
  } catch (e) { console.warn('how far the days have got', e); }
  finally { counting = false; }
}
// The drives have changed while the start screen is open: its figures, and nothing else on it (a name may be being typed)
let doneSeen = -1;
function showDone() {
  const seen = notes.coverState().version;
  if (doneSeen === seen) return;
  doneSeen = seen;
  PICKER_DAYS.forEach(showTile);
  const was = goShown;                                 // (the same again is left alone: a finger may be on a button)
  if ($('hGo') && goHtml() !== was) { $('hGo').innerHTML = goShown; bindGo(); drawMiniMap($('miniMap')); }
  countDone();
}

async function chooseSurveyDay(number) {
  const name = SURVEY_DAYS.find((entry) => entry.number === number)?.name;
  $('home').innerHTML = loadingHtml(name ? `${T.loading} ${esc(name)}` : T.loadingDay(number));
  try {
    const text = await loadSurveyDay(number);
    await openDay(text, true, name || T.dayNumber(number));      // the day's own name, not the English one in the file
    rememberDay(number);
    renderHome();
  } catch (e) {
    console.error(e);
    dayPickerOpen = true;
    renderHome(name ? `${T.readError} ${name}` : T.dayLoadError(number));
  }
}

function drawMiniMap(cv) {
  const r = day.route, w = cv.clientWidth || 320, hgt = cv.clientHeight || 190, dpr = window.devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = hgt * dpr;
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.X.length; i++) { x0 = Math.min(x0, r.X[i]); x1 = Math.max(x1, r.X[i]); y0 = Math.min(y0, r.Y[i]); y1 = Math.max(y1, r.Y[i]); }
  const s = Math.min((w - 24) / (x1 - x0 || 1), (hgt - 24) / (y1 - y0 || 1));
  const ox = (w - (x1 - x0) * s) / 2, oy = (hgt - (y1 - y0) * s) / 2;
  const P = (i) => [ox + (r.X[i] - x0) * s, hgt - (oy + (r.Y[i] - y0) * s)];
  // the route from blue (start) to violet (end), as on the driving map
  const A = [0x3d, 0x7b, 0xff], B = [0x8b, 0x5c, 0xf6], parts = 48;
  g.lineWidth = 1.8; g.lineJoin = 'round'; g.lineCap = 'round';
  let i = 0;
  for (let k = 1; k <= parts; k++) {
    const end = r.total * k / parts, t = (k - 0.5) / parts;
    g.strokeStyle = `rgb(${A.map((a, j) => Math.round(a + (B[j] - a) * t)).join(',')})`;
    g.beginPath(); let [x, y] = P(i); g.moveTo(x, y);
    while (i < r.X.length - 1 && r.along[i] < end) { i++; [x, y] = P(i); g.lineTo(x, y); }
    g.stroke();
  }
  const at = (a) => { const [x, y] = pointAt(r, a); return [ox + (x - x0) * s, hgt - (oy + (y - y0) * s)]; };
  const paint = (ranges, col) => {
    g.strokeStyle = col; g.lineWidth = 3; g.beginPath();
    for (const [a, b] of ranges) { g.moveTo(...at(a)); for (let q = a + 10; q < b; q += 10) g.lineTo(...at(q)); g.lineTo(...at(b)); }
    g.stroke();
  };
  const prog = savedProgress(), reach = reachHere();
  if (reach) paint([[0, reach]], '#4ade80');           // how far it has got, every phone together (1.26)
  else if (prog && prog.along > 0) {
    g.strokeStyle = '#6c7285'; g.lineWidth = 3; g.beginPath();
    for (let j = 0; j < r.X.length && r.along[j] <= prog.along; j++) { const [x, y] = P(j); if (j) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
  }
  if (day.sweep) {
    const n = makeNav();
    paint(n.sweptRanges(), '#4ade80'); paint(n.openRanges(), '#f87171');
  }
  const dot = (j, col) => { const [x, y] = P(j); g.fillStyle = col; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.strokeStyle = '#10121b'; g.lineWidth = 2; g.stroke(); };
  dot(r.X.length - 1, '#f87171'); dot(0, '#4ade80');
  if (going && going.first != null && going.first < r.total - 30) {        // where "continue" goes on (1.23)
    const [x, y] = at(going.first);
    g.beginPath(); g.arc(x, y, 6, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = '#10121b'; g.lineWidth = 2.5; g.stroke();
  }
}

/* ------------------------------------------------------------------ the map */

function ensureMap() {
  if (map) return mapLoaded;
  lots = lots || loadLots().catch((e) => { console.warn('parking lots:', e); lots = null; return null; });
  // where the drive begins or goes on; without a route (the map screen), over its city
  const city = mapCity();
  const [lat, lon] = day ? day.proj.toLL(...pointAt(day.route, nav ? nav.along : 0)) : [city.centre[1], city.centre[0]];
  map = new maplibregl.Map({
    container: 'map', style: STYLE, center: [lon, lat], zoom: day ? 16 : city.zoom,
    attributionControl: false, maxPitch: 60, fadeDuration: 0, pitchWithRotate: false,
  });
  map.on('style.load', nightTheme);                  // before anything is drawn: no flash of the day colours
  let done;
  mapLoaded = new Promise((res) => { done = res; });
  let ready = false;
  const finish = () => { if (ready) return; ready = true; addRouteLayers(); mapReady = true; calmMap(); setLabelLang(); applyPadding(); done(); };
  map.on('load', finish);
  // No internet and no saved map: draw our own street map so navigation still works
  setTimeout(() => { if (!ready) { map.setStyle(blankStyle()); map.once('styledata', () => { addOwnStreets(); finish(); }); } }, 12000);
  map.on('dragstart', () => setFollow(false));
  map.on('wheel', () => setFollow(false));
  for (const ev of ['zoomstart', 'rotatestart', 'pitchstart']) map.on(ev, (e) => { if (e.originalEvent) setFollow(false); });
  watchHands(map.getCanvasContainer());
  map.on('error', (e) => console.warn('map:', e && e.error && e.error.message));
  const el = document.createElement('div');
  el.className = 'car';
  el.innerHTML = CAR_SVG;
  carMarker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat([lon, lat]).addTo(map);
  window.addEventListener('resize', applyPadding);
  map.on('resize', () => { if (screen === 'map' && sweepPlan && sweepPlan.res) fitTo(sweepPlan.res.line, false); });   // turned round with a plan on it
  requestAnimationFrame(tick);
  return mapLoaded;
}

function blankStyle() {
  return { version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', sources: {},
    layers: [{ id: 'bg', type: 'background', paint: { 'background-color': NIGHT.bg } }] };
}

// The night map of the design: the OpenFreeMap "liberty" street map recoloured navy, quiet roads, grey names
const NIGHT = { bg: '#10121b', water: '#090b12', park: '#11161e', land: '#12141e', building: '#171a26', buildingLine: '#1d2030',
  motorway: '#3b405a', major: '#363b53', secondary: '#30354a', minor: '#2a2e41', service: '#242838', path: '#1c1f2c',
  casing: '#0d0f17', rail: '#1f2231', label: '#8d93a7', halo: '#0d0f17', waterLabel: '#4c5a82' };
function nightTheme() {
  const C = NIGHT;
  for (const l of map.getStyle().layers) {
    const id = l.id, t = l.type, sl = l['source-layer'] || '';
    const set = (prop, v) => { try { map.setPaintProperty(id, prop, v); } catch { /* not on this layer */ } };
    const hide = () => map.setLayoutProperty(id, 'visibility', 'none');
    if (t === 'background') set('background-color', C.bg);
    else if (t === 'raster' || t === 'hillshade') hide();
    else if (t === 'fill') {
      if (sl === 'water') set('fill-color', C.water);
      else if (sl === 'building') { set('fill-color', C.building); set('fill-outline-color', C.buildingLine); }
      else if (id === 'road_area_pattern') hide();
      else if (sl === 'park' || /wood|grass|wetland/.test(id)) { set('fill-color', C.park); set('fill-opacity', 1); set('fill-outline-color', C.park); }   // no green park edges (1.15)
      else { set('fill-color', C.land); set('fill-opacity', 1); }
    } else if (t === 'line') {
      if (sl === 'waterway') set('line-color', C.water);
      else if (sl === 'boundary') hide();
      else if (sl === 'park') set('line-color', C.park);
      else if (sl === 'aeroway') set('line-color', C.service);
      else if (/casing/.test(id)) set('line-color', C.casing);
      else if (/rail|hatching/.test(id)) set('line-color', C.rail);
      else if (/motorway/.test(id)) set('line-color', C.motorway);
      else if (/trunk_primary/.test(id)) set('line-color', C.major);
      else if (/secondary_tertiary|_link/.test(id)) set('line-color', C.secondary);
      else if (/minor|street/.test(id)) set('line-color', C.minor);
      else if (/service_track/.test(id)) set('line-color', C.service);
      else if (/path_pedestrian/.test(id)) set('line-color', C.path);
      else set('line-color', C.minor);
    } else if (t === 'symbol') {
      set('text-color', /water/.test(id) ? C.waterLabel : C.label);
      set('text-halo-color', C.halo); set('text-halo-width', 1.2);
      if (/one_way/.test(id)) set('icon-opacity', 0.3);
    }
  }
}

function addOwnStreets() {
  const net = day && day.net;
  if (!net) return;
  const lines = [];
  for (let s = 0; s < net.segCount; s++) {
    const [la1, lo1] = day.proj.toLL(net.X[net.sA[s]], net.Y[net.sA[s]]);
    const [la2, lo2] = day.proj.toLL(net.X[net.sB[s]], net.Y[net.sB[s]]);
    lines.push([[lo1, la1], [lo2, la2]]);
  }
  map.addSource('own-streets', { type: 'geojson', data: { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: lines } } });
  map.addLayer({ id: 'own-streets', type: 'line', source: 'own-streets', paint: { 'line-color': NIGHT.minor, 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1, 17, 7] } });
}

function makeIcon(draw, size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  return { width: size, height: size, data: g.getImageData(0, 0, size, size).data };
}

function addRouteLayers() {
  map.addImage('chev', makeIcon((g, s) => {
    g.lineWidth = 5; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#ffffff';
    g.beginPath(); g.moveTo(s * 0.32, s * 0.24); g.lineTo(s * 0.62, s * 0.5); g.lineTo(s * 0.32, s * 0.76); g.stroke();
  }, 32), { pixelRatio: 2 });
  map.addImage('head', makeIcon((g, s) => {
    g.beginPath(); g.moveTo(s * 0.5, s * 0.08); g.lineTo(s * 0.9, s * 0.86); g.lineTo(s * 0.1, s * 0.86); g.closePath();
    g.fillStyle = '#f2f3f7'; g.fill(); g.lineWidth = 5; g.strokeStyle = '#0d0f17'; g.lineJoin = 'round'; g.stroke();
  }, 64), { pixelRatio: 2 });
  const empty = { type: 'FeatureCollection', features: [] };
  // line metrics: the next stretch is drawn blue at the car turning violet ahead
  for (const id of ['all', 'missed', 'far', 'near', 'back', 'man', 'manhead', 'gaps', 'swept']) map.addSource(id, { type: 'geojson', data: empty, lineMetrics: id === 'near' });
  // Above the roads, below the street names (map styles order their layers differently)
  const layers = map.getStyle().layers;
  const firstLabel = (layers.find((l) => l.type === 'symbol' && l['source-layer'] === 'transportation_name')
    || layers.find((l) => l.type === 'symbol' && l['source-layer'] === 'place') || {}).id;
  const line = (id, src, color, width, extra = {}) => map.addLayer({
    id, type: 'line', source: src, layout: { 'line-join': 'round', 'line-cap': 'round', ...(extra.layout || {}) },
    paint: { 'line-color': color, 'line-width': width, ...(extra.paint || {}) },
  }, extra.top ? undefined : firstLabel);
  const zw = (a, b) => ['interpolate', ['exponential', 1.6], ['zoom'], 13, a, 18, b];
  const grad = ['interpolate', ['linear'], ['line-progress'], 0, '#3d7bff', 1, '#8b5cf6'];
  const glow = { 'line-blur': zw(5, 15) };
  line('all', 'all', '#6c7285', zw(1.5, 5), { paint: { 'line-opacity': 0.55 }, layout: { visibility: 'none' } });
  line('near-glow', 'near', '#3d7bff', zw(11, 34), { paint: { ...glow, 'line-gradient': grad, 'line-opacity': 0.55 } });
  line('back-glow', 'back', BACK.off, zw(11, 34), { paint: { ...glow, 'line-opacity': 0.5 } });
  addLotLayers(firstLabel);
  // The route and the way back go over the parking lots (1.19.1): a lot as wide as its street hid them. Only their
  // glow stays under, and the road further ahead is a solid colour now: see-through, it turned grey on the yellow.
  line('missed', 'missed', '#f87171', zw(3, 9), { paint: { 'line-dasharray': [1.2, 1.2], 'line-opacity': 0.9 } });
  line('far', 'far', '#474b9c', zw(2.5, 9));
  line('near', 'near', '#3d7bff', zw(4.8, 14.4), { paint: { 'line-gradient': grad } });
  line('back', 'back', BACK.off, zw(4.8, 14.4));
  backTone = 'off';
  const chev = (id, src) => map.addLayer({
    id, type: 'symbol', source: src,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 46, 'icon-image': 'chev', 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.55, 18, 1.1], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-keep-upright': false },
    paint: { 'icon-opacity': 0.45 },
  }, firstLabel);
  chev('near-chev', 'near'); chev('far-chev', 'far'); chev('back-chev', 'back');
  addCoverLayers(firstLabel);                          // over the lots: Batumi's lots line the kerbs
  addPickLayers('plan-case');                          // a day's whole route, on the map screen (1.27)
  // While sweeping (1.19): the kerbs still to drive in dashed red on the right of the street, green once driven
  const kerb = { 'line-offset': zw(2.8, 12) };
  line('swept', 'swept', COVER.driven, zw(1.6, 5.5), { paint: kerb });
  line('gaps', 'gaps', COVER.missed, zw(2.2, 7.5), { paint: { ...kerb, 'line-dasharray': [1.5, 0.9] }, layout: { 'line-cap': 'butt' } });
  line('man-case', 'man', '#0d0f17', zw(8, 22), { top: true });
  line('man', 'man', '#f2f3f7', zw(4, 13), { top: true });
  map.addLayer({ id: 'manhead', type: 'symbol', source: 'manhead', layout: { 'icon-image': 'head', 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 14, 0.45, 18, 1] } });
}

// The coverage (1.17), on the map screen only: every phone's driven stretches of its routes in green with a dark
// edge, over the parking lots and under the street names. Since 1.19 each drive lies on its own side of the street,
// the right-hand kerb, the one the camera sees: a street driven both ways has a line on both sides. In dashed red,
// what is still missing: the stretches a drive passed by and no drive has driven since, the same way. The plan of
// a sweep goes between the two, in violet.
const COVER = { driven: '#4ade80', missed: '#f87171', edge: '#0d0f17', plan: '#8b7cf6' };
const COVER_LAYERS = ['cov-case', 'cov-driven', 'cov-missed'], LOT_LAYERS = ['lots-fill', 'lots-edge', 'lots-dot'];
function addCoverLayers(before) {
  const empty = { type: 'FeatureCollection', features: [] };
  for (const id of ['cov-driven', 'cov-missed', 'plan', 'planstart']) map.addSource(id, { type: 'geojson', data: empty, tolerance: 0.3 });
  const zw = (a, b) => ['interpolate', ['exponential', 1.6], ['zoom'], 11, a, 18, b];
  const round = { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' }, side = { 'line-offset': zw(0.7, 8) };
  map.addLayer({ id: 'cov-case', type: 'line', source: 'cov-driven', layout: round,
    paint: { 'line-color': COVER.edge, 'line-width': zw(3.4, 11), 'line-opacity': 0.85, ...side } }, before);
  map.addLayer({ id: 'cov-driven', type: 'line', source: 'cov-driven', layout: round,
    paint: { 'line-color': COVER.driven, 'line-width': zw(2, 7), ...side } }, before);
  map.addLayer({ id: 'plan-case', type: 'line', source: 'plan', layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': COVER.edge, 'line-width': zw(4.6, 15) } }, before);
  map.addLayer({ id: 'plan', type: 'line', source: 'plan', layout: { 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': COVER.plan, 'line-width': zw(2.8, 10) } }, before);
  map.addLayer({ id: 'plan-chev', type: 'symbol', source: 'plan', minzoom: 13,
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'chev', 'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-keep-upright': false },
    paint: { 'icon-opacity': 0.85 } }, before);
  map.addLayer({ id: 'cov-missed', type: 'line', source: 'cov-missed', layout: { visibility: 'none', 'line-join': 'round' },
    paint: { 'line-color': COVER.missed, 'line-width': zw(1.8, 7.5), 'line-dasharray': [1.5, 0.9], ...side } }, before);
  map.addLayer({ id: 'plan-start', type: 'circle', source: 'planstart',
    paint: { 'circle-color': COVER.plan, 'circle-radius': 7, 'circle-stroke-color': '#f2f3f7', 'circle-stroke-width': 2.5 } }, before);
}

// What the map shows: on the map screen, the layers chosen there; while driving, the lots (always) and no coverage
function applyLayers() {
  if (!mapReady) return;
  const onMap = screen === 'map', L = settings.layers;
  const show = (ids, on) => { for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
  show(LOT_LAYERS, !onMap || L.lots);
  show(COVER_LAYERS, onMap && L.cov);
  if (onMap && L.cov) drawCoverage();
  show(PICK_LAYERS, onMap && L.route);
  if (onMap && L.route) drawPick();
}

// The parking lots, always on: yellow (light blue where the lot has EV chargers), and a dot where Batumi's data has
// no outline, mostly an underground car park (1.16); under the route line (since 1.19.1, before that over it), the turn
// arrow and the street names. Since 1.24 see-through, so that the street under a lot still shows: a light fill in a thin
// clear outline, fainter where the whole town is in view. Both cities are loaded once; nothing changes while driving.
const LOT = { plain: '#facc15', ev: '#22d3ee' };
function addLotLayers(before) {
  map.addSource('lots', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, maxzoom: 16, tolerance: 0.2, buffer: 64 });
  const color = ['match', ['get', 'ev'], 0, LOT.plain, LOT.ev];
  const zl = (a, b) => ['interpolate', ['linear'], ['zoom'], 13, a, 17, b];
  const once = ['!', ['has', 'again']], area = ['all', ['!=', ['geometry-type'], 'Point'], once], clear = ['interpolate', ['linear'], ['zoom'], 13, 0.45, 16, 0.8];
  map.addLayer({ id: 'lots-fill', type: 'fill', source: 'lots', filter: area, paint: { 'fill-color': color, 'fill-opacity': 0.33 } }, before);
  // the lot's own outline keeps a narrow lot at least a couple of pixels wide when the map is tilted
  map.addLayer({ id: 'lots-edge', type: 'line', source: 'lots', filter: area, layout: { 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': zl(1, 1.5), 'line-opacity': clear } }, before);
  map.addLayer({ id: 'lots-dot', type: 'circle', source: 'lots', filter: ['all', ['==', ['geometry-type'], 'Point'], once], paint: { 'circle-color': color, 'circle-radius': zl(2.5, 6), 'circle-opacity': clear } }, before);
  if (lots) lots.then((data) => { if (data && map.getSource('lots')) map.getSource('lots').setData(data); });
}

// The way back: orange after leaving the route, blue on the way to the start or to where the drive stopped
const BACK = { off: '#fb923c', start: '#4f7cff' };
let backTone = null;
function setBackTone(why) {
  const tone = why === 'off' ? 'off' : 'start';
  if (!mapReady || tone === backTone) return;
  backTone = tone;
  map.setPaintProperty('back', 'line-color', BACK[tone]); map.setPaintProperty('back-glow', 'line-color', BACK[tone]);
}

// A driving map: no 3D buildings, no shop and cafe icons; streets, one-way arrows and names stay
function calmMap() {
  for (const l of map.getStyle().layers) {
    if (l.type === 'fill-extrusion' || (l.type === 'symbol' && l['source-layer'] === 'poi')) map.setLayoutProperty(l.id, 'visibility', 'none');
  }
}

// Street and place names in one language only
function setLabelLang() {
  if (!map || !mapReady) return;
  const field = settings.lang === 'ka'
    ? ['coalesce', ['get', 'name:nonlatin'], ['get', 'name'], ['get', 'name:latin']]
    : ['coalesce', ['get', 'name:latin'], ['get', 'name_en'], ['get', 'name']];
  for (const l of map.getStyle().layers) {
    if (l.type !== 'symbol' || !['transportation_name', 'place', 'water_name', 'waterway'].includes(l['source-layer'])) continue;
    const tf = l.layout && l.layout['text-field'];
    if (tf && JSON.stringify(tf).includes('name')) {
      map.setLayoutProperty(l.id, 'text-field', field);
      map.setLayoutProperty(l.id, 'text-transform', 'none');     // capitals would turn Georgian into Mtavruli
    }
  }
}

const lineData = (coords) => (coords && coords.length > 1
  ? { type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} }
  : { type: 'FeatureCollection', features: [] });
function setLine(id, coords) { if (mapReady) map.getSource(id).setData(lineData(coords)); }
function setHead(coords) {
  if (!mapReady) return;
  if (!coords || coords.length < 2) { map.getSource('manhead').setData({ type: 'FeatureCollection', features: [] }); return; }
  const a = coords[coords.length - 2], b = coords[coords.length - 1];
  const [x1, y1] = day.proj.toXY(a[1], a[0]), [x2, y2] = day.proj.toXY(b[1], b[0]);
  map.getSource('manhead').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: b }, properties: { b: bearing(x1, y1, x2, y2) } });
}

function mapPadding() {
  const land = innerWidth > innerHeight && innerHeight < 560;
  if (screen === 'map') return mapScreenPadding(land);
  if (land) return { top: Math.round(innerHeight * 0.45), bottom: 20, left: Math.min(446, innerWidth * 0.48 + 16), right: 0 };
  const shown = $('bottom') && !$('navUi').hidden;
  // A note's card is open: the car goes between the turn card and the note card
  if (shown && panel && !$('np').hidden) {
    const gap = Math.max(0, innerHeight - $('bottom').getBoundingClientRect().bottom);
    const top = Math.round($('banner').getBoundingClientRect().bottom + 24), bottom = Math.round($('np').offsetHeight + gap + 24);
    if (top + bottom < innerHeight - 60) return { top, bottom, left: 0, right: 0 };
  }
  const bottomH = shown ? Math.max(20, innerHeight - $('bottom').getBoundingClientRect().top + 16) : 20;
  return { top: Math.round(innerHeight * 0.44), bottom: bottomH, left: 0, right: 0 };
}
function applyPadding() { if (map) map.setPadding(mapPadding()); }
// The same, gliding there (when a note's card comes or goes)
function glidePadding() {
  if (!map || !mapReady) return;
  easeUntil = performance.now() + 380;
  map.easeTo({ padding: mapPadding(), duration: 350 });
}

function setFollow(on) {
  follow = on;
  $('btnRecenter').hidden = on || screen !== 'nav';
  clearTimeout(followTimer);
  if (!on) followTimer = setTimeout(() => setFollow(true), 20000);
  else { applyPadding(); glideToCar(); }
}

// Back to the car smoothly (the camera then follows it again)
function glideToCar() {
  if (!map || !view.cur || screen !== 'nav') return;
  const c = view.cur;
  easeUntil = performance.now() + 700;
  map.easeTo({ center: [c.lon, c.lat], bearing: c.brg, zoom: c.zoom, pitch: 50, duration: 650 });
}

// The camera follows the car many times a second, and each move would cancel a finger on the map.
// So a finger on the map stops the following at once; a real move or a pinch keeps it stopped
// (the re-centre button lights up), a plain tap gives it back.
function watchHands(box) {
  let hold = null;
  const begin = (x, y, many) => {
    if (screen !== 'nav') return;
    hold = { x, y, was: follow, moved: !!many };
    follow = false;
    if (many) setFollow(false);
  };
  const move = (x, y, many) => {
    if (!hold || hold.moved) return;
    if (many || Math.hypot(x - hold.x, y - hold.y) > 8) { hold.moved = true; setFollow(false); }
  };
  const end = () => {
    if (!hold) return;
    if (!hold.moved && hold.was) setFollow(true);
    hold = null;
  };
  box.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (!hold) begin(t.clientX, t.clientY, e.touches.length > 1); else if (e.touches.length > 1) move(t.clientX, t.clientY, true); }, { passive: true });
  box.addEventListener('touchmove', (e) => { const t = e.touches[0]; move(t.clientX, t.clientY, e.touches.length > 1); }, { passive: true });
  box.addEventListener('touchend', (e) => { if (!e.touches.length) end(); }, { passive: true });
  box.addEventListener('touchcancel', (e) => { if (!e.touches.length) end(); }, { passive: true });
  box.addEventListener('mousedown', (e) => begin(e.clientX, e.clientY, false));
  window.addEventListener('mousemove', (e) => move(e.clientX, e.clientY, false));
  window.addEventListener('mouseup', end);
}

/* ------------------------------------------------------------------ smooth car + camera */

const view = { from: null, to: null, cur: null, t0: 0, dur: 1000 };
function moveTo(lon, lat, brg, zoom, dur) {
  view.from = view.cur || { lon, lat, brg, zoom };
  view.to = { lon, lat, brg, zoom };
  view.t0 = performance.now(); view.dur = dur;
}
function tick(now) {
  if (rec) recTick(now);
  if (view.to && map) {
    const k = clamp((now - view.t0) / view.dur, 0, 1), f = view.from, t = view.to;
    const cur = { lon: f.lon + (t.lon - f.lon) * k, lat: f.lat + (t.lat - f.lat) * k, brg: (f.brg + angleDiff(f.brg, t.brg) * k + 360) % 360, zoom: f.zoom + (t.zoom - f.zoom) * k };
    view.cur = cur;
    carMarker.setLngLat([cur.lon, cur.lat]).setRotation(cur.brg);
    if (follow && screen === 'nav' && now > easeUntil) map.jumpTo({ center: [cur.lon, cur.lat], bearing: cur.brg, zoom: cur.zoom, pitch: 50 });
  }
  requestAnimationFrame(tick);
}

/* ------------------------------------------------------------------ driving */

// takeOver: go on where another phone has stopped, in metres along the route (stops, 1.23)
function startNav({ restart = false, takeOver = null, along = null }) {
  unlockSound();
  speak({ type: 'go' }, true);
  if (restart) { store.del(K.prog(day.hash)); store.del(K.trace(day.hash)); trace = []; nav = makeNav(false); nav.again = !day.sweep; }
  else if (!nav) nav = makeNav(true);
  if (takeOver != null) nav.takeOver(takeOver);
  nav.start(along ?? nav.along);
  screen = 'nav'; setPaused(false);
  $('home').hidden = true; $('navUi').hidden = false;
  renderWaiting(T.waitingGps);
  renderStatus(nav.along);
  keepAwake();
  refreshShared();
  const fresh = !map;
  const loaded = ensureMap();                       // creates the map and the car at once
  carMarker.getElement().style.display = '';
  if (!fresh && !view.cur) {                        // the map was opened for the notes map first: to where the drive begins
    const [lat, lon] = day.proj.toLL(...pointAt(day.route, nav.along));
    carMarker.setLngLat([lon, lat]);
    map.jumpTo({ center: [lon, lat], zoom: 16, bearing: 0, pitch: 0 });
  }
  if (!sim) startGps();                             // GPS starts with the tap, not after the map
  loaded.then(() => {
    setFollow(true);
    showWholeDay();
    refreshCoverage(true);
    renderPins();
  });
}

function stopNav() { stopDriving(); renderHome(); }
// The drive in hand: saved, and everything of it switched off
function stopDriving() {
  if (rec) finishNote(true);
  closePanel(); hideSoon();
  stopGps(); stopSim(false); saveProgress(false); saveTrace(); putCoverage();
  hideGpsHelp(); setPaused(false);
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
}

/* ------------------------------------------------------------------ GPS */

const GOOD_ACC = 80;                                // metres; rougher fixes are shown but not navigated on
const gps = { started: 0, lastAt: 0, lastGoodAt: 0, acc: null, err: 0, restartAt: 0, timer: null, problem: null };

function startGps() {
  stopGps();
  gpsBlocked = false;
  if (!('geolocation' in navigator)) { showGpsHelp('nofix'); return; }
  if (!gps.started) gps.started = Date.now();
  // No time limit: a phone standing still may not report for a while, and that is not an error
  watchId = navigator.geolocation.watchPosition(onPosition, onGpsError, { enableHighAccuracy: true, maximumAge: 1000 });
  // A quick first answer (often rough) so the screen reacts while the GPS locks on
  navigator.geolocation.getCurrentPosition(onPosition, () => {}, { enableHighAccuracy: false, maximumAge: 30000, timeout: 15000 });
  if (!gps.timer) gps.timer = setInterval(gpsWatchdog, 3000);
}

function stopGps() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  if (gps.timer) clearInterval(gps.timer);
  gps.timer = null;
}

function onGpsError(e) {
  gps.err = e.code;
  if (e.code === 1) { gpsBlocked = true; stopGps(); showGpsHelp('denied'); return; }
  // 2 = no position available, 3 = slow: keep listening, restart the watch now and then
  if (Date.now() - gps.restartAt > 10000) {
    gps.restartAt = Date.now();
    setTimeout(() => { if (screen === 'nav' && !sim && !gpsBlocked) startGps(); }, 2000);
  }
}

function onPosition(p) {
  if (!day || !p || !p.coords) return;
  if (p.timestamp && Date.now() - p.timestamp > 30000) return;      // an old remembered position
  const c = p.coords;
  gps.lastAt = Date.now(); gps.acc = c.accuracy;
  if (c.accuracy <= GOOD_ACC) gps.lastGoodAt = gps.lastAt;
  const [x, y] = day.proj.toXY(c.latitude, c.longitude);
  const speed = Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null;
  const heading = Number.isFinite(c.heading) && c.heading >= 0 && (speed == null || speed > 0.8) ? c.heading : null;
  handleFix({ x, y, t: p.timestamp || Date.now(), acc: c.accuracy, speed, heading, lat: c.latitude, lon: c.longitude });
  gpsWatchdog();
}

// Decide what (if anything) the driver needs to be told about the location
function gpsWatchdog() {
  if (screen !== 'nav' || sim || paused) { hideGpsHelp(); return; }
  const now = Date.now(), running = now - gps.started;
  let problem = null;
  if (gpsBlocked) problem = 'denied';
  else if (!gps.lastAt && running > 20000) problem = 'nofix';
  else if (gps.lastAt && (!gps.lastGoodAt || now - gps.lastGoodAt > 30000) && gps.acc > GOOD_ACC && running > 15000) problem = 'coarse';
  if (problem) showGpsHelp(problem); else hideGpsHelp();
  renderGpsChip();
}

function showGpsHelp(kind) {
  gps.problem = kind;
  $('ghTitle').textContent = kind === 'coarse' ? T.gpsTitle.coarse(T.dist(gps.acc || 0)) : T.gpsTitle[kind];
  $('ghRetry').textContent = T.retry;
  $('ghPractice').textContent = T.practice;
  $('gpsHelp').hidden = false;
  if (!nav || nav.mode === 'acquire' || !nav.lastFix) renderWaiting(kind === 'coarse' ? T.waitingPrecise(T.dist(gps.acc || 0)) : T.waitingGps);   // the card below says why
}
function hideGpsHelp() { gps.problem = null; $('gpsHelp').hidden = true; }
$('ghRetry').onclick = () => { hideGpsHelp(); gps.started = Date.now(); gps.lastAt = 0; gps.lastGoodAt = 0; startGps(); };
$('ghPractice').onclick = () => { hideGpsHelp(); startSim(); };

function renderGpsChip() {
  const el = $('gpsChip');
  if (!el) return;
  let cls, about;
  if (sim) { cls = 'sim'; about = T.practice; }
  else if (paused) { cls = 'none'; about = T.gpsOff; }
  else {
    // A phone standing still may report rarely: a reading from the last minute still counts
    const fresh = gps.lastAt && Date.now() - gps.lastAt < 60000;
    const acc = gps.acc;
    cls = !gps.lastAt || !fresh ? 'none' : acc <= 20 ? 'good' : acc <= GOOD_ACC ? 'fair' : 'poor';
    about = !gps.lastAt ? T.gpsNone : !fresh ? T.gpsWait : T.gpsAcc(acc);
  }
  el.className = 'gpschip ' + cls; el.textContent = 'GPS'; el.title = about; el.setAttribute('aria-label', about);
}

function handleFix(fix) {
  if (!nav || screen !== 'nav' || paused) return;
  const snap = nav.update(fix);
  lastSnap = snap; lastRawFix = fix;
  const nowReal = performance.now(), gap = lastFixReal ? nowReal - lastFixReal : 1000;
  lastFixReal = nowReal;
  // the driven track, for sending back to the office
  trace.push([Math.round(fix.t / 1000), +fix.lat.toFixed(6), +fix.lon.toFixed(6), Math.round(fix.acc || 0),
    fix.speed == null ? null : Math.round(fix.speed * 10) / 10, fix.heading == null ? null : Math.round(fix.heading)]);
  for (const e of snap.events) onEvent(e);
  render(snap, fix, clamp(gap, 250, 1200));
  const now = Date.now();
  if (now - covAt > (nav.need ? 3000 : 10000)) refreshCoverage();          // a sweep's red turns green soon after the car has passed
  if (now - saveAt > 8000) saveProgress();
  if (now - traceAt > 60000) saveTrace();
  if (now - coverPutAt > 120000) putCoverage(false);
}

function onEvent(e) {
  if (e.type === 'prompt') { speak(e); return; }
  if (e.type === 'off' || e.type === 'start' || e.type === 'resume') { speak(e); beep(1); }
  if (e.type === 'rejoin') { speak(e); toast(T.rejoined); refreshCoverage(true); }
  if (e.type === 'skip') {
    const fate = skipFate(), all = tellSkip(e.meters, fate, true);
    speak(fate === 'listed' ? { ...e, meters: all } : { type: 'rejoin' });
    refreshCoverage(true);
  }
  if (e.type === 'lap') { toast(T.lapIs(T.lap(e.lap, nav.lap.laps)), T.menu, openMenu); refreshCoverage(true); }       // worked out from the time
  if (e.type === 'done') { speak(e); refreshCoverage(true); saveProgress(); putCoverage(); dayReport('arrived'); setTimeout(openMenu, 1500); }
}

function kindText(m) {
  if (m.kind === 'roundabout') return T.kind.roundabout(m.exit);
  if (m.kind === 'uturn' && m.deadEnd) return T.uturnEnd;
  return T.kind[m.kind] || T.kind.straight;
}
function streetText(m) {
  const name = settings.lang === 'ka' ? (m.name || m.ref || m.en) : (m.en || m.name || m.ref);
  return name && name.replace(/\u00a0/g, ' ');         // some names on the street map can't wrap, and were cut off
}

// The instruction card: tone, a small tag, arrow, distance, what to do (small) and the street (large)
function setCard({ tone = 'violet', tag = '', icon = '', dist = '', instr = '', street = '' }) {
  $('banner').className = 'banner glass tone-' + tone;
  $('bTag').hidden = !tag; $('bTagText').textContent = tag;
  $('bIcon').innerHTML = icon;
  const k = dist.lastIndexOf(' ');
  $('bDist').innerHTML = dist ? `<span class="num">${esc(dist.slice(0, k))}</span><span class="unit">${esc(dist.slice(k + 1))}</span>` : '';
  $('bInstr').textContent = instr; $('bStreet').textContent = street || '';
}

function renderWaiting(msg) {
  setCard({ tone: 'grey', icon: UI.gps, instr: day ? day.name : '', street: msg });
  $('gapChip').hidden = true; $('btnSkip').disabled = true;
}

// Time left, km left and the time the day ends, from the pace so far: with the stops at lights and in traffic (since
// 1.21; before that only the time the car was moving counted, and the day always ended later than it said)
const driveSpeed = () => (nav ? nav.pace() : 5.5);
function renderStatus(along) {
  const rest = Math.max(0, day.route.total - along);
  const mins = Math.round(rest / driveSpeed() / 60);
  $('stTime').textContent = T.timeLeft(Math.floor(mins / 60), mins % 60);
  $('stKm').textContent = T.km((rest / 1000).toFixed(1));
  const end = new Date(Date.now() + mins * 60000);
  $('stEnd').textContent = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
  $('barFill').style.width = (along / day.route.total * 100).toFixed(2) + '%';
  renderLap();
}
// One loop driven several times (a Turnover day): the lap beside the bar, and the bar divided into laps (1.21)
function renderLap() {
  const lap = nav && nav.lap, n = lap ? lap.laps : 0, chip = $('lapChip'), marks = $('barLaps');
  chip.hidden = !lap;
  if (lap) chip.textContent = T.lap(nav.lapNow(), n);
  if (marks.childElementCount !== Math.max(0, n - 1)) marks.innerHTML = Array.from({ length: Math.max(0, n - 1) }, (_, i) => `<i style="left:${((i + 1) / n * 100).toFixed(2)}%"></i>`).join('');
}

// Draw again without a new GPS reading (after a setting change, a skip, the coverage refresh)
function rerender(snap) { lastSnap = snap; if (lastRawFix) render(snap, lastRawFix, 300); }

function render(snap, fix, dur) {
  const R = day.route, P = day.proj;
  // The instruction card
  let card = { tone: 'violet' };
  if (snap.mode === 'done') {
    card = { icon: arrowSvg('arrive'), instr: day.name, street: nav.need && !nav.openNeed().gaps ? T.sweepOver : T.done };
  } else if (snap.mode === 'back') {
    const why = snap.back.why;
    card = { tone: why === 'off' ? 'orange' : 'blue', tag: why === 'off' ? T.tagOff : why === 'start' ? T.tagStart : why === 'next' ? T.tagNext : T.tagResume };
    if (snap.next) {
      const m = snap.next.m;
      Object.assign(card, { icon: arrowSvg(m.kind, m.a, m.exit), dist: T.dist(snap.next.dist), instr: kindText(m), street: m.kind === 'rejoin' ? '' : streetText(m) });
    } else {
      const tp = pointAt(R, snap.back.target.along), brg = bearing(fix.x, fix.y, tp[0], tp[1]);
      Object.assign(card, { icon: arrowSvg('direction', angleDiff(nav.heading ?? brg, brg)), dist: T.dist(Math.hypot(tp[0] - fix.x, tp[1] - fix.y)),
        instr: why === 'off' ? T.noWayBack : why === 'start' ? T.toStart : why === 'next' ? T.toNext : T.toResume });
    }
    setBackTone(why);
  } else if (snap.mode === 'acquire') {
    card = { tone: 'grey', icon: UI.gps, instr: day.name, street: fix && fix.acc > GOOD_ACC ? T.waitingPrecise(T.dist(fix.acc)) : T.waitingGps };
  } else if (snap.next) {
    const m = snap.next.m;
    card = { icon: arrowSvg(m.kind, m.a, m.exit), dist: T.dist(snap.next.dist), instr: kindText(m), street: streetText(m) };
  }
  setCard(card);
  $('btnSkip').disabled = !canSkip(snap);
  renderGapChip(snap);

  // Route on the map: only what is ahead
  if (mapReady) {
    if (snap.mode === 'back' && snap.back.path) {
      const p = snap.back.path;
      setLine('back', slice(p, P, snap.back.pos, p.total));
      setLine('near', []);
      setLine('far', slice(R, P, snap.back.target.along, snap.back.target.along + 700));
    } else if (snap.mode === 'back') {
      setLine('back', []); setLine('near', []);
      setLine('far', slice(R, P, snap.back.target.along, snap.back.target.along + 700));
    } else {
      setLine('back', []);
      setLine('near', slice(R, P, snap.along, snap.along + NEAR));
      setLine('far', slice(R, P, snap.along + NEAR - 3, snap.along + AHEAD));
    }
    const n = snap.next;
    if (n && n.dist < 700 && n.m.kind !== 'arrive' && n.m.kind !== 'rejoin') {
      const path = snap.mode === 'back' && snap.back.path ? snap.back.path : R;
      const a1 = n.m.kind === 'roundabout' && n.m.exitAt != null ? path.along[n.m.exitAt] + 14 : n.m.along + 20;
      const coords = slice(path, P, Math.max(0, n.m.along - 22), Math.min(path.total, a1));
      setLine('man', coords); setHead(coords);
    } else { setLine('man', []); setHead(null); }
  }

  // Car and camera: on the line while on the route, the raw fix otherwise
  let cx = fix.x, cy = fix.y, brg = nav.heading ?? (view.cur ? view.cur.brg : 0);
  if (snap.mode === 'route' || snap.mode === 'done') {
    [cx, cy] = pointAt(R, snap.along);
    const a = pointAt(R, Math.max(0, snap.along - 6)), c = pointAt(R, Math.min(R.total, snap.along + 14));
    brg = bearing(a[0], a[1], c[0], c[1]);
  } else if (snap.mode === 'back' && snap.back.path && nav.speed < 2) {
    const p = snap.back.path, a = pointAt(p, snap.back.pos), c = pointAt(p, Math.min(p.total, snap.back.pos + 15));
    brg = bearing(a[0], a[1], c[0], c[1]);
  }
  const [lat, lon] = P.toLL(cx, cy);
  const kmh = (nav.speed || 0) * 3.6;
  let zoom = 17.4 - clamp((kmh - 15) / 45, 0, 1) * 1.1;
  if (snap.next && snap.next.dist < 150) zoom += 0.3;
  moveTo(lon, lat, brg, zoom, dur);
  carMarker.getElement().classList.toggle('off', snap.mode === 'back' && snap.back.why === 'off');

  // Status line and progress
  renderStatus(snap.along);
  renderGpsChip();
  renderSoon(snap);
  watchEditLock();
}

function refreshCoverage(now = false) {
  if (!nav) return;
  covAt = Date.now();
  const R = day.route, P = day.proj, missed = missedNow(), sweep = !!nav.need;
  if (mapReady) {
    const draw = (id, ranges) => map.getSource(id).setData({ type: 'Feature', properties: {},
      geometry: { type: 'MultiLineString', coordinates: ranges.map(([a, b]) => slice(R, P, a, b)).filter((l) => l.length > 1) } });
    draw('missed', sweep ? [] : missed); draw('gaps', sweep ? missed : []); draw('swept', nav.sweptRanges());
  }
  // On the bar as long as they really are (1.21), and only what is on the missed list: holes of a few metres aren't
  $('barMissed').innerHTML = (sweep ? missed : longEnough(missed)).map(([a, b]) => `<i style="left:${(a / R.total * 100).toFixed(2)}%;width:${((b - a) / R.total * 100).toFixed(2)}%"></i>`).join('');
  if (now && lastSnap) rerender(lastSnap);
}

function showWholeDay() {
  if (!mapReady) return;
  const on = !!day.sweep;                              // a sweep is short: where it goes is drawn; of a day only what is ahead
  map.setLayoutProperty('all', 'visibility', on ? 'visible' : 'none');
  if (on) map.getSource('all').setData(lineData(slice(day.route, day.proj, 0, day.route.total)));
}

/* ------------------------------------------------------------------ buttons while driving */

$('btnRecenter').onclick = () => setFollow(true);
$('btnRecenter').setAttribute('aria-label', T.recenterLabel);
$('btnRecenter').innerHTML = UI.recentre;
$('btnMenu').innerHTML = UI.menu;
$('btnMenu').setAttribute('aria-label', T.menu);
$('ghIcon').innerHTML = UI.gps;
$('btnSkip').innerHTML = UI.skip;
$('btnSkip').setAttribute('aria-label', T.skipTurn);
function renderMute() {
  $('btnMute').innerHTML = settings.muted ? UI.soundOff : UI.soundOn;
}
$('btnMute').onclick = () => { settings.muted = !settings.muted; saveSettings(); renderMute(); if (!settings.muted) { unlockSound(); beep(1); } };
$('btnMenu').onclick = () => openMenu();
$('gapChip').onclick = () => openMenu();               // a sweep's gaps: what is left, planning again, back to the day
renderMute();

// A short message at the bottom of the driving screen, or of the map screen (1.19)
function toast(text, btnText, onBtn) {
  const el = $(screen === 'map' ? 'nmToast' : 'toast'), b = el.querySelector('button');
  $('toast').hidden = $('nmToast').hidden = true; skipped = [];
  el.querySelector('span').textContent = text.replace(/(\d) (?=(?:მ|კმ|m|km)(?:[\s:.,]|$))/g, '$1\u00a0');      // "330 მ" stays on one line
  b.hidden = !btnText;
  if (btnText) { b.textContent = btnText; b.onclick = () => { el.hidden = true; onBtn(); }; }
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, btnText ? 15000 : 4000);
}

// The skips that the message on the screen speaks of: { m, fate, logged, of }. Taps one after the other are one skip to
// the driver, so it counts up, and each tap on "go back" takes the last one back (1.24). Another message, or none, ends it.
let skipped = [];
const tellSkip = (m, fate, logged) => tellSkips([...($('toast').hidden ? [] : skipped.filter((s) => s.of === nav)), { m, fate, logged, of: nav }]);
function tellSkips(list) {
  const metres = Math.round(list.reduce((t, s) => t + s.m, 0)), { fate } = list[0], same = list.every((s) => s.fate === fate);
  toast((!same ? T.skip.listed : fate === 'nothing' ? T.sweepPassed : T.skip[fate])(T.dist(metres)), list.some((s) => s.logged) && T.goBack, undoSkip);
  skipped = list;
  return metres;
}

// Skip the next turn (a closed street): the round button bottom left (bottom right sideways), away from
// menu, sound and pause so it is not hit by accident. It works whenever the car is being led somewhere
// (the route, the way back to it, the way to the start or to where the drive stopped) and a turn is
// ahead; greyed out while waiting for GPS, while paused and on the last stretch
function canSkip(snap) {
  if (paused || !nav || !nav.lastFix || !snap || (snap.mode !== 'route' && snap.mode !== 'back')) return false;
  const i = nav.nextManeuverIndex(nav.along);
  return i < nav.man.length && nav.man[i].kind !== 'arrive';
}
// The stretch goes on the missed list, and the message offers the way back
$('btnSkip').onclick = () => {
  if (!nav || paused || screen !== 'nav' || !canSkip(lastSnap)) return;
  const from = nav.along, before = nav.skips.length, to = nav.jump(1);
  $('btnSkip').disabled = true;           // the next GPS reading brings the new instruction (and the button back)
  if (sim) sim.skipTo(to);                // the practice car leaves it out too, or it would drive the skipped street
  // Between a sweep's gaps nothing goes on the missed list: only the way to the next one changes
  const nothing = nav.need && !nav.openBetween(from, to);
  if (nothing) nav.skips.length = before;
  const logged = nav.skips.length > before, fate = nothing ? 'nothing' : logged ? skipFate() : 'passed';       // passed: a few metres
  const meters = tellSkip(to - from, fate, logged);
  if (fate === 'listed') speak({ type: 'skip', meters });
  refreshCoverage();
};
function undoSkip() {
  const left = skipped;
  skipped = [];
  if (!nav || !nav.undoSkip()) return;
  while (left.length && !left.pop().logged);           // (with the few metres after it, which have no way back of their own)
  if (sim) sim.mode = 'follow';
  rerender(nav.snapshot()); refreshCoverage();
  if (left.some((s) => s.logged)) tellSkips(left);
}
// What became of the stretch just skipped: on the missed list; or not, when the route passes it again later or it
// has been driven already (1.19)
function skipFate() {
  const [a, b] = nav.skips[nav.skips.length - 1] || [0, 0], has = (list) => list.some(([p, q]) => q > a + 1 && p < b - 1);
  return b <= a || nav.need || has(missedNow()) ? 'listed' : has(undriven(nav)) ? 'again' : 'driven';
}

/* ------------------------------------------------------------------ pause (a break: no GPS, no guidance) */

function setPaused(on) {
  paused = on;
  $('pauseCard').hidden = !on;
  if (carMarker) carMarker.getElement().classList.toggle('paused', on);
  // the button under the sound button: pause while driving, violet "continue" while paused
  const b = $('btnPause');
  b.innerHTML = on ? UI.play : UI.pause;
  b.classList.toggle('glass', !on); b.classList.toggle('accent', on);
  b.setAttribute('aria-label', on ? T.resumeNav : T.pauseNav);
  if (on) hideSoon();
  watchEditLock();
}

function pauseNav() {
  if (screen !== 'nav' || paused || !nav) return;
  if (sim) stopSim(false);
  stopGps(); saveProgress(false); saveTrace(); putCoverage(); hideGpsHelp();
  setPaused(true);
  stopVoice();
  speak({ type: 'paused' });
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  setCard({ tone: 'grey', tag: T.tagPaused, icon: UI.pause, instr: day.name, street: T.pausedTitle });
  $('gapChip').hidden = true; $('btnSkip').disabled = true;
  $('pcText').textContent = T.pausedText; $('pcResume').textContent = T.resumeNav;
  setLine('man', []); setHead(null);
  renderGpsChip();
}

function resumeNav() {
  if (!paused) return;
  setPaused(false);
  nav.start(nav.along);                   // finds the car again; if it is elsewhere, the way back to where it stopped
  gps.started = Date.now(); gps.lastAt = 0; gps.lastGoodAt = 0;
  renderWaiting(T.waitingGps);
  unlockSound(); speak({ type: 'resumed' });
  startGps(); keepAwake(); setFollow(true);
  renderGpsChip();
}
$('pcResume').onclick = () => resumeNav();
$('btnPause').onclick = () => { if (paused) resumeNav(); else pauseNav(); };
setPaused(false);

// The menu sheet slides up from the bottom; it closes with a tap outside it, its Close button,
// or a pull down (from the handle, or anywhere while the list is scrolled to its top)
let sheetTimer = null;
function sheetMotion(transform, opacity, ms) {
  const sh = $('sheet'), back = $('sheetBack');
  sh.style.transition = ms ? `transform ${ms}ms cubic-bezier(.2, .8, .2, 1)` : 'none';
  back.style.transition = ms ? `opacity ${ms}ms` : 'none';
  sh.style.transform = transform; back.style.opacity = opacity;
}
function showSheet() {
  const sh = $('sheet');
  clearTimeout(sheetTimer);
  if (sh.hidden) {
    sh.hidden = false; $('sheetBack').hidden = false;
    sheetMotion('translateY(100%)', '0', 0);
    sh.getBoundingClientRect();                       // start from below the screen
  }
  sheetMotion('', '', 240);
}
function closeMenu() {
  const sh = $('sheet');
  dropSheetPlan();
  if (sh.hidden) return;
  sheetMotion('translateY(100%)', '0', 200);
  clearTimeout(sheetTimer);
  sheetTimer = setTimeout(() => { sh.hidden = true; $('sheetBack').hidden = true; sheetMotion('', '', 0); }, 200);
}
$('sheetBack').onclick = () => closeMenu();

(function pullDownToClose() {
  const sh = $('sheet');
  let y0 = 0, t0 = 0, dy = 0, may = false, pulling = false;
  sh.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { may = false; return; }
    y0 = e.touches[0].clientY; t0 = performance.now(); dy = 0; pulling = false;
    may = sh.scrollTop <= 0 || !!e.target.closest('.grab-zone');
  }, { passive: true });
  sh.addEventListener('touchmove', (e) => {
    if (!may || e.touches.length !== 1) return;
    const d = e.touches[0].clientY - y0;
    if (!pulling) {
      if (d < -6) { may = false; return; }             // pushing up: the list scrolls as usual
      if (d < 6) return;
      pulling = true;
    }
    e.preventDefault();                                // the sheet follows the finger instead of the list scrolling
    dy = Math.max(0, d);
    sheetMotion(`translateY(${dy}px)`, String(Math.max(0, 1 - dy / sh.offsetHeight)), 0);
  }, { passive: false });
  const end = () => {
    if (!pulling) return;
    pulling = false;
    const fast = dy / Math.max(1, performance.now() - t0) > 0.6;
    if (dy > Math.min(140, sh.offsetHeight * 0.25) || (fast && dy > 30)) closeMenu();
    else sheetMotion('', '', 200);                     // a small pull springs back
  };
  sh.addEventListener('touchend', end);
  sh.addEventListener('touchcancel', end);
})();

function openMenu() {
  if (!nav) return;
  if (rec) finishNote(true);                          // a recording is kept as it is
  dropSheetPlan();
  const missed = missedItems(), gaps = dayGaps(), over = nav.mode === 'done', back = day.sweep && day.sweep.back;
  // The gap sweep (1.19): first in the menu once the route is done, under the missed list before that
  const sweepItem = gaps.length ? `<button class="item${over && !back ? ' accent' : ''}" id="mSweep">${UI.sweep}<span>${T.sweep}<small>${T.gapsN(gaps.length)} · ${T.dist(gaps.reduce((t, g) => t + g.m, 0))}</small></span></button>` : '';
  const backItem = back ? `<button class="item${over ? ' accent' : ''}" id="mBackDay">${UI.back}<span>${esc(T.sweepBack(back.name))}</span></button>` : '';
  const mine = routeNotes().filter((n) => !n.pending).reverse(), st = notes.state(), rep = reportLine();
  const sh = $('sheet');
  sh.innerHTML = `<div class="grab-zone"><div class="grab"></div></div>
    ${over ? backItem + sweepItem : ''}
    ${paused ? `<button class="item accent" id="mResume">${UI.play}<span>${T.resumeNav}</span></button>` : `<button class="item accent" id="mPause">${UI.pause}<span>${T.pauseNav}</span></button>`}
    <button class="item" id="mHere">${UI.gps}<span>${T.fromHere}</span></button>
    ${nav.lap ? `<div class="item laprow"><span>${T.lapRow}<small>${T.lapHint}</small></span><span class="lapset"><button id="mLapLess" aria-label="${T.lapLess}">−</button><b id="mLapNow" aria-live="polite"></b><button id="mLapMore" aria-label="${T.lapMore}">+</button></span></div>` : ''}
    <button class="item" id="mBack">${T.backTurn}</button>
    ${over ? '' : backItem}
    <h3>${T.notes} (${mine.length})</h3>
    ${mine.length ? `<ul class="nlist">${mine.slice(0, 40).map((n) => `<li><button class="nitem" data-note="${esc(n.id)}"><span class="num">${n.n}</span><span class="nt"><span class="n1">${esc(noteTitle(n))}</span><span class="n2">${esc(noteWhen(n))}${n.street ? ' · ' + esc(n.street) : ''}</span></span>${n.clip ? `<span class="nv">${UI.mic}${mmss(n.clip.dur)}</span>` : ''}</button></li>`).join('')}</ul>` : `<div class="note">${T.notesNone}</div>`}
    ${sendLineHtml()}
    ${mine.length || nearOthers().length ? `<button class="item" id="mAllNotes">${T.allNotes}</button>` : ''}
    ${st.configured && st.notes + st.reports ? `<button class="item" id="mSendNow">${T.sendNow}</button>` : ''}
    <h3>${T.missedTitle}</h3>
    ${missed.length ? `<ul class="missed-list">${missed.map((g, i) => `<li><b>${i + 1}.</b> ${T.missedAt((g.a / 1000).toFixed(2), T.dist(g.left))}</li>`).join('')}</ul>` : `<div class="note">${nav.need ? T.sweepDoneAll : T.missedNone}</div>`}
    ${over ? '' : sweepItem}
    ${voiceRow()}
    <button class="item" id="mSim">${sim ? T.stopSim : T.simulate}</button>
    ${sim ? '' : `${rep ? `<div class="note" data-report>${esc(rep)}</div>` : ''}<button class="item" id="mFinish">${T.finishDay}</button>`}
    <button class="item danger" id="mEnd">${T.endNav}</button>`;
  showSheet();
  if (paused) $('mResume').onclick = () => { closeMenu(); resumeNav(); };
  else $('mPause').onclick = () => { closeMenu(); pauseNav(); };
  $('mBack').onclick = () => { nav.jump(-1); closeMenu(); refreshCoverage(true); };
  $('mHere').onclick = () => {
    const from = nav.along, moved = nav.continueHere();
    closeMenu();
    if (moved != null && moved > 10) {
      const fate = skipFate();
      toast((nav.need && !nav.openBetween(from, from + moved) ? T.sweepPassed : T.skip[fate])(T.dist(moved)));
    }
    refreshCoverage(true);
  };
  // The lap, put right by the driver; the menu stays open, for one more tap
  if ($('mLapNow')) {
    const draw = () => { $('mLapNow').textContent = `${nav.lapNow()}/${nav.lap.laps}`; $('mLapLess').disabled = !nav.canShiftLap(-1); $('mLapMore').disabled = !nav.canShiftLap(1); };
    const shift = (d) => {
      if (!nav.shiftLap(d)) return;
      if (lastRawFix && !paused) rerender(nav.snapshot()); else renderStatus(nav.along);
      refreshCoverage(); saveProgress(); draw();
    };
    $('mLapLess').onclick = () => shift(-1); $('mLapMore').onclick = () => shift(1);
    draw();
  }
  if ($('mSweep')) $('mSweep').onclick = () => planDay('menu', nav);
  if ($('mBackDay')) $('mBackDay').onclick = () => { closeMenu(); leaveSweep(true); };
  bindVoiceRow(sh);
  $('mSim').onclick = () => { closeMenu(); if (paused) setPaused(false); if (sim) stopSim(true); else startSim(); };
  $('mEnd').onclick = () => { closeMenu(); stopNav(); };
  sh.querySelectorAll('[data-note]').forEach((b) => {
    b.onclick = () => { const n = notes.byId(b.dataset.note); closeMenu(); if (n) { openPanel('view', n); flyToNote(n); } };
  });
  if ($('mAllNotes')) $('mAllNotes').onclick = () => { closeMenu(); showAllNotes(); };
  if ($('mSendNow')) $('mSendNow').onclick = () => notes.flush(true);
  if ($('mFinish')) $('mFinish').onclick = () => { closeMenu(); finishDay(); };
}

/* ------------------------------------------------------------------ driver notes (1.14): one tap, then talk */

// The pink button records a note where the car is: the place is kept at once, the driver talks (the recording
// ends after 8 s of quiet, or at 30 s), and may tap a type. Typing opens only while the car stands still.
// Each note is a pin on the map; a note coming up on the route shows under the turn card. Notes are sent to
// the team's database by js/notes.js; notes from a practice drive are not, and go when it ends.
//
// Since 1.15 every phone's notes are read back from the database: other phones' notes along the route are
// lighter pins (and come up under the turn card too), and the notes map shows every note without a route.
// Those notes, and every note on the notes map, open to read and listen to, not to change.
const REC_IDLE = 8, REC_MAX = 30;                // seconds of quiet that end a recording; its longest
const NEAR_DAYS = 30;                            // notes from elsewhere along the route: from this many days
const SHARED_EVERY = 180000;                     // ms between reads of every phone's notes
const pins = new Map(), reminded = new Set(), passCache = new Map(), clipCache = new Map(), clipLoading = new Map();
let passFor = null, passBox = null, soonNote = null, player = null;

const two = (n) => String(n).padStart(2, '0');
const hhmm = (t) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
const mmss = (s) => `${Math.floor(s / 60)}:${two(Math.floor(s % 60))}`;
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
const whenText = (t) => { const d = new Date(t); return sameDay(t, Date.now()) ? hhmm(t) : `${two(d.getDate())}.${two(d.getMonth() + 1)} ${hhmm(t)}`; };
const routeNotes = () => (day ? notes.forRoute(day.hash) : []);
const noteTitle = (n) => (n.cat ? T.noteKinds[n.cat] : n.shared ? T.noteShared : T.noteN(n.n));
const whenLine = (n) => (sameDay(n.t, Date.now()) ? `${T.today} ${hhmm(n.t)}` : whenText(n.t));
const noteWhen = (n) => `${whenLine(n)}${n.km != null ? ' · ' + T.atKm(n.km.toFixed(2)) : ''}`;
const canEdit = () => paused || !nav || !nav.lastFix || (nav.speed || 0) < 1;      // typing: only standing still

// Short sounds of their own: rising when the recording starts, falling when a note is kept, a soft chime
// when a note comes up on the route
const SND = {
  start: [[660, 0, 0.13], [880, 0.14, 0.18]],
  saved: [[880, 0, 0.13], [660, 0.14, 0.2]],
  soon: [[1046, 0, 0.55, 0.22], [1318, 0.13, 0.7, 0.16]],
};
function tones(list) {
  if (settings.muted || !audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime + 0.01;
    for (const [hz, at, len, vol = 0.4] of list) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t0 + at); g.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      o.connect(g).connect(audioCtx.destination); o.start(t0 + at); o.stop(t0 + at + len + 0.03);
    }
  } catch { /* no sound */ }
}

// The street the car is on: the name of the last turn passed
function streetAt(along) {
  let name = '';
  for (const m of nav.man) {
    if (m.along > along + 1) break;
    const s = m.kind === 'arrive' ? '' : streetText(m);
    if (s) name = s;
  }
  return name;
}

// Where the car is now, as drawn: on the route line while on it, the GPS position otherwise
function carHere() {
  if (!nav || !day || !lastRawFix) return null;
  const snap = lastSnap, on = !!snap && (snap.mode === 'route' || snap.mode === 'done');
  const [x, y] = on ? pointAt(day.route, snap.along) : [lastRawFix.x, lastRawFix.y];
  const [lat, lon] = day.proj.toLL(x, y);
  return {
    lat: +lat.toFixed(6), lon: +lon.toFixed(6), acc: lastRawFix.acc == null ? null : Math.round(lastRawFix.acc),
    brg: nav.heading == null ? null : Math.round(nav.heading), speed: nav.speed == null ? null : Math.round(nav.speed * 10) / 10,
    km: on ? Math.round(snap.along / 10) / 100 : null, street: on ? streetAt(snap.along) : '',
  };
}

// iPhone: the page's sound is "playback" (the voice speaks with the ring switch on silent), but a
// microphone needs "play-and-record" while a note is being recorded
function recordingSession(on) {
  try { if (navigator.audioSession) navigator.audioSession.type = on ? 'play-and-record' : 'playback'; } catch { /* not this phone */ }
}

async function startNote() {
  if (rec) { finishNote(true); return; }
  if (screen !== 'nav' || !day) return;
  const here = carHere();
  if (!here) { toast(T.noGpsNote); return; }
  closeMenu(); unlockSound();
  if (panel) closePanel();
  const note = notes.add({ rh: day.hash, route: day.name, ...here, ...(sim ? { sim: true } : {}) });
  addPin(note, true);
  const r = rec = { note, t0: performance.now(), touched: performance.now(), mode: 'ask', chunks: [], level: 0 };
  openPanel('rec', note);
  tones(SND.start);
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) throw new Error('no recorder here');
    recordingSession(true);
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    if (rec !== r || r.mode !== 'ask') {               // too late: saved already, or gone on without the microphone
      stream.getTracks().forEach((t) => t.stop());
      if (!rec) recordingSession(false);
      return;
    }
    r.stream = stream;
    r.recorder = new MediaRecorder(stream);
    r.recorder.ondataavailable = (e) => { if (e.data && e.data.size) r.chunks.push(e.data); };
    r.recorder.start(250);
    if (audioCtx) {
      try { r.src = audioCtx.createMediaStreamSource(stream); r.an = audioCtx.createAnalyser(); r.an.fftSize = 512; r.buf = new Uint8Array(r.an.fftSize); r.src.connect(r.an); }
      catch { r.an = null; }
    }
    recMode(r, 'mic');
  } catch (e) {
    console.warn('no microphone:', e && e.message);
    if (rec === r && r.mode === 'ask') recMode(r, 'nomic');
    if (rec !== r || !r.stream) recordingSession(false);
  }
}

// From asking for the microphone to recording (or, without one, to picking a type): the clock starts now
function recMode(r, mode) {
  r.mode = mode;
  r.t0 = r.touched = performance.now();
  const hint = $('npHint');
  if (hint) { hint.textContent = mode === 'nomic' ? T.noMic : T.recording; hint.classList.toggle('warn', mode === 'nomic'); }
  const tm = $('npTimeBox'); if (tm) tm.classList.toggle('wait', mode !== 'mic');
}

function recTick(now) {
  const r = rec;
  if (r.mode === 'ask' && now - r.t0 > 12000) recMode(r, 'nomic');     // the microphone question was left unanswered
  const el = (now - r.t0) / 1000;
  let lvl = 0;
  if (r.mode === 'mic' && r.an) {
    r.an.getByteTimeDomainData(r.buf);
    let sum = 0;
    for (const b of r.buf) { const x = (b - 128) / 128; sum += x * x; }
    lvl = Math.min(1, Math.sqrt(sum / r.buf.length) * 5);
  } else if (r.mode === 'mic') lvl = el < 6 ? 0.5 : 0;                 // no level to read: give the driver time to talk
  if (lvl > 0.2) r.touched = now;                                      // talking keeps the recording open
  r.level = r.level * 0.4 + lvl * 0.6;
  document.querySelectorAll('#npMeter b').forEach((b, i) => {
    b.style.height = (clamp(r.level * (0.55 + 0.9 * Math.abs(Math.sin(now / 90 + i * 1.7))), 0.12, 1) * 100).toFixed(0) + '%';
  });
  const t = $('npTime'); if (t) t.textContent = r.mode === 'mic' ? mmss(el) : '0:00';
  const idle = (now - r.touched) / 1000;
  const fill = $('npFill'); if (fill) fill.style.width = (r.mode === 'ask' ? 0 : clamp(idle / REC_IDLE, 0, 1) * 100).toFixed(1) + '%';
  if (r.mode !== 'ask' && (idle >= REC_IDLE || el >= REC_MAX)) finishNote(true);
}

async function finishNote(keep) {
  const r = rec;
  if (!r) return;
  rec = null;
  const note = r.note;
  const dur = r.mode === 'mic' ? Math.max(1, Math.round((performance.now() - r.t0) / 1000)) : 0;
  let blob = null;
  if (r.recorder && r.recorder.state !== 'inactive') {
    blob = await new Promise((res) => {
      const done = () => res(r.chunks.length ? new Blob(r.chunks, { type: r.recorder.mimeType || 'audio/mp4' }) : null);
      r.recorder.onstop = done;
      setTimeout(done, 2000);                          // a recorder that never says it stopped
      try { r.recorder.stop(); } catch { done(); }
    });
  }
  if (r.stream) r.stream.getTracks().forEach((t) => t.stop());          // the microphone is let go at once
  try { if (r.src) r.src.disconnect(); } catch { /* gone */ }
  recordingSession(false);
  if (panel && panel.id === note.id) closePanel();
  if (!keep) { removeNote(note.id); toast(T.noteDeleted); return; }
  const kept = await notes.finish(note.id, { blob: keep ? blob : null, dur });
  if (!kept) { removePin(note.id); return; }           // gone meanwhile (the practice drive ended)
  refreshPin(kept);
  tones(SND.saved);
  toast(kept.sim ? T.notePractice(kept.n) : T.noteSaved(kept.n), T.del, () => removeNote(kept.id, true));
}

function removeNote(id, undo = false) {
  notes.remove(id);
  removePin(id);
  if (panel && panel.id === id) closePanel();
  if (undo) toast(T.noteDeleted, T.undo, () => { if (notes.restore(id)) renderPins(); });
}

// Another phone's note, deleted on the map (1.19): for everyone and at once, so it needs a connection. When that
// doesn't work the note stays, and its card says why. Nothing is lost: the database keeps it, marked deleted, and
// this phone can bring it straight back.
async function removeShared(note) {
  const b = $('npDel'), why = $('npWhy');
  if (!b || b.disabled) return;
  b.disabled = true; b.textContent = T.deleting; why.hidden = true;
  const how = await notes.removeShared(note.id);
  if (how === 'ok' || how === 'gone') {
    if (panel && panel.id === note.id) closePanel();
    renderPins();
    if (how === 'gone') toast(T.delGone);
    else toast(T.goneForAll, T.undo, async () => { toast(T.restoring); toast(await notes.restoreShared(note.id) ? T.backForAll : T.undoFail); renderPins(); });
    return;
  }
  if (!panel || panel.id !== note.id) return;          // another card is open by now
  b.disabled = false; b.textContent = T.del;
  why.textContent = { net: T.delOffline, old: T.delNotReady }[how] || T.delFail; why.hidden = false;
  glidePadding();
}

/* pins */

// Another phone's pin is drawn again when a new read changes its type or marks it done
const pinSig = (n) => (n.shared ? `${n.cat}|${n.done ? 1 : 0}` : '');
function addPin(note, drop) {
  if (!mapReady || pins.has(note.id)) return;
  const el = document.createElement('div');
  el.className = 'pin' + (drop ? ' drop' : '') + (note.pending ? ' rec' : '') + (sameDay(note.t, Date.now()) ? '' : ' old')
    + (note.shared ? ' other' : '') + (note.done ? ' done' : '') + (note.cat === 'spot' ? ' spot' : '');
  el.innerHTML = pinSvg(note.cat, !!note.shared) + '<span class="halo"></span>';
  el.setAttribute('role', 'button'); el.setAttribute('aria-label', noteTitle(note)); el.dataset.id = note.id;
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    const n = note.shared ? notes.sharedById(note.id) : notes.byId(note.id);
    if (n && !rec) { if (screen === 'map') showLayers(false); openPanel('view', n); if (screen === 'map') centreOn(n); }
  });
  const mk = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([note.lon, note.lat]).addTo(map);
  mk.sig = pinSig(note);
  pins.set(note.id, mk);
}
function removePin(id) {
  const mk = pins.get(id);
  if (mk) { mk.remove(); pins.delete(id); }
}
function refreshPin(note) {
  const mk = pins.get(note.id);
  if (!mk) return;
  const el = mk.getElement();
  el.classList.remove('drop');
  el.classList.toggle('rec', !!note.pending);
  el.classList.toggle('spot', note.cat === 'spot');
  el.querySelector('svg').outerHTML = pinSvg(note.cat, !!note.shared);
}

// Notes from elsewhere that lie along this route: other phones' notes, and this phone's own from other routes
function nearOthers() {
  if (!day) return [];
  const from = Date.now() - NEAR_DAYS * 864e5;
  return [...notes.all.filter((n) => n.rh !== day.hash && !n.sim && !n.pending), ...notes.others]
    .filter((n) => n.t >= from && passesOf(n).length);
}
// The map screen's notes: every note there is (until 1.24 those of the last 7, 30 or 90 days), this phone's and every other phone's
const mapNotes = () => [...notes.all.filter((n) => !n.sim && !n.pending), ...notes.others];
// The pins: driving, this route's notes and the notes along it from elsewhere; on the map screen, its notes
function renderPins() {
  if (!mapReady) return;
  const list = screen === 'nav' ? [...routeNotes(), ...nearOthers()] : screen === 'map' && settings.layers.notes ? mapNotes() : [];
  const want = new Map(list.map((n) => [n.id, n]));
  for (const [id, mk] of [...pins]) if (!want.has(id) || mk.sig !== pinSig(want.get(id))) removePin(id);
  for (const n of want.values()) addPin(n, false);
  if (panel) markSelected(panel.id);
}
function markSelected(id) { for (const [k, mk] of pins) mk.getElement().classList.toggle('sel', k === id); }

/* a note coming up on the route */

// Where the route passes a note: the along-distance of each pass within 20 m
function passesOf(n) {
  const R = day.route;
  if (passFor !== day.hash) {
    passCache.clear(); passFor = day.hash;
    passBox = [Infinity, Infinity, -Infinity, -Infinity];                 // the route's box, 20 m wider
    for (let i = 0; i < R.X.length; i++) {
      passBox[0] = Math.min(passBox[0], R.X[i] - 20); passBox[1] = Math.min(passBox[1], R.Y[i] - 20);
      passBox[2] = Math.max(passBox[2], R.X[i] + 20); passBox[3] = Math.max(passBox[3], R.Y[i] + 20);
    }
  }
  let out = passCache.get(n.id);
  if (out) return out;
  const [x, y] = day.proj.toXY(n.lat, n.lon);
  let best = null;
  out = [];
  if (!(x >= passBox[0] && y >= passBox[1] && x <= passBox[2] && y <= passBox[3])) { passCache.set(n.id, out); return out; }   // elsewhere
  for (let i = 0; i < R.X.length - 1; i++) {
    const ax = R.X[i], ay = R.Y[i], dx = R.X[i + 1] - ax, dy = R.Y[i + 1] - ay, L2 = dx * dx + dy * dy;
    const t = L2 ? clamp(((x - ax) * dx + (y - ay) * dy) / L2, 0, 1) : 0;
    const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
    if (d < 20) { const a = R.along[i] + t * (R.along[i + 1] - R.along[i]); if (!best || d < best.d) best = { a, d }; }
    else if (best && d > 30) { out.push(best.a); best = null; }
  }
  if (best) out.push(best.a);
  passCache.set(n.id, out);
  return out;
}

// A card under the turn card 200 m before the nearest note ahead, with "+1" for each other note within those
// 200 m. One soft chime when the card comes up; notes that join it while it is up stay quiet. Other phones'
// notes come up too, but not those the office has marked done.
function renderSoon(snap) {
  const el = $('soon'), ahead = [];
  if (!paused && snap && snap.mode === 'route') {
    const now = Date.now();
    for (const n of [...routeNotes(), ...nearOthers()]) {
      if (n.pending || n.done || (!n.shared && now - n.t < 120000)) continue;      // not the note just made here
      for (const a of passesOf(n)) { const d = a - snap.along; if (d > 12 && d <= 200) ahead.push({ n, d, key: n.id + '@' + Math.round(a) }); }
    }
  }
  if (!ahead.length) { el.hidden = true; soonNote = null; return; }
  ahead.sort((p, q) => p.d - q.d);
  const best = ahead[0], fresh = ahead.filter((x) => !reminded.has(x.key));
  fresh.forEach((x) => reminded.add(x.key));
  if (fresh.length && el.hidden) tones(SND.soon);
  if (soonNote !== best.n || el.hidden) {
    $('soonPin').innerHTML = pinSvg(best.n.cat, !!best.n.shared);
    $('soonLbl').textContent = noteTitle(best.n);
    el.hidden = false;
    loadClip(best.n);
  }
  soonNote = best.n;
  const more = new Set(ahead.map((x) => x.n.id)).size - 1;
  $('soonMore').hidden = !more; $('soonMore').textContent = '+' + more;
  $('soonDist').textContent = T.dist(best.d);
}
function hideSoon() { $('soon').hidden = true; soonNote = null; }

/* the note card: recording, reading, typing */

function headHtml(note, cat, sub, extra = '') {
  return `<div class="np-head"><span class="np-pin">${pinSvg(cat)}</span><div class="np-tt"><div class="np-title">${esc(T.noteN(note.n))}${note.cat && !note.pending ? ' · ' + esc(T.noteKinds[note.cat]) : ''}</div>${sub}</div>${extra}</div>`;
}
const catsHtml = (cat) => `<div class="cats">${NOTE_KINDS.map((c) => `<button class="cat${cat === c ? ' on' : ''}" data-cat="${c}" aria-pressed="${cat === c}">${glyphSvg(c)}<span>${T.noteKinds[c]}</span></button>`).join('')}</div>`;
const editBoxHtml = (note) => (canEdit() ? `<button class="btn" id="npEdit">${note.text ? T.edit : T.addText}</button>` : `<div class="np-lock">${UI.lock}<span>${T.onlyStopped}</span></div>`);
function panelHtml(mode, note) {
  if (mode === 'rec') {
    return headHtml(note, note.cat, `<div class="np-sub">${esc([note.street, hhmm(note.t)].filter(Boolean).join(' · '))}</div>`,
      `<div class="np-rec"><div class="np-time wait" id="npTimeBox"><i></i><span id="npTime">0:00</span></div><div class="meter" id="npMeter">${'<b></b>'.repeat(7)}</div></div>`)
      + `<div class="np-hint" id="npHint">${T.micAsk}</div>${catsHtml(note.cat)}
      <div class="np-btns"><button class="btn ghost" id="npDel">${T.del}</button><button class="btn primary save" id="npSave"><i id="npFill"></i><span>${T.save}</span></button></div>`;
  }
  const sub = `<div class="np-sub">${esc(noteWhen(note))}</div>${note.street ? `<div class="np-sub">${esc(note.street)}</div>` : ''}`;
  const x = `<button class="np-x" id="npX" aria-label="${T.close}">${UI.close}</button>`;
  if (mode === 'edit') {
    return headHtml(note, panel.cat, sub, x) + catsHtml(panel.cat)
      + `<textarea id="npText" rows="3" maxlength="2000" placeholder="${T.textPh}" aria-label="${T.addText}">${esc(note.text)}</textarea>
      <div class="np-btns"><button class="btn ghost plain" id="npCancel">${T.cancel}</button><button class="btn primary" id="npSaveEdit">${T.save}</button></div>`;
  }
  const text = note.text ? `<p class="np-text">„${esc(note.text)}“</p>` : '';
  return headHtml(note, note.cat, sub, x) + voiceHtml(note) + text
    + `<div id="npEditBox">${editBoxHtml(note)}</div><div class="np-btns"><button class="btn ghost" id="npDel">${T.del}</button><button class="btn" id="npOk">${T.close}</button></div>`;
}
const voiceHtml = (note) => (note.clip
  ? `<div class="np-voice"><button class="play" id="npPlay" aria-label="${T.listen}">${UI.playSm}</button><div class="track"><i id="npTrack"></i></div><span>${mmss(note.clip.dur)}</span></div><p class="np-msg" id="npMsg" hidden></p>` : '');
// A note to read and listen to: another phone's anywhere, and every note on the map screen. Who made it and
// when, on which route and street. On the map screen any note can be deleted too (1.19); while driving, another
// phone's can't.
function readHtml(note) {
  const who = note.shared ? note.phone || T.otherPhone : notes.phone || T.thisPhone;
  const where = [note.route, note.km != null ? T.atKm(note.km.toFixed(2)) : '', note.street].filter(Boolean).join(' · ');
  const text = note.text ? `<p class="np-text">„${esc(note.text)}“</p>` : '';
  return `<div class="np-head"><span class="np-pin">${pinSvg(note.cat, !!note.shared)}</span><div class="np-tt">
      <div class="np-title">${esc(noteTitle(note))}${note.done ? `<span class="np-done">${T.noteDone}</span>` : ''}</div>
      <div class="np-sub">${esc(who)} · ${esc(whenLine(note))}</div>${where ? `<div class="np-sub">${esc(where)}</div>` : ''}</div>
      <button class="np-x" id="npX" aria-label="${T.close}">${UI.close}</button></div>`
    + voiceHtml(note) + text + `<p class="np-msg" id="npWhy" hidden></p>
    <div class="np-btns">${screen === 'map' ? `<button class="btn ghost" id="npDel">${T.del}</button>` : ''}<button class="btn" id="npOk">${T.close}</button></div>`;
}

function openPanel(mode, note, play = false) {
  stopPlayback();
  if (panel && panel.mode === 'edit' && mode !== 'edit') saveEdit(false);
  const ro = mode === 'view' && (!!note.shared || screen === 'map');        // to read and listen to only
  panel = { mode, id: note.id, edit: canEdit(), cat: note.cat, ro };
  const el = $('np');
  el.innerHTML = ro ? readHtml(note) : panelHtml(mode, note);
  el.hidden = false; el.dataset.mode = mode;
  $('dock').hidden = true;
  document.body.classList.add('np-open');
  requestAnimationFrame(() => { el.classList.remove('out'); glidePadding(); });
  markSelected(note.id);
  renderDock();
  el.querySelectorAll('[data-cat]').forEach((b) => {
    b.onclick = () => {
      const c = b.dataset.cat, cat = panel.cat === c ? null : c;
      panel.cat = cat;
      el.querySelectorAll('[data-cat]').forEach((x) => { x.classList.toggle('on', x.dataset.cat === cat); x.setAttribute('aria-pressed', String(x.dataset.cat === cat)); });
      el.querySelector('.np-pin').innerHTML = pinSvg(cat);
      if (mode === 'rec') {                            // while recording a type counts at once; while typing, on Save
        if (rec) rec.touched = performance.now();
        const n = notes.update(note.id, { cat });
        if (n) refreshPin(n);
      }
    };
  });
  const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
  on('npSave', () => finishNote(true));
  on('npDel', () => (mode === 'rec' ? finishNote(false) : note.shared ? removeShared(note) : removeNote(note.id, true)));
  on('npX', () => closePanel());
  on('npOk', () => closePanel());
  on('npEdit', () => openPanel('edit', note));
  on('npCancel', () => { panel.mode = 'view'; openPanel('view', note); });
  on('npSaveEdit', () => saveEdit(true));
  on('npPlay', () => togglePlay(note));
  if (mode === 'view' && note.clip) {
    if (play && (clipCache.has(note.id) || note.shared)) togglePlay(note);         // straight from the tap
    else if (!clipCache.has(note.id)) loadClip(note).then((b) => { if (b && play && panel && panel.id === note.id && !player) togglePlay(note); });
  }
  if (mode === 'edit') setTimeout(() => { const t = $('npText'); if (t) t.focus(); }, 280);
}

function saveEdit(reopen) {
  const note = panel && notes.byId(panel.id), t = $('npText');
  if (!note) return;
  const text = t ? t.value.trim().slice(0, 2000) : note.text;
  const now = text !== (note.text || '') || panel.cat !== note.cat ? notes.update(note.id, { text, cat: panel.cat }) : note;
  if (now) refreshPin(now);
  if (reopen && now) { panel.mode = 'view'; openPanel('view', now); }
}

function closePanel() {
  if (!panel) return;
  if (panel.mode === 'edit') saveEdit(false);
  panel = null;
  stopPlayback();
  const el = $('np');
  el.classList.add('out');
  setTimeout(() => { if (!panel) el.hidden = true; }, 260);
  $('dock').hidden = false;
  document.body.classList.remove('np-open');
  markSelected(null);
  glidePadding();
  renderDock();
}

// A note's voice clip, read ahead of the tap: this phone's from its own storage, another phone's from the
// database (kept while the app is open)
function loadClip(n) {
  if (!n.clip) return Promise.resolve(null);
  if (clipCache.has(n.id)) return Promise.resolve(clipCache.get(n.id));
  if (clipLoading.has(n.id)) return clipLoading.get(n.id);
  const p = (n.shared ? fetch(n.clip.url).then((r) => (r.ok ? r.blob() : null)) : notes.clip(n.id))
    .catch(() => null)
    .then((b) => { clipLoading.delete(n.id); if (b && b.size) { clipCache.set(n.id, b); return b; } return null; });
  clipLoading.set(n.id, p);
  return p;
}
const playMsg = (text) => { const m = $('npMsg'); if (m) { m.textContent = text; m.hidden = !text; } };

// The clip is read before the tap where possible: an iPhone plays only straight from a tap. Another phone's
// clip not read yet plays straight from the database.
function togglePlay(note) {
  if (player) { stopPlayback(); return; }
  const blob = clipCache.get(note.id);
  if (!blob && !note.shared) { loadClip(note).then((b) => { if (b && panel && panel.id === note.id) togglePlay(note); }); return; }
  const url = blob ? URL.createObjectURL(blob) : note.clip.url, a = new Audio(url);
  player = { a, url: blob ? url : null };
  playMsg('');
  const fail = () => { if (player && player.a === a) { stopPlayback(); if (note.shared) playMsg(T.playFail); } };
  a.onerror = fail;
  const b = $('npPlay'); if (b) b.innerHTML = UI.stop;
  a.ontimeupdate = () => {                             // a recorder's WebM file has no duration in it: use the note's own
    const tr = $('npTrack'), total = isFinite(a.duration) && a.duration > 0 ? a.duration : note.clip.dur;
    if (tr && total) tr.style.width = clamp(a.currentTime / total * 100, 0, 100).toFixed(1) + '%';
  };
  a.onended = () => stopPlayback();
  a.play().catch((e) => {
    const why = e && e.name;
    if (why === 'AbortError') return;                  // stopped while it loaded
    if (why === 'NotAllowedError') { if (player && player.a === a) stopPlayback(); return; }
    fail();
  });
}
function stopPlayback() {
  if (!player) return;
  player.a.ontimeupdate = player.a.onended = player.a.onerror = null;     // a pause sends one more time update
  player.a.pause();
  if (player.url) URL.revokeObjectURL(player.url);
  else { player.a.removeAttribute('src'); player.a.load(); }             // a clip from the database: stop loading it
  player = null;
  const b = $('npPlay'); if (b) b.innerHTML = UI.playSm;
  const tr = $('npTrack'); if (tr) tr.style.width = '0';
}

// Typing opens only while the car stands still, and closes when it moves off (what was typed is kept)
function watchEditLock() {
  if (!panel || panel.mode === 'rec' || panel.ro) return;
  const ok = canEdit();
  if (ok === panel.edit) return;
  panel.edit = ok;
  const note = notes.byId(panel.id);
  if (!note) return;
  if (panel.mode === 'edit') { if (!ok) { saveEdit(false); panel.mode = 'view'; openPanel('view', notes.byId(note.id) || note); } return; }
  const box = $('npEditBox');
  if (box) { box.innerHTML = editBoxHtml(note); const b = $('npEdit'); if (b) b.onclick = () => openPanel('edit', note); }
}

function showAllNotes() {
  const list = [...routeNotes(), ...nearOthers()];
  if (!mapReady || !list.length) return;
  const b = new maplibregl.LngLatBounds();
  for (const n of list) b.extend([n.lon, n.lat]);
  if (view.cur) b.extend([view.cur.lon, view.cur.lat]);
  setFollow(false);
  const land = innerWidth > innerHeight && innerHeight < 560;
  map.setPadding(land ? { top: 20, bottom: 20, left: Math.min(446, innerWidth * 0.48 + 16), right: 70 }
    : { top: Math.round($('banner').getBoundingClientRect().bottom + 16), bottom: Math.max(20, innerHeight - $('bottom').getBoundingClientRect().top + 16), left: 0, right: 0 });
  map.fitBounds(b, { padding: 40, bearing: 0, pitch: 0, maxZoom: 17, duration: 900 });
}
// Above its card, which is open by now. In the frame after the card's own padding glide, which it replaces
// (a second move would stop the first).
function flyToNote(n) {
  if (!mapReady) return;
  setFollow(false);
  requestAnimationFrame(() => map.easeTo({ center: [n.lon, n.lat], zoom: Math.max(16.8, map.getZoom()), padding: mapPadding(), duration: 800 }));
}

/* sending */

// How the sending goes, in one line: kept on the phone (no server yet), all sent, or how many wait and why
function sendLine() {
  const s = notes.state();
  if (!s.configured) return { cls: '', text: T.sendOff };
  const n = s.notes + s.reports;
  if (!n) return { cls: 'ok', text: T.sendAll };
  const why = s.busy ? T.sending : s.offline || s.err === 'net' ? T.sendOffline : s.err ? T.sendRetry : T.sendSoon;
  return { cls: 'wait', text: `${T.sendWait(n)} · ${why}` };
}
const sendLineHtml = () => { const l = sendLine(); return `<div class="sendline ${l.cls}" data-send>${esc(l.text)}</div>`; };
function reportLine() {
  const s = notes.state();
  if (!s.configured || !day) return '';
  if (s.reports) return T.reportWaiting;
  return s.last && s.last.rh === day.hash ? T.reportSent(whenText(s.last.at)) : '';
}
function homeSendHtml() {
  if (!day) return '';
  const s = notes.state(), mine = routeNotes().filter((n) => !n.sim).length, rep = reportLine();
  if (!mine && !rep && !(s.configured && s.notes + s.reports)) return '';
  return `<div>${sendLineHtml()}${rep ? `<p class="meta small" data-report>${esc(rep)}</p>` : ''}</div>`;
}
notes.subscribe(() => {
  const l = sendLine(), rep = reportLine(), s = notes.state();
  document.querySelectorAll('[data-send]').forEach((el) => { el.className = 'sendline ' + l.cls; el.textContent = l.text; });
  document.querySelectorAll('[data-report]').forEach((el) => { el.textContent = rep; el.hidden = !rep; });
  if ($('mSendNow')) $('mSendNow').hidden = !(s.notes + s.reports);
  if (screen === 'map') { renderPins(); drawCoverage(); renderLayers(); if (nm.fitted !== true) fitMap(false); renderDock(); }
  else if (screen === 'nav') renderPins();               // other phones' notes, read again
  else showDone();
});
window.addEventListener('online', () => { notes.wake(); if (screen !== 'home') refreshShared(true); refreshCover(true); });

/* ------------------------------------------------------------------ the map (1.15 notes map; 1.17 everything) */

// Everything on one map, without a route: every phone's notes, the parking lots and every phone's coverage,
// each a layer that can be switched off (the choice is remembered). From the start screen, back with the
// arrow. The notes are read again on the way in, and every 3 minutes while it is open (and while driving);
// the coverage in full on the way in, then only what changed, every 3 minutes. Without a connection the last
// copy is shown. The start screen needs the coverage too, for its percentages (1.23): in full once after the app is
// opened, then what changed; never while driving.
const nm = { fitted: false, bound: false, layersOpen: false, city: 'tbilisi' };
let sharedTry = 0, coverTry = 0, coverRead = false;
function refreshShared(soon = false) {
  if (!notes.configured) return;
  const t = Date.now();
  if (t - sharedTry < (soon ? 15000 : SHARED_EVERY)) return;
  sharedTry = t;
  notes.fetchShared();
}
function refreshCover(soon = false, full = false) {
  if (!notes.configured || screen === 'nav' || (screen === 'map' && !settings.layers.cov)) return;
  const t = Date.now();
  if (t - coverTry < (soon ? 15000 : SHARED_EVERY)) return;
  coverTry = t;
  notes.fetchCoverage(full || !coverRead).then(() => { coverRead = coverRead || !notes.coverState().err; });
}
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (screen !== 'home') refreshShared();
  refreshCover();
}, 30000);

// The city the map screen opens on: the one last looked at there, else the loaded day's, else Tbilisi
function mapCity() {
  const last = NETS.find((c) => c.id === settings.mapCity);
  if (last) return last;
  const bb = day && day.route.bbox;
  return (bb && cityAt((bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2)) || NETS[0];
}
const viewCity = () => NETS.find((c) => c.id === nm.city) || NETS[0];
const inCity = (city, lon, lat) => lon >= city.bbox[0] && lon <= city.bbox[2] && lat >= city.bbox[1] && lat <= city.bbox[3];

// sweepDay: from the loaded day's card, on its missed stretches, with the sweep of them planned at once (1.19)
function openMap(sweepDay = false) {
  if (screen !== 'home') return;
  const n = sweepDay && day ? makeNav() : null, gaps = dayGaps(n).map((g) => g.line);
  if (gaps.length && !settings.layers.cov) { settings.layers.cov = true; saveSettings(); }
  screen = 'map';
  $('home').hidden = true; $('navUi').hidden = true;
  $('nm').hidden = false; document.body.classList.add('nm-on');
  nm.fitted = false; nm.city = ((gaps.length && cityAt(...gaps[0][0])) || mapCity()).id;
  showLayers(false);
  renderMapBar();
  refreshShared(true); refreshCover(true, true);
  const loaded = ensureMap();
  carMarker.getElement().style.display = 'none';      // no car here
  if (!nm.bound) {                                     // once the map has been moved by hand, it stays where it is
    nm.bound = true;
    map.on('movestart', (e) => { if (e.originalEvent && screen === 'map') nm.fitted = true; });
    map.on('moveend', () => { if (screen === 'map') { followCity(); renderDock(); } });
    map.on('click', () => { if (screen === 'map') showLayers(false); });
  }
  loaded.then(() => {
    if (screen !== 'map') return;
    for (const id of ['all', 'missed', 'far', 'near', 'back', 'man', 'gaps', 'swept']) setLine(id, null);   // no route here
    setHead(null);
    applyPadding();
    applyLayers();
    renderPins();
    if (gaps.length) { fitTo(gaps.flat(), false); planDay('map', n); } else fitMap(false);
    if (!gaps.length && settings.layers.route && pickEntry()) drawPick(true, false);   // on the route chosen there (1.27)
    renderDock();
  });
  backfillCoverage();
}
function closeMap() { if (screen === 'map') renderHome(); }
function leaveMap() {
  closePanel(); showLayers(false); dropPlan();
  screen = 'home';
  $('nm').hidden = $('nmToast').hidden = true; document.body.classList.remove('nm-on');
  renderPins(); applyLayers();                         // no pins on the start screen; the lots back as when driving
}

// The map's middle: below the bar (beside it, in landscape), above a note's card or the sweep's plan; where there
// are gaps to sweep, above their button
function mapScreenPadding(land) {
  const bar = $('nmBar').getBoundingClientRect();
  if (land) return { top: 16, bottom: 16, left: Math.round(bar.right + 8), right: 16 };
  const np = $('np'), top = Math.round(bar.bottom + 8);
  let bottom = 16;
  if (panel && !np.hidden) bottom = Math.round(np.offsetHeight + (parseFloat(getComputedStyle(np).bottom) || 10) + 12);
  else if (sweepPlan && !$('nmSweep').hidden) bottom = Math.round(innerHeight - $('nmSweep').getBoundingClientRect().top + 12);
  else if (settings.layers.cov && mapGaps().some((g) => inCity(viewCity(), ...middleOf(g)))) bottom = DOCK;
  return { top, bottom: Math.max(16, Math.min(bottom, innerHeight - top - 120)), left: 0, right: 0 };
}

// On the way in, and after a city button: that city's notes and coverage (of the layers shown), flat and north
// up. Until there are any, the whole city; when they come in, they are fitted unless the map was moved by hand.
function fitMap(glide) {
  if (!mapReady || screen !== 'map') return;
  const city = viewCity(), L = settings.layers, b = new maplibregl.LngLatBounds();
  let any = false;
  const add = (lon, lat) => { if (inCity(city, lon, lat)) { b.extend([lon, lat]); any = true; } };
  if (L.notes) for (const n of mapNotes()) add(n.lon, n.lat);
  if (L.cov) for (const line of coverLines().driven) for (const [lon, lat] of line) add(lon, lat);
  if (L.route && pickNow.n != null && pickNow.n === settings.mapRoute) for (const [lon, lat] of pickNow.points) add(lon, lat);
  applyPadding();
  const how = { bearing: 0, pitch: 0, duration: glide ? 700 : 0 };
  if (!any) {
    if (nm.fitted === 'city') return;
    nm.fitted = 'city';
    map.easeTo({ ...how, center: city.centre, zoom: city.zoom });
    return;
  }
  nm.fitted = true;
  map.fitBounds(b, { ...how, padding: { top: 52, bottom: 24, left: 24, right: 24 }, maxZoom: 16 });
}
// Close up on these places, [lon, lat] each: a day's missed stretches, a sweep's plan
function fitTo(points, glide) {
  if (!mapReady || !points.length) return;
  const b = new maplibregl.LngLatBounds();
  for (const at of points) b.extend(at);
  nm.fitted = true;
  applyPadding();
  map.fitBounds(b, { bearing: 0, pitch: 0, duration: glide ? 700 : 0, padding: { top: 28, bottom: 24, left: 28, right: 28 }, maxZoom: 16.5 });
}

// The city under the middle of the map: its button lit, its numbers in the layers card, and the map opens there
// next time
function followCity() {
  const c = map.getCenter(), city = cityAt(c.lng, c.lat);
  if (!city || city.id === nm.city) return;
  nm.city = city.id; settings.mapCity = city.id; saveSettings();
  renderMapBar(); renderLayers();
}
function chooseCity(id) {
  nm.city = id; settings.mapCity = id; saveSettings();
  nm.fitted = false;
  closePanel(); dropPlan();
  renderMapBar(); renderLayers();
  fitMap(true);
}

// The tapped note above its card, close enough to tell it from its neighbours (zoomed out, pins near each
// other sit on top of one another). In the frame after the card's own padding glide, which it replaces.
function centreOn(n) {
  if (!mapReady) return;
  requestAnimationFrame(() => map.easeTo({ center: [n.lon, n.lat], zoom: Math.max(map.getZoom(), 14), padding: mapPadding(), duration: 700 }));
}

// What the shown layers hold in this city
const cityNotes = (city) => mapNotes().filter((n) => inCity(city, n.lon, n.lat));
let lotCounts = null, lotCounting = false;
function cityLots(city) {
  if (!lotCounts && lots && !lotCounting) {
    lotCounting = true;
    lots.then((data) => {
      if (!data) { lotCounting = false; return; }
      const counts = {};
      for (const f of data.features) {
        const g = f.geometry, [lon, lat] = g.type === 'Point' ? g.coordinates : g.coordinates[0][0];
        const c = cityAt(lon, lat);
        if (c) counts[c.id] = (counts[c.id] || 0) + 1;
      }
      lotCounts = counts;
      renderLayers();
    });
  }
  return lotCounts ? lotCounts[city.id] || 0 : null;
}
const kmText = (km) => (km < 10 ? km.toFixed(1) : String(Math.round(km)));

// Why the shared copies aren't fresh, when they aren't (when they are, nothing is said: 1.24)
function mapTrouble() {
  if (!notes.configured) return '';
  const L = settings.layers, s = notes.sharedState(), cs = notes.coverState();
  if ((L.notes && s.err === 'net') || (L.cov && cs.err === 'net')) return T.nmOffline;
  if (L.notes && s.err) return T.nmError;
  return L.cov && cs.err && !cs.missing ? T.covError : '';
}

// The city buttons: the city in view is lit
function renderMapBar() {
  if (screen !== 'map') return;
  const city = viewCity();
  $('nmCity').querySelectorAll('button').forEach((b) => {
    const on = b.dataset.city === city.id;
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on));
  });
}

// The layers card: each layer switched on or off with one tap anywhere on its row, its key, and its numbers. A tap on the
// map or on its button closes it.
function renderLayers() {
  const el = $('nmPanel');
  if (!nm.layersOpen || screen !== 'map') return;
  const L = settings.layers, city = viewCity(), cs = notes.coverState();
  const key = (cls, text) => `<span class="key"><i class="${cls}"></i>${esc(text)}</span>`;
  const row = (id, icon, name, detail, extra) => `<div class="lrow${L[id] ? ' on' : ''}">
    <button class="lr-main" data-layer="${id}" role="switch" aria-checked="${!!L[id]}">
      <span class="lr-icon lr-${id}">${icon}</span>
      <span class="lr-text"><span class="lr-name">${name}</span><span class="lr-detail">${esc(detail)}</span></span>
      <span class="switch" aria-hidden="true"><i></i></span></button>
    ${L[id] && extra ? `<div class="lr-extra">${extra}</div>` : ''}</div>`;
  const lotsN = cityLots(city), km = cityKm(city), trouble = mapTrouble();
  el.innerHTML = `${notes.configured ? row('notes', UI.note, T.layNotes, T.nmCount(cityNotes(city).length), '') : ''}
    ${row('lots', UI.lot, T.layLots, lotsN == null ? T.nmLoading : T.lotsCount(T.num(lotsN)), key('k-lot', T.lotPlain) + key('k-ev', T.lotEv))}
    ${row('cov', UI.cov, T.layCov, km >= 0.05 ? T.covKm(kmText(km)) : T.covNone,
    key('k-driven', T.covDriven) + key('k-missed', T.covMissed) + (!notes.configured || cs.missing ? `<span class="lr-note">${T.covMine}</span>` : ''))}
    ${row('route', UI.route, T.layRoute, pickDetail(), pickChips())}
    ${trouble ? `<p class="lp-trouble">${esc(trouble)}</p>` : ''}`;
}
function showLayers(on) {
  on = !!on && screen === 'map';
  nm.layersOpen = on;
  const el = $('nmPanel'), btn = $('nmLayersBtn');
  el.hidden = !on;
  btn.classList.toggle('on', on); btn.setAttribute('aria-expanded', String(on));
  renderDock();
  if (!on) return;
  closePanel();
  const top = Math.round($('nmBar').getBoundingClientRect().bottom + 8);
  el.style.top = top + 'px'; el.style.maxHeight = Math.max(160, innerHeight - top - 16) + 'px';
  renderLayers();
}
function toggleLayer(id) {
  settings.layers[id] = !settings.layers[id]; saveSettings();
  if (id === 'notes' && !settings.layers.notes) closePanel();
  applyLayers(); renderPins(); renderLayers(); renderDock();
  if (id === 'cov' && settings.layers.cov) refreshCover(true, !notes.coverState().at);
  if (id === 'route' && settings.layers.route) drawPick(true);
}

$('nmTitle').textContent = T.map;
$('nmBack').innerHTML = UI.back;
$('nmBack').setAttribute('aria-label', T.back);
$('nmBack').onclick = () => closeMap();
$('nmLayersBtn').innerHTML = UI.layers;
$('nmLayersBtn').setAttribute('aria-label', T.layers); $('nmPanel').setAttribute('aria-label', T.layers);
$('nmLayersBtn').onclick = () => showLayers(!nm.layersOpen);
$('nmPanel').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.layer) toggleLayer(b.dataset.layer);
  else if (b.dataset.route) pickRoute(Number(b.dataset.route));
};
$('nmCity').innerHTML = NETS.map((c) => `<button data-city="${c.id}">${T.city[c.id]}</button>`).join('');
$('nmCity').querySelectorAll('button').forEach((b) => { b.onclick = () => chooseCity(b.dataset.city); });

/* a day's whole route on the map screen (1.27) */

// The route layer: any day's route, the whole of it, chosen in the layers card: blue, with arrows the way it is driven, a
// blue dot where it starts and a white one where it ends. The map comes to it when it is chosen, and opens on it while the
// layer is on. On the map screen only; while driving, the drive's own lines are drawn. Over the streets driven (on a day
// driven, they would hide it), under what is missing and a sweep's plan.
const PICK = { line: '#3d7bff', edge: '#0d0f17', end: '#f2f3f7' }, PICK_LAYERS = ['pick-case', 'pick', 'pick-chev', 'pick-ends'];
function addPickLayers(before) {
  const empty = { type: 'FeatureCollection', features: [] };
  map.addSource('pick', { type: 'geojson', data: empty, tolerance: 0.3 });
  map.addSource('pick-ends', { type: 'geojson', data: empty });
  const zw = (a, b) => ['interpolate', ['exponential', 1.6], ['zoom'], 11, a, 18, b];
  const hidden = { visibility: 'none', 'line-join': 'round', 'line-cap': 'round' };
  map.addLayer({ id: 'pick-case', type: 'line', source: 'pick', layout: hidden,
    paint: { 'line-color': PICK.edge, 'line-width': zw(5, 15), 'line-opacity': 0.8 } }, before);
  map.addLayer({ id: 'pick', type: 'line', source: 'pick', layout: hidden, paint: { 'line-color': PICK.line, 'line-width': zw(3, 10) } }, before);
  map.addLayer({ id: 'pick-chev', type: 'symbol', source: 'pick', minzoom: 13,
    layout: { visibility: 'none', 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'chev', 'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 18, 1], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-keep-upright': false },
    paint: { 'icon-opacity': 0.8 } }, before);
  const last = ['==', ['get', 'end'], 1];
  map.addLayer({ id: 'pick-ends', type: 'circle', source: 'pick-ends', layout: { visibility: 'none' },
    paint: { 'circle-radius': 6.5, 'circle-stroke-width': 2.5, 'circle-color': ['case', last, PICK.end, PICK.line], 'circle-stroke-color': ['case', last, PICK.line, PICK.end] } }, before);
}
// A day's route as its file has it, [lon, lat] each: read once
const picked = new Map();
function pickedRoute(number) {
  if (!picked.has(number)) {
    picked.set(number, loadSurveyDay(number).then((text) => parseGpx(text).points.map(([lat, lon]) => [lon, lat]))
      .catch((e) => { picked.delete(number); console.warn('STS NAV: route not read', number, e); return null; }));
  }
  return picked.get(number);
}
const pickEntry = () => PICKER_DAYS.find((x) => x.number === settings.mapRoute) || null;
let pickNow = { n: null, points: [] };               // the route drawn
// The chosen route on the map (fit: and the map brought to it)
function drawPick(fit = false, glide = true) {
  if (!mapReady || screen !== 'map' || !settings.layers.route) return;
  const entry = pickEntry();
  if (!entry) { if (pickNow.n != null) setPick(null, []); return; }
  pickedRoute(entry.number).then((points) => {
    if (!points || screen !== 'map' || !settings.layers.route || settings.mapRoute !== entry.number) return;
    if (pickNow.n !== entry.number) setPick(entry.number, points);
    if (fit) fitTo(points, glide);
  });
}
function setPick(n, points) {
  pickNow = { n, points };
  const ends = points.length > 1 ? [[points[points.length - 1], 1], [points[0], 0]] : [];     // the start over the end, where they meet
  map.getSource('pick').setData(lineData(points));
  map.getSource('pick-ends').setData({ type: 'FeatureCollection', features: ends.map(([c, end]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: { end } })) });
  renderLayers();
}
// A day tapped in the layers card: the card closes and the map shows the whole route
function pickRoute(number) {
  settings.mapRoute = number; saveSettings();
  showLayers(false);
  drawPick(true);
}
// In the layers card: the route's name and length, and a button for each day
function pickDetail() {
  const e = pickEntry();
  if (!e) return '';
  const m = dayMeta[e.number] ? dayMeta[e.number].total : pickNow.n === e.number ? lengthOf(pickNow.points) : null;
  return m == null ? nameOf(e) : `${nameOf(e)} · ${T.km((m / 1000).toFixed(1))}`;
}
const pickChips = () => `<div class="rchips">${PICKER_DAYS.map((e) => {
  const on = e.number === settings.mapRoute;
  return `<button class="rchip${on ? ' on' : ''}" data-route="${e.number}" aria-pressed="${on}">${esc(nameOf(e))}</button>`;
}).join('')}</div>`;
function lengthOf(points) {
  let m = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = points[i - 1], [c, d] = points[i];
    m += Math.hypot((c - a) * Math.cos(((b + d) / 2) * Math.PI / 180), d - b) * 111320;
  }
  return m;
}

/* the coverage layer (1.17) */

// Less than this driven is no drive, only the app opened at a desk and a street skipped to see what happens: what
// it "missed" is not missing (1.19). What was driven always counts, however little.
const DRIVE_MIN = 100;           // m
const isDrive = (c) => (c.drivenKm || 0) * 1000 >= DRIVE_MIN;
// Every drive's lines, this phone's and every other phone's as last read, unpacked once per change
const coverRuns = () => [...notes.coverMine, ...notes.coverOthers];
const unpacked = new Map();
function runLines(c) {
  const key = `${c.id}:${c.at}`;
  if (!unpacked.has(key)) {
    const get = (k) => (Array.isArray(c[k]) ? c[k] : []).map(unpackLine).filter((l) => l.length > 1);
    for (const old of unpacked.keys()) if (old.startsWith(c.id + ':')) unpacked.delete(old);
    unpacked.set(key, { driven: get('driven'), missed: isDrive(c) ? get('missed') : [] });
  }
  return unpacked.get(key);
}
let coverCache = { key: null, driven: [], missed: [], km: null, gaps: null }, coverDrawn = null;
function coverLines() {
  const runs = coverRuns(), key = runs.map((c) => `${c.id}:${c.at}`).join(',');
  if (coverCache.key !== key) {
    const all = runs.map(runLines);
    coverCache = { key, driven: all.flatMap((r) => r.driven), missed: all.flatMap((r) => r.missed), km: null, gaps: null };
  }
  return coverCache;
}
// What is still missing on the map: passed by on a drive, and driven by none since, the same way (1.19)
function mapGaps() {
  const c = coverLines();
  if (!c.gaps) c.gaps = openGaps(c.driven, c.missed);
  return c.gaps;
}
function drawCoverage() {
  if (!mapReady || screen !== 'map' || !settings.layers.cov) return;
  const c = coverLines();
  if (coverDrawn === c.key) return;
  coverDrawn = c.key;
  const lines = (coordinates) => ({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates } });
  map.getSource('cov-driven').setData(lines(c.driven));
  map.getSource('cov-missed').setData(lines(mapGaps().map((g) => g.line)));
}

// Kilometres of street driven in a city, every drive together: a street driven twice, or both ways, counts
// once. The lines are walked in steps of about 4 m; a step within 3 m of one already counted is not counted.
function cityKm(city) {
  const c = coverLines();
  if (!c.km) {
    const KX = 83100, KY = 111000, grid = new Map(), km = {};          // metres per degree, 41.7° N
    const seen = (x, y) => {
      const cx = Math.floor(x / 5), cy = Math.floor(y / 5);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const list = grid.get((cx + i) * 1e7 + cy + j);
        if (list) for (const [px, py] of list) if ((px - x) ** 2 + (py - y) ** 2 < 9) return true;
      }
      return false;
    };
    for (const line of c.driven) {
      for (let i = 1; i < line.length; i++) {
        const x0 = line[i - 1][0] * KX, y0 = line[i - 1][1] * KY, x1 = line[i][0] * KX, y1 = line[i][1] * KY;
        const len = Math.hypot(x1 - x0, y1 - y0), steps = Math.max(1, Math.round(len / 4));
        for (let k = 0; k < steps; k++) {
          const t = (k + 0.5) / steps, x = x0 + t * (x1 - x0), y = y0 + t * (y1 - y0);
          if (seen(x, y)) continue;
          const cell = Math.floor(x / 5) * 1e7 + Math.floor(y / 5);
          if (!grid.has(cell)) grid.set(cell, []);
          grid.get(cell).push([x, y]);
          const at = cityAt(x / KX, y / KY);
          if (at) km[at.id] = (km[at.id] || 0) + len / steps / 1000;
        }
      }
    }
    c.km = km;
  }
  return c.km[city.id] || 0;
}

// The days this phone drove before 1.17, or drove on without the coverage being kept: worked out once from
// their saved progress, one day at a time, in the background, and never while driving
let backfilling = false;
async function backfillCoverage() {
  if (backfilling) return;
  backfilling = true;
  try {
    const mine = new Map(notes.coverMine.map((c) => [c.id, c]));
    const todo = day ? [{ hash: day.hash, current: true }] : [];
    for (const { number } of SURVEY_DAYS) {
      const m = dayMeta[number];
      if (m && !(day && m.hash === day.hash)) todo.push({ hash: m.hash, number });
    }
    for (const t of todo) {
      if (screen === 'nav' || sim) return;
      const prog = store.get(K.prog(t.hash), null);
      if (!prog || typeof prog.cov !== 'string') continue;
      const have = prog.run && mine.get(prog.run);
      if (have && (have.pat || 0) >= (prog.at || 0)) continue;
      if (t.current && nav) { putCoverage(); continue; }   // the day in hand: its own drive, as it stands
      let d = day;
      if (!t.current) {
        const text = await loadSurveyDay(t.number);
        if (hashText(text) !== t.hash) continue;            // the file has changed since: that progress was on another route
        const city = netFor(text), netDoc = await loadNetwork(city);
        if (city && !netDoc) return;                         // without the street data the route would come out different
        const entry = SURVEY_DAYS.find((x) => x.number === t.number), p = prepare(text, netDoc);
        d = { hash: t.hash, name: (entry && entry.name) || T.dayNumber(t.number), route: p.route, proj: p.proj, net: p.net };
      }
      if (screen === 'nav' || sim) return;
      const n = new Navigator(d.route, d.net, d.proj);
      n.restore(prog);
      const run = prog.run || uuid();
      if (!prog.run) store.set(K.prog(t.hash), { ...prog, run });
      const tr = store.get(K.trace(t.hash), null), c = coverOf(n, d, run, tr && tr.length ? tr[0][0] * 1000 : null);
      if (c) notes.putCoverage({ ...c, pat: prog.at || 0 });
      await new Promise((res) => setTimeout(res, 30));
    }
  } catch (e) { console.warn('coverage of earlier days', e); }
  finally { backfilling = false; }
}

/* ------------------------------------------------------------------ the gap sweep (1.19) */

// The missed stretches chained into one short drive (js/sweep.js), which then opens and is driven like any day's
// route. On the map screen it takes the gaps on the screen, every drive's together; in the driving menu, this
// day's. The plan is shown first: its length, about how long, and on the map its way. When it is over, the menu
// and the start screen lead back to the day it was made from. Planned on a practice drive, it is practice too.
const MAX_GAPS = 150;            // in one plan, at most (about 10 s of planning on a phone)
const DOCK = 92;                 // px kept free at the bottom of the map screen for the button
let sweepPlan = null;            // the plan on the screen: { on: 'map' | 'menu', part (0..1 while planning), res, day, error }
let practised = [];              // the sweeps driven on this practice drive: they count on its day

/* what is missing */

const metresOf = (ranges) => ranges.reduce((t, [a, b]) => t + b - a, 0);
const cutOut = ([a, b]) => slice(day.route, day.proj, a, b);
const unfinished = (n) => n.mode !== 'done' && n.along < day.route.total - 30;
// Stretches of the loaded route, less what these lines drive along; the same street missed twice is there once.
// A bit left over between two of them is no street.
function without(ranges, lines) {
  return openGaps(lines, ranges.map(cutOut), 0).filter((g) => g.m >= MIN_GAP || g.m > metresOf([ranges[g.of]]) - 1)
    .map((g) => [ranges[g.of][0] + g.from, Math.min(ranges[g.of][1], ranges[g.of][0] + g.to)]).sort((p, q) => p[0] - q[0]);
}
// The missed list of the loaded route, for a navigator on it. On a sweep: what is left of its gaps. On a day: what
// lies behind the car undriven, less what a sweep or a car on another route has driven, and less what the rest of
// the day passes again (it is still to come). Other drives of the same day don't count: driven again, it is wanted whole.
// Of a loop only what none of its laps has driven (1.21).
function missedOf(n) {
  if (n.need) return n.openRanges();
  const left = undriven(n);
  return unfinished(n) && left.length ? without(left, [cutOut([n.along, day.route.total])]) : left;
}
let stillCache = { key: null, out: null };
function undriven(n) {                                 // whether or not the rest of the day passes them again
  const ranges = n.coverage().missed;
  if (!ranges.length) return ranges;
  const others = [...notes.coverMine, ...notes.coverOthers, ...practised].filter((c) => c.id !== n.run && c.rh !== day.hash);
  const laps = n.lap ? n.drivenRanges() : [];
  const key = [day.hash, ...others.map((c) => `${c.id}:${c.at}`), ...[...ranges, ...laps].map(([a, b]) => `${Math.round(a)}-${Math.round(b)}`)].join(',');
  if (stillCache.key !== key) stillCache = { key, out: without(ranges, [...others.flatMap((c) => runLines(c).driven), ...laps.map(cutOut)]) };
  return stillCache.out;
}
const missedNow = () => (nav ? missedOf(nav) : []);
const longEnough = (ranges) => ranges.filter(([a, b]) => b - a >= MIN_GAP);
// The same as it is listed and counted, { a, b, left }: on a sweep gap by gap, with the metres left of each
const missedItems = (n = nav) => (!n ? [] : n.need ? n.openNeed().list : missedOf(n).map(([a, b]) => ({ a, b, left: b - a })));
// What a sweep of it would drive: on a day's route the ones long enough to be a street
const dayGaps = (n = nav) => (n && day.net ? missedItems(n).filter((g) => n.need || g.left >= MIN_GAP).map((g) => ({ line: cutOut([g.a, g.b]), m: g.left })) : []);

/* planning */

// Where the phone is, to start the drive at the near end: null when it doesn't say within a few seconds
function whereAmI() {
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((res) => {
    const done = (p) => res(p && p.coords && p.coords.accuracy <= 300 ? { lat: p.coords.latitude, lon: p.coords.longitude, heading: null } : null);
    setTimeout(() => done(null), 8000);                // a question about the location left unanswered
    navigator.geolocation.getCurrentPosition(done, () => done(null), { enableHighAccuracy: true, maximumAge: 60000, timeout: 5000 });
  });
}

async function planGaps(p, { gaps, from = null, end = null, name = T.sweepName }) {
  const stopped = () => sweepPlan !== p;
  try {
    const netDoc = await loadNetwork(cityAt(...gaps[0].line[0]));
    if (stopped()) return;
    if (!netDoc) { p.error = T.sweepNoNet; renderPlan(); return; }
    const rest = async (part) => {                     // the planning lets the screen draw, and stops when called off
      p.part = part;
      document.querySelectorAll('.sw-bar i').forEach((i) => { i.style.width = Math.round(part * 100) + '%'; });
      await new Promise((r) => setTimeout(r, 0));
      if (stopped()) throw new Error('called off');
    };
    const res = await planSweep({ netDoc, gaps, from, end, name, rest });
    const d = res && await readDay(res.text, name, { need: res.need, gaps: res.gaps, metres: res.metres, back: null, end });
    if (stopped()) return;
    // Read back as a route it has to come out the same, or its gaps would lie in the wrong places
    if (d && (!d.net || Math.abs(d.route.total - res.total) > 5)) throw new Error(`planned ${res.total} m, read ${d.route.total} m`);
    if (d) { p.res = res; p.day = d; } else p.error = T.sweepNone;
  } catch (e) {
    if (stopped()) return;
    console.warn('gap sweep:', e);
    p.error = T.sweepNone;
  }
  renderPlan();
}

// The gaps on the map screen: those whose middle can be seen, in the city in view
function middleOf(g) {
  if (!g.mid) {
    const L = g.line, kx = Math.cos(L[0][1] * Math.PI / 180), len = (i) => Math.hypot((L[i][0] - L[i - 1][0]) * kx, L[i][1] - L[i - 1][1]);
    let half = 0, i = 1;
    for (let k = 1; k < L.length; k++) half += len(k) / 2;
    while (i < L.length - 1 && half > len(i)) half -= len(i++);
    const t = Math.min(1, half / (len(i) || 1));
    g.mid = [L[i - 1][0] + t * (L[i][0] - L[i - 1][0]), L[i - 1][1] + t * (L[i][1] - L[i - 1][1])];
  }
  return g.mid;
}
function gapsInView() {
  if (!mapReady || screen !== 'map') return [];
  const land = innerWidth > innerHeight && innerHeight < 560, bar = $('nmBar').getBoundingClientRect(), city = viewCity();
  const x0 = land ? bar.right : 0, y0 = land ? 0 : bar.bottom, y1 = innerHeight - (land ? 0 : DOCK);
  return mapGaps().filter((g) => {
    const at = middleOf(g);
    if (!inCity(city, ...at)) return false;
    const { x, y } = map.project(at);
    return x >= x0 && x <= innerWidth && y >= y0 && y <= y1;
  });
}
async function planOnMap() {
  const gaps = gapsInView();
  if (!gaps.length || gaps.length > MAX_GAPS) return;
  const p = sweepPlan = { on: 'map', part: 0 };
  renderPlan();
  loadNetwork(cityAt(...gaps[0].line[0]));             // the street data meanwhile
  const from = await whereAmI();
  if (sweepPlan === p) await planGaps(p, { gaps, from });
}

// The loaded day's own gaps (n: its navigator), in the menu or, from its card on the start screen, on the map: from the
// car by way of them to where the day goes on, if it isn't over. The other drives are read again first, for a few
// seconds at most: another car may have driven some of them by now.
async function planDay(on, n) {
  const p = sweepPlan = { on, part: 0 }, t = Date.now();
  renderPlan();
  if (notes.configured) {
    notes.fetchCoverage(false);
    while (notes.coverState().busy && Date.now() - t < 4000) await new Promise((r) => setTimeout(r, 100));
  }
  let from = on === 'menu' && lastRawFix ? { lat: lastRawFix.lat, lon: lastRawFix.lon, heading: n.heading } : null;
  if (!from && !sim) from = await whereAmI();
  if (sweepPlan !== p) return;
  const gaps = dayGaps(n), R = day.route, sw = day.sweep;
  if (!gaps.length) { p.error = T.sweepDoneAll; renderPlan(); return; }
  let end = sw ? sw.end : null;
  if (!sw && unfinished(n)) {
    const [x, y] = pointAt(R, n.along), [x2, y2] = pointAt(R, n.along + 10), [lat, lon] = day.proj.toLL(x, y);
    end = { lat, lon, heading: bearing(x, y, x2, y2) };
  }
  await planGaps(p, { gaps, from, end, name: sw ? day.name : `${T.sweepName} · ${day.name}` });
}

/* the plan on the screen */

function planHtml(p) {
  const head = (sub) => `<div class="sw-head"><span class="mb-icon">${UI.sweep}</span><div class="mb-text"><div class="mb-title">${T.sweep}</div><div class="mb-sub">${sub}</div></div></div>`;
  if (p.error) return head(esc(p.error)) + `<div class="np-btns"><button class="btn" id="swCancel">${T.close}</button></div>`;
  if (!p.res) {
    return head(T.sweepPlanning) + `<div class="sw-bar" role="progressbar" aria-label="${T.sweepPlanning}"><i style="width:${Math.round(p.part * 100)}%"></i></div>
      <div class="np-btns"><button class="btn" id="swCancel">${T.cancel}</button></div>`;
  }
  const r = p.res, mins = Math.max(1, Math.round(r.total / driveSpeed() / 60));
  const fact = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  return head(`${T.gapsN(r.gaps)} · ${T.dist(r.metres)}`)
    + `<dl class="sw-facts">${fact(T.sweepRoute, T.dist(r.total))}${fact(T.sweepTime, `≈ ${T.timeLeft(Math.floor(mins / 60), mins % 60)}`)}${r.toStart == null ? '' : fact(T.sweepToStart, T.dist(r.toStart))}</dl>
    ${r.lost ? `<p class="sw-lost">${esc(T.sweepLost(r.lost))}</p>` : ''}
    <div class="np-btns"><button class="btn" id="swCancel">${T.cancel}</button><button class="btn primary" id="swGo">${T.sweepGo}</button></div>`;
}
function renderPlan() {
  const p = sweepPlan;
  if (!p) return;
  const onMap = p.on === 'map', el = $(onMap ? 'nmSweep' : 'sheet');
  el.innerHTML = onMap ? planHtml(p) : `<div class="grab-zone"><div class="grab"></div></div><div class="sweepcard">${planHtml(p)}</div>`;
  if (onMap) { el.dataset.sig = ''; renderDock(); drawPlan(p.res); } else { el.scrollTop = 0; showSheet(); }
  const cancel = el.querySelector('#swCancel'), go = el.querySelector('#swGo');
  cancel.onclick = () => { if (onMap) dropPlan(); else openMenu(); };
  if (go) go.onclick = () => beginSweep();
}
// Its way on the map: violet under the red dashes, with arrows and a dot where it starts
function drawPlan(res) {
  if (!mapReady) return;
  map.getSource('plan').setData(lineData(res ? res.line : null));
  map.getSource('planstart').setData(res ? { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: res.line[0] } } : { type: 'FeatureCollection', features: [] });
  if (res) fitTo(res.line, true);
}
function dropPlan() {
  if (!sweepPlan || sweepPlan.on !== 'map') return;
  sweepPlan = null;
  $('nmSweep').innerHTML = '';
  drawPlan(null); renderDock(); glidePadding();
}
const dropSheetPlan = () => { if (sweepPlan && sweepPlan.on === 'menu') sweepPlan = null; };

// The bottom of the map screen: the plan, or the button for the gaps on the screen. A note's card and the layers
// card take its place while they are open.
function renderDock() {
  const el = $('nmSweep'), covered = screen !== 'map' || nm.layersOpen || !!panel, p = sweepPlan && sweepPlan.on === 'map';
  el.className = p ? 'sweepcard glass' : '';
  if (covered || p) { el.hidden = covered; return; }
  const gaps = settings.layers.cov ? gapsInView() : [], many = gaps.length > MAX_GAPS;
  el.hidden = !gaps.length;
  const sub = many ? `${T.gapsN(gaps.length)} · ${T.sweepMany}` : `${T.gapsN(gaps.length)} · ${T.dist(gaps.reduce((t, g) => t + g.m, 0))}`;
  if (!gaps.length || el.dataset.sig === sub) return;   // the same button is left alone: a finger may be on it
  el.dataset.sig = sub;
  el.innerHTML = `<button class="sweepbtn glass" id="nmSweepBtn"${many ? ' disabled' : ''}><span class="mb-icon">${UI.sweep}</span>
    <span class="mb-text"><span class="mb-title">${T.sweep}</span><span class="mb-sub">${sub}</span></span>${many ? '' : `<span class="mb-go">${UI.chev}</span>`}</button>`;
  $('nmSweepBtn').onclick = () => planOnMap();
}

/* driving it */

// The plan's start button. Everything is ready, so the drive starts in the tap itself (an iPhone lets sound begin
// only there). The day in hand is saved as it stands.
function beginSweep() {
  const p = sweepPlan;
  if (!p || !p.day) return;
  const d = p.day, from = day, back = d.sweep.back = backOf(from);
  if (sim) { sweepPlan = null; practise(d); return; }
  if (screen === 'nav') { closeMenu(); stopDriving(); } else leaveMap();
  sweepPlan = null;
  if (back && back.number == null && !from.sweep && !store.set(K.back, { text: from.text, name: from.name })) d.sweep.back = null;
  setDay(d, true);
  startNav({ restart: true });
}
// The day a sweep goes back to: one of the app's own by its number; of a route opened from a file, the text is kept
function backOf(d) {
  if (!d) return null;
  if (d.sweep) return d.sweep.back;                    // planned again while sweeping: still the same day
  const number = Object.keys(dayMeta).find((k) => dayMeta[k].hash === d.hash);
  return { name: d.name, hash: d.hash, number: number == null ? null : Number(number) };
}
// Back to that day, as it was left; drive: straight on from where it stopped (unless it was over)
async function leaveSweep(drive = false) {
  const back = day && day.sweep && day.sweep.back;
  if (!back) return;
  if (sim) {
    const was = simBackup.was;
    if (!was || was.nav.mode === 'done' || was.nav.along > was.day.route.total - 30) { stopSim(true); return; }
    const c = coverOf(nav, day, nav.run, null);        // what the practised sweep drove counts on the practised day
    if (c) practised.push({ ...c, at: Date.now() });
    practise(was.day, was);
    return;
  }
  if (screen === 'nav') { stopDriving(); screen = 'home'; $('navUi').hidden = true; $('home').hidden = false; }
  $('home').innerHTML = loadingHtml(`${T.loading} ${esc(back.name)}`);
  try {
    const text = back.number == null ? (store.get(K.back, null) || {}).text : await loadSurveyDay(back.number);
    if (!text) throw new Error('no longer on this phone');
    await openDay(text, true, back.name);
    if (back.number != null) rememberDay(back.number);
  } catch (e) {
    console.error(e);
    dayPickerOpen = true;
    renderHome(`${T.readError} ${back.name}`);
    return;
  }
  const prog = savedProgress();
  if (drive && !(prog && prog.along > day.route.total - 30)) startNav(goOn()); else renderHome();
}
// On a practice drive: nothing is kept, and the simulated car drives on from where it is. was: the practised day
// it goes back to, as it was left.
function practise(d, was = null) {
  clearInterval(simTimer); simTimer = null;
  closeMenu(); closePanel(); hideSoon();
  const [lat, lon] = day.proj.toLL(sim.x, sim.y), { heading } = sim;
  if (was) simBackup.was = null;
  else if (!day.sweep) simBackup.was = { day, nav, trace };
  setDay(d, false);
  nav = was ? was.nav : makeNav(false); trace = was ? was.trace : [];
  sim = new SimCar(nav, { speed: 9, noise: 3, seed: (Date.now() & 0xffff) + 1, startAlong: nav.along });
  [sim.x, sim.y] = d.proj.toXY(lat, lon); sim.heading = heading; sim.mode = 'follow';
  startNav({});
  runSim();
}

// While sweeping, under the turn card: how many gaps are left, and how far the next one is
function renderGapChip(snap) {
  const left = nav.need && !paused && (snap.mode === 'route' || snap.mode === 'back') ? nav.openNeed().gaps : 0;
  $('gapChip').hidden = !left;
  if (!left) return;
  const back = snap.mode === 'back' ? snap.back : null, at = back ? back.target.along : snap.along, to = nav.mattersFrom(at);
  const way = back ? (back.path ? back.path.total - back.pos : null) : 0;
  const here = !back && to - at <= 10;
  $('gapChip').classList.toggle('here', here);
  $('gapText').textContent = T.gapPill(left, here ? T.gapHere : way == null || to >= day.route.total ? '' : T.dist(way + to - at));
}

function phoneRow() {
  if (!notes.configured) return '';
  return `<div class="phonerow"><label for="hPhone">${T.phoneName}</label>
    <input id="hPhone" type="text" maxlength="60" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" placeholder="${esc(T.phonePh)}" value="${esc(notes.phone)}"></div>`;
}

// The day's report: the numbers, the driven track and the missed stretches. Sent by itself when the route is
// finished, or from the menu ("finish the day"). Never from a practice drive.
async function dayReport(how) {
  if (!nav || !day || sim) return;
  saveProgress(); saveTrace();
  const c = nav.coverage(), missed = missedItems(), total = day.route.total || 1, r2 = (v) => Math.round(v * 100) / 100;
  // of a sweep only its gaps count, not the way from one to the next
  const part = nav.need ? metresOf(nav.sweptRanges()) / (metresOf(nav.drivenRanges((k) => nav.needed[k])) || 1) : c.driven / total;
  const started = trace.length ? trace[0][0] * 1000 : null;
  const made = routeNotes().filter((n) => !n.sim && !n.pending && (!started || n.t >= started)).length;
  await notes.addReport({
    rh: day.hash, route: day.name, started, finished: Date.now(), how,
    routeKm: r2(total / 1000), drivenKm: r2(c.driven / 1000), coveredPct: r2(Math.min(100, part * 100)),
    missedCount: missed.length, missedM: Math.round(missed.reduce((t, g) => t + g.left, 0)), notesCount: made,
  }, { driven: trace.length ? trackGpx() : null, missed: missed.length ? missedGpx(missedNow()) : null });
}
async function finishDay() {
  if (!nav || sim) return;
  if (rec) await finishNote(true);
  await dayReport('by_hand');
  stopNav();
}

$('btnNote').innerHTML = UI.note;
$('btnNote').setAttribute('aria-label', T.noteAdd);
$('btnNote').onclick = () => startNote();
$('soon').setAttribute('aria-label', T.noteAhead);
$('soon').onclick = () => { if (soonNote && !rec) openPanel('view', soonNote, true); };

/* ------------------------------------------------------------------ files that go with the day's report */

const gpxHead = (name) => `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Survey Navigator" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${esc(name)}</name><time>${new Date().toISOString()}</time></metadata>\n`;

function missedGpx(missed) {
  const R = day.route, P = day.proj;
  let out = gpxHead(`${day.name}: missed stretches`);
  missed.forEach(([a, b], i) => {
    out += `<trk><name>Missed ${i + 1}: ${(a / 1000).toFixed(2)} km, ${Math.round(b - a)} m</name><trkseg>\n`;
    for (const [lo, la] of slice(R, P, a, b)) out += `<trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}"/>\n`;
    out += '</trkseg></trk>\n';
  });
  return out + '</gpx>\n';
}

function trackGpx() {
  let out = gpxHead(`${day.name}: driven track`) + '<trk><name>Driven</name><trkseg>\n';
  for (const [t, la, lo, acc, sp, hd] of trace) {
    out += `<trkpt lat="${la}" lon="${lo}"><time>${new Date(t * 1000).toISOString()}</time><hdop>${(acc / 5).toFixed(1)}</hdop>${sp != null ? `<extensions><speed>${sp}</speed>${hd != null ? `<course>${hd}</course>` : ''}</extensions>` : ''}</trkpt>\n`;
  }
  return out + '</trkseg></trk>\n</gpx>\n';
}

/* ------------------------------------------------------------------ saving progress on this phone */

// open: in the middle of a drive. If the app is closed now the car may go on without it (1.21); not so after a pause,
// or once the driver has stopped the navigation
function saveProgress(open = screen === 'nav' && !paused) {
  if (!nav || !day || sim) return;
  saveAt = Date.now();
  const kept = store.set(K.prog(day.hash), { ...nav.serialize(), at: saveAt, run: nav.run, open });
  if (!kept && !unkept && screen === 'nav') toast(T.notKept, T.close, () => {});          // once, and for longer: the driver has to know
  unkept = !kept;
}

// This drive's coverage, for the map (1.17): every 2 minutes while driving, and at once whenever the drive stops or the
// app goes out of sight (stopped). Never from a practice drive.
let coverPutAt = 0;
function putCoverage(stopped = true) {
  if (!nav || !day || sim) return;
  coverPutAt = Date.now();
  const c = coverOf(nav, day, nav.run, trace.length ? trace[0][0] * 1000 : null), prog = savedProgress();
  if (c) notes.putCoverage({ ...c, pat: (prog && prog.at) || 0 });
  if (stopped) notes.sendCoverage();
}
// A drive's driven and missed stretches, as lines of the route itself: never the GPS track, so nothing of the
// way to the start, or anywhere else off the route
function coverOf(n, d, run, started) {
  const R = d.route, P = d.proj, c = n.coverage(), r2 = (v) => Math.round(v * 100) / 100;
  const pack = (ranges) => ranges.map(([a, b]) => packLine(slice(R, P, a, b))).filter(Boolean);
  const drove = c.driven >= DRIVE_MIN, driven = pack(n.drivenRanges()), missed = drove ? pack(c.missed) : [];
  if (!driven.length && !missed.length) return null;
  return { id: run, rh: d.hash, route: d.name, routeKm: r2(R.total / 1000), drivenKm: r2(c.driven / 1000), started,
    driven, missed, drivenM: Math.round(c.driven), missedM: drove ? Math.round(c.missedMeters) : 0,
    stop: n.need || n.drove == null ? null : Math.round(n.drove) };         // where every other phone goes on (1.23)
}
function saveTrace() {
  if (!day || sim) return;
  traceAt = Date.now();
  store.set(K.trace(day.hash), () => trace);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { if (rec) finishNote(true); saveProgress(); saveTrace(); if (screen === 'nav') putCoverage(); }
  else { if (screen === 'nav') keepAwake(); notes.wake(); if (screen !== 'home') refreshShared(); else refreshCover(true); }
});
window.addEventListener('pagehide', () => { saveProgress(); saveTrace(); if (screen === 'nav') putCoverage(); });

async function keepAwake() {
  try { if ('wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); } } catch { /* not allowed now */ }
}

/* ------------------------------------------------------------------ sound */

let audioCtx = null, voiceList = [];
function loadVoices() { try { voiceList = speechSynthesis.getVoices() || []; } catch { voiceList = []; } }
if ('speechSynthesis' in window) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }
// A better-sounding English voice if the phone has one downloaded; otherwise the phone's usual English voice
// (not just the first in the list: on an iPhone that can be one of the joke voices)
function pickVoice(code) {
  const list = voiceList.filter((v) => (v.lang || '').toLowerCase().startsWith(code));
  return list.find((v) => /enhanced|premium/i.test(v.name)) || list.find((v) => v.default) || null;
}

function unlockSound() {
  try {
    // iPhone: speak even with the ring / silent switch on silent (iOS 16.4+)
    if (navigator.audioSession && navigator.audioSession.type !== 'playback' && !rec) navigator.audioSession.type = 'playback';
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    loadVoice();
  } catch { /* no audio */ }
}

// The recorded Georgian voice (js/voice.js): the clips are read once, then joined for each instruction
const voiceBuf = new Map();
let voiceLoading = null, voiceNodes = [], voiceLog = [];
function loadVoice() {
  if (voiceLoading || !audioCtx) return voiceLoading;
  voiceLoading = Promise.all(VOICE_CLIPS.map(async (name) => {
    try {
      const r = await fetch(VOICE_DIR + name + '.m4a');
      if (r.ok) voiceBuf.set(name, await audioCtx.decodeAudioData(await r.arrayBuffer()));
    } catch (e) { console.warn('voice clip', name, e); }
  }));
  return voiceLoading;
}
function stopVoice() {
  for (const s of voiceNodes) { try { s.stop(); } catch { /* already over */ } }
  voiceNodes = [];
  try { speechSynthesis.cancel(); } catch { /* no speech */ }
}
function playClips(names) {
  if (!audioCtx || !names || !names.every((n) => voiceBuf.has(n))) return false;
  stopVoice();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  let t = audioCtx.currentTime + 0.05;
  names.forEach((n, k) => {
    const s = audioCtx.createBufferSource();
    s.buffer = voiceBuf.get(n); s.connect(audioCtx.destination); s.start(t);
    voiceNodes.push(s);
    t += s.buffer.duration + gapAfter(names, k);
  });
  voiceLog.push(names.join('+'));
  return true;
}
// Say what goes with a navigator event. Georgian: the recorded clips (a line whose clip is missing is said
// by the English voice). English: the phone's English voice, started at once so that a tap can wake it.
async function speak(e, force = false) {
  if (!force && settings.muted) return;
  if (settings.voiceLang === 'ka' || !('speechSynthesis' in window)) {
    const names = clipsFor(e);
    if (names && audioCtx) {
      if (!names.every((n) => voiceBuf.has(n))) await Promise.race([loadVoice(), new Promise((r) => setTimeout(r, 2000))]);
      if (playClips(names)) return;
    }
  }
  say(speech('en', e), force);
}

function beep(n = 1) {
  if (settings.muted || !audioCtx) return;
  const t0 = audioCtx.currentTime;
  for (let i = 0; i < n; i++) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = i ? 660 : 880; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t0 + i * 0.22); g.gain.exponentialRampToValueAtTime(0.5, t0 + i * 0.22 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.22 + 0.18);
    o.connect(g).connect(audioCtx.destination); o.start(t0 + i * 0.22); o.stop(t0 + i * 0.22 + 0.2);
  }
}

function say(text, force = false) {
  if (!text || !('speechSynthesis' in window)) return;
  if (!force && settings.muted) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice('en');
    if (v) u.voice = v;
    u.lang = v ? v.lang : 'en-US';
    u.rate = 1.0;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* speech not available */ }
}

// The voice choice, on the start screen and in the menu: Georgian (recorded) or English (the phone's voice).
// A tap plays a sample in the chosen voice: a turn on the start screen; while driving, only how things stand
// (so that nobody takes a sample turn for a real one).
const VOICE_SAMPLE = { type: 'prompt', stage: 'far', dist: 300, m: { kind: 'right' } };
function voiceRow() {
  return `<div class="voicerow"><span class="vr-label">${UI.soundOn}<span>${T.voiceLang}</span></span>
    <div class="seg2" role="radiogroup" aria-label="${T.voiceLang}">${['ka', 'en'].map((v) => `<button role="radio" data-voice="${v}"
      aria-checked="${settings.voiceLang === v}" class="${settings.voiceLang === v ? 'on' : ''}">${T.voiceNames[v]}</button>`).join('')}</div></div>`;
}
function bindVoiceRow(root) {
  const buttons = [...root.querySelectorAll('[data-voice]')];
  for (const b of buttons) {
    b.onclick = () => {
      settings.voiceLang = b.dataset.voice; saveSettings();
      for (const x of buttons) { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); }
      unlockSound(); stopVoice();
      speak(screen === 'nav' ? { type: paused ? 'paused' : 'resumed' } : VOICE_SAMPLE, true);
    };
  }
}

/* ------------------------------------------------------------------ practice drive */

function startSim() {
  stopGps();
  // A practice drive never touches the real day: keep the real progress aside and put it back afterwards
  saveProgress(false); saveTrace();
  simBackup = { day, prog: nav.serialize(), trace, run: nav.run, was: null };
  trace = [];
  sim = new SimCar(nav, { speed: 9, noise: 3, seed: (Date.now() & 0xffff) + 1, startAlong: nav.along });
  simClock = 0; simFed = -1;
  hideGpsHelp();
  $('simBar').hidden = false;
  renderSimBar(); applyPadding();
  runSim();
}
function runSim() {
  clearInterval(simTimer);
  simTimer = setInterval(() => {
    const dt = 0.1 * simMult;
    const fx = sim.step(dt);
    simClock += dt;
    if (simClock - simFed >= 1) {
      simFed = simClock;
      const [lat, lon] = day.proj.toLL(fx.x, fx.y);
      handleFix({ ...fx, lat, lon, t: Math.round(simClock * 1000) + 1e12 });
    }
  }, 100);
}
function stopSim(restartGps = false) {
  if (rec && rec.note.sim) finishNote(false);
  if (simTimer) clearInterval(simTimer);
  const wasSim = !!sim;
  simTimer = null; sim = null;
  $('simBar').hidden = true;
  applyPadding();
  if (wasSim && simBackup) {
    if (day !== simBackup.day) { day = simBackup.day; lastSnap = null; lastRawFix = null; }      // it went on into a sweep: back to the route it began on
    practised = [];
    nav = makeNav(false); nav.restore(simBackup.prog); nav.run = simBackup.run || nav.run; trace = simBackup.trace; simBackup = null;
    if (screen === 'nav') { nav.start(nav.along); if (!lastSnap) { renderWaiting(T.waitingGps); renderStatus(nav.along); showWholeDay(); renderPins(); } }
    refreshCoverage(false);
  }
  for (const id of notes.dropPractice()) { removePin(id); if (panel && panel.id === id) closePanel(); }
  if (restartGps && screen === 'nav') startGps();
}
function renderSimBar() {
  const bar = $('simBar');
  bar.querySelectorAll('[data-mult]').forEach((b) => { b.classList.toggle('on', +b.dataset.mult === simMult); b.onclick = () => { simMult = +b.dataset.mult; renderSimBar(); }; });
  $('simTitle').textContent = T.practice;
  $('simMiss').textContent = T.simMissShort; $('simMiss').onclick = () => sim && sim.planMiss();
  $('simStop').textContent = T.simStopShort; $('simStop').onclick = () => stopSim(true);
}

/* ------------------------------------------------------------------ offline: keep this route's map */

async function warmOffline(bbox) {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  try {
    const tj = await (await fetch(TILEJSON)).json();
    const tpl = tj.tiles[0], maxz = Math.min(14, tj.maxzoom || 14);
    const urls = [];
    const pad = 0.012;
    const [w, s, e, n] = [bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad];
    const tx = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
    const ty = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
    for (let z = 10; z <= maxz; z++) {
      for (let x = tx(w, z); x <= tx(e, z); x++) for (let y = ty(n, z); y <= ty(s, z); y++) urls.push(tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y));
    }
    urls.push(STYLE);
    for (const font of ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic']) {
      for (const range of ['0-255', '256-511', '4096-4351', '8192-8447']) urls.push(`https://tiles.openfreemap.org/fonts/${encodeURIComponent(font)}/${range}.pbf`);
    }
    let i = 0;
    const worker = async () => { while (i < urls.length) { const u = urls[i++]; try { await fetch(u, { mode: 'cors' }); } catch { /* offline */ } } };
    await Promise.all([worker(), worker(), worker(), worker()]);
  } catch { /* offline now; the map still works where it has been seen */ }
}

/* ------------------------------------------------------------------ start up */

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('service worker', e));
}

(async function boot() {
  document.documentElement.lang = settings.lang;
  const saved = store.get(K.route, null);
  // A route in hand that is one of the days taken off the app is not opened again: the list of routes instead (1.28)
  if (saved && saved.text && !RETIRED_FILES.includes(hashText(saved.text))) {
    $('home').innerHTML = loadingHtml(T.loadingMap);
    try { await openDay(saved.text, false, saved.name, saved.sweep || null); } catch (e) { console.error(e); day = null; }
  }
  renderHome();
  refreshShared(true);                                // every phone's notes, ready for the route and the notes map
})();

// For the automated checks: drive the app without touching it
window.__sn = {
  version: APP_VERSION,
  openText: async (text) => { await openDay(text, true); renderHome(); },
  start: (opts = {}) => startNav(opts),
  sim: (mult = 4) => { simMult = mult; startSim(); },
  miss: () => sim && sim.planMiss(),
  stopSim: () => stopSim(false),
  menu: () => openMenu(),
  pause: () => pauseNav(),
  resume: () => resumeNav(),
  get follow() { return follow; }, get paused() { return paused; },
  get voice() { return { lang: settings.voiceLang, loaded: voiceBuf.size, log: voiceLog.slice() }; },
  snap: () => lastSnap && { mode: lastSnap.mode, along: lastSnap.along, next: lastSnap.next && { kind: lastSnap.next.m.kind, dist: lastSnap.next.dist }, back: !!lastSnap.back },
  coverage: () => nav && nav.coverage(),
  feed: (fix) => handleFix(fix),
  note: () => startNote(), endNote: (keep = true) => finishNote(keep), report: (how = 'by_hand') => dayReport(how),
  get notes() { return notes.all; }, get noteState() { return notes.state(); }, sendNotes: () => notes.flush(true),
  get panel() { return panel && { ...panel }; }, get recording() { return rec && { mode: rec.mode, id: rec.note.id }; },
  openMap: () => openMap(), closeMap: () => closeMap(), get screen() { return screen; },
  layers: (on) => { if (on) for (const k of Object.keys(on)) if (!!settings.layers[k] !== !!on[k]) toggleLayer(k); return { ...settings.layers }; },
  showLayers: (on = true) => showLayers(on), city: (id) => chooseCity(id), get mapCity() { return nm.city; },
  pick: (n) => pickRoute(n), get picked() { return { on: !!settings.layers.route, number: settings.mapRoute ?? null, shown: pickNow.n, points: pickNow.points.length }; },
  putCoverage: () => putCoverage(), backfill: () => backfillCoverage(), fetchCoverage: (full = true) => notes.fetchCoverage(full),
  get cover() { return { mine: notes.coverMine.length, others: notes.coverOthers.length, state: notes.coverState(), lines: coverLines().driven.length, km: Object.fromEntries(NETS.map((c) => [c.id, cityKm(c)])) }; },
  get shared() { return notes.others; }, get sharedState() { return notes.sharedState(); }, fetchShared: () => notes.fetchShared(),
  // how far each day has got (1.23, 1.26): in metres along it
  get stops() { return day ? stops() : null; },
  get done() { return { here: reachHere(), days: Object.fromEntries(PICKER_DAYS.map((x) => [x.number, dayMeta[x.number] && counted(nameOf(x), dayMeta[x.number].lap) ? reachOn(x, dayMeta[x.number]) : null])) }; },
  // the gap sweep (1.19)
  get gaps() { return { map: mapGaps(), view: gapsInView().length, missed: missedNow(), day: nav ? dayGaps() : [] }; },
  planOnMap: () => planOnMap(), planInMenu: () => planDay('menu', nav), beginSweep: () => beginSweep(), leaveSweep: (drive) => leaveSweep(drive),
  get plan() { return sweepPlan && { on: sweepPlan.on, part: sweepPlan.part, error: sweepPlan.error || null, res: sweepPlan.res || null }; },
  get practice() { return sim && { x: sim.x, y: sim.y, mode: sim.mode, speed: sim.speed, was: !!simBackup.was }; },
  get pins() { return [...pins].map(([id, mk]) => ({ id, cls: mk.getElement().className })); },
  get nav() { return nav; }, get map() { return map; }, get day() { return day; },
};
