/* iPhone path (and Android phones without WebXR): the 8th Wall XR Engine, self-hosted from /lab/ar-test/vendor/8thwall,
   unmodified, under the Niantic Spatial XR Engine License (vendor/8thwall/LICENSE).
   Camera-based SLAM with absolute (metric) scale; the ground is the plane y = 0 of the engine's world. */

import * as THREE from 'three';

const ENGINE_URL = new URL('../../vendor/8thwall/xr.js', import.meta.url).href;
let loading = null;

/** Starts downloading the engine (about 2.2 MB compressed). Safe to call early and more than once. */
export function preloadEighthWall() {
  if (window.XR8) return Promise.resolve(window.XR8);
  if (loading) return loading;
  window.THREE = THREE;   // the engine's three.js module reads window.THREE
  loading = new Promise((resolve, reject) => {
    window.addEventListener('xrloaded', () => resolve(window.XR8), { once: true });
    const s = document.createElement('script');
    s.src = ENGINE_URL;
    s.async = true;
    s.setAttribute('data-preload-chunks', 'slam');
    s.onerror = () => { loading = null; reject(new Error('Could not load the AR engine')); };
    document.head.appendChild(s);
  });
  return loading;
}

export async function startEighthWall({ overlay, content, uniforms, onFrame, onStatus, allowDesktop = false }) {
  const XR8 = await preloadEighthWall();
  const canvas = document.createElement('canvas');
  canvas.className = 'xr-canvas';
  overlay.parentNode.insertBefore(canvas, overlay);
  // full-window canvas at up to 2x pixel density (3x on iPhones costs frame rate for little visible gain)
  const fit = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  };
  fit();
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', fit);

  let reticle = null, three = null, lastT = 0, started = false;
  const info = { exposure: null };
  const ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();

  const caps = { engine: '8thwall', occlusion: false, screenshot: true, anchors: false, domOverlay: true };

  const ready = new Promise((resolve, reject) => {
    const module = {
      name: 'afterhours-pool',
      onStart: () => {
        three = XR8.Threejs.xrScene();
        const { scene, camera, renderer } = three;
        scene.add(content);
        camera.near = 0.02; camera.far = 200; camera.updateProjectionMatrix();
        camera.position.set(0, 1.5, 0);
        XR8.XrController.updateCameraProjectionMatrix({ origin: camera.position, facing: camera.quaternion });
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        scene.onBeforeRender = (r) => r.clearStencil();   // the engine clears depth each frame, not stencil
        const attrs = renderer.getContext().getContextAttributes() || {};
        onStatus({ stencil: attrs.stencil !== false });
        started = true;
        resolve();
      },
      onUpdate: ({ processCpuResult }) => {
        if (!three) return;
        const reality = processCpuResult && processCpuResult.reality;
        if (reality && reality.lighting) info.exposure = reality.lighting.exposure;
        // floor under the screen center: the engine's ground plane
        reticle = null;
        ray.setFromCamera({ x: 0, y: 0 }, three.camera);
        if (ray.ray.intersectPlane(ground, hit) && hit.distanceTo(ray.ray.origin) < 30) reticle = { position: hit.clone() };
        const t = performance.now();
        const dt = lastT ? Math.min((t - lastT) / 1000, 0.1) : 0; lastT = t;
        onFrame(dt, t / 1000, info);
      },
      onCameraStatusChange: ({ status }) => {
        onStatus({ camera: status });
        if (status === 'failed' && !started) reject(Object.assign(new Error('Camera permission was denied'), { name: 'NotAllowedError' }));
      },
      onException: (e) => {
        const err = e instanceof Error ? e : new Error(typeof e === 'object' ? JSON.stringify(e) : String(e));
        if (e && e.type === 'permission') err.name = /device(orientation|motion)/.test(e.permission) ? 'MotionDenied' : 'NotAllowedError';
        if (!started) reject(err); else onStatus({ error: err });
      },
      listeners: [{ event: 'reality.trackingstatus', process: ({ detail }) => onStatus({ tracking: detail.status, reason: detail.reason }) }],
    };

    XR8.XrController.configure({ scale: 'absolute', enableLighting: true });
    XR8.CanvasScreenshot.configure({ maxDimension: 2048, jpgCompression: 90 });
    XR8.addCameraPipelineModules([
      XR8.GlTextureRenderer.pipelineModule(),
      XR8.Threejs.pipelineModule(),
      XR8.XrController.pipelineModule(),
      XR8.CanvasScreenshot.pipelineModule(),
      module,
    ]);
    XR8.run({
      canvas,
      webgl2: true,
      glContextConfig: { stencil: true, antialias: true, preserveDrawingBuffer: true },
      allowedDevices: allowDesktop ? XR8.XrConfig.device().ANY : XR8.XrConfig.device().MOBILE_AND_HEADSETS,
      cameraConfig: { direction: XR8.XrConfig.camera().BACK },
    });
  });

  try { await ready; }
  catch (e) {
    try { XR8.stop(); XR8.clearCameraPipelineModules(); } catch { /* not running */ }
    window.removeEventListener('resize', fit); window.removeEventListener('orientationchange', fit);
    canvas.remove(); throw e;
  }

  return {
    caps,
    renderer: three.renderer,
    getReticle: () => reticle,
    getCamera: () => three.camera,
    bindRoot() {},
    holdPose() {},
    commitPose() {},        // the engine's world frame is the anchor
    clearAnchor() {},
    setOcclusion() {},
    capture() {
      return XR8.CanvasScreenshot.takeScreenshot()
        .then((b64) => fetch('data:image/jpeg;base64,' + b64).then((r) => r.blob()))
        .catch(() => null);
    },
    async stop() {
      try { XR8.stop(); XR8.clearCameraPipelineModules(); } catch { /* already stopped */ }
      if (three) three.scene.remove(content);
      window.removeEventListener('resize', fit);
      window.removeEventListener('orientationchange', fit);
      canvas.remove();
    },
  };
}
