/*
 * Runs before first paint so the saved theme is applied without a flash.
 * Kept as a separate file because inline scripts are blocked by the CSP.
 */
(function () {
  var theme = "system";
  try {
    var stored = window.localStorage.getItem("switchyard.theme");
    if (stored === "light" || stored === "dark" || stored === "contrast" || stored === "system") {
      theme = stored;
    }
  } catch (error) {
    theme = "system";
  }
  var prefersDark = false;
  var prefersContrast = false;
  try {
    prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    prefersContrast = window.matchMedia("(prefers-contrast: more)").matches;
  } catch (error) {
    prefersDark = false;
    prefersContrast = false;
  }
  var resolved =
    theme === "system" ? (prefersContrast ? "contrast" : prefersDark ? "dark" : "light") : theme;
  document.documentElement.setAttribute("data-theme", resolved);
  document.documentElement.setAttribute("data-theme-choice", theme);
})();
