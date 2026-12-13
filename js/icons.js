// Instruction arrows, drawn at the real angle of the turn (a sharp right looks sharp).
const DEG = Math.PI / 180;
const f = (n) => n.toFixed(1);

function head(x, y, dx, dy, s = 11) {          // filled arrowhead with its tip just past (x, y)
  const px = -dy, py = dx;
  return `<path d="M${f(x + dx * s)} ${f(y + dy * s)} L${f(x + px * s)} ${f(y + py * s)} L${f(x - px * s)} ${f(y - py * s)} Z" fill="currentColor"/>`;
}

function turn(a, opacity = 1) {
  const r = 12, L = 30, dx = Math.sin(a * DEG), dy = -Math.cos(a * DEG);
  const p2 = [50 + r * dx, 50 + r * dy], e = [50 + L * dx, 50 + L * dy];
  return `<g opacity="${opacity}"><path d="M50 94 L50 ${50 + r} Q50 50 ${f(p2[0])} ${f(p2[1])} L${f(e[0])} ${f(e[1])}" fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>${head(e[0], e[1], dx, dy)}</g>`;
}

export function arrowSvg(kind, a = 0, exit = 1) {
  let body;
  switch (kind) {
    case 'uturn':
      body = `<path d="M64 94 L64 46 A19 19 0 0 0 26 46 L26 58" fill="none" stroke="currentColor" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>${head(26, 60, 0, 1)}`;
      break;
    case 'keep-left':
      body = turn(32, 0.32) + turn(Math.min(-18, a < 0 ? a : -25));
      break;
    case 'keep-right':
      body = turn(-32, 0.32) + turn(Math.max(18, a > 0 ? a : 25));
      break;
    case 'straight':
      body = turn(0);
      break;
    case 'roundabout': {
      const dx = Math.sin(a * DEG), dy = -Math.cos(a * DEG), cx = 50, cy = 46, R = 15;
      const s = [cx + R * dx, cy + R * dy], e = [cx + 36 * dx, cy + 36 * dy];
      body = `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="currentColor" stroke-width="8" opacity=".55"/>`
        + `<path d="M50 94 L50 ${cy + R}" stroke="currentColor" stroke-width="11" stroke-linecap="round"/>`
        + `<path d="M${f(s[0])} ${f(s[1])} L${f(e[0])} ${f(e[1])}" stroke="currentColor" stroke-width="11" stroke-linecap="round"/>${head(e[0], e[1], dx, dy)}`
        + `<text x="${cx}" y="${cy + 5}" font-size="15" font-weight="700" text-anchor="middle" fill="currentColor" font-family="-apple-system,Segoe UI,sans-serif">${exit}</text>`;
      break;
    }
    case 'arrive':
      body = `<path d="M30 94 L30 14" stroke="currentColor" stroke-width="9" stroke-linecap="round"/>`
        + `<path d="M34 16 H76 L68 30 L76 44 H34 Z" fill="currentColor"/>`;
      break;
    case 'rejoin':
      body = `<path d="M18 30 H82" stroke="currentColor" stroke-width="9" stroke-linecap="round" opacity=".55"/>`
        + `<path d="M50 94 L50 46" stroke="currentColor" stroke-width="11" stroke-linecap="round"/>${head(50, 42, 0, -1)}`;
      break;
    case 'pause':
      body = '<rect x="27" y="22" width="16" height="56" rx="5" fill="currentColor"/><rect x="57" y="22" width="16" height="56" rx="5" fill="currentColor"/>';
      break;
    case 'direction': {             // no street path available: point towards the target
      const dx = Math.sin(a * DEG), dy = -Math.cos(a * DEG);
      body = `<path d="M${f(50 - 30 * dx)} ${f(50 - 30 * dy)} L${f(50 + 22 * dx)} ${f(50 + 22 * dy)}" stroke="currentColor" stroke-width="11" stroke-linecap="round"/>${head(50 + 22 * dx, 50 + 22 * dy, dx, dy, 13)}`;
      break;
    }
    default:
      body = turn(a);
  }
  return `<svg viewBox="0 0 100 100" aria-hidden="true">${body}</svg>`;
}

