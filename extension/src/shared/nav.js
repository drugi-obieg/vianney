// The events by which YouTube says that its page went to another place without loading again. The desktop site sends yt-navigate-start and yt-navigate-finish;
// the mobile site (m.youtube.com) sends state-navigatestart and state-navigateend instead (measured 2026-12-14). Every script that must notice a new place listens
// to both, through these two functions.
export const NAV_START = ['yt-navigate-start', 'state-navigatestart'];
export const NAV_END = ['yt-navigate-finish', 'state-navigateend'];

/** Run fn whenever the page has gone to another place (the new one is drawn). */
export const onNavigated = (fn) => { for (const name of NAV_END) window.addEventListener(name, fn); };
/** Run fn whenever the page begins to go to another place. */
export const onNavigating = (fn) => { for (const name of NAV_START) window.addEventListener(name, fn); };
