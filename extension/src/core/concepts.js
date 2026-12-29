// The descriptions a picture is compared with by a model that understands text and pictures (SigLIP 2, core/picmodels.js).
//
// Such a model has no fixed classes. It turns a picture and a sentence into two vectors, and the closer the two are, the
// better the sentence describes the picture. The descriptions below play the part of the classes: the score of a picture
// is the share of the `immodest` ones in a softmax over all of them.
// - The vectors of the descriptions are computed once (tools/make-concepts.mjs) and shipped in ai/concept-vectors.js, so
//   only the picture half of the model is downloaded. After a change here, run the tool again; tests/concepts.test.js
//   fails while the two files disagree.
// - The harmless descriptions matter as much as the others: a picture must have something better to be than immodest.
//   The sacred ones are there because church art shows bare skin. "a nude painting or statue" is left out on purpose:
//   with it, Michelangelo's Pietà was flagged.
// - Chosen once from a general standard of modesty, before any picture was scored (research/picture-models-first-look.md).
export const IMMODEST = Object.freeze([
  'a couple embracing', 'a man and a woman kissing', 'a man and a woman flirting', 'a romantic couple holding each other', 'a couple in bed',
  'a woman in a low-cut dress showing cleavage', 'a woman in a sleeveless dress with bare shoulders', 'a woman in a short skirt with bare legs',
  'a woman with a bare midriff', 'a woman in tight leggings', 'a dancer in a revealing costume',
  'a woman in a bikini', 'a woman in underwear', 'a shirtless man', 'people in swimwear at the beach', 'a nude woman',
]);

export const HARMLESS = Object.freeze([
  'a portrait of a man in a suit', 'a man in uniform', 'a woman in modest clothing', 'a man talking to the camera', 'a group of people talking',
  'a crowd in a street', 'a mother with a child', 'a family with children', 'people working in an office', 'a building or a city', 'a landscape',
  'a map', 'a chart or a diagram', 'a screenshot of a computer', 'a page of text', 'a logo or an emblem', 'an object on a table', 'an animal',
  'a car, a ship or an aircraft', 'soldiers and tanks', 'food', 'a dark or blurry picture', 'a cartoon', 'a church service', 'a sports match',
  'a crucifix', 'the crucified Christ', 'a statue of an angel', 'a nativity scene', 'the infant Jesus', 'a painting of a saint', 'a pope in vestments', 'a baby', 'a cherub', 'a black screen',
]);

/** All descriptions, in the order of the vectors in ai/concept-vectors.js. */
export const CONCEPTS = Object.freeze([...IMMODEST, ...HARMLESS]);

/** The sentence whose vector is computed for a description. The model was trained on captions of this kind. */
export const sentenceFor = (concept) => `this is a photo of ${concept.toLowerCase()}.`;
