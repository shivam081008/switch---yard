/**
 * Display settings: root font scale, message column width and compact mode.
 *
 * The values are applied as CSS variables on the root element. The same
 * function runs from display-init.js before the first paint and from the
 * settings page when a control changes, so the saved choice never needs a
 * reload.
 */

export const FONT_SIZES = Object.freeze(["small", "default", "large", "larger", "largest"]);
export const CHAT_WIDTHS = Object.freeze(["narrow", "default", "wide", "full"]);
export const LINE_SPACINGS = Object.freeze(["tight", "default", "relaxed"]);
export const LETTER_SPACINGS = Object.freeze(["default", "wide"]);

export const LINE_SPACING_VALUES = Object.freeze({ tight: 1.4, default: 1.6, relaxed: 1.85 });
export const LETTER_SPACING_VALUES = Object.freeze({ default: "0", wide: "0.02em" });

/* 16px body text at the default step. */
export const FONT_SCALES = Object.freeze({
  small: 0.9375,
  default: 1,
  large: 1.0625,
  larger: 1.125,
  largest: 1.25,
});

export const CHAT_WIDTH_VALUES = Object.freeze({
  narrow: "560px",
  default: "880px",
  wide: "1024px",
  full: "100%",
});

export const DEFAULT_FONT_SIZE = "default";
export const DEFAULT_CHAT_WIDTH = "default";
export const DEFAULT_LINE_SPACING = "default";
export const DEFAULT_LETTER_SPACING = "default";

export function normalizeDisplay(settings) {
  const source = settings && typeof settings === "object" ? settings : {};
  return {
    fontSize: FONT_SIZES.includes(source.fontSize) ? source.fontSize : DEFAULT_FONT_SIZE,
    chatWidth: CHAT_WIDTHS.includes(source.chatWidth) ? source.chatWidth : DEFAULT_CHAT_WIDTH,
    compact: Boolean(source.compact),
    lineSpacing: LINE_SPACINGS.includes(source.lineSpacing) ? source.lineSpacing : DEFAULT_LINE_SPACING,
    letterSpacing: LETTER_SPACINGS.includes(source.letterSpacing)
      ? source.letterSpacing
      : DEFAULT_LETTER_SPACING,
  };
}

export function fontScaleFor(step) {
  return FONT_SCALES[FONT_SIZES.includes(step) ? step : DEFAULT_FONT_SIZE];
}

export function chatWidthFor(step) {
  return CHAT_WIDTH_VALUES[CHAT_WIDTHS.includes(step) ? step : DEFAULT_CHAT_WIDTH];
}

/** Push the current display settings onto the root element. */
export function applyDisplay(settings, { documentRef = typeof document === "undefined" ? null : document } = {}) {
  const display = normalizeDisplay(settings);
  if (!documentRef || !documentRef.documentElement) return display;
  const root = documentRef.documentElement;
  root.style.setProperty("--font-scale", String(fontScaleFor(display.fontSize)));
  root.style.setProperty("--chat-width", chatWidthFor(display.chatWidth));
  root.dataset.compact = display.compact ? "true" : "false";
  root.style.setProperty("--line-height", String(LINE_SPACING_VALUES[display.lineSpacing]));
  root.style.setProperty("--letter-spacing", LETTER_SPACING_VALUES[display.letterSpacing]);
  root.dataset.fontSize = display.fontSize;
  root.dataset.chatWidth = display.chatWidth;
  root.dataset.lineSpacing = display.lineSpacing;
  root.dataset.letterSpacing = display.letterSpacing;
  return display;
}

/** The values the reset button restores. */
export function resetDisplayValues() {
  return {
    fontSize: DEFAULT_FONT_SIZE,
    chatWidth: DEFAULT_CHAT_WIDTH,
    compact: false,
    lineSpacing: DEFAULT_LINE_SPACING,
    letterSpacing: DEFAULT_LETTER_SPACING,
  };
}

/** Apply the reset values right away and return them for saving. */
export function resetDisplay({ documentRef = typeof document === "undefined" ? null : document } = {}) {
  const values = resetDisplayValues();
  applyDisplay(values, { documentRef });
  return values;
}

/** Next and previous step, used by the palette commands. */
export function stepFontSize(current, direction = 1) {
  const index = FONT_SIZES.indexOf(normalizeDisplay({ fontSize: current }).fontSize);
  const next = Math.min(FONT_SIZES.length - 1, Math.max(0, index + direction));
  return FONT_SIZES[next];
}

export function stepChatWidth(current, direction = 1) {
  const index = CHAT_WIDTHS.indexOf(normalizeDisplay({ chatWidth: current }).chatWidth);
  const next = Math.min(CHAT_WIDTHS.length - 1, Math.max(0, index + direction));
  return CHAT_WIDTHS[next];
}
