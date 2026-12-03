/**
 * Inline SVG icons, drawn on a 24 by 24 grid with a 1.5 stroke so every icon
 * shares the same weight. No icon font, no image, no third party requests.
 */
const SVG_NS = "http://www.w3.org/2000/svg";

const ICONS = {
  menu: ["M4 7h16", "M4 12h16", "M4 17h16"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  sun: [
    "M12 3.5v2",
    "M12 18.5v2",
    "M4.9 4.9l1.4 1.4",
    "M17.7 17.7l1.4 1.4",
    "M3.5 12h2",
    "M18.5 12h2",
    "M4.9 19.1l1.4-1.4",
    "M17.7 6.3l1.4-1.4",
    "M12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z",
  ],
  moon: ["M19.8 14.6A8 8 0 0 1 9.4 4.2a8 8 0 1 0 10.4 10.4z"],
  monitor: ["M3.5 5.5h17v10h-17z", "M9 19h6", "M12 15.5V19"],
  plus: ["M12 5.5v13", "M5.5 12h13"],
  search: ["M10.8 4.2a6.6 6.6 0 1 0 0 13.2 6.6 6.6 0 0 0 0-13.2z", "M15.6 15.6L20 20"],
  trash: ["M4 7h16", "M9.5 7V4.5h5V7", "M6.5 7l.9 12.5h9.2L17.5 7", "M10.5 11v5.5", "M13.5 11v5.5"],
  copy: ["M8.5 8.5h10.5v10.5H8.5z", "M5 15.5V5h10.5"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  arrowUp: ["M12 19V5.5", "M6.5 11L12 5.5 17.5 11"],
  arrowDown: ["M12 5v13.5", "M6.5 13L12 18.5 17.5 13"],
  send: ["M4.5 12L20 4.5 15.5 20l-3.5-6.5L4.5 12z"],
  stop: ["M7.5 7.5h9v9h-9z"],
  chat: ["M4.5 5.5h15v10.5H9.5L4.5 19.5V5.5z"],
  settings: [
    "M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
    "M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 4.6 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 11 4.6a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 19.4 11a2 2 0 1 1 0 4z",
  ],
  spark: ["M12 4l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6z"],
  info: ["M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z", "M12 11v5", "M12 8h.01"],
  warn: ["M12 4l8.5 16H3.5L12 4z", "M12 10v4", "M12 17h.01"],
  key: ["M15 4.5a4.5 4.5 0 1 0-4.1 6.2L4.5 17v2.5h2.5v-1.5h1.6v-1.6h1.6l1-1a4.5 4.5 0 0 0 2.8-.4", "M16.4 8.6h.01"],
  download: ["M12 4.5v10", "M7.5 10.5L12 15l4.5-4.5", "M5 19.5h14"],
  upload: ["M12 19.5v-10", "M7.5 13.5L12 9l4.5 4.5", "M5 4.5h14"],
  external: ["M14 4.5h5.5V10", "M19.5 4.5L10 14", "M17.5 14v5.5h-13v-13H10"],
  refresh: ["M20 12a8 8 0 1 1-2.3-5.7", "M20 4v5h-5"],
  eye: [
    "M2.6 12S6.2 5.8 12 5.8 21.4 12 21.4 12 17.8 18.2 12 18.2 2.6 12 2.6 12z",
    "M12 9.4a2.6 2.6 0 1 0 0 5.2 2.6 2.6 0 0 0 0-5.2z",
  ],
  eyeOff: [
    "M3.2 3.2l17.6 17.6",
    "M10.2 6.1A9.6 9.6 0 0 1 12 5.8c5.8 0 9.4 6.2 9.4 6.2a17 17 0 0 1-3.4 4",
    "M6.6 7.9A16.6 16.6 0 0 0 2.6 12S6.2 18.2 12 18.2a9.5 9.5 0 0 0 3.7-.8",
    "M9.9 9.9a2.6 2.6 0 0 0 4.2 4.2",
  ],
  shield: [
    "M12 3.2l7.5 2.9v5.6c0 4.3-3.2 7.2-7.5 8.6-4.3-1.4-7.5-4.3-7.5-8.6V6.1L12 3.2z",
    "M9 11.8l2 2 4-4",
  ],
  more: ["M5.5 12h.01", "M12 12h.01", "M18.5 12h.01"],
  edit: ["M4.5 19.5h4l10-10-4-4-10 10v4z", "M14.5 5.5l4 4"],
  pin: ["M9.5 4.5h5", "M10.5 4.5v4.8L7.8 12v1.8h8.4V12l-2.7-2.7V4.5", "M12 13.8v5.7"],
  archive: ["M4 5.5h16v3.5H4z", "M6 9v9.5h12V9", "M10 12.5h4"],
  unarchive: ["M4 5.5h16v3.5H4z", "M6 9v9.5h12V9", "M12 15.5v-4", "M9.8 13.3L12 11.1l2.2 2.2"],
  chevronDown: ["M6.5 9.5l5.5 5.5 5.5-5.5"],
  sliders: ["M4 8h9", "M17 8h3", "M4 16h4", "M12 16h8", "M15 5.5v5", "M10 13.5v5"],
  image: [
    "M4.5 5.5h15v13h-15z",
    "M4.5 15l4.2-4.2 3.6 3.6 2.4-2.4 4.8 4.8",
    "M15.2 9.4h.01",
  ],
  grid: ["M4.5 4.5h6v6h-6z", "M13.5 4.5h6v6h-6z", "M4.5 13.5h6v6h-6z", "M13.5 13.5h6v6h-6z"],
  expand: ["M9 4.5H4.5V9", "M15 4.5h4.5V9", "M9 19.5H4.5V15", "M15 19.5h4.5V15"],
  clipboard: ["M9 5.5h6v3H9z", "M7 6.5H5v13h14v-13h-2", "M9 13h6", "M9 16h4"],
  textMode: ["M5 6h14", "M5 12h14", "M5 18h9"],
};

export function icon(name, { size = 16, label = null, className = "icon" } = {}) {
  const paths = ICONS[name] || ICONS.info;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", className);
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
  }
  for (const definition of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", definition);
    svg.append(path);
  }
  return svg;
}

export function iconNames() {
  return Object.keys(ICONS);
}
