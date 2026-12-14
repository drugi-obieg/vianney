// The words of the break reminder when it is drawn as a video: titles in the manner of video titles, and the short captions that go on its thumbnail.
//
// Everything here is a CHOICE of the writer (nothing is measured). The owner first asked for "random-ish titles like 'You wouldn't BELIEVE what happens if you take a BREAK NOW!',
// basically satirized clickbait titles"; on 2026-12-14 for "a bit less clickbaity, so that we don't produce un-truthful statements there, just a little bit tongue in cheek";
// and the same day, for the strictest reading: "literally true or plain invitations", "no risk of deception in itself". So every title is one of two things:
//   - a TRUE statement (the time watched, which is measured; that a break, water, a stretch and looking into the distance are good things), or
//   - a plain INVITATION to take a break, to stand up, to drink water, to rest the eyes.
// What is not here, and tests/breaktitles.test.js refuses: authorities (doctors, scientists, experts, NASA), results, numbers of people asked, "I tried", "I asked", shock words,
// "you won't believe", and invented framings that are no statement at all but a pretence (news flashes, plot twists, a season finale, a rating, "autoplay in 3, 2, 1", "buffering").
// Only the FORM of a video title is used, lightly: a word in capitals, a "!" or "?", brackets. Also: at most 100 characters once {time} is filled in (YouTube's own limit for a title);
// wholesome, no swearing, nothing about the faith or about saints, no insult to the viewer, and not the words "reminder" or "extension" (nothing visible says what the card is: the
// name of the channel, "Vianney Content Blocker", does, and the card's label for a screen reader).
// {time} stands for how long the user has been watching ("1 hour 7 minutes"); it is filled in once, when the title is picked. The titles are translated (src/i18n): the English wording is the key.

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

// Short words for the picture of the video: big, in capitals, as on a clickbait thumbnail. They are kept short because they are drawn large (at most 12 characters in any language).
export const CAPTIONS = Object.freeze([
  N_('BREAK?'), N_('STAND UP!'), N_('WAIT...'), N_('GO OUTSIDE'), N_('WATER?'), N_('STRETCH!'), N_('LOOK UP!'), N_('BLINK!'), N_('PAUSE'), N_('FRESH AIR'), N_('TEA TIME'), N_('WALK?'), N_('BREAK TIME'),
  N_('SNACK TIME'), N_('HELLO?'),
]);

const pick = (list, rand) => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];

/** One title (in the language that is set), with {time} replaced by the watched time in words. @param {() => number} rand a function that gives a number in [0, 1) */
export function pickTitle(rand, seconds) {
  return t(pick(TITLES, rand), { time: formatDuration(seconds) });   // i18n-dynamic: the titles are marked with N_ above
}

/** One caption for the thumbnail (in the language that is set). */
export function pickCaption(rand) {
  return t(pick(CAPTIONS, rand));   // i18n-dynamic: the captions are marked with N_ above
}
