/* After Hours AR prototype: device routing, placement, gestures, lighting and capture.
   Engines (WebXR, 8th Wall, 3D preview) share one pool scene and one interface; see engines/*.js. */

import * as THREE from 'three';
import { POOL, SUN } from './config.js';
import { buildPool, buildFootprint } from './pool/build-pool.js';
import { detect } from './detect.js';
import { openQuickLook, openSceneViewer } from './engines/fallback.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');

let device = null, engine = null, pool = null, footprint = null, aim = null, content = null, sun = null, hemi = null;
let state = 'idle';            // idle | scanning | placing | placed
let tracking = 'NORMAL', trackingReason = '';
let activeRoot = null;          // the element that hosts the on-screen UI (AR overlay or preview)
let guideTimer = 0;

/* ---------------- scene content ---------------- */
const SUN_DIR = new THREE.Vector3(...SUN.direction).normalize();
const SUN_COL = new THREE.Color(SUN.color), AMB_COL = new THREE.Color(SUN.ambient);

function buildContent(preview) {
  pool = buildPool(THREE, { preview });
  if (params.get('ground') === 'plane') pool.setStencilAvailable(false);
  content = new THREE.Group();
  content.add(pool.root);
  footprint = buildFootprint(THREE, POOL);
  footprint.visible = false;
  content.add(footprint);
  aim = new THREE.Mesh(new THREE.RingGeometry(0.09, 0.12, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#F3EBE1', transparent: true, opacity: 0.95, depthTest: false }));
  aim.renderOrder = 101; aim.visible = false;
  content.add(aim);
  sun = new THREE.DirectionalLight(SUN.color, SUN.intensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera; sc.left = -10; sc.right = 10; sc.top = 10; sc.bottom = -10; sc.near = 1; sc.far = 40;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
  hemi = new THREE.HemisphereLight('#E3EDF4', '#8C7B65', SUN.ambientIntensity);
  content.add(sun, sun.target, hemi);
}

const _tint = new THREE.Color();
function applyLighting(info) {
  const U = pool.uniforms;
  let dir = SUN_DIR, scale = 1;
  _tint.setRGB(1, 1, 1);
  if (info && info.light && info.light.dir.y > 0.15) {       // Android light estimate: real sun direction and tint
    dir = info.light.dir.clone().normalize();
    const c = info.light.intensity, m = Math.max(c.r, c.g, c.b);
    if (m > 0) _tint.setRGB(0.5 + 0.5 * c.r / m, 0.5 + 0.5 * c.g / m, 0.5 + 0.5 * c.b / m);
  }
  if (info && typeof info.exposure === 'number') scale = THREE.MathUtils.clamp(1 + info.exposure * 0.5, 0.6, 1.3);
  U.uSunDir.value.copy(dir);
  U.uSunColor.value.copy(SUN_COL).multiply(_tint).multiplyScalar(0.8);
  U.uAmbient.value.copy(AMB_COL).multiplyScalar(0.55);
  U.uLightScale.value = scale;
  sun.color.copy(SUN_COL).multiply(_tint);
  sun.intensity = SUN.intensity * scale;
  hemi.intensity = SUN.ambientIntensity * scale;
  sun.target.position.copy(pool.root.position);
  sun.position.copy(pool.root.position).addScaledVector(dir, 15);
}

/* ---------------- frame loop (called by the engine before each render) ---------------- */
const _f = new THREE.Vector3();
let fpsAcc = 0, fpsN = 0, fps = 0;
function onFrame(dt, t, info) {
  if (state === 'scanning' || state === 'placing') {
    const r = (tracking === 'NORMAL' || (DEBUG && params.has('forcetrack'))) ? engine.getReticle() : null;
    if (r) {
      // the near coping edge goes where you aim; the pool extends away from you, water feature on the far side
      engine.getCamera().getWorldDirection(_f);
      _f.y = 0;
      if (_f.lengthSq() < 1e-6) _f.set(0, 0, -1);
      _f.normalize();
      footprint.visible = true;
      footprint.rotation.set(0, Math.atan2(-_f.x, -_f.z), 0);
      footprint.position.copy(r.position).addScaledVector(_f, pool.dims.outerW);
      aim.visible = true;
      aim.position.copy(r.position);
      if (state !== 'placing') { state = 'placing'; guide('Tap to place the pool'); }
    } else {
      footprint.visible = false;
      aim.visible = false;
      if (state !== 'scanning') state = 'scanning';
      guide(scanMessage());
    }
  }
  applyLighting(info);
  pool.update(t);
  if (DEBUG) { fpsAcc += dt; fpsN++; if (fpsAcc > 1) { fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; debugInfo(); } }
}

function scanMessage() {
  if (engine && engine.caps.engine === '8thwall') {
    if (tracking !== 'NORMAL') {
      if (trackingReason === 'TOO_MUCH_MOTION') return 'Slow down a little';
      if (trackingReason === 'NOT_ENOUGH_TEXTURE') return 'Point at textured ground: grass, gravel or pavers';
      return 'Move your phone slowly side to side to measure the ground';
    }
  }
  return 'Move your phone slowly to scan the ground';
}

function onStatus(s) {
  if (s.stencil === false && pool) pool.setStencilAvailable(false);
  if (s.stencil !== undefined) debugNote.stencil = s.stencil;
  if (s.tracking) { tracking = s.tracking; trackingReason = s.reason || ''; debugNote.tracking = `${tracking} ${trackingReason}`; }
  if (s.ended) exitAR(true);
  if (s.error) console.warn('engine error', s.error);
}

/* ---------------- placement and gestures ---------------- */
function place() {
  const r = engine.getReticle();
  if (!r || state !== 'placing') return;
  const root = pool.root;
  root.position.copy(footprint.position);
  root.rotation.set(0, footprint.rotation.y, 0);
  root.visible = true;
  footprint.visible = false;
  aim.visible = false;
  state = 'placed';
  engine.commitPose(root);
  if (navigator.vibrate) navigator.vibrate(12);
  $('replace').hidden = false;
  $('shutter').hidden = false;
  guide('Drag to move. Twist with two fingers to rotate.', 5000);
}

function rePlace() {
  engine.clearAnchor();
  pool.root.visible = false;
  state = 'scanning';
  $('replace').hidden = true;
  $('shutter').hidden = true;
  guide(scanMessage());
}

const ray = new THREE.Raycaster(), _plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _hit = new THREE.Vector3();
function groundAt(x, y, planeY) {
  ray.setFromCamera({ x: (x / window.innerWidth) * 2 - 1, y: -(y / window.innerHeight) * 2 + 1 }, engine.getCamera());
  _plane.constant = -planeY;
  return ray.ray.intersectPlane(_plane, _hit) ? _hit.clone() : null;
}

const pts = new Map();
let gesture = null;   // { type: 'drag', off } | { type: 'rotate', a0, yaw0 }
function angleOf() { const [a, b] = [...pts.values()]; return Math.atan2(b.y - a.y, b.x - a.x); }
function beginGesture() {
  if (state !== 'placed') { gesture = null; return; }
  const root = pool.root;
  if (pts.size === 1) {
    const p = [...pts.values()][0], h = groundAt(p.x, p.y, root.position.y);
    gesture = h ? { type: 'drag', off: h.sub(root.position) } : null;
  } else if (pts.size === 2) {
    gesture = { type: 'rotate', a0: angleOf(), yaw0: root.rotation.y };
  } else gesture = null;
  if (gesture) engine.holdPose(true);
}
function endGesture() {
  if (!gesture) return;
  gesture = null;
  engine.holdPose(false);
  engine.commitPose(pool.root);
}
function bindGestures(el) {
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
    if (pts.size <= 2) beginGesture();
  });
  el.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (!gesture) return;
    const root = pool.root;
    if (gesture.type === 'drag' && pts.size === 1) {
      const h = groundAt(p.x, p.y, root.position.y);
      if (h) root.position.set(h.x - gesture.off.x, root.position.y, h.z - gesture.off.z);
    } else if (gesture.type === 'rotate' && pts.size === 2) {
      root.rotation.y = gesture.yaw0 - (angleOf() - gesture.a0);
    }
  });
  const up = (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    pts.delete(e.pointerId);
    const tap = Math.hypot(p.x - p.x0, p.y - p.y0) < 12 && performance.now() - p.t0 < 400;
    if (tap && pts.size === 0 && state === 'placing') { place(); return; }
    endGesture();
    if (pts.size === 1 && state === 'placed') beginGesture();   // lifted one finger of a twist: continue as a drag
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}

