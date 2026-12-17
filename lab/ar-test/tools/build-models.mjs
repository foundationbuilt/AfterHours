/* Builds the fallback models from the same generator the live AR uses (js/pool/build-pool.js, js/config.js).
     cd lab/ar-test/tools && npm install && npm run build-models
   Writes ../models/social-baja-feature.glb (Android Scene Viewer) and ../models/social-baja-feature.usdz (iPhone Quick Look).
   No textures, so no canvas is needed; materials are plain PBR colors from the colorway. */

import { writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { USDZExporter } from 'three/addons/exporters/USDZExporter.js';
import { buildExportModel } from '../js/pool/build-pool.js';
import { MODEL_FILES } from '../js/config.js';

// GLTFExporter reads Blobs with FileReader, which Node doesn't have.
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) { blob.arrayBuffer().then((r) => { this.result = r; this.onloadend && this.onloadend(); this.onload && this.onload({ target: this }); }); }
    readAsDataURL(blob) { blob.arrayBuffer().then((r) => { this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(r).toString('base64')}`; this.onloadend && this.onloadend(); this.onload && this.onload({ target: this }); }); }
  };
}

const colorway = process.argv[2] || 'ivory';
const root = new URL('../', import.meta.url);
const out = (p) => fileURLToPath(new URL(p, root));

const scene = new THREE.Scene();
const model = buildExportModel(THREE, { colorway });
scene.add(model);
scene.updateMatrixWorld(true);

await mkdir(out('models/'), { recursive: true });

const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
await writeFile(out(MODEL_FILES.glb), Buffer.from(glb));

const usdz = await new USDZExporter().parseAsync(scene, { quickLookCompatible: true });
await writeFile(out(MODEL_FILES.usdz), Buffer.from(usdz));

const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3());
const ft = (m) => (m / 0.3048).toFixed(2) + "'";
console.log(`colorway ${colorway}`);
console.log(`bounds  x ${ft(size.x)}  y ${ft(size.y)}  z ${ft(size.z)}  (meters: ${size.x.toFixed(3)} x ${size.y.toFixed(3)} x ${size.z.toFixed(3)})`);
console.log(`wrote ${MODEL_FILES.glb} (${(glb.byteLength / 1024).toFixed(1)} KB), ${MODEL_FILES.usdz} (${(usdz.byteLength / 1024).toFixed(1)} KB)`);
