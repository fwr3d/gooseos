// Line icons, the fallback for names without a solid drawing (and the base of some solid ones).
// From Lucide (https://lucide.dev), v1.66.0, ISC license:
// Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).
// All other copyright (c) for Lucide are held by Lucide Contributors.
// Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted.
// Each value is the inside of a 24x24 SVG; wrap it with svg() below.
export const ICONS = {
  mousePointer: `<path d="M4.04 4.69a.5.5 0 0 1 .65-.65l16 6.5a.5.5 0 0 1-.06.95l-6.13 1.58a2 2 0 0 0-1.43 1.43l-1.58 6.13a.5.5 0 0 1-.95.06z" />`,
  presentation: `<path d="M2 3h20" /><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3" /><path d="m7 21 5-5 5 5" />`,
  settings: `<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /><circle cx="12" cy="12" r="3" />`,
  chevronLeft: `<path d="m15 18-6-6 6-6" />`,
  undo2: `<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" />`,
  redo2: `<path d="m15 14 5-5-5-5" /><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13" />`,
  ellipsis: `<circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" />`,
  plus: `<path d="M5 12h14" /><path d="M12 5v14" />`,
  x: `<path d="M18 6 6 18" /><path d="m6 6 12 12" />`,
  check: `<path d="M20 6 9 17l-5-5" />`,
  hand: `<path d="M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2" /><path d="M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2" /><path d="M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8" /><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15" />`,
  pencil: `<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /><path d="m15 5 4 4" />`,
  highlighter: `<path d="m9 11-6 6v3h9l3-3" /><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />`,
  eraser: `<path d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21" /><path d="m5.082 11.09 8.828 8.828" />`,
  slash: `<path d="M22 2 2 22" />`,
  moveUpRight: `<path d="M13 5H19V11" /><path d="M19 5L5 19" />`,
  square: `<rect width="18" height="18" x="3" y="3" rx="2" />`,
  circle: `<circle cx="12" cy="12" r="10" />`,
  type: `<path d="M12 4v16" /><path d="M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" /><path d="M9 20h6" />`,
  minus: `<path d="M5 12h14" />`,
  maximize2: `<path d="M15 3h6v6" /><path d="m21 3-7 7" /><path d="m3 21 7-7" /><path d="M9 21H3v-6" />`,
  chevronDown: `<path d="m6 9 6 6 6-6" />`,
  imageDown: `<path d="M10.3 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10l-3.1-3.1a2 2 0 0 0-2.814.014L6 21" /><path d="m14 19 3 3v-5.5" /><path d="m17 22 3-3" /><circle cx="9" cy="9" r="2" />`,
  trash2: `<path d="M10 11v6" /><path d="M14 11v6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />`,
  brushCleaning: `<path d="m16 22-1-4" /><path d="M19 14a1 1 0 0 0 1-1v-1a2 2 0 0 0-2-2h-3a1 1 0 0 1-1-1V4a2 2 0 0 0-4 0v5a1 1 0 0 1-1 1H6a2 2 0 0 0-2 2v1a1 1 0 0 0 1 1" /><path d="M19 14H5l-1.973 6.767A1 1 0 0 0 4 22h16a1 1 0 0 0 .973-1.233z" /><path d="m8 22 1-4" />`,
  pencilLine: `<path d="M13 21h8" /><path d="m15 5 4 4" /><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />`,
  layers: `<path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" /><path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" /><path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />`,
  cloud: `<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />`,
  cloudOff: `<path d="M10.94 5.274A7 7 0 0 1 15.71 10h1.79a4.5 4.5 0 0 1 4.222 6.057" /><path d="M18.796 18.81A4.5 4.5 0 0 1 17.5 19H9A7 7 0 0 1 5.79 5.78" /><path d="m2 2 20 20" />`,
  refreshCw: `<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" /><path d="M8 16H3v5" />`,
  logOut: `<path d="m16 17 5-5-5-5" /><path d="M21 12H9" /><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />`,
  download: `<path d="M12 15V3" /><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5" />`,
  calendarClock: `<path d="M16 14v2.2l1.6 1" /><path d="M16 2v3" /><path d="M21 7.338V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h2.338" /><path d="M3 9h5.859" /><path d="M8 2v3" /><circle cx="16" cy="16" r="6" />`,
  circleCheckBig: `<path d="M21.801 10A10 10 0 1 1 17 3.335" /><path d="m9 11 3 3L22 4" />`,
  circle: `<circle cx="12" cy="12" r="10" />`,
  link: `<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />`,
  cornerDownLeft: `<path d="M20 4v7a4 4 0 0 1-4 4H4" /><path d="m9 10-5 5 5 5" />`,
  graduationCap: `<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z" /><path d="M22 10v6" /><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5" />`,
  messageSquare: `<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" />`,
  clock: `<circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />`,
  triangleAlert: `<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4" /><path d="M12 17h.01" />`,
  inbox: `<polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />`,
  listChecks: `<path d="M13 5h8" /><path d="M13 12h8" /><path d="M13 19h8" /><path d="m3 17 2 2 4-4" /><path d="m3 7 2 2 4-4" />`,
  list: `<path d="M3 5h.01" /><path d="M3 12h.01" /><path d="M3 19h.01" /><path d="M8 5h13" /><path d="M8 12h13" /><path d="M8 19h13" />`,
  maximize2: `<path d="M15 3h6v6" /><path d="m21 3-7 7" /><path d="m3 21 7-7" /><path d="M9 21H3v-6" />`,
  minimize2: `<path d="m14 10 7-7" /><path d="M20 10h-6V4" /><path d="m3 21 7-7" /><path d="M4 14h6v6" />`,
  panelRight: `<rect width="18" height="18" x="3" y="3" rx="2" /><path d="M15 3v18" />`,
  popOut: `<path d="M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4" /><rect width="10" height="7" x="12" y="13" rx="2" />`,
  externalLink: `<path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />`,
  milestone: `<path d="M12 13v8" /><path d="M12 3v3" /><path d="M18.172 6a2 2 0 0 1 1.414.586l2.06 2.06a1.207 1.207 0 0 1 0 1.708l-2.06 2.06a2 2 0 0 1-1.414.586H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z" />`,
  chevronRight: `<path d="m9 18 6-6-6-6" />`,
  calendar: `<path d="M8 2v4" /><path d="M16 2v4" /><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M3 10h18" />`,
  bell: `<path d="M10.268 21a2 2 0 0 0 3.464 0" /><path d="M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" />`,
  bellOff: `<path d="M10.268 21a2 2 0 0 0 3.464 0" /><path d="M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742" /><path d="m2 2 20 20" /><path d="M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05" />`,
  sun: `<circle cx="12" cy="12" r="4" /><path d="M12 2v2" /><path d="M12 20v2" /><path d="m4.93 4.93 1.41 1.41" /><path d="m17.66 17.66 1.41 1.41" /><path d="M2 12h2" /><path d="M20 12h2" /><path d="m6.34 17.66-1.41 1.41" /><path d="m19.07 4.93-1.41 1.41" />`,
  moon: `<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />`,
  ticket: `<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z" /><path d="M13 5v2" /><path d="M13 17v2" /><path d="M13 11v2" />`,
  alarmClock: `<circle cx="12" cy="13" r="8" /><path d="M12 9v4l2 2" /><path d="M5 3 2 6" /><path d="m22 6-3-3" /><path d="M6.38 18.7 4 21" /><path d="M17.64 18.67 20 21" />`,
  users: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />`,
  mapPin: `<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" /><circle cx="12" cy="10" r="3" />`,
  circleCheck: `<circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" />`,
  notebook: `<path d="M2 6h4" /><path d="M2 10h4" /><path d="M2 14h4" /><path d="M2 18h4" /><rect width="16" height="20" x="4" y="2" rx="2" /><path d="M16 2v20" />`,
  circleHelp: `<circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><path d="M12 17h.01" />`,
  sparkles: `<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" /><path d="M20 3v4" /><path d="M22 5h-4" /><path d="M4 17v2" /><path d="M5 18H3" />`,
  copy: `<rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />`,
  scanText: `<path d="M3 7V5a2 2 0 0 1 2-2h2" /><path d="M17 3h2a2 2 0 0 1 2 2v2" /><path d="M21 17v2a2 2 0 0 1-2 2h-2" /><path d="M7 21H5a2 2 0 0 1-2-2v-2" /><path d="M7 8h8" /><path d="M7 12h10" /><path d="M7 16h6" />`,
  wallet: `<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1" /><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4" />`,
  code: `<path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" />`,
  play: `<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z" />`,
  table: `<path d="M12 3v18" /><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M3 9h18" /><path d="M3 15h18" />`,
  calculator: `<rect width="16" height="20" x="4" y="2" rx="2" /><line x1="8" x2="16" y1="6" y2="6" /><line x1="16" x2="16" y1="14" y2="18" /><path d="M16 10h.01" /><path d="M12 10h.01" /><path d="M8 10h.01" /><path d="M12 14h.01" /><path d="M8 14h.01" /><path d="M12 18h.01" /><path d="M8 18h.01" />`,
  washingMachine: `<path d="M3 6h3" /><path d="M17 6h.01" /><rect width="18" height="20" x="3" y="2" rx="2" /><circle cx="12" cy="13" r="5" /><path d="M12 18a2.5 2.5 0 0 0 0-5 2.5 2.5 0 0 1 0-5" />`,
  wind: `<path d="M12.8 19.6A2 2 0 1 0 14 16H2" /><path d="M17.5 8a2.5 2.5 0 1 1 2 4H2" /><path d="M9.8 4.4A2 2 0 1 1 11 8H2" />`,
  fileUp: `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /><path d="M12 12v6" /><path d="m15 15-3-3-3 3" />`,
  arrowLeftRight: `<path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" />`,
  paperclip: `<path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />`,
  file: `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" />`,
  fileText: `<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /><path d="M10 9H8" /><path d="M16 13H8" /><path d="M16 17H8" />`,
  filePen: `<path d="M12.659 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v9.34" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /><path d="M10.378 12.622a1 1 0 0 1 3 3.003L8.36 20.637a2 2 0 0 1-.854.506l-2.867.837a.5.5 0 0 1-.62-.62l.836-2.869a2 2 0 0 1 .506-.853z" />`,
  image: `<rect width="18" height="18" x="3" y="3" rx="2" ry="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />`,
  pin: `<path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />`,
  upload: `<path d="M12 3v12" /><path d="m17 8-5-5-5 5" /><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />`,
  zoomIn: `<circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="11" x2="11" y1="8" y2="14" /><line x1="8" x2="14" y1="11" y2="11" />`,
  zoomOut: `<circle cx="11" cy="11" r="8" /><line x1="21" x2="16.65" y1="21" y2="16.65" /><line x1="8" x2="14" y1="11" y2="11" />`,
};

