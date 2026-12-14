// Detects music videos from the marks YouTube draws on a card, so no list of channels or titles is needed.
// - A musical-note icon in front of the length badge on the thumbnail. Every video of the Music category has it,
//   other videos do not.
// - The "official artist channel" badge beside the name of a channel that an artist runs (also on live streams, which
//   have no length).
// Measured signed out with the English interface on search results (artist, chant, cooking, lofi radio) and the
// recommendations of two music videos: 47 duration badges had the note and all were music; none of the cooking,
// pranks or horror videos had one. A Mix or a playlist has an icon too but no length ("Mix", "51 videos"), so it does
// not match. Pure, so tests can call it; content/discover.js reads the page.

/** Start of the SVG path of the artist badge icon. Fallback for the badge label, which YouTube translates. */
export const ARTIST_ICON = 'M9.03 2.242 8.272 3H7.2A4.2 4.2 0 003';

const TIME = /^\s*(?:\d+:)?\d{1,2}:\d\d\s*$/;

/**
 * Returns true when the signals read from one card show a music video or an artist channel.
 * @param {{badges?: {text: string, hasIcon: boolean}[], labels?: string[], paths?: string[]}} signals
 *   badges: thumbnail badges (text, and whether an icon precedes it); labels: accessible names of the small badge
 *   icons; paths: SVG paths of those icons
 */
export function isMusic({ badges = [], labels = [], paths = [] } = {}) {
  if (badges.some((b) => b && b.hasIcon && TIME.test(String(b.text || '')))) return true;       // note icon in front of a length
  if (labels.some((l) => String(l).trim().toLowerCase() === 'official artist channel')) return true;
  return paths.some((d) => String(d).startsWith(ARTIST_ICON));
}
