// Layered local models: the first model that can answer does; when its answer is unsure,
// the next model (if any) is asked as well.
//
// There is one layer: Kev-0.6B, the model that runs everywhere (in the browser, on WebGPU or WASM).
// The layering also provides the `steps` and `via` of an answer, and lets a second model be added behind Kev.
// A layer that cannot answer (not downloaded, an error) is skipped.
//
// "Unsure" is a first answer strictly between UNSURE_LOW and UNSURE_HIGH. Both values are chosen, not measured;
// to be fitted on the project's labeled set (plan.md section 8).
// They are parameters, so settings or tests can move them.
// When two models answered, the result is the mean of both answers. It flags only when both lean
// the same way far enough, whatever the rule's sensitivity.

export const UNSURE_LOW = 0.35;
export const UNSURE_HIGH = 0.65;

/** True when a first answer is unsure, i.e. strictly between `low` and `high`. */
export function isUnsure(p, low = UNSURE_LOW, high = UNSURE_HIGH) {
  return typeof p === 'number' && p > low && p < high;
}

/**
 * Asks the layers in order of preference and combines their answers.
 * @param {{name: string, available: boolean, ask: () => Promise<{p: number|null, error?: string}>}[]} layers in the order of preference
 * @returns {Promise<{p: number|null, via?: string, error?: string, steps: {model: string, p: number|null, error: string|null}[]}>}
 */
export async function askLayered(layers, { low = UNSURE_LOW, high = UNSURE_HIGH } = {}) {
  const steps = [];
  let first = null;      // {name, p} of the first layer that answered
  for (const layer of layers) {
    if (!layer || !layer.available) continue;
    let r;
    try { r = await layer.ask(); } catch (e) { r = { p: null, error: String((e && e.message) || e) }; }
    const p = r && typeof r.p === 'number' && Number.isFinite(r.p) ? Math.min(1, Math.max(0, r.p)) : null;
    steps.push({ model: layer.name, p, error: p === null ? ((r && r.error) || 'no answer') : null });
    if (p === null) continue;                                     // no answer: try the next layer
    if (!first) {
      first = { name: layer.name, p };
      if (!isUnsure(p, low, high)) return { p, via: layer.name, steps };   // sure: no second opinion
      continue;
    }
    return { p: (first.p + p) / 2, via: `${first.name}+${layer.name}`, steps };
  }
  if (first) return { p: first.p, via: first.name, steps };       // unsure, but no other layer answered: the first stands
  return { p: null, error: (steps.find((s) => s.error) || {}).error || 'unavailable', steps };
}
