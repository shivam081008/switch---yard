/** Render the changelog from the single releases data file. */
import { initLayout } from "./ui/layout.js";
import { el, clear } from "./ui/dom.js";
import { t, onLanguageChange } from "./i18n.js";
import { createJsonArea, getLocalStorage } from "./storage.js";
import { RELEASES } from "./releases.js";
import { APP_VERSION } from "./version.js";

const area = createJsonArea(getLocalStorage());

function paint() {
  const host = document.getElementById("release-list");
  if (!host) return;
  clear(host);
  for (const release of RELEASES) {
    const card = el("section", { class: `card release${release.version === APP_VERSION ? " is-current" : ""}` }, [
      el("div", { class: "release-head" }, [
        el("h2", { class: "release-version", text: release.version }),
        el("p", { class: "release-date", text: release.date }),
        release.version === APP_VERSION
          ? el("span", { class: "badge", text: t("whatsNew.current") })
          : null,
      ]),
      el(
        "ul",
        { class: "release-changes" },
        release.changes.map((key) => el("li", { text: t(key) }))
      ),
    ]);
    host.append(card);
  }
}

function start() {
  initLayout({ area });
  paint();
  onLanguageChange(() => paint());
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", start, { once: true });
} else {
  start();
}
