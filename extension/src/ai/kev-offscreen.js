// Hidden page that hosts the local model: it runs Kev-0.6B (kev-runtime.js) and the downloader worker
// (kev-download-worker.js). It is an offscreen document because the service worker stops after 30 seconds without work
// and cannot load the runtime's module files, and a settings page exists only while it is open. The service worker
// closes this page after the model has been idle for a few minutes.
//
// Messages arrive through chrome.runtime. Every operation except `status` and `pic-status` is accepted from the
// extension's service worker only, so a web page or content script cannot ask this page anything or start, stop or
// delete a download.
//   {target: 'kev-offscreen', op: 'ask', kind, question, levels, text}   -> {p} | {p: null, error}
//   {target: 'kev-offscreen', op: 'download', set, base?} | 'pause' | 'cancel' | 'prepare-delete' | 'unload'
//   {target: 'kev-offscreen', op: 'status'}                               -> {job, runtime, pic}  (any extension page)
//   Picture models (pic-host.js, same page): op 'pic-ask' | 'pic-download' | 'pic-pause' | 'pic-cancel' |
//   'pic-delete' | 'pic-unload' (service worker only) and 'pic-status' (any extension page)
// Announcements this page sends to the service worker and to an open settings page:
//   {type: 'kev-progress', job, runtime}   {type: 'pic-progress', job, runtime}
//   {type: 'kev-idle'}   neither model is in use, so the page may be closed
import { createHost } from './kev-host.js';

const SW_URL = chrome.runtime.getURL('src/background/service-worker.js');
const EXT_BASE = chrome.runtime.getURL('');

const send = (msg) => { try { chrome.runtime.sendMessage(msg).catch(() => {}); } catch (e) { /* the extension was reloaded */ } };
const host = createHost({ send });

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'kev-offscreen') return false;            // addressed to another receiver
  const fromExtension = sender && sender.id === chrome.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(EXT_BASE);
  const fromWorker = fromExtension && sender.url === SW_URL;
  if (msg.op === 'status' || msg.op === 'pic-status' ? !fromExtension : !fromWorker) { sendResponse({ error: 'refused' }); return false; }
  host.handle(msg).then(sendResponse, (e) => sendResponse({ p: null, error: String((e && e.message) || e) }));
  return true;
});

host.announce();
