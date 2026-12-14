// Titles and thumbnail captions of the break reminder when it is drawn as a video. The wording is chosen, not measured.
//
// Every title is either a true statement or a plain invitation:
//   - a true statement: the watched time (which is measured), or that a break, water, a stretch or looking away is good;
//   - an invitation to take a break, stand up, drink water or rest the eyes.
// Only the form of a video title is borrowed, lightly: a word in capitals, a "!" or "?", brackets.
// tests/breaktitles.test.js enforces these limits:
//   - no authorities (doctors, scientists, NASA), results, "I tried", shock words or "you won't believe";
//   - no invented framings such as news flashes, plot twists, ratings, "autoplay in 3, 2, 1" or "buffering";
//   - at most 100 characters once {time} is filled in (the YouTube title limit);
//   - no swearing, no insults to the viewer, no references to the faith or saints;
//   - not the words "reminder" or "extension" (the channel name "Vianney Content Blocker" and the label
//     for screen readers say what the card is).
// {time} stands for the watched time ("1 hour 7 minutes"), filled in once when the title is picked.
// The titles are translated (src/i18n); the English wording is the key.

import { N_, t, formatDuration } from '../shared/i18n.js';

export const TITLES = Object.freeze([
  N_("You've been watching for {time}. How about a BREAK?"),
  N_("You've been watching for {time}: a good moment for a BREAK"),
  N_("Time for a short BREAK: stand up and STRETCH"),
  N_("Take a BREAK: look away from the screen for a minute"),
  N_("Drink a glass of WATER: the videos can WAIT"),
  N_("Stand up and STRETCH for a minute"),
  N_("A short WALK is a good idea after {time} of videos"),
  N_("Stand up, STRETCH, breathe: then come back if you like"),
  N_("Pause the video and rest your EYES for a minute"),
  N_("Take a BREAK now: the next video can wait five minutes"),
  N_("Have a glass of WATER and a minute of quiet"),
  N_("Time for some fresh AIR: open a window or step outside"),
  N_("Take five minutes away from the screen: you can always come BACK"),
  N_("A BREAK now, more videos later"),
  N_("{time} of watching: please take a short BREAK"),
  N_("Give your eyes and your back a BREAK"),
  N_("Put the screen down for five minutes (the videos will WAIT)"),
  N_("Stretch your legs: stand up and WALK around for a bit"),
  N_("Try a minute without a screen: stand up and BREATHE"),
  N_("Have you had some WATER today? Now is a good time"),
  N_("Watching for {time}? Stand up for a MOMENT!"),
  N_("Blink a few times and look away: your EYES need breaks too"),
  N_("Pause here: stand up, STRETCH, drink some water"),
  N_("It's a good time to rest your EYES and stretch your legs"),
  N_("Step away for a moment: a short BREAK, then back to the videos"),
  N_("Take a deep BREATH and relax your shoulders"),
  N_("Get up, move around, and give your EYES a rest"),
  N_("Don't worry, the videos will WAIT for you!"),
  N_("Try it now: look at something FAR AWAY for 20 seconds"),
  N_("Watch time: {time}. Recommended next: fresh AIR"),
  N_("Free tip, no sign-up needed: stand up and STRETCH"),
  N_("Wait, don't skip this one: it's about a glass of WATER"),
  N_("STRETCH tutorial: stand up, reach up, sit down (30 seconds)"),
  N_("Top 3 things to do right now: stand up, stretch, a glass of WATER"),
  N_("Fun fact: blinking is FREE, and you can do it right now!"),
]);

// Short words drawn large on the thumbnail, in capitals. At most 12 characters in any language.
export const CAPTIONS = Object.freeze([
  N_('BREAK?'), N_('STAND UP!'), N_('WAIT...'), N_('GO OUTSIDE'), N_('WATER?'), N_('STRETCH!'), N_('LOOK UP!'), N_('BLINK!'), N_('PAUSE'), N_('FRESH AIR'), N_('TEA TIME'), N_('WALK?'), N_('BREAK TIME'),
  N_('SNACK TIME'), N_('HELLO?'),
]);

const pick = (list, rand) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];

/**
 * Random title in the language that is set, with {time} replaced by the watched time in words.
 * @param {() => number} rand returns a number in [0, 1)
 */
export function pickTitle(rand, seconds) {
  return t(pick(TITLES, rand), { time: formatDuration(seconds) });   // i18n-dynamic: TITLES entries are marked with N_
}

/** Random thumbnail caption in the language that is set. */
export function pickCaption(rand) {
  return t(pick(CAPTIONS, rand));   // i18n-dynamic: CAPTIONS entries are marked with N_
}
