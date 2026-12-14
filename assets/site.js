// Script of the site: search box, back and forward buttons, Copy buttons, and on a phone the navigation of iOS Settings
// (the sidebar is the list and the page slides in over it). The pages work without it, except for these features.
(function () {
  'use strict';
  var root = document.documentElement;
  var nav = document.getElementById('nav');
  var search = document.getElementById('search');
  // Texts the script writes. The layout puts them in <script type="application/json" id="i18n"> in the page language
  // (from _data/i18n); the English defaults below apply when that is missing.
  var words = { nothing_matches: 'Nothing matches.', copied: 'Copied', copy_failed: 'Chrome does not let a website open its own pages. Open a new tab, enter {address} and press Enter.' };
  try { var given = JSON.parse(document.getElementById('i18n').textContent); for (var key in given) if (typeof given[key] === 'string') words[key] = given[key]; } catch (e) { /* keep the English defaults */ }
  var mobile = window.matchMedia('(max-width: 640px)');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ---- Search: filters the list of pages; Enter opens the first remaining page.
  if (search && nav) {
    var items = Array.prototype.slice.call(nav.querySelectorAll('.nav-item'));
    var empty = document.createElement('div');
    empty.className = 'no-hit';
    empty.textContent = words.nothing_matches;
    empty.hidden = true;
    nav.appendChild(empty);
    var norm = function (s) { return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); };
    var apply = function () {
      var q = norm(search.value.trim());
      var shown = 0;
      items.forEach(function (a) { var hit = !q || norm(a.textContent).indexOf(q) !== -1; a.classList.toggle('dim', !hit); if (hit) shown++; });
      empty.hidden = shown !== 0;
    };
    search.addEventListener('input', apply);
    search.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { search.value = ''; apply(); return; }
      if (e.key !== 'Enter') return;
      var first = items.filter(function (a) { return !a.classList.contains('dim'); })[0];
      if (first) first.click();
    });
  }

  // ---- Month stage: cut-out characters of the painting drawn in front of the window (assets/months/stage.js).
  // Active in the months listed in _data/wallpaper.yml and on any page opened with ?lift=overlap.
  // Never on a phone, where the page fills the screen and there is no window to step out of.
  var shownMonth = parseInt(root.getAttribute('data-month'), 10);
  var liftMonths = (root.getAttribute('data-lift-months') || '').split(',').map(Number);
  var lift = new URLSearchParams(location.search).get('lift') || (liftMonths.indexOf(shownMonth) !== -1 ? 'overlap' : null);
  var stage = null;
  var stageLoading = false;
  var stopStage = function () {
    if (stage) { stage.destroy(); stage = null; }
    root.removeAttribute('data-stage');
  };
  var startStage = function () {
    if (!lift || lift === 'none' || mobile.matches || stage || stageLoading) return;
    stageLoading = true;
    var base = document.querySelector('link[rel="stylesheet"][href*="site.css"]').href.replace(/site\.css.*$/, 'months/');
    var mount = function () {
      window.MonthStage.loadManifest(base + 'layers.json').then(function (manifest) {
        stageLoading = false;
        if (mobile.matches) return;                       // the viewport became phone-sized while the manifest loaded
        root.setAttribute('data-stage', lift);
        stage = window.MonthStage.mount({ manifest: manifest, month: shownMonth, lift: lift, content: document.querySelector('.app'), zoom: 1.08 });
      }, function () { stageLoading = false; });
    };
    if (window.MonthStage) { mount(); return; }
    var tag = document.createElement('script');
    tag.src = base + 'stage.js';
    tag.onload = mount;
    tag.onerror = function () { stageLoading = false; };
    document.head.appendChild(tag);
  };
  if (mobile.addEventListener) mobile.addEventListener('change', function () { if (mobile.matches) stopStage(); else startStage(); });
  startStage();

  // ---- Copy buttons: a button with data-copy puts that text on the clipboard.
  // A browser does not open a chrome:// address from a web page (click, window.open and location are all blocked), so a link
  // to chrome://extensions is copied instead. The hint below it (data-hint) explains where to paste the address.
  var mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'), function (button) {
    var label = button.textContent;
    var isLink = button.tagName === 'A';
    var hint = isLink && button.getAttribute('data-hint') && button.closest('.label, p, li, div') && button.closest('.label, p, li, div').querySelector('.copy-hint');
    var keys = mac ? '<kbd>\u2318</kbd> <kbd>L</kbd>' : '<kbd>Ctrl</kbd> <kbd>L</kbd>';
    // The hint is shown whether or not the clipboard accepted the address, because the click opens no page.
    var explain = function (copied) {
      if (!hint) return;
      if (copied) { hint.innerHTML = button.getAttribute('data-hint').replace('{key}', keys); return; }
      hint.textContent = words.copy_failed.replace('{address}', button.getAttribute('data-copy'));
    };
    var done = function () {
      button.textContent = words.copied;
      setTimeout(function () { button.textContent = label; }, 1800);
      explain(true);
    };
    button.addEventListener('click', function (e) {
      if (isLink) e.preventDefault();
      var text = button.getAttribute('data-copy');
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, fallback); } else fallback();
      function fallback() {
        var box = document.createElement('textarea');
        box.value = text;
        box.setAttribute('readonly', '');
        box.style.cssText = 'position:fixed;left:-9999px;top:0;';
        document.body.appendChild(box);
        box.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { /* ok stays false */ }
        box.remove();
        if (ok) done(); else explain(false);
      }
    });
  });

  // ---- Keep ?month= and ?lift= in the links of the site, so the painting can be previewed page by page.
  var keep = new URLSearchParams(location.search);
  ['month', 'lift'].forEach(function (name) {
    var value = keep.get(name);
    if (value === null) return;
    Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
      if (a.hostname !== location.hostname || a.protocol.indexOf('http') !== 0 || /\.zip$/.test(a.pathname)) return;
      var u = new URL(a.href);
      u.searchParams.set(name, value);
      a.href = u.href;
    });
  });

  // ---- Phone navigation: the sidebar is the list and the page slides in over it, as in iOS Settings.
  // <html data-screen> is "list" or "page" and the stylesheet shows one of the two. The layout sets the initial value:
  // "list" on the home page with #menu, "page" otherwise. Switching screens and opening another page use view transitions
  // where the browser supports them.
  var home = root.getAttribute('data-home') === 'yes';
  var screenFor = function () { return home && location.hash === '#menu' ? 'list' : 'page'; };
  var go = function (screen, dir) {
    var change = function () { root.setAttribute('data-screen', screen); window.scrollTo(0, 0); };
    root.setAttribute('data-nav', dir);
    if (document.startViewTransition && mobile.matches && !reduced.matches) document.startViewTransition(change); else change();
  };
  var remember = function (dir) { try { sessionStorage.setItem('vianney-nav', dir); } catch (e) { /* storage unavailable (private mode) */ } };

  // A phone opening the home page lands on the Idea page with the list one step back, as if the Idea row had been tapped.
  // History gets two entries, #menu (the list) and #open (the page) on top of it, so Back shows the list and a second Back
  // leaves the site.
  if (home && mobile.matches && !location.hash) {
    try {
      history.replaceState(null, '', location.pathname + location.search + '#menu');
      history.pushState({ screen: 'page' }, '', location.pathname + location.search + '#open');
    } catch (e) { /* the page works without the extra history entry */ }
  }

  window.addEventListener('pagereveal', function (e) {
    var dir = 'forward';
    try { dir = sessionStorage.getItem('vianney-nav') || 'forward'; sessionStorage.removeItem('vianney-nav'); } catch (err) { /* storage unavailable (private mode) */ }
    var act = window.navigation && window.navigation.activation;
    if (act && act.navigationType === 'traverse' && act.from && act.entry) dir = act.entry.index < act.from.index ? 'back' : 'forward';
    root.setAttribute('data-nav', dir);
    root.setAttribute('data-arrived', e.viewTransition ? 'transition' : 'plain');     // read by the tests
  });

  if (nav) {
    var samePage = function (a) { return a.pathname === location.pathname; };
    var onList = function (e) {
      var a = e.target.closest && e.target.closest('a.nav-item, a.status-card');
      if (!a || !mobile.matches || a.target === '_blank' || /^https?:/.test(a.getAttribute('href')) && a.hostname !== location.hostname) return;
      if (samePage(a)) {                                   // link to the current page: show it
        e.preventDefault();
        if (a.closest('.foot-nav')) { window.scrollTo({ top: 0, behavior: reduced.matches ? 'auto' : 'smooth' }); return; }   // link in the foot navigation: scroll to the top
        if (root.getAttribute('data-screen') !== 'page') { history.pushState({ screen: 'page' }, '', location.pathname + location.search + '#open'); go('page', 'forward'); }
        return;
      }
      e.preventDefault();                                  // link to another page: open it as a page, not as the list
      remember('forward');
      root.setAttribute('data-nav', 'forward');
      location.href = a.href.split('#')[0] + '#open';
    };
    nav.addEventListener('click', onList);
    var card = document.querySelector('.status-card');
    if (card) card.addEventListener('click', onList);
    var foot = document.querySelector('.foot-nav');       // the same page links at the foot of the page (phone)
    if (foot) foot.addEventListener('click', onList);
  }

  // ---- Back and forward buttons, as in the System Settings toolbar. On a phone, Back goes to the list.
  var back = document.getElementById('back');
  var forward = document.getElementById('forward');
  if (back && forward) {
    var sync = function () {
      var n = window.navigation;
      back.disabled = mobile.matches ? false : (n ? !n.canGoBack : history.length < 2);
      forward.disabled = n ? !n.canGoForward : false;
    };
    back.addEventListener('click', function () {
      if (mobile.matches) {
        if (root.getAttribute('data-screen') === 'list') return;
        if (history.state && history.state.screen === 'page') history.back(); else go('list', 'back');
      } else history.back();
    });
    forward.addEventListener('click', function () { history.forward(); });
    if (window.navigation && window.navigation.addEventListener) window.navigation.addEventListener('navigatesuccess', sync);
    window.addEventListener('pageshow', sync);
    if (mobile.addEventListener) mobile.addEventListener('change', sync);
    sync();
  }
  window.addEventListener('popstate', function () {
    var want = screenFor();
    if (root.getAttribute('data-screen') !== want) go(want, want === 'list' ? 'back' : 'forward');
  });
})();
