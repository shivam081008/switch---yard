/**
 * One-time hints rendered inline above the conversation. They never block
 * interaction, are announced politely, and are turned off or reset in Settings.
 */
import { el } from "./ui/dom.js";
import { t } from "./i18n.js";
import { saveSettings } from "./storage.js";
import { markHintSeen, shouldShowHint } from "./hints.js";

export const CHAT_HINTS = Object.freeze(["palette", "contextMeter", "slash", "pin", "multitab"]);

/** The first hint the user has not seen, or null. */
export function nextHint({ enabled, seen = [], candidates = CHAT_HINTS } = {}) {
  if (!enabled) return null;
  return candidates.find((id) => shouldShowHint(id, { enabled, seen })) || null;
}

export function showChatHint({ area, getSettings, host, onSeen } = {}) {
  if (!host) return null;
  const settings = getSettings();
  const id = nextHint({ enabled: settings.hintsEnabled !== false, seen: settings.seenHints });
  if (!id) return null;
  const node = el("div", { class: "hint", role: "status", "aria-live": "polite" }, [
    el("div", { class: "hint-text" }, [
      el("strong", { class: "hint-title", text: t(`hint.${id}.title`) }),
      el("span", { class: "hint-body", text: t(`hint.${id}.body`) }),
    ]),
    el("button", {
      class: "btn btn-sm btn-quiet",
      type: "button",
      text: t("hints.dismiss"),
      on: {
        click: () => {
          const current = getSettings();
          const next = saveSettings(area, {
            ...current,
            seenHints: markHintSeen(current.seenHints, id),
          });
          if (onSeen) onSeen(next);
          node.remove();
        },
      },
    }),
  ]);
  host.prepend(node);
  return node;
}
