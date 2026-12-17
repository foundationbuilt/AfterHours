/* 3D preview (not AR): orbit around the pool set into a gravel yard. For desktops, and for phones that can't run AR.
   Uses the same pool, materials and in-ground stencil mask as the AR paths. */

import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/addons/OrbitControls.js';

export async function startPreview({ container, content, onFrame, onStatus }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.className = 'preview-gl';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#CFDDE6');
  scene.fog = new THREE.Fog('#CFDDE6', 25, 60);
  scene.add(content);
  const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 200);
  const params = new URLSearchParams(location.search);
  const view = (params.get('view') || '').split(',').map(Number);
  if (view.length === 3 && view.every(Number.isFinite)) camera.position.set(...view);
  else camera.position.set(6.5, 3.2, 9);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, -0.6, 0);
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 2; controls.maxDistance = 30;
  controls.enableDamping = true;
  controls.update();

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  resize();
  const ro = new ResizeObserver(resize); ro.observe(container);

  const gl = renderer.getContext();
  onStatus({ stencil: (gl.getContextAttributes() || {}).stencil !== false });

  let lastT = 0;
  renderer.setAnimationLoop((t) => {
    const dt = lastT ? Math.min((t - lastT) / 1000, 0.1) : 0; lastT = t;
    controls.update();
    onFrame(dt, t / 1000, {});
    renderer.render(scene, camera);
  });

  return {
    caps: { engine: 'preview', occlusion: false, screenshot: true, anchors: false, domOverlay: true },
    renderer,
    getReticle: () => null,
    getCamera: () => camera,
    bindRoot() {}, holdPose() {}, commitPose() {}, clearAnchor() {}, setOcclusion() {},
    capture: () => new Promise((res) => renderer.domElement.toBlob(res, 'image/jpeg', 0.92)),
    async stop() {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      controls.dispose();
      scene.remove(content);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
