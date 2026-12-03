/**
 * One source of truth for the application version.
 *
 * The frontend imports this module, the backend reads the constant from this
 * file at import time, and the service worker imports it as well, so a release
 * bump happens in exactly one place.
 */
export const APP_VERSION = "2.5.0";
export const APP_RELEASED = "2026-12-03";
