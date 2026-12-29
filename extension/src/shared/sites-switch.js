// Switches the checks on other websites on or off, together with the browser's permission. Used by the settings page and the
// history report.
import { SITES_PERMISSION } from '../core/sites.js';

/**
 * Must be called directly from a click: the browser grants a permission request only then, so it is made before any await.
 * Switching off gives the access back.
 * @param {(enabled: boolean) => Promise<void>} save
 * @returns {Promise<boolean>} whether the browser gives access
 */
export async function switchSites(on, save) {
  const asked = on ? chrome.permissions.request(SITES_PERMISSION) : null;
  let allowed = false;
  if (on) { try { allowed = await asked; } catch (e) { allowed = await chrome.permissions.contains(SITES_PERMISSION).catch(() => false); } }
  await save(on && allowed);
  if (!on) await chrome.permissions.remove(SITES_PERMISSION).catch(() => {});
  return allowed;
}