/** Inline style for a small icon circle (.tile-ic): a Halo circle with a dark icon; --tc is the tint's data color. */
export const tile = tint => `--tc:var(--tint-${tint || "gray"}-solid)`;
// Icons inside the apps are solid two-tone drawings that match the app icons (js/solid-icons.js).
// A name without a solid drawing falls back to its line drawing, drawn bold.
const LINE_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"';
/** Full <svg> for an icon name. */
export const svg = (name, cls = "") => solidSvg(name, cls)
  || (GLYPHS[name] ? `<svg class="ic ic-solid ${cls}" viewBox="0 0 48 48" aria-hidden="true"><path d="${GLYPHS[name].b}" fill-rule="evenodd" style="fill:var(--ic-accent,currentColor);opacity:var(--ic-accent-o,.42)"/><path d="${GLYPHS[name].a}" fill-rule="evenodd" style="fill:currentColor"/></svg>` : "")
  || `<svg class="ic ic-line ${cls}" ${LINE_ATTRS} aria-hidden="true">${LINE[name] || ICONS[name] || ""}</svg>`;

/* ---------- home screen app icons ----------
   One glyph per app: two filled shapes (a, b) on a 48x48 grid, fill-rule evenodd.
   Halo: off-white circle, dark glyph, shape b in the app's data color, and a progress ring.
   Cutout: solid circle in the data color with the glyph punched out, for an app that needs you. */
