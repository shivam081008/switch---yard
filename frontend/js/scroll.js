/**
 * Smart scrolling for the chat log.
 *
 * New text is followed only while the reader is at or near the bottom. Once
 * they scroll up the view stops moving, unread text is counted and a Jump to
 * latest control is offered. The same helpers keep an anchor stable when older
 * messages are inserted above the viewport.
 */
export const FOLLOW_THRESHOLD = 48;

export function distanceFromBottom(scrollTop, scrollHeight, clientHeight) {
  const height = Math.max(0, Number(scrollHeight) || 0);
  const view = Math.max(0, Number(clientHeight) || 0);
  const top = Math.max(0, Number(scrollTop) || 0);
  return Math.max(0, height - view - top);
}

export function isNearBottom(scrollTop, scrollHeight, clientHeight, threshold = FOLLOW_THRESHOLD) {
  return distanceFromBottom(scrollTop, scrollHeight, clientHeight) <= threshold;
}

export function createSmartScroll({ container, threshold = FOLLOW_THRESHOLD, onState = () => {} }) {
  let following = true;
  let unread = 0;
  const emit = () => onState({ following, unread });
  const measure = () => {
    if (!container) return true;
    return isNearBottom(container.scrollTop, container.scrollHeight, container.clientHeight, threshold);
  };
  return {
    isFollowing: () => following,
    unread: () => unread,
    /** Called on a manual scroll event. */
    scrolled() {
      following = measure();
      if (following) unread = 0;
      emit();
    },
    /** Called for each new chunk or message while streaming. */
    contentGrew() {
      if (following) {
        this.scrollToBottom();
        return true;
      }
      unread += 1;
      emit();
      return false;
    },
    /** Called after a message list render, which keeps the reader's place. */
    afterRender({ keepAnchor = true } = {}) {
      if (following || !keepAnchor) {
        this.scrollToBottom();
        return;
      }
      emit();
    },
    scrollToBottom() {
      if (!container) return;
      container.scrollTop = container.scrollHeight;
      following = true;
      unread = 0;
      emit();
    },
    /** Stop following new text, used when jumping to a search result. */
    detach() {
      following = false;
      emit();
    },
    /** Keep the viewport anchored when height is added above the scroll point. */
    preserveAnchor(addedHeight) {
      if (!container || following) return;
      container.scrollTop += Math.max(0, Number(addedHeight) || 0);
    },
    reset() {
      following = true;
      unread = 0;
      emit();
    },
  };
}

/**
 * Window of messages to render for a virtual list. Heights are estimated per
 * message and corrected as real heights arrive.
 */
export function computeVirtualWindow({
  scrollTop = 0,
  viewport = 600,
  heights = [],
  overscan = 4,
  startIndex = 0,
} = {}) {
  const offsets = [];
  let total = 0;
  for (const height of heights) {
    offsets.push(total);
    total += Math.max(0, Number(height) || 0);
  }
  const top = Math.max(0, Number(scrollTop) || 0);
  const bottom = top + Math.max(0, Number(viewport) || 0);
  let first = 0;
  while (first < heights.length && offsets[first] + heights[first] < top) first += 1;
  let last = first;
  while (last < heights.length && offsets[last] < bottom) last += 1;
  const start = Math.max(0, Math.min(first, heights.length) - overscan);
  const end = Math.min(heights.length, Math.max(last, first + 1) + overscan);
  return {
    start,
    end,
    offset: startIndex + start,
    totalHeight: total,
    topPadding: start < offsets.length ? offsets[start] : total,
    bottomPadding: end < offsets.length ? total - offsets[end] : 0,
  };
}
