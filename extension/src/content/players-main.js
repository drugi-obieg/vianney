// Tells the content script which video each YouTube player on the page is showing, with the address of its preview pictures
// (core/storyboard.js). Runs in the page's own JavaScript world, because only there the player answers questions.
//
// The address bar is not enough for that: the video goes on in the small player, or for a second under a page that is being
// left, and a list plays the video under the mouse. So each message names the source of a <video> and what is played from it.
(() => {
  if (window.__vianneyPlayers) return;
  window.__vianneyPlayers = true;
  const told = new WeakMap();                // <video> -> what was said about it last

  const tell = (video) => {
    try {
      const player = video.closest('.html5-video-player');
      if (!player || !video.currentSrc || !player.getPlayerResponse || player.classList.contains('ad-showing')) return;
      const id = (player.getVideoData && player.getVideoData().video_id) || '';
      const said = `${id} ${video.currentSrc}`;
      if (!id || told.get(video) === said) return;
      const response = player.getPlayerResponse();
      const d = response && response.videoDetails;
      if (!d || d.videoId !== id) return;                      // the player is changing to another video
      told.set(video, said);
      const board = response.storyboards && response.storyboards.playerStoryboardSpecRenderer;
      window.postMessage({
        source: 'vianney-main', type: 'playing', src: video.currentSrc,
        video: { id, title: d.title || '', author: d.author || '', channelId: d.channelId || '', storyboard: (board && board.spec) || '' },
      }, location.origin);
    } catch (e) { /* never break the page */ }
  };
  const all = () => { for (const v of document.querySelectorAll('.html5-video-player video')) tell(v); };

  for (const name of ['loadstart', 'loadedmetadata', 'playing']) document.addEventListener(name, (e) => { if (e.target instanceof HTMLVideoElement) tell(e.target); }, true);
  setInterval(all, 500);
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'vianney-iso' || e.data.type !== 'which') return;
    for (const v of document.querySelectorAll('.html5-video-player video')) { told.delete(v); tell(v); }
  });
})();