/* ---------------- UI helpers ---------------- */
function guide(text, hideAfter = 0) {
  const g = $('guide');
  clearTimeout(guideTimer);
  if (g.textContent !== text) g.textContent = text;
  g.classList.toggle('show', !!text);
  if (hideAfter) guideTimer = setTimeout(() => g.classList.remove('show'), hideAfter);
}
let toastTimer = 0;
function toast(text, ms = 4500) {
  const t = $('toast');
  t.textContent = text;
  (activeRoot || document.body).appendChild(t);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
const debugNote = {};
function debugInfo() {
  if (!DEBUG) return;
  const d = $('debug');
  d.hidden = false;
  d.textContent = [`engine ${engine ? engine.caps.engine : '-'}  ${fps} fps`, `state ${state}`, ...Object.entries(debugNote).map(([k, v]) => `${k} ${v}`),
    engine ? `caps ${Object.entries(engine.caps).filter(([, v]) => v === true).map(([k]) => k).join(' ')}` : ''].join('\n');
}

/* ---------------- screenshot ---------------- */
async function shoot() {
  const fl = $('flash');
  (activeRoot || document.body).appendChild(fl);
  fl.classList.remove('go'); void fl.offsetWidth; fl.classList.add('go');
  const blob = engine ? await engine.capture() : null;
  if (!blob) {
    toast(device.isIOS ? 'Couldn’t capture. Use the side button + volume up to take a screenshot.'
                       : 'Screenshots need camera access on this phone. Use Power + Volume down instead.');
    return;
  }
  const url = URL.createObjectURL(blob);
  const modal = $('shot');
  $('shotImg').src = url;
  (activeRoot || document.body).appendChild(modal);
  modal.hidden = false;
  $('shotSave').onclick = async () => {
    const file = new File([blob], 'after-hours-social-pool.jpg', { type: 'image/jpeg' });
    if (device.isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'After Hours pool' }); return; } catch { /* cancelled */ return; }
    }
    const a = document.createElement('a'); a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
    toast('Saved to Downloads');
  };
  $('shotClose').onclick = () => { modal.hidden = true; URL.revokeObjectURL(url); };
}

