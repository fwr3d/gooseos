// The icons inside the apps, drawn to match the home screen app icons: solid shapes in two tones.
// Each icon is on a 24x24 grid and has up to four parts, all optional:
//   a  filled, in the ink color (fill-rule evenodd, so a shape inside another cuts a hole)
//   b  filled, in the accent (the same color, lighter; --ic-accent and --ic-accent-o change it)
//   s  a bold line in the ink color (for plain controls: x, +, check, arrows)
//   t  a bold line in the accent
// Drawn back to front: b, t, a, s. svg() in icons.js turns one into an <svg>.

/* shape helpers */
const C = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const R = (x, y, w, h, r = 0) => r
  ? `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}z`
  : `M${x} ${y}h${w}v${h}h${-w}z`;

const FILE = "M6 2h7v7h7v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z";
const FOLD = "M15 2l5 5h-5z";
const TRAY = "M3 15h3v4h12v-4h3v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z";
const BELL = "M12 2.5a6 6 0 0 0-6 6c0 4.5-1.4 6-2.7 7.3A1 1 0 0 0 4 17.5h16a1 1 0 0 0 .7-1.7C19.4 14.5 18 13 18 8.5a6 6 0 0 0-6-6z";
const CLOUD = "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z";
const PENCIL = "M13.5 5.5l5 5L8.5 20.5l-5.8 1.4a.6.6 0 0 1-.6-.6L3.5 15.5z";
const PEN_CAP = "M15 4l1.6-1.6a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L20 9z";
const CHECK_HOLE = "M7 12.3l1.6-1.6 2.4 2.4 4.9-4.9 1.6 1.6-6.5 6.5z";
const HAND_HOLE = "M11 6.5h2v5l3.4 1.7-.9 1.8L11 12.7z";
const LENS = C(10.5, 10.5, 7.5);
const SHACKLE = "M7.5 10.5V7a4.5 4.5 0 0 1 9 0";