export const GLYPHS = {
  today: { a: "M11 31a13 13 0 0 1 26 0zM22.5 8h3v6h-3zM9.3 15.4l2.1-2.1 4.2 4.2-2.1 2.1zM36.6 13.3l2.1 2.1-4.2 4.2-2.1-2.1z", b: "M6 34h36v4H6z" },
  deadlines: { a: "M24 9a15 15 0 1 0 0 30a15 15 0 1 0 0-30zM24 13a11 11 0 1 1 0 22a11 11 0 1 1 0-22z", b: "M24 24V15A9 9 0 0 1 31.8 28.5Z" },
  milestones: { a: "M13 7h3.5v34H13z", b: "M16.5 9H37l-5 7 5 7H16.5z" },
  schedule: { a: "M10 10h28a3 3 0 0 1 3 3v24a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V13a3 3 0 0 1 3-3zM11 19v17h26V19z", b: "M14 22h10v5H14zM24 29h10v5H24z" },
  syllabus: { a: "M5 12c6-2 12-1 17.5 2v25C17 36 11 35 5 37zM25.5 14c5.5-3 11.5-4 17.5-2v25c-6-2-12-1-17.5 2z", b: "M33 9h5v13l-2.5-2-2.5 2z" },
  reminders: { a: "M24 7c-7 0-11 5-11 12v8l-4 6h30l-4-6v-8c0-7-4-12-11-12z", b: "M19.5 35.5a4.5 4.5 0 0 0 9 0z" },
  wallet: { a: "M10 13h28a3 3 0 0 1 3 3v19a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3V16a3 3 0 0 1 3-3z", b: "M29 21h12v9H29a4.5 4.5 0 0 1 0-9zM12 8h19l2 5H12z" },
  reset: { a: "M33.64 13.51A15 15 0 1 1 14.36 13.51L17.25 16.96A10.5 10.5 0 1 0 30.75 16.96Z", b: "M11.6 10.2L21.2 10.7L20 20.2Z" },
  grades: { a: "M10 26h7v13h-7zM20.5 18h7v21h-7z", b: "M31 9h7v30h-7z" },
  transfer: { a: "M8 13h22V8l10 8-10 8v-5H8z", b: "M40 29H18v-5L8 32l10 8v-5h22z" },
  pdf: { a: "M12 6h17l9 9v27H12z", b: "M29 6v9h9zM17 23h16v3H17zM17 30h11v3H17z" },
  code: { a: "M18 13l3 3-8 8 8 8-3 3L7 24zM30 13l-3 3 8 8-8 8 3 3 11-11z", b: "M26.5 9h4l-9 30h-4z" },
  whiteboard: { a: "M6 9h36v26H6zM9.5 12.5v19h29v-19zM14.5 35h3.5l-3 7h-3.5zM30 35h3.5l3 7H33z", b: "M13 27l7-7 5 5 9-9 2.2 2.2L25 29.4l-5-5-4.8 4.8z" },
  prompts: { a: "M22 9Q24.6 23.4 39 26Q24.6 28.6 22 43Q19.4 28.6 5 26Q19.4 23.4 22 9Z", b: "M37 4Q38 9 43 10Q38 11 37 16Q36 11 31 10Q36 9 37 4Z" },
  registration: { a: "M24 8L45 17L24 26L3 17ZM12 23l12 5.2 12-5.2v8c0 4-5.4 7-12 7s-12-3-12-7z", b: "M40 18.7h2.6v12.3h-2.6zM39 31h4.6l1 6h-6.6z" },
  settings: { a: "M8 14h32v3.5H8zM8 30.5h32V34H8z", b: "M18 9.75a6 6 0 1 0 0 12a6 6 0 1 0 0-12zM30 26.25a6 6 0 1 0 0 12a6 6 0 1 0 0-12z" },
};
/** Each app's data color: due orange, class blue, money green, plans purple, tools ink. */
export const KIND = { today: "blue", deadlines: "orange", milestones: "purple", schedule: "blue", syllabus: "blue", reminders: "purple", wallet: "green", reset: "purple", grades: "ink", transfer: "ink", pdf: "ink", code: "ink", whiteboard: "ink", prompts: "purple", registration: "blue", settings: "ink" };
const RING = 2 * Math.PI * 51;
/** The round home icon. ring: 0..1 progress (or null for none), urgent: switch to the Cutout look. */
export function appIcon(id, { ring = null, urgent = false, size = "" } = {}) {
  const g = GLYPHS[id] || GLYPHS.settings, k = KIND[id] || "ink";
  const hasRing = !urgent && typeof ring === "number" && isFinite(ring);
  const p = hasRing ? Math.max(0, Math.min(1, ring)) : 0;
  return `<span class="hi${size ? " " + size : ""}${hasRing ? " has-ring" : ""}" data-k="${k}" data-s="${urgent ? "cutout" : "halo"}">`
    + `<svg class="hg" viewBox="0 0 48 48" aria-hidden="true"><path class="ga" d="${g.a}" fill-rule="evenodd"/><path class="gb" d="${g.b}" fill-rule="evenodd"/></svg>`
    + (hasRing ? `<svg class="hr" viewBox="0 0 108 108" aria-hidden="true"><circle cx="54" cy="54" r="51"/>${p > 0 ? `<circle class="hp" cx="54" cy="54" r="51" stroke-dasharray="${(p * RING).toFixed(1)} 400" transform="rotate(-90 54 54)"/>` : ""}</svg>` : "")
    + `</span>`;
}
/** A small Halo app icon for rows and links inside the apps (put it in a .tile-ic). */
export const appTile = (id, opts = {}) => appIcon(id, { ...opts, size: "sm" });

import { LINE } from "./line-icons.js";
import { solidSvg } from "./solid-icons.js";
