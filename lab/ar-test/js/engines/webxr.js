/* Android path: native WebXR immersive-ar (ARCore under Chrome).
   Hit-test for the floor, anchors to hold the pool in place, DOM overlay for the UI, optional light estimation,
   CPU depth for ground-aware occlusion, and camera access for screenshots that include the camera image.
   Depth is requested as 'cpu-optimized' on purpose: three.js applies GPU depth to everything, which would hide
   the whole pool interior behind the real ground. */

import * as THREE from 'three';

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

export async function startWebXR({ overlay, content, uniforms, onFrame, onStatus }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local');
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.className = 'xr-gl';
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.add(content);
  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.02, 200);

  // Feature sets, most capable first. A rejected request (unknown option on an older Chrome) falls through.
  const base = { requiredFeatures: ['hit-test'], domOverlay: { root: overlay } };
  const attempts = [
    { ...base, optionalFeatures: ['dom-overlay', 'anchors', 'light-estimation', 'camera-access', 'depth-sensing'],
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] } },
    { ...base, optionalFeatures: ['dom-overlay', 'anchors', 'light-estimation', 'camera-access'] },
    { ...base, optionalFeatures: ['dom-overlay'] },
  ];
  let session = null, lastErr = null;
  for (const opts of attempts) {
    try { session = await navigator.xr.requestSession('immersive-ar', opts); break; }
    catch (e) { lastErr = e; if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) break; }
  }
  if (!session) { renderer.dispose(); renderer.domElement.remove(); throw lastErr || new Error('WebXR session failed'); }

  const features = new Set(session.enabledFeatures || []);
  const has = (f) => features.size === 0 || features.has(f);   // older Chrome doesn't expose enabledFeatures
  await renderer.xr.setSession(session);
  const viewerSpace = await session.requestReferenceSpace('viewer');
  const hitSource = await session.requestHitTestSource({ space: viewerSpace });

  let lightProbe = null;
  if (has('light-estimation') && session.requestLightProbe) {
    try { lightProbe = await session.requestLightProbe(); } catch { lightProbe = null; }
  }

  const depthOK = features.has('depth-sensing') && session.depthUsage === 'cpu-optimized';
  const caps = {
    engine: 'webxr',
    occlusion: depthOK,
    screenshot: features.has('camera-access') && typeof XRWebGLBinding !== 'undefined',
    anchors: has('anchors'),
    domOverlay: !!session.domOverlayState,
  };

  // state
  let reticle = null, anchor = null, pendingAnchor = null, holding = false, occlusionOn = depthOK;
  let captureResolve = null, frameNo = 0, lastT = 0, stencilChecked = false, ended = false;
  const info = { light: null };
  const probeSH = new THREE.SphericalHarmonics3();

  // depth grid (screen-aligned; row 0 = top of view)
  let grid = null;
  function updateDepth(frame, refSpace) {
    const pose = frame.getViewerPose(refSpace);
    const view = pose && pose.views[0];
    if (!view) return;
    let di = null;
    try { di = frame.getDepthInformation(view); } catch { di = null; }
    if (!di) return;
    const bl = session.renderState.baseLayer;
    const vw = bl ? bl.framebufferWidth : window.innerWidth, vh = bl ? bl.framebufferHeight : window.innerHeight;
    const gw = 48, gh = Math.max(16, Math.round(48 * vh / vw));
    if (!grid || grid.w !== gw || grid.h !== gh) {
      const data = new Uint16Array(gw * gh);
      const tex = new THREE.DataTexture(data, gw, gh, THREE.RedFormat, THREE.HalfFloatType);
      tex.magFilter = tex.minFilter = THREE.LinearFilter;
      grid = { w: gw, h: gh, data, tex };
      uniforms.uDepthTex.value = tex;
    }
    for (let r = 0; r < gh; r++) for (let c = 0; c < gw; c++) {
      let m = 0;
      try { m = di.getDepthInMeters((c + 0.5) / gw, (r + 0.5) / gh); } catch { m = 0; }
      grid.data[r * gw + c] = THREE.DataUtils.toHalfFloat(m);
    }
    grid.tex.needsUpdate = true;
    uniforms.uViewSize.value.set(vw, vh);
  }

  function applyLight(frame) {
    if (!lightProbe) return;
    const est = frame.getLightEstimate(lightProbe);
    if (!est) return;
    const d = est.primaryLightDirection, i = est.primaryLightIntensity;
    probeSH.fromArray(est.sphericalHarmonicsCoefficients);
    const amb = new THREE.Color(); probeSH.getIrradianceAt(new THREE.Vector3(0, 1, 0), amb);
    info.light = { dir: new THREE.Vector3(d.x, d.y, d.z), intensity: new THREE.Color(i.x, i.y, i.z), ambient: amb };
  }

  function placeFromAnchor(frame, refSpace, root) {
    if (!anchor || holding || !frame.trackedAnchors || !frame.trackedAnchors.has(anchor)) return;
    const ap = frame.getPose(anchor.anchorSpace, refSpace);
    if (!ap) return;
    _m.fromArray(ap.transform.matrix).decompose(_p, _q, _s);
    _e.setFromQuaternion(_q, 'YXZ');
    root.position.copy(_p);
    root.rotation.set(0, _e.y, 0);
  }

  let rootRef = null;
  renderer.setAnimationLoop((t, frame) => {
    if (!frame || ended) return;
    const refSpace = renderer.xr.getReferenceSpace();
    const dt = lastT ? Math.min((t - lastT) / 1000, 0.1) : 0; lastT = t;

    // floor under the screen center
    reticle = null;
    const hits = frame.getHitTestResults(hitSource);
    if (hits.length) {
      const pose = hits[0].getPose(refSpace);
      if (pose) {
        _m.fromArray(pose.transform.matrix);
        const up = new THREE.Vector3().setFromMatrixColumn(_m, 1).normalize();
        if (up.y > 0.8) reticle = { position: new THREE.Vector3().setFromMatrixPosition(_m) };
      }
    }

    if (pendingAnchor && frame.createAnchor) {
      const { p, yaw } = pendingAnchor; pendingAnchor = null;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
      frame.createAnchor(new XRRigidTransform({ x: p.x, y: p.y, z: p.z }, { x: q.x, y: q.y, z: q.z, w: q.w }), refSpace)
        .then((a) => { if (anchor) anchor.delete(); anchor = a; })
        .catch(() => {});
    }
    if (rootRef) placeFromAnchor(frame, refSpace, rootRef);
    applyLight(frame);
    if (occlusionOn && depthOK && (frameNo++ % 2 === 0)) updateDepth(frame, refSpace);

    onFrame(dt, t / 1000, info);
    renderer.render(scene, camera);

    if (!stencilChecked) {
      stencilChecked = true;
      const gl = renderer.getContext();
      let bits = 8;
      try { bits = gl.getParameter(gl.STENCIL_BITS); } catch { bits = 8; }
      onStatus({ stencil: bits !== 0 && bits !== null });
    }
    if (captureResolve) { const res = captureResolve; captureResolve = null; res(captureFrame(frame, refSpace)); }
  });

  /* ---------- screenshot: camera image + the same scene, composited off-screen ---------- */
  let capRT = null, outRT = null, quad = null;
  function captureFrame(frame, refSpace) {
    const pose = frame.getViewerPose(refSpace);
    const view = pose && pose.views[0];
    if (!view || !view.camera) return null;
    const camTex = renderer.xr.getCameraTexture(view.camera);
    if (!camTex) return null;
    const w = view.camera.width, h = view.camera.height;
    const sub = renderer.xr.getCamera().cameras[0] || renderer.xr.getCamera();
    const cam = new THREE.PerspectiveCamera();
    cam.matrixAutoUpdate = false; cam.matrixWorldAutoUpdate = false;
    cam.matrixWorld.copy(sub.matrixWorld); cam.matrixWorldInverse.copy(sub.matrixWorldInverse);
    cam.projectionMatrix.copy(sub.projectionMatrix); cam.projectionMatrixInverse.copy(sub.projectionMatrixInverse);

    if (!capRT || capRT.width !== w || capRT.height !== h) {
      capRT && capRT.dispose(); outRT && outRT.dispose();
      capRT = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true, stencilBuffer: true, samples: 4, colorSpace: THREE.SRGBColorSpace });
      outRT = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
    }
    if (!quad) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { tCam: { value: null }, tScene: { value: null }, uFlip: { value: 0 } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `uniform sampler2D tCam; uniform sampler2D tScene; uniform float uFlip; varying vec2 vUv;
          vec3 toSRGB(vec3 c){ return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
          void main(){
            vec3 cam = texture2D(tCam, vec2(vUv.x, uFlip > 0.5 ? 1.0 - vUv.y : vUv.y)).rgb;
            vec4 s = texture2D(tScene, vUv);
            vec3 c = s.a > 0.0 ? clamp(s.rgb / s.a, 0.0, 1.0) : vec3(0.0);
            gl_FragColor = vec4(mix(cam, toSRGB(c), s.a), 1.0);
          }`,
        depthTest: false, depthWrite: false,
      });
      quad = { scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mat };
      quad.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
    }
    const prevRT = renderer.getRenderTarget(), prevClear = renderer.getClearAlpha();
    renderer.xr.enabled = false;
    try {
      renderer.setRenderTarget(capRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.render(scene, cam);
      quad.mat.uniforms.tCam.value = camTex;
      quad.mat.uniforms.tScene.value = capRT.texture;
      quad.mat.uniforms.uFlip.value = new URLSearchParams(location.search).has('camflip') ? 1 : 0;
      renderer.setRenderTarget(outRT);
      renderer.render(quad.scene, quad.cam);
      const px = new Uint8Array(w * h * 4);
      renderer.readRenderTargetPixels(outRT, 0, 0, w, h, px);
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d'), img = ctx.createImageData(w, h), row = w * 4;
      for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      ctx.putImageData(img, 0, 0);
      return canvas;
    } catch (e) {
      console.warn('capture failed', e);
      return null;
    } finally {
      renderer.setRenderTarget(prevRT);
      renderer.setClearAlpha(prevClear);
      renderer.xr.enabled = true;
    }
  }

  session.addEventListener('end', () => { ended = true; onStatus({ ended: true }); });

  return {
    caps,
    renderer,
    getReticle: () => reticle,
    /** the camera used for the last frame (for screen-space raycasts) */
    getCamera: () => { const c = renderer.xr.getCamera(); return (c.cameras && c.cameras[0]) || c; },
    bindRoot(root) { rootRef = root; },
    holdPose(on) { holding = on; },
    commitPose(root) {
      if (!caps.anchors) return;
      if (anchor) { anchor.delete(); anchor = null; }
      pendingAnchor = { p: root.position.clone(), yaw: root.rotation.y };
    },
    clearAnchor() { if (anchor) { anchor.delete(); anchor = null; } pendingAnchor = null; },
    setOcclusion(on) { occlusionOn = on && depthOK; uniforms.uOccl.value = occlusionOn ? 1 : 0; },
    capture() {
      if (!caps.screenshot) return Promise.resolve(null);
      return new Promise((res) => { captureResolve = (canvas) => canvas ? canvas.toBlob(res, 'image/jpeg', 0.92) : res(null); });
    },
    async stop() {
      renderer.setAnimationLoop(null);
      try { if (!ended) await session.end(); } catch { /* already ended */ }
      scene.remove(content);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
