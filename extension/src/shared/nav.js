// Events YouTube sends when its page moves to another place without a full load (a single-page navigation).
// The desktop site sends yt-navigate-start and yt-navigate-finish; the mobile site (m.youtube.com) sends
// state-navigatestart and state-navigateend. Scripts that must notice a new place listen through these two functions.
export const NAV_START = ['yt-navigate-start', 'state-navigatestart'];
export const NAV_END = ['yt-navigate-finish', 'state-navigateend'];

/** Runs fn each time the page has moved to another place (the new place is drawn). */
export const onNavigated = (fn) => { for (const name of NAV_END) window.addEventListener(name, fn); };
/** Runs fn each time the page begins to move to another place. */
export const onNavigating = (fn) => { for (const name of NAV_START) window.addEventListener(name, fn); };
