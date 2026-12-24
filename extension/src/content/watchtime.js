// Counts the seconds a video is playing on this tab and reports them in batches.
// The service worker sums the watch time over all tabs; it stays on the machine.

const SEND_EVERY_SECONDS = 15;

/**
 * @param {(seconds: number, video: {id: string, title: string}|null) => void} send
 * @param {() => {id: string, title: string}|null} currentVideo the video of the page, null on a page without one
 */
export function startWatchTimeTracking(send, currentVideo = () => null) {
  let pending = 0;
  let sinceSend = 0;
  let last = performance.now();
  let video = null;       // the video that `pending` belongs to

  const flush = () => {
    if (pending >= 0.5) {
      send(Math.round(pending * 10) / 10, video);
      pending = 0;
    }
    sinceSend = 0;
  };

  const poll = () => {
    const now = performance.now();
    const dt = Math.min(2.5, (now - last) / 1000); // caps the step so that a throttled background tab does not inflate the count
    last = now;
    const current = currentVideo();
    if ((current && current.id) !== (video && video.id)) flush();   // YouTube changes the video without loading a page
    video = current;
    const v = document.querySelector('video');
    const playing = !!v && !v.paused && !v.ended && v.readyState >= 2 && v.currentTime > 0;
    if (playing) pending += dt;
    sinceSend += dt;
    if (sinceSend >= SEND_EVERY_SECONDS) flush();
  };

  setInterval(poll, 1000);
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  return { flush, pending: () => pending };
}
