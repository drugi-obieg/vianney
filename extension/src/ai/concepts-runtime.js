// Compares the vector of a picture with the vectors of the descriptions (core/concepts.js).
import { BYTES, COUNT, DIM } from './concept-vectors.js';

// The temperature SigLIP 2 learned for its scores (exp of `logit_scale` in the weights). It only sets how sharply the
// softmax prefers the best description, not their order.
export const SCALE = 112.67;

let table = null;

/** The vectors of the descriptions, each of length 1. */
export function vectorsOf() {
  if (table) return table;
  const bin = atob(BYTES);
  if (bin.length !== COUNT * DIM) throw new Error('concept-vectors.js is damaged');
  table = Array.from({ length: COUNT }, (_, r) => {
    const v = new Float32Array(DIM);
    for (let i = 0; i < DIM; i++) v[i] = (bin.charCodeAt(r * DIM + i) << 24) >> 24;   // back to a signed byte
    return unit(v);
  });
  return table;
}

function unit(v) {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
}

/** One score (a logit) per description for the vector the picture half of the model returned. */
export function conceptLogits(vector) {
  if (vector.length !== DIM) throw new Error(`the picture vector has ${vector.length} numbers instead of ${DIM}`);
  const p = unit(Float32Array.from(vector));
  return vectorsOf().map((c) => { let s = 0; for (let i = 0; i < DIM; i++) s += c[i] * p[i]; return s * SCALE; });
}
