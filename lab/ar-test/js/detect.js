/* Picks the AR path for this device. Override for testing with ?engine=webxr|8thwall|quicklook|sceneviewer|preview */

const IN_APP = /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Snapchat|TikTok|musical_ly|BytedanceWebview|LinkedInApp|Pinterest|Twitter|Line\//i;

function withTimeout(p, ms, fallback) {
  return Promise.race([p, new Promise((r) => setTimeout(() => r(fallback), ms))]);
}

export async function detect() {
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const mobile = isIOS || isAndroid;
  const inApp = IN_APP.test(ua) || (isAndroid && /; wv\)/.test(ua));

  let webxr = false;
  if (navigator.xr && navigator.xr.isSessionSupported) {
    try { webxr = await withTimeout(navigator.xr.isSessionSupported('immersive-ar'), 3000, false); } catch { webxr = false; }
  }
  let webgl2 = false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    webgl2 = !!gl;
    if (gl) { const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); }
  } catch { webgl2 = false; }
  const camera = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext;
  const a = document.createElement('a');
  const quickLook = !!(a.relList && a.relList.supports && a.relList.supports('ar'));

  let path;
  if (webxr) path = 'webxr';
  else if (mobile && webgl2 && camera) path = '8thwall';
  else if (isIOS && quickLook) path = 'quicklook';
  else if (isAndroid) path = 'sceneviewer';
  else path = 'preview';

  const forced = new URLSearchParams(location.search).get('engine');
  if (['webxr', '8thwall', 'quicklook', 'sceneviewer', 'preview'].includes(forced)) path = forced;

  return { path, isIOS, isAndroid, mobile, inApp, webxr, webgl2, camera, quickLook, forced: !!forced };
}