/* ---------------- sessions ---------------- */
function requestMotionPermission() {
  // iOS asks for motion access only from a tap, so this runs before anything is awaited.
  const reqs = [];
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) reqs.push(DeviceMotionEvent.requestPermission().catch(() => 'denied'));
  if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) reqs.push(DeviceOrientationEvent.requestPermission().catch(() => 'denied'));
  return Promise.all(reqs);
}

async function startAR(kind) {
  const motion = kind === '8thwall' && device.isIOS ? requestMotionPermission() : Promise.resolve([]);
  buildContent(false);
  pool.root.visible = false;
  const overlay = $('ar');
  overlay.hidden = false;
  activeRoot = overlay;
  document.documentElement.classList.add('in-ar');
  state = 'idle'; tracking = 'NORMAL'; trackingReason = '';
  guide(kind === '8thwall' ? 'Starting the camera…' : 'Starting AR…');
  const opts = { overlay, content, uniforms: pool.uniforms, onFrame, onStatus };
  try {
    if (kind === 'webxr') {
      const { startWebXR } = await import('./engines/webxr.js');
      engine = await startWebXR(opts);
    } else {
      const { startEighthWall } = await import('./engines/eighthwall.js');
      const perms = await motion;
      if (perms.includes('denied')) throw Object.assign(new Error('Motion access was denied'), { name: 'MotionDenied' });
      engine = await startEighthWall({ ...opts, allowDesktop: params.has('desktop') });
      tracking = 'LIMITED'; trackingReason = 'INITIALIZING';
    }
  } catch (e) {
    console.error(e);
    teardownUI();
    showError(kind, e);
    return;
  }
  engine.bindRoot(pool.root);
  if (engine.caps.occlusion) {
    engine.setOcclusion(true);
    const b = $('occl'); b.hidden = false; b.textContent = 'Occlusion on';
  }
  state = 'scanning';
  guide(scanMessage());
  debugInfo();
}

async function startPreviewMode() {
  buildContent(true);
  const wrap = $('previewWrap');
  wrap.hidden = false;
  activeRoot = wrap;
  document.documentElement.classList.add('in-ar');
  const { startPreview } = await import('./engines/preview.js');
  engine = await startPreview({ container: $('previewStage'), content, onFrame, onStatus });
  pool.root.visible = true;
  state = 'placed';
}

