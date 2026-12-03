/**
 * Auto-lock for passphrase mode.
 *
 * The controller tracks user activity and locks after a configured number of
 * idle minutes. A reply that is still streaming defers the lock until the
 * stream ends, so a half written answer is not lost. The timer is driven by an
 * injected scheduler, which keeps it testable without real waiting.
 */
export const LOCK_TIMEOUTS = Object.freeze([0, 5, 15, 30, 60]);
export const DEFAULT_LOCK_MINUTES = 15;

export function normalizeLockMinutes(value) {
  const minutes = Number(value);
  return LOCK_TIMEOUTS.includes(minutes) ? minutes : DEFAULT_LOCK_MINUTES;
}

export function createAutoLock({
  timeoutMinutes = DEFAULT_LOCK_MINUTES,
  enabled = false,
  isStreaming = () => false,
  onLock = () => {},
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (handle) => clearTimeout(handle),
  now = () => Date.now(),
} = {}) {
  let minutes = normalizeLockMinutes(timeoutMinutes);
  let active = Boolean(enabled) && minutes > 0;
  let handle = null;
  let armedAt = 0;
  let deferred = false;
  let locked = false;

  const clear = () => {
    if (handle !== null) {
      cancel(handle);
      handle = null;
    }
  };

  const lock = () => {
    if (!active || locked) return false;
    if (isStreaming()) {
      deferred = true;
      clear();
      return false;
    }
    clear();
    locked = true;
    onLock();
    return true;
  };

  const arm = () => {
    clear();
    if (!active || locked) return;
    armedAt = now();
    handle = schedule(() => {
      handle = null;
      lock();
    }, minutes * 60 * 1000);
  };

  return {
    /** Keyboard, pointer or touch input resets the idle countdown. */
    activity() {
      if (!active || locked) return;
      if (isStreaming()) {
        clear();
        return;
      }
      arm();
    },
    /** Called when a stream ends so a deferred lock can run. */
    streamFinished() {
      if (deferred) {
        deferred = false;
        lock();
        return;
      }
      if (active && !locked) arm();
    },
    configure({ timeoutMinutes: nextMinutes, enabled: nextEnabled }) {
      minutes = normalizeLockMinutes(nextMinutes);
      active = Boolean(nextEnabled) && minutes > 0;
      locked = false;
      deferred = false;
      if (active) arm();
      else clear();
    },
    isLocked() {
      return locked;
    },
    isEnabled() {
      return active;
    },
    minutes() {
      return minutes;
    },
    armedAt() {
      return armedAt;
    },
    lockNow() {
      return lock();
    },
    unlock() {
      locked = false;
      if (active) arm();
    },
    stop() {
      active = false;
      clear();
    },
  };
}

/** Attach the usual activity events. Returns a function that removes them. */
export function trackActivity(target, onActivity) {
  const events = ["keydown", "pointerdown", "pointermove", "touchstart", "wheel"];
  for (const name of events) {
    target.addEventListener(name, onActivity, { passive: true, capture: true });
  }
  return () => {
    for (const name of events) target.removeEventListener(name, onActivity, { capture: true });
  };
}
