/* Simple-preview fallbacks: the operating system's own AR viewers.
   These place the model on the ground; they cannot cut a hole in it, so the model is the coping, the water surface at the
   waterline and the water feature (no visible interior). Scale is locked in both. */

import { MODEL_FILES } from '../config.js';

const abs = (p) => new URL('../../' + p, import.meta.url).href;

/** iPhone: AR Quick Look. Must be called from a tap. */
export function openQuickLook() {
  const a = document.createElement('a');
  a.rel = 'ar';
  a.href = abs(MODEL_FILES.usdz) + '#allowsContentScaling=0';
  a.appendChild(document.createElement('img'));   // Quick Look requires an <img> child
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Android: Google Scene Viewer through an intent URL. Must be called from a tap. */
export function openSceneViewer(title) {
  const file = encodeURIComponent(abs(MODEL_FILES.glb));
  const back = encodeURIComponent(location.href);
  const q = `file=${file}&mode=ar_preferred&resizable=false&title=${encodeURIComponent(title)}`;
  location.href = `intent://arvr.google.com/scene-viewer/1.0?${q}#Intent;scheme=https;package=com.google.android.googlequicksearchbox;`
    + `action=android.intent.action.VIEW;S.browser_fallback_url=${back};end;`;
}
