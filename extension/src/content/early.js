// Runs at document_start, before the page is drawn. Sets the attribute on <html> that switches on cleanup.css (which
// the manifest also loads at document_start). content/cleanup.js takes over once the content script has started.
(async () => {
  try {
    const { settings, picReady } = await chrome.storage.local.get(['settings', 'picReady']);
    if (settings && settings.enabled === false) return;
    // the player stays black until content/videoguard.js has started (video-hold.css ends it after a few seconds in any case)
    const m = (settings && settings.media) || {};
    const v = m.video || {};
    if (picReady && m.enabled !== false && v.enabled !== false && v.hold !== false) document.documentElement.setAttribute('data-vianney-video-hold', '');
    const c = (settings && settings.cleanup) || {};
    const tokens = ['shorts', 'games', 'movies', 'explore', 'more', 'banners'].filter((t) => c[t] !== false);   // same list as TOKENS in core/cleanup.js (tests/cleanup.test.js compares them)
    if (tokens.length) document.documentElement.setAttribute('data-vianney-clean', tokens.join(' '));
  } catch (e) { /* the extension was reloaded: this script is orphaned */ }
})();
