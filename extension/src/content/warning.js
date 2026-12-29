// The warning that covers a video or a page: why it was flagged, "Leave", and a way to see it anyway.
import { t, direction } from '../shared/i18n.js';

/** @param {{title: string, reason: string, anyway: string, onWatch: Function, onLeave: Function}} o texts in the user's language */
export function createOverlay({ title, reason, anyway, onWatch, onLeave }) {
  const host = document.createElement('div');
  host.dataset.vianneyUi = 'overlay';
  host.style.cssText = 'position:fixed;z-index:2147483000;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      .box { box-sizing:border-box; width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center;
             gap:14px; padding:24px; text-align:center; background:#14110d; color:#efe7d6; font:16px/1.5 Georgia, serif; }
      h2 { margin:0; font-size:22px; font-weight:600; }
      p { margin:0; max-width:34em; color:#cbbfa8; }
      .tag { font:600 11px system-ui, sans-serif; letter-spacing:.1em; text-transform:uppercase; color:#e3a0a5; }
      .row { display:flex; gap:10px; flex-wrap:wrap; justify-content:center; margin-top:6px; }
      button { font:600 14px system-ui, sans-serif; padding:9px 16px; border-radius:6px; border:1px solid #e3a0a5; background:transparent; color:#e3a0a5; cursor:pointer; }
      button.primary { background:#e3a0a5; color:#1a1210; }
    </style>
    <div class="box" role="alertdialog" aria-label="Vianney Content Blocker" dir="${direction()}">
      <div class="tag">Vianney Content Blocker</div>
      <h2></h2>
      <p class="why"></p>
      <div class="row"><button class="primary leave"></button><button class="watch"></button></div>
    </div>`;
  root.querySelector('h2').textContent = title;
  root.querySelector('.why').textContent = reason;
  root.querySelector('.leave').textContent = t('Leave');
  root.querySelector('.watch').textContent = anyway;
  root.querySelector('.leave').addEventListener('click', onLeave);
  root.querySelector('.watch').addEventListener('click', onWatch);
  return host;
}
