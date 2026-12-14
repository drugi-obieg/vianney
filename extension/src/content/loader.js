// Content scripts cannot use static imports, so this classic script loads the entry point (main.js) as an ES module.
// main.js is listed under web_accessible_resources in the manifest.
(async () => {
  try {
    const main = await import(chrome.runtime.getURL('src/content/main.js'));
    await main.start();
  } catch (e) {
    console.warn('[Vianney] could not start:', e);
  }
})();
