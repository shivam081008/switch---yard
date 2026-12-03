/**
 * Long chat virtualization.
 *
 * Above a threshold the message log renders only the messages in and near the
 * viewport. Heights are estimated until a message has been measured, messages
 * that stream keep their measured height, and printing switches the list back
 * to a full render so a printed chat contains every message.
 */
export const VIRTUAL_THRESHOLD = 150;
export const OVERSCAN = 4;
export const ESTIMATED_HEIGHT = 120;

export function shouldVirtualize(count, threshold = VIRTUAL_THRESHOLD) {
  return Number(count) > threshold;
}

export function estimateHeights(messages, { base = ESTIMATED_HEIGHT } = {}) {
  return (Array.isArray(messages) ? messages : []).map((message) => {
    if (message && Number.isFinite(message._measuredHeight) && message._measuredHeight > 0) {
      return message._measuredHeight;
    }
    const text = String((message && message.content) || "");
    /* Tables and display math are taller than their character count suggests. */
    const tables = (text.match(/^\s*\|.*\|\s*$/gm) || []).length;
    const math = (text.match(/\$\$[\s\S]+?\$\$/g) || []).length;
    return Math.max(
      44,
      base + Math.floor(text.length / 120) * 24 + tables * 18 + math * 80
    );
  });
}

export function adjustHeights(heights, measured) {
  const next = heights.slice();
  for (const [index, height] of Object.entries(measured || {})) {
    if (Number(height) > 0) next[Number(index)] = Number(height);
  }
  return next;
}

export function scrollForMessage(index, heights, { offset = 0, viewport = 600 } = {}) {
  const target = Math.max(0, Number(index) || 0);
  let top = 0;
  for (let i = 0; i < target && i < heights.length; i += 1) top += Math.max(0, heights[i] || 0);
  const height = Math.max(0, heights[target] || 0);
  return Math.max(0, top - Math.max(0, (viewport - height) / 2) + Math.max(0, offset));
}