// Night design buttons and marks (24 x 24, drawn in the text colour)
const ui = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
export const UI = {
  menu: ui('<path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  soundOn: ui('<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 010 7M19 5.9a8.6 8.6 0 010 12.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  soundOff: ui('<path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  recentre: ui('<circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.4" fill="currentColor"/><path d="M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),
  pause: ui('<rect x="6" y="5" width="4" height="14" rx="1.3" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1.3" fill="currentColor"/>'),
  play: ui('<path d="M7 5.2v13.6L18.5 12z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>'),
  gps: ui('<path d="M12 2.8l7.5 17.7-7.5-3.9-7.5 3.9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>'),
  skip: ui('<path d="M5 5.5v13l9.5-6.5z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><rect x="16.2" y="5.5" width="3" height="13" rx="1.2" fill="currentColor"/>'),
  // driver notes (1.14)
  note: ui('<path d="M12 2.6c-4.1 0-7.4 3.2-7.4 7.3 0 5 5.9 11 6.8 11.9a.85.85 0 0 0 1.2 0c.9-.9 6.8-6.9 6.8-11.9 0-4.1-3.3-7.3-7.4-7.3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 6.7v6.4M8.8 9.9h6.4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'),
  close: ui('<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'),
  back: ui('<path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
  lock: ui('<rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 10.5V8a3.5 3.5 0 017 0v2.5" fill="none" stroke="currentColor" stroke-width="2"/>'),
  mic: ui('<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'),
  stop: ui('<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/>'),
  playSm: ui('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
  route: ui('<circle cx="6" cy="18.6" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="5.4" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.8 18.6h7.6a3.3 3.3 0 000-6.6H7.6a3.3 3.3 0 010-6.6h7.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'),      // the routes (1.24)
  // the map and its layers (1.17)
  map: ui('<path d="M3.5 6.3L9 4.1l6 2.2 5.5-2.2v13.6L15 19.9l-6-2.2-5.5 2.2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 4.1v13.6M15 6.3v13.6" stroke="currentColor" stroke-width="2"/>'),
  layers: ui('<path d="M12 3.6l8.6 4.6L12 12.8 3.4 8.2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M4.6 12.2L12 16.2l7.4-4M4.6 16.1L12 20.1l7.4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'),
  chev: ui('<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
  lot: ui('<rect x="3.5" y="3.5" width="17" height="17" rx="4.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M9.7 16.8V7.4h3.1a2.9 2.9 0 010 5.8H9.7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'),
  // the gap sweep (1.19): the missing dashes, driven
  sweep: ui('<path d="M3.4 17.6h2.2M8.6 17.6h2.6M14 16.6c1.5-.9 2.2-2.3 2.2-4.2V5.4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M11.8 9.2l4.4-4.6 4.4 4.6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
  cov: ui('<path d="M3.8 18.6c3.2 0 3.6-4.4 6.6-4.4s3.2 2.6 5.4 2.6c2.6 0 2.2-9.6 4.6-11.2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'),
  // a day's whole route (1.27): from a ring where it starts, winding, to a dot where it ends
  route: ui('<circle cx="6.2" cy="17.8" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.6 17.8h6.6a2.9 2.9 0 000-5.8H8.8a2.9 2.9 0 010-5.8h6.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="17.8" cy="6.2" r="2.6" fill="currentColor"/>'),
};

// The sign of each type of driver note (24 x 24, in the current colour); 'none' is a note without a type
const GLYPH = {
  closed: '<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M7.4 12h9.2" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
  works: '<path d="M10.1 3.5h3.8l4.6 14.5H5.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8.7 9.2h6.6M7.3 13.8h9.4" stroke="currentColor" stroke-width="2"/><path d="M3.5 20h17" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  hidden: '<path d="M2.6 12s3.4-6.2 9.4-6.2 9.4 6.2 9.4 6.2-3.4 6.2-9.4 6.2S2.6 12 2.6 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.7" fill="currentColor"/><path d="M4.5 19.5l15-15" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  newlot: '<path d="M4.5 20.5V4h5.3a4.4 4.4 0 010 8.8H4.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M18 12.5v8M14 16.5h8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  // a good place for a parking lot (1.26): P with a tick
  spot: '<path d="M4.5 20.5V4h5.3a4.4 4.4 0 010 8.8H4.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M13.6 16.6l2.9 2.9 5.2-6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  nolot: '<path d="M4.5 20.5V4h5.3a4.4 4.4 0 010 8.8H4.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M15 14l6 6M21 14l-6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  other: '<circle cx="5.5" cy="12" r="2.2" fill="currentColor"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><circle cx="18.5" cy="12" r="2.2" fill="currentColor"/>',
  none: '<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.8 11a6.2 6.2 0 0012.4 0M12 17.4V21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
};
export const glyphSvg = (kind) => ui(GLYPH[kind] || GLYPH.none);

// A note's pin on the map: pink, with the sign of its type; a good place for a parking lot green (1.26)
const PIN_PATH = 'M17 1.8C9.2 1.8 2.9 7.9 2.9 15.5c0 9.3 10.9 20.9 13 23a1.6 1.6 0 0 0 2.2 0c2.1-2.1 13-13.7 13-23C31.1 7.9 24.8 1.8 17 1.8z';
// This phone's notes in the full colour; other phones' notes (1.15) lighter
const PIN_COLOUR = { pink: ['#f472b6', '#fbcfe8', '#1f0a17'], green: ['#4ade80', '#bbf7d0', '#052e16'] };
export const pinSvg = (kind, other = false) => {
  const [own, light, ink] = PIN_COLOUR[kind === 'spot' ? 'green' : 'pink'];
  return `<svg viewBox="0 0 34 42" aria-hidden="true"><path d="${PIN_PATH}" fill="${other ? light : own}" stroke="#0d0f17" stroke-width="2"/><g transform="translate(8.6 7.1) scale(.7)" color="${ink}">${GLYPH[kind] || GLYPH.none}</g></svg>`;
};

// The car on the map: a ring with an arrow (the ring's colour comes from the stylesheet)
export const CAR_SVG = '<svg viewBox="0 0 48 48" aria-hidden="true"><circle class="ring" cx="24" cy="24" r="20.25" fill="#1d1b31" stroke-width="3.5"/><path d="M24 12.5L32.5 32 24 27.5 15.5 32z" fill="#f2f3f7" stroke="#f2f3f7" stroke-width="1.5" stroke-linejoin="round"/></svg>';
