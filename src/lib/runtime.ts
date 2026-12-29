// Where the UI is running.

/** In the app, rather than in a browser against `yearbook serve`. */
export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** iPadOS (its web view reports a Mac user agent, but a Mac has no touch points). */
export const isIPad = isTauri && navigator.maxTouchPoints > 0 && /iPad|iPhone|Macintosh/.test(navigator.userAgent);