export const SOLID = {
  /* ---------- plain controls: bold lines, one color ---------- */
  plus: { s: "M12 5v14M5 12h14" },
  minus: { s: "M5 12h14" },
  x: { s: "M6.5 6.5l11 11M17.5 6.5l-11 11" },
  check: { s: "M5 12.5l4.5 4.5L19 7" },
  chevronLeft: { s: "M15 5l-7 7 7 7" },
  chevronRight: { s: "M9 5l7 7-7 7" },
  chevronDown: { s: "M5 9l7 7 7-7" },
  ellipsis: { a: C(5, 12, 2) + C(12, 12, 2) + C(19, 12, 2) },
  undo2: { s: "M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" },
  redo2: { s: "M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" },
  slash: { s: "M19 5L5 19" },
  moveUpRight: { s: "M9 5h10v10M19 5L5 19" },
  maximize2: { s: "M14 4h6v6M20 4l-6 6M10 20H4v-6M4 20l6-6" },
  cornerDownLeft: { s: "M20 4v7a4 4 0 0 1-4 4H5M9 10l-5 5 5 5" },
  refreshCw: { s: "M20 8.5A8.5 8.5 0 0 0 4.5 8M4 15.5A8.5 8.5 0 0 0 19.5 16", t: "M20 3.5v5h-5M4 20.5v-5h5" },
  arrowLeftRight: { s: "M8 3L4 7l4 4M4 7h16", t: "M16 13l4 4-4 4M20 17H4" },
  link: { s: "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7", t: "M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" },
  paperclip: { s: "M16 6.5l-8.2 8.4a2 2 0 0 0 2.8 2.8l8.2-8.4a4 4 0 0 0-5.7-5.7L4.9 12a6 6 0 0 0 8.5 8.5l7.6-7.8" },
  wind: { s: "M2 16h12a2 2 0 1 1-1.2 3.6M2 8h9a2 2 0 1 0-1.2-3.6", t: "M2 12h15.5a2.5 2.5 0 1 0-2-4" },
  code: { s: "M8 6l-6 6 6 6M16 6l6 6-6 6", t: "M14 4l-4 16" },
  search: { a: LENS + C(10.5, 10.5, 4.8), s: "M16 16l5 5" },
  sliders: { a: R(3, 5.5, 18, 2.5, 1.25) + R(3, 16, 18, 2.5, 1.25), b: C(8, 6.75, 3.2) + C(16, 17.25, 3.2) },

  /* ---------- things: solid shapes, one detail in the accent ---------- */
  trash2: { a: "M5 8h14l-1.2 12.2A2 2 0 0 1 15.8 22H8.2a2 2 0 0 1-2-1.8z" + R(9, 11, 2, 7, 1) + R(13, 11, 2, 7, 1), b: "M3 5h6V3.5A1.5 1.5 0 0 1 10.5 2h3A1.5 1.5 0 0 1 15 3.5V5h6v2H3z" },
  brushCleaning: { a: "M10 2h4v7h3a3 3 0 0 1 3 3v2H4v-2a3 3 0 0 1 3-3h3z", b: "M4.5 15.5h15l1.5 6.5H3z" },
  pencil: { a: PENCIL, b: PEN_CAP },
  pencilLine: { a: PENCIL + R(13, 20, 8, 2.2, 1.1), b: PEN_CAP },
  highlighter: { a: "M15 2.5l6.5 6.5-7.5 7.5-6.5-6.5z" + R(2, 20, 9, 2), b: "M7 11l6 6-2.5 2.5H6L4 17.5v-4z" },
  eraser: { a: "M13.5 3.5a2 2 0 0 1 2.8 0l5.2 5.2a2 2 0 0 1 0 2.8L14 19 5 10z" + R(15, 20, 6, 2), b: "M4 11l9 9-1 1H8.2a2 2 0 0 1-1.4-.6L3.4 17a2 2 0 0 1 0-2.8z" },
  type: { a: "M4 4h16v5h-3V7h-3.5v11H16v3H8v-3h2.5V7H7v2H4z" },
  square: { a: R(3, 3, 18, 18, 3) + R(6, 6, 12, 12, 1.5) },
  circle: { a: C(12, 12, 9.5) + C(12, 12, 6.8) },
  mousePointer: { a: "M4.5 3.2l15.8 6.4a.6.6 0 0 1-.1 1.1l-6.4 1.8-1.8 6.4a.6.6 0 0 1-1.1.1z" },
  hand: { a: "M7 12.5V6.5a1.5 1.5 0 0 1 3 0V11V4.5a1.5 1.5 0 0 1 3 0V11V5.5a1.5 1.5 0 0 1 3 0V12V8.5a1.5 1.5 0 0 1 3 0V14a8 8 0 0 1-8 8h-1.3a7 7 0 0 1-5-2.1l-3.5-3.6a1.6 1.6 0 0 1 2.3-2.3L7 16z" },
  presentation: { a: "M2 2.5h20v3h-1V14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5.5H2z", b: "M10.8 16h2.4v2.2l3.6 2.9-1.5 1.8-3.3-2.7-3.3 2.7-1.5-1.8 3.6-2.9z" },
  settings: { a: "M9.67 4.14a2.34 2.34 0 0 1 4.66 0 2.34 2.34 0 0 0 3.32 1.91 2.34 2.34 0 0 1 2.33 4.03 2.34 2.34 0 0 0 0 3.84 2.34 2.34 0 0 1-2.33 4.03 2.34 2.34 0 0 0-3.32 1.91 2.34 2.34 0 0 1-4.66 0 2.34 2.34 0 0 0-3.32-1.91 2.34 2.34 0 0 1-2.33-4.03 2.34 2.34 0 0 0 0-3.84 2.34 2.34 0 0 1 2.33-4.03 2.34 2.34 0 0 0 3.32-1.91z" + C(12, 12, 3.2) },
  layers: { a: "M12 2.5l9.5 4.8L12 12 2.5 7.3z", b: "M3.6 11.2L12 15.3l8.4-4.1 1.6.8v1.5L12 18.4 2 13.5V12zM3.6 16.2L12 20.3l8.4-4.1 1.6.8v1.5L12 23.4 2 18.5V17z" },
  cloud: { a: CLOUD },
  cloudOff: { b: CLOUD, s: "M3 3l18 18" },
  logOut: { a: "M3 5a2 2 0 0 1 2-2h6v3H6v12h5v3H5a2 2 0 0 1-2-2z", t: "M15 7l5 5-5 5M20 12H9.5" },
  download: { a: TRAY, b: "M10.5 3h3v7h4L12 16l-5.5-6h4z" },
  upload: { a: TRAY, b: "M10.5 15h3V8h4L12 2 6.5 8h4z" },
  externalLink: { a: R(3, 6, 15, 15, 3) + R(5.8, 8.8, 9.4, 9.4, 1), t: "M14 3h7v7M21 3l-9 9" },
  calendar: { b: "M6 5h12a3 3 0 0 1 3 3v2H3V8a3 3 0 0 1 3-3z", a: "M3 11.5h18V18a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" + R(6.5, 2, 3, 5.5, 1.5) + R(14.5, 2, 3, 5.5, 1.5) },
  calendarClock: { b: R(2, 4.5, 15, 15, 3), a: C(17, 17, 6) + "M16 13.5h2v3l2.2 1.4-1 1.6-3.2-2z" + R(5, 2, 2.6, 5, 1.3) + R(11, 2, 2.6, 5, 1.3) },
  clock: { a: C(12, 12, 10) + HAND_HOLE, b: HAND_HOLE },
  alarmClock: { a: C(12, 13, 8.5) + "M11 8.5h2v4.2l2.8 1.6-1 1.7-3.8-2.2z" + "M2 6.2L5.6 2.6 7 4 3.4 7.6zM22 6.2L18.4 2.6 17 4l3.6 3.6z", b: "M11 8.5h2v4.2l2.8 1.6-1 1.7-3.8-2.2z" },
  circleCheck: { a: C(12, 12, 10) + CHECK_HOLE, b: CHECK_HOLE },
  circleCheckBig: { a: C(12, 12, 10) + CHECK_HOLE, b: CHECK_HOLE },
  circleHelp: { a: C(12, 12, 10) + "M9 9.6a3 3 0 1 1 4.6 2.5c-.8.5-1.1.9-1.1 1.5v.4h-2.1v-.6c0-1.3.6-2 1.7-2.7.6-.4.8-.6.8-1.1a.9.9 0 0 0-1.8 0z" + C(11.45, 17, 1.25), b: "M9 9.6a3 3 0 1 1 4.6 2.5c-.8.5-1.1.9-1.1 1.5v.4h-2.1v-.6c0-1.3.6-2 1.7-2.7.6-.4.8-.6.8-1.1a.9.9 0 0 0-1.8 0z" + C(11.45, 17, 1.25) },
  triangleAlert: { a: "M10.3 3.5a2 2 0 0 1 3.4 0l8 14A2 2 0 0 1 20 20.5H4a2 2 0 0 1-1.7-3z" + R(11, 8.5, 2, 6, 1) + C(12, 17.2, 1.2), b: R(11, 8.5, 2, 6, 1) + C(12, 17.2, 1.2) },
  graduationCap: { a: "M12 4l10 5-10 5L2 9z" + R(20.5, 9.6, 1.6, 6, .8), b: "M6 12.6l6 3 6-3V16c0 1.7-2.7 3-6 3s-6-1.3-6-3z" },
  messageSquare: { a: "M4 3h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H7.5L2 23V5a2 2 0 0 1 2-2z" + R(6, 7, 12, 2, 1) + R(6, 11, 8, 2, 1), b: R(6, 7, 12, 2, 1) + R(6, 11, 8, 2, 1) },
  inbox: { b: "M5.5 5.1A2 2 0 0 1 7.2 4h9.6a2 2 0 0 1 1.7 1.1l3 6.4H15l-2 3h-2l-2-3H2.5z", a: "M2 13h6.2l2 3h3.6l2-3H22v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" },
  listChecks: { a: R(13, 4, 8, 2.6, 1.3) + R(13, 10.7, 8, 2.6, 1.3) + R(13, 17.4, 8, 2.6, 1.3), t: "M3 6l2 2 4-4M3 17l2 2 4-4" },
  milestone: { a: R(5, 2.5, 3, 19.5, 1), b: "M8 4h11.5l-3 4.5 3 4.5H8z" },
  bell: { a: BELL, b: "M9.5 19.5h5a2.5 2.5 0 0 1-5 0z" },
  bellOff: { b: BELL + "M9.5 19.5h5a2.5 2.5 0 0 1-5 0z", s: "M3 3l18 18" },
  sun: { a: C(12, 12, 5), t: "M12 1.5v2M12 20.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M1.5 12h2M20.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" },
  moon: { a: "M12 3a6.5 6.5 0 0 0 9 9 9 9 0 1 1-9-9z" },
  ticket: { a: "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z" + R(12.2, 6.5, 1.8, 2.6, .9) + R(12.2, 10.7, 1.8, 2.6, .9) + R(12.2, 14.9, 1.8, 2.6, .9), b: R(12.2, 6.5, 1.8, 2.6, .9) + R(12.2, 10.7, 1.8, 2.6, .9) + R(12.2, 14.9, 1.8, 2.6, .9) },
  users: { a: C(9, 7.5, 4) + "M2 21v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1z", b: "M15.5 3.6a4 4 0 0 1 0 7.8 5.5 5.5 0 0 0 0-7.8zM17.6 15.2A5 5 0 0 1 22 20v1h-4.3v-1a6.5 6.5 0 0 0-2.2-4.9z" },
  mapPin: { a: "M20 10c0 5-5.5 10.2-7.4 11.8a1 1 0 0 1-1.2 0C9.5 20.2 4 15 4 10a8 8 0 0 1 16 0z" + C(12, 10, 3), b: C(12, 10, 3) },
  pin: { a: "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z", b: R(11, 17, 2, 5.5, 1) },
  notebook: { b: R(2, 5, 4.5, 2, 1) + R(2, 9, 4.5, 2, 1) + R(2, 13, 4.5, 2, 1) + R(2, 17, 4.5, 2, 1), a: R(4.5, 2, 16, 20, 2.5) + R(14.5, 4.5, 1.6, 15, .8) },
  sparkles: { a: "M11 3.5l2.1 6.4 6.4 2.1-6.4 2.1L11 20.5l-2.1-6.4L2.5 12l6.4-2.1z", b: "M19 1.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9zM4.5 16.5l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" },
  copy: { b: "M4 2h10a2 2 0 0 1 2 2v2H8.5A2.5 2.5 0 0 0 6 8.5V16H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z", a: R(8, 8, 14, 14, 2.5) },
  scanText: { s: "M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3", b: R(7, 7.5, 9, 2.2, 1.1) + R(7, 11, 10, 2.2, 1.1) + R(7, 14.5, 6, 2.2, 1.1) },
  wallet: { a: "M4 6h16a2 2 0 0 1 2 2v2.5h-5a3 3 0 0 0 0 6h5V19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", b: "M17 12h5v3h-5a1.5 1.5 0 0 1 0-3zM5 3h11l1 2H5z" },
  play: { a: "M6 4.5a1.8 1.8 0 0 1 2.7-1.6l11.6 7.6a1.8 1.8 0 0 1 0 3L8.7 21.1A1.8 1.8 0 0 1 6 19.5z" },
  table: { b: "M6 3h12a3 3 0 0 1 3 3v3H3V6a3 3 0 0 1 3-3z", a: "M3 10.5h18V18a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z" + R(11.2, 10.5, 1.6, 10.5) + R(3, 15, 18, 1.5) },
  calculator: { a: R(4, 2, 16, 20, 3) + R(7, 5, 10, 4, 1) + C(8.5, 13, 1.2) + C(12, 13, 1.2) + C(8.5, 17, 1.2) + C(12, 17, 1.2), b: R(14.5, 11.8, 2.4, 6.4, 1.2) },
  washingMachine: { a: R(3, 2, 18, 20, 3) + C(12, 13, 5.5) + C(7, 5.5, 1) + C(17, 5.5, 1), b: C(12, 13, 4) },
  fileUp: { a: FILE + "M11 19v-4H8.5l3.5-4 3.5 4H13v4z", b: FOLD + "M11 19v-4H8.5l3.5-4 3.5 4H13v4z" },
  file: { a: FILE, b: FOLD },
  fileText: { a: FILE + R(7, 12, 9, 2, 1) + R(7, 16, 6, 2, 1), b: FOLD + R(7, 12, 9, 2, 1) + R(7, 16, 6, 2, 1) },
  filePen: { a: FILE, b: FOLD + "M19.6 10.6l2.3 2.3-7.4 7.4-3 .7.7-3z" },
  image: { a: R(3, 3, 18, 18, 3) + R(5.5, 5.5, 13, 13, 1.5) + C(9.5, 9.5, 2), b: "M5.5 17l4-4 3 3 3.5-4 2.5 3v3.5H5.5z" },
  imageDown: { a: R(3, 3, 18, 18, 3) + R(5.5, 5.5, 13, 13, 1.5), b: "M10.6 7.5h2.8v4.5h2.8L12 16.6 7.8 12h2.8z" },
  lock: { t: SHACKLE, a: R(4, 10, 16, 12, 3) + C(12, 15.5, 1.8) },
  lockOpen: { t: "M7.5 10.5V7a4.5 4.5 0 0 1 8.7-1.6", a: R(4, 10, 16, 12, 3) + C(12, 15.5, 1.8) },
  blocks: { a: R(3, 13, 8, 8, 2) + R(13, 13, 8, 8, 2) + R(3, 3, 8, 8, 2), b: R(13, 3, 8, 8, 2) },
  zoomIn: { a: LENS + "M9.5 6.5h2v3h3v2h-3v3h-2v-3h-3v-2h3z", s: "M16 16l5 5" },
  zoomOut: { a: LENS + R(6.5, 9.5, 8, 2), s: "M16 16l5 5" },
};

/** The <svg> markup for a solid icon, or "" when there's no solid drawing for that name. */
export function solidSvg(name, cls = "") {
  const g = SOLID[name]; if (!g) return "";
  const fill = (d, acc) => `<path d="${d}" fill-rule="evenodd" style="fill:${acc ? "var(--ic-accent,currentColor);opacity:var(--ic-accent-o,.42)" : "currentColor"};stroke:none"/>`;
  const line = (d, acc) => `<path d="${d}" style="fill:none;stroke:${acc ? "var(--ic-accent,currentColor);opacity:var(--ic-accent-o,.42)" : "currentColor"};stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round"/>`;
  return `<svg class="ic ic-solid ${cls}" viewBox="0 0 24 24" aria-hidden="true">${g.b ? fill(g.b, 1) : ""}${g.t ? line(g.t, 1) : ""}${g.a ? fill(g.a) : ""}${g.s ? line(g.s) : ""}</svg>`;
}
