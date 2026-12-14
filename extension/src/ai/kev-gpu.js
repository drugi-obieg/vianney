// Probes the WebGPU adapter. The offscreen document uses it to choose how the model runs, and the settings page uses
// it to show the download size this computer needs before anything is downloaded.

/**
 * Reports what the graphics adapter offers.
 * @returns {Promise<{webgpu: boolean, f16: boolean}>} `webgpu`: an adapter was found; `f16`: it offers `shader-f16`,
 *   which the half-precision files need
 */
export async function probeGpu() {
  try {
    if (!self.navigator || !navigator.gpu) return { webgpu: false, f16: false };
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { webgpu: false, f16: false };
    return { webgpu: true, f16: adapter.features.has('shader-f16') };
  } catch (e) {
    return { webgpu: false, f16: false };
  }
}
