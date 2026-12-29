// Other websites, before the page is drawn: holds pictures back while a picture model is there to judge them.
// content/site.js takes over, and site.css shows the pictures after a few seconds if it does not.
(async () => {
  if (window.top === window && location.hostname === 'www.youtube.com') return;      // an embedded video opened by itself: YouTube's own scripts run there
  try {
    const { settings, picReady } = await chrome.storage.local.get(['settings', 'picReady']);
    const s = settings || {};
    const m = s.media || {};
    if (picReady && s.enabled !== false && m.enabled !== false && (s.sites || {}).pictures !== false) document.documentElement.setAttribute('data-vianney-pics', '');
  } catch (e) { /* the extension was reloaded: this script is orphaned */ }
})();
