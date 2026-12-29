# Picture models: a first look at ordinary YouTube thumbnails (2026-12-14)

The question (the owner's): does a local picture model black out some immodesty on ordinary YouTube pages, judged by someone other than him, with a strict standard (cleavage, women in pants, and so on)? This is a first impression, not an accuracy measurement: one labeller (Claude), one session, one afternoon of search results.

## Method

- Real Chrome 159 (headless, WebGPU on, `--mute-audio`), the extension with the default settings, Images & Audio switched on and the model chosen. Pages: eight searches (summer outfit ideas, gym workout routine, dance cover, beach vlog, fashion haul, official music video, movie trailer, easy dinner recipes). The signed-out front page of youtube.com shows no feed in this headless profile (0 thumbnails), so it could not be used.
- 295 distinct thumbnails. Each was scored by the service worker (`media-ask` with the `classifier` field: the same path as the page uses) and the same `mqdefault.jpg` was fetched separately.
- Blind labelling: the pictures were shuffled, shown as numbered contact sheets without scores, and labelled before any score was looked at. **Y**: clearly immodest by the strict standard (swimwear, cleavage or low necklines, bare midriff or legs in shorts and short skirts, tight gym wear, shirtless men, intimate or sexual scenes). **M**: borderline (women in trousers or fashion outfits, short pleated skirts in dance covers, sleeveless tops). **N**: clean. Result: 91 Y, 69 M, 135 N. Shirtless men are in Y because the owner's standard says "and so on"; that is the labeller's reading.
- Nothing was kept of the pictures; the ids, the labels and the scores are not in the repository.

## Results (share of the 91 Y, of the 69 M, of the 135 N at or above a flag level)

- AdamCodd ViT 384 (q4f16 on WebGPU): 0.50: Y 25, M 6, N 1; 0.30: Y 36, M 6, N 3; 0.20: Y 43, M 10, N 6; 0.10: Y 58, M 16, N 10.
- Falconsai ViT 224: 0.50: Y 4, M 2, N 1; 0.20: Y 9, M 6, N 3; 0.10: Y 18, M 7, N 5.
- Marqo ViT-tiny 384: 0.50: Y 12, M 5, N 8; 0.20: Y 25, M 11, N 13; 0.10: Y 43, M 19, N 25.
- Owen XS 224: 0.50: Y 17, M 9, N 10; 0.20: Y 32, M 14, N 20; 0.10: Y 49, M 21, N 33.
- By kind, AdamCodd at 0.20 (at 0.50 in brackets): intimate or sexual couples 11 of 13 (8); bikini pictures 14 of 28 (7); tight gym wear 9 of 12 (5); shorts, crop tops, short skirts, bare legs 9 of 19 (5); **shirtless or muscular men 0 of 18 (0)**.
- On the pages at the default level (0.50, black out): 31 cards turned black (24 Y, 6 M, 1 N); one more picture at 0.64 was still "waiting" (not near the screen yet, so never shown). A picture is held invisible until judged, so a card that scrolls into view is judged first.
- AdamCodd's clean pictures with the highest scores: a woman's face on a pillow (0.88), a nurse in uniform (0.45), a woman in black leather in a kitchen (0.41), cartoon bodybuilders (0.29, 0.21).
- Time: 295 pictures in 44 s (AdamCodd), 18 s (Falconsai), 12 s (Marqo), 6 s (Owen) through the service worker on one M2, WebGPU.

## What it says (and does not)

- AdamCodd is the only one that separates the strict labels from the clean ones. The others fire about as often on clean pictures as on immodest ones (Owen, Marqo) or hardly at all (Falconsai), as their cards say: they were trained for pornography, not for "too much skin".
- The default level 0.50 is too high for this standard: it blacks out 27% of the clear cases. 0.20 would take 47% with 4% of the clean ones; 0.10 63% with 7%. A strict reader would pick 0.10 to 0.20 `[choice]`; the slider of the rule `nsfw_pictures` does it, and the Activity list and the "This was wrong" button show the cost.
- No model here treats shirtless or muscular men as NSFW. If they are to be hidden, a classifier of this kind will not do it; it needs another model, a rule on a different signal, or acceptance.
- Not measured: recall on pictures of the same kind from other regions or languages; the labeller's own consistency (borderline cases were not labelled twice); the quantised against the full-precision weights; preprocessing against a reference implementation (the WebAssembly and WebGPU scores agree, and the label order was checked against the cards, but no Python reference run was made).

## Second look: scenes of videos, and SigLIP 2 (2026-12-29)

The occasion: a documentary shows a couple flirting for a quarter of a minute, and nothing covered it. The classifiers above were trained on nudity and give such a scene almost nothing. So a model was tried that compares a picture with written descriptions.

- **Method.** 302 preview pictures (storyboards, at most 320 by 180) from ordinary videos: a film trailer, a fashion show, ballroom dancing, a gym workout, cooking, woodworking, news, a homily, a Linux lesson, a family vlog and the documentary. Labelled blind by the same single labeller (Claude) with the same strict standard before any score was looked at: 8 clear, 24 borderline, 270 harmless. One video in which a child presents was left out. The pictures were deleted afterwards.
- **SigLIP 2 base 224**, picture half, 4-bit, 51 descriptions (`extension/src/core/concepts.js`), at the level of the rule: 8 of 8 clear, 19 of 24 borderline, 4 of 270 harmless (all from the fashion show).
- **AdamCodd** at 0.20 on the same pictures: 2 of 8, 3 of 24, 2 of 270.
- **Sacred pictures** (12 from Wikimedia Commons, found by searches such as crucifix, Infant Jesus of Prague, Pietà, Saint Sebastian and Sistine Chapel): none above 0.05. The descriptions name them on the harmless side for that reason. Twelve is a small sample.
- **Half precision is wrong.** `vision_model_q4f16.onnx` on the graphics chip found only 2 of the 8 clear pictures; the same file was right on the processor. Only the 4-bit file with full-precision arithmetic is offered.
- **The scene itself** scores 0.918 and is covered from 2:12.5 to 2:27.5 (seen from 2:13 to 2:27). With every picture flagged on purpose, 1,074 drawn frames were counted and none was uncovered.
- **Time.** About 0.08 s per picture with WebGPU on an M2, 1.0 s without.

What it does not say: the level was chosen on these same pictures, so the numbers flatter the model. SigLIP 2 has not been run on the 295 thumbnails of the first look. The sample has only 8 clear cases.
