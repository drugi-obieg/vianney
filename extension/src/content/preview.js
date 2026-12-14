// Hover preview. When the mouse rests on a thumbnail, YouTube plays a muted preview video in one shared element,
// <ytd-video-preview>. YouTube places it over the thumbnail, but it is not inside the card, so styles on the card
// (blur, black, dim, "still being checked") do not reach it.
//
// This module finds the card under the preview by position and gives the preview the same look:
//   black  a blacked-out picture, or a picture that has not been checked yet (the hold)
//   blur   a blurred picture
//   dim    a dimmed card
// A flagged preview is kept muted, and a black one is paused.

const PREVIEW = 'ytd-video-preview';
const CARD_STATES = '[data-vianney-thumb], [data-vianney-pending], [data-vianney-state]';

/** Returns how a hover preview looks for a card in this state: 'black', 'blur', 'dim', or null for no change. */
export function previewLook(card) {
  if (!card) return null;
  const thumb = card.dataset.vianneyThumb;
  if (thumb) {
    if (thumb === 'blackout') return 'black';
    if (thumb === 'blur') return 'blur';
    if (thumb === 'dim') return 'dim';
    return null; // revealed by the user, a label (the picture is shown), or hide/blank (cannot be hovered)
  }
  if (card.hasAttribute('data-vianney-pending')) return 'black';
  if (card.dataset.vianneyState === 'dim') return 'dim';
  return null;
}

function apply(pv, look) {
  if (look) {
    if (pv.dataset.vianneyPreview !== look) pv.dataset.vianneyPreview = look;
    const video = pv.querySelector('video');
    if (video) {
      video.muted = true;
      if (look === 'black' && !video.paused) video.pause();
    }
  } else if (pv.dataset.vianneyPreview) {
    delete pv.dataset.vianneyPreview;
  }
}

/** Styles the preview that is showing according to the card below it. Exported for the tests. */
export function checkPreview() {
  const pv = document.querySelector(PREVIEW);
  if (!pv) return null;
  const r = pv.getBoundingClientRect();
  if (r.width < 40 || r.height < 40) { apply(pv, null); return null; }
  let look = null;
  for (const el of document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2)) {
    if (pv.contains(el)) continue;
    const card = el.closest(CARD_STATES);
    if (card) { look = previewLook(card); break; }
  }
  apply(pv, look);
  return look;
}

export function startPreviewGuard() {
  // the preview appears a moment after the mouse arrives: check at once, and again while it starts
  document.addEventListener('mouseover', () => {
    checkPreview();
    setTimeout(checkPreview, 60);
    setTimeout(checkPreview, 250);
    setTimeout(checkPreview, 700);
  }, true);
  setInterval(checkPreview, 250);
}
