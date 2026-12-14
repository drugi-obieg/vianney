// Runs at document_start, before the page is drawn. Sets the attribute on <html> that switches on cleanup.css (which
// the manifest also loads at document_start). content/cleanup.js takes over once the content script has started.
(async () => {
  try {
    const { settings } = await chrome.storage.local.get('settings');
    if (settings && settings.enabled === false) return;
    const c = (settings && settings.cleanup) || {};
    const tokens = ['shorts', 'games', 'movies', 'explore', 'more', 'banners'].filter((t) => c[t] !== false);   // same list as TOKENS in core/cleanup.js (tests/cleanup.test.js compares them)
    if (tokens.length) document.documentElement.setAttribute('data-vianney-clean', tokens.join(' '));
  } catch (e) { /* the extension was reloaded: this script is orphaned */ }
})();