function teardownUI() {
  $('ar').hidden = true;
  $('previewWrap').hidden = true;
  for (const id of ['replace', 'shutter', 'occl']) $(id).hidden = true;
  $('shot').hidden = true;
  document.documentElement.classList.remove('in-ar');
  activeRoot = null;
  state = 'idle';
  pts.clear(); gesture = null;
}

async function exitAR(fromEngine = false) {
  const e = engine; engine = null;
  teardownUI();
  if (e && !fromEngine) await e.stop();
  else if (e) { try { await e.stop(); } catch { /* session already gone */ } }
}

function showError(kind, e) {
  const box = $('error');
  const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError' || e.name === 'MotionDenied');
  let msg;
  if (e && e.name === 'MotionDenied') msg = 'AR needs motion access to track your phone. Close Safari completely, reopen this page and tap Allow when asked.';
  else if (denied) msg = 'AR needs camera access. Allow the camera for this site in your browser settings, then try again.';
  else msg = kind === 'webxr' ? 'Live AR couldn’t start on this phone.' : 'Live AR couldn’t start in this browser.';
  $('errorMsg').textContent = msg;
  $('errorSimple').hidden = !(device.isIOS || device.isAndroid);
  box.hidden = false;
}

/* ---------------- landing ---------------- */
const MODE_TEXT = {
  webxr: 'Live AR, tracked by your phone.',
  '8thwall': 'Live AR in your browser. The first launch downloads about 2 MB.',
  quicklook: 'Simple preview: your phone’s AR viewer shows the pool on top of the ground, not set into it.',
  sceneviewer: 'Simple preview: your phone’s AR viewer shows the pool on top of the ground, not set into it.',
  preview: 'Live AR needs a phone. Open this page on your iPhone or Android phone, or view the pool in 3D here.',
};

function launch() {
  if (!device) return;
  $('error').hidden = true;
  switch (device.path) {
    case 'webxr': return startAR('webxr');
    case '8thwall': return startAR('8thwall');
    case 'quicklook': return openQuickLook();
    case 'sceneviewer': return openSceneViewer('After Hours Social Pool');
    default: return startPreviewMode();
  }
}

async function init() {
  bindGestures($('gesture'));
  $('ar').addEventListener('beforexrselect', (e) => e.preventDefault());   // WebXR: our own tap handling
  $('close').onclick = () => exitAR();
  $('pclose').onclick = () => exitAR();
  $('replace').onclick = rePlace;
  $('shutter').onclick = shoot;
  $('pshutter').onclick = shoot;
  $('occl').onclick = () => {
    const on = pool.uniforms.uOccl.value < 0.5;
    engine.setOcclusion(on);
    $('occl').textContent = on ? 'Occlusion on' : 'Occlusion off';
  };
  $('previewBtn').onclick = () => { $('error').hidden = true; startPreviewMode(); };
  $('errorPreview').onclick = () => { $('error').hidden = true; startPreviewMode(); };
  $('errorSimple').onclick = () => (device.isIOS ? openQuickLook() : openSceneViewer('After Hours Social Pool'));
  $('copyLink').onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $('copyLink').textContent = 'Link copied'; } catch { $('copyLink').textContent = location.href; }
  };
  $('launch').onclick = launch;

  device = await detect();
  $('mode').textContent = MODE_TEXT[device.path];
  $('launch').disabled = false;
  $('launch').textContent = device.path === 'preview' ? 'View in 3D' : (device.path === 'quicklook' || device.path === 'sceneviewer') ? 'Open simple preview' : 'Launch AR';
  $('previewBtn').hidden = device.path === 'preview';
  if (device.inApp) $('inapp').hidden = false;
  debugNote.device = `${device.path}${device.forced ? ' (forced)' : ''} webxr:${device.webxr} webgl2:${device.webgl2} ql:${device.quickLook}`;
  if (DEBUG) { $('debug').hidden = false; debugInfo(); }

  // load the AR code in the background so Launch is quick (WebXR must request its session soon after the tap)
  if (device.path === 'webxr') import('./engines/webxr.js');
  if (device.path === '8thwall') {
    const go = () => import('./engines/eighthwall.js').then((m) => m.preloadEighthWall()).catch(() => {});
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2500 }); else setTimeout(go, 1200);
  }
  if (params.get('autostart') === 'preview') startPreviewMode();
}

init();
