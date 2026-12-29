// Downloads the two models by itself, so that nobody has to set anything up: Kev-0.6B for text, the default picture model for
// images. The service worker calls it after the installation, after an update, when the browser starts and when the
// settings page opens, so an interrupted download goes on.
// Hugging Face lets every website and extension read these files, so no permission has to be asked for.
import { chooseSet } from './kev-manifest.js';
import { setupModel } from '../core/picmodels.js';

/** A connection on which 400 MB must not be spent without asking. */
export const metered = (connection) => !!connection && (connection.saveData === true || connection.type === 'cellular');

/**
 * Starts what is missing.
 * @param {{kev: object, pic: object, gpu: {webgpu: boolean, f16: boolean}, settings: object, off?: {kev?: boolean, pic?: boolean}}} d
 *   kev, pic: ai/kev-backend.js and ai/pic-backend.js; off: what the user has stopped or deleted, which is not started again
 * @returns {Promise<string[]>} what was started
 */
export async function startMissing({ kev, pic, gpu, settings, off = {} }) {
  const started = [];
  const running = (job, model) => !!job && ['downloading', 'checking'].includes(job.phase) && (!model || job.model === model);
  if (!off.pic && settings.media.enabled) {                 // first, because it is small
    const id = setupModel(settings);
    const { unsupported, models = {}, job } = await pic.status();
    const stored = models[id] && models[id].stored;
    if (!unsupported && !(stored && stored.complete) && !running(job)) {
      await pic.download(id, stored && stored.partial ? stored.set : pic.setFor(id, gpu), null);
      started.push(id);
    }
  }
  if (!off.kev && settings.ai.enabled) {
    const wanted = chooseSet(gpu).set;
    const { unsupported, stored, job } = await kev.status(wanted);
    if (!unsupported && !(stored && stored.complete) && !running(job)) {
      await kev.download(stored && stored.partial ? stored.set : wanted, null);
      started.push('kev');
    }
  }
  return started;
}
