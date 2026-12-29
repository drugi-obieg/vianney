// Runs in the page's own JavaScript world (manifest "world": "MAIN") to see what the YouTube player requests.
// It passes three things to the isolated content script through window.postMessage:
//   - the timed-text (caption) responses that the player fetches with its own token
//   - the details of the video being watched (title, channel, description, keywords, address of the preview pictures)
//   - the transcript of the video, when the content script asks for it. This is the one request the script makes itself:
//     the same one YouTube's "Show transcript" button makes, to YouTube, with the page's own data.
// It posts messages only to its own window.
(() => {
  if (window.__vianneyHook) return;
  window.__vianneyHook = true;

  const post = (type, payload) => window.postMessage({ source: 'vianney-main', type, ...payload }, location.origin);

  const isTimedText = (url) => typeof url === 'string' && url.includes('/api/timedtext');

  function describe(url) {
    try {
      const u = new URL(url, location.origin);
      return { v: u.searchParams.get('v'), lang: u.searchParams.get('lang'), kind: u.searchParams.get('kind') || 'manual', fmt: u.searchParams.get('fmt') };
    } catch (e) {
      return {};
    }
  }

  function report(url, body) {
    post('captions', { info: describe(url), body: typeof body === 'string' ? body : '', empty: !body });
  }

  // fetch
  const realFetch = window.fetch;
  window.fetch = function (...args) {
    const p = realFetch.apply(this, args);
    try {
      const first = args[0];
      const url = typeof first === 'string' ? first : first && first.url;
      if (isTimedText(url)) {
        p.then((res) => res.clone().text().then((t) => report(url, t)).catch(() => {})).catch(() => {});
      }
    } catch (e) { /* never break the page */ }
    return p;
  };

  // XMLHttpRequest
  const realOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__vianneyUrl = url;
    return realOpen.call(this, method, url, ...rest);
  };
  const realSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (isTimedText(String(this.__vianneyUrl))) {
        this.addEventListener('load', () => {
          try {
            if (this.responseType === '' || this.responseType === 'text') report(String(this.__vianneyUrl), this.responseText);
          } catch (e) { /* ignore */ }
        });
      }
    } catch (e) { /* ignore */ }
    return realSend.apply(this, args);
  };

  // Addresses of the small preview pictures that YouTube shows over the time bar (read by core/storyboard.js).
  function storyboardOf(playerResponse) {
    const r = playerResponse.storyboards && playerResponse.storyboards.playerStoryboardSpecRenderer;
    return (r && typeof r.spec === 'string' && r.spec) || '';
  }

  // The transcript. The panel takes a small protobuf message that holds the video id: field 149 { 1: id, 3: 4 }.
  async function sendTranscript(id) {
    let body = '';
    try {
      const context = window.ytcfg && window.ytcfg.get && window.ytcfg.get('INNERTUBE_CONTEXT');
      if (context && /^[\w-]{11}$/.test(id)) {
        const res = await realFetch('/youtubei/v1/get_panel?prettyPrint=false', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ context, panelId: 'PAmodern_transcript_view', params: btoa(`\xaa\x09\x0f\x0a\x0b${id}\x18\x04`) }),
        });
        if (res.ok) body = await res.text();
      }
    } catch (e) { /* no transcript: the captions are the other source */ }
    post('transcript', { id, body });
  }

  // video details
  function emitVideo(playerResponse) {
    const d = playerResponse && playerResponse.videoDetails;
    if (!d || !d.videoId) return;
    post('video', {
      video: {
        id: d.videoId,
        title: d.title || '',
        author: d.author || '',
        channelId: d.channelId || '',
        description: d.shortDescription || '',
        keywords: (d.keywords || []).join(', '),
        lengthSeconds: Number(d.lengthSeconds) || 0,
        isLive: !!d.isLive || !!d.isLiveContent,
        storyboard: storyboardOf(playerResponse),
      },
    });
  }

  let latest = null; // the newest player response seen
  let reported = null; // the video id last passed to the content script
  const urlVideoId = () => new URL(location.href).searchParams.get('v');
  const remember = (pr) => { if (pr && pr.videoDetails) { latest = pr; reported = pr.videoDetails.videoId; } emitVideo(pr); };

  window.addEventListener('yt-navigate-finish', (e) => {
    try {
      const fromEvent = e.detail && e.detail.response && e.detail.response.playerResponse;
      remember(fromEvent || window.ytInitialPlayerResponse);
    } catch (err) { /* ignore */ }
  });
  document.addEventListener('DOMContentLoaded', () => {
    try { remember(window.ytInitialPlayerResponse); } catch (err) { /* ignore */ }
  });

  // The mobile site (m.youtube.com) does not send yt-navigate-finish when it moves to another video without
  // reloading the page; it sends state-navigateend and video-data-change instead. To work on every page, the address
  // gives the current video and the player (#movie_player) gives the video it is playing. The two are compared
  // whenever the page might have moved, and once a second.
  const fromPlayer = () => {
    try {
      const p = document.querySelector('#movie_player');
      const pr = p && p.getPlayerResponse && p.getPlayerResponse();
      return pr && pr.videoDetails ? pr : null;
    } catch (err) { return null; }
  };
  const compare = () => {
    try {
      const want = urlVideoId();
      if (!want || want === reported) return;
      const pr = [fromPlayer(), window.ytInitialPlayerResponse].find((x) => x && x.videoDetails && x.videoDetails.videoId === want);
      if (pr) { reported = want; remember(pr); }
    } catch (err) { /* ignore */ }
  };
  for (const name of ['state-navigateend', 'video-data-change', 'yt-page-data-updated']) document.addEventListener(name, () => setTimeout(compare, 0), true);
  setInterval(compare, 1000);

  // The isolated content script may start after the messages above were sent.
  // It posts "hello", and the details are sent again.
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'vianney-iso') return;
    if (e.data.type === 'want-transcript') { sendTranscript(String(e.data.id)); return; }
    if (e.data.type !== 'hello') return;
    try {
      const want = urlVideoId();
      const pick = [latest, window.ytInitialPlayerResponse].find((pr) => pr && pr.videoDetails && pr.videoDetails.videoId === want);
      if (pick) emitVideo(pick);
    } catch (err) { /* ignore */ }
  });
})();
