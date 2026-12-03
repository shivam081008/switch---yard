/*
 * Runs before first paint so the saved font size, chat width, compact mode
 * and language direction are applied without a layout jump. Kept as a
 * separate file because inline scripts are blocked by the CSP.
 *
 * The mapping mirrors display.js, which is an ES module and therefore too
 * late for the first paint.
 */
(function () {
  var FONT_SCALES = {
    small: 0.9375,
    default: 1,
    large: 1.0625,
    larger: 1.125,
    largest: 1.25,
  };
  var CHAT_WIDTHS = {
    narrow: "560px",
    default: "880px",
    wide: "1024px",
    full: "100%",
  };
  var settings = null;
  try {
    var raw = window.localStorage.getItem("switchyard.settings");
    if (raw) settings = JSON.parse(raw);
  } catch (error) {
    settings = null;
  }
  var source = settings && typeof settings === "object" ? settings : {};
  var root = document.documentElement;
  var fontSize = Object.prototype.hasOwnProperty.call(FONT_SCALES, source.fontSize)
    ? source.fontSize
    : "default";
  var chatWidth = Object.prototype.hasOwnProperty.call(CHAT_WIDTHS, source.chatWidth)
    ? source.chatWidth
    : "default";
  root.style.setProperty("--font-scale", String(FONT_SCALES[fontSize]));
  root.style.setProperty("--chat-width", CHAT_WIDTHS[chatWidth]);
  root.setAttribute("data-font-size", fontSize);
  root.setAttribute("data-chat-width", chatWidth);
  if (source.compact) root.setAttribute("data-compact", "true");

  var LINE_SPACING = { tight: 1.4, default: 1.6, relaxed: 1.85 };
  var LETTER_SPACING = { default: "0", wide: "0.02em" };
  var lineSpacing = Object.prototype.hasOwnProperty.call(LINE_SPACING, source.lineSpacing)
    ? source.lineSpacing
    : "default";
  var letterSpacing = Object.prototype.hasOwnProperty.call(LETTER_SPACING, source.letterSpacing)
    ? source.letterSpacing
    : "default";
  root.style.setProperty("--line-height", String(LINE_SPACING[lineSpacing]));
  root.style.setProperty("--letter-spacing", LETTER_SPACING[letterSpacing]);
  root.setAttribute("data-line-spacing", lineSpacing);
  root.setAttribute("data-letter-spacing", letterSpacing);

  var ACCENTS = ["green", "blue", "teal", "orange", "red", "slate"];
  var accent = ACCENTS.indexOf(source.accent) >= 0 ? source.accent : "green";
  root.setAttribute("data-accent", accent);
  root.setAttribute("data-readable-font", source.dyslexiaFont ? "true" : "false");

  var SUPPORTED = { en: "ltr", hi: "ltr", es: "ltr", fr: "ltr", de: "ltr", pt: "ltr" };
  var choice = typeof source.language === "string" ? source.language : "auto";
  var code = Object.prototype.hasOwnProperty.call(SUPPORTED, choice) ? choice : null;
  if (!code) {
    var candidates = (navigator.languages || []).concat([navigator.language || ""]);
    for (var index = 0; index < candidates.length; index += 1) {
      var base = String(candidates[index] || "").toLowerCase().split("-")[0];
      if (Object.prototype.hasOwnProperty.call(SUPPORTED, base)) {
        code = base;
        break;
      }
    }
  }
  if (!code) code = "en";
  root.setAttribute("lang", code);
  root.setAttribute("dir", SUPPORTED[code] || "ltr");
})();
