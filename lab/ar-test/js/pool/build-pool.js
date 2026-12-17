/* Procedural pool generator. One source of geometry for live AR, the 3D preview and the GLB/USDZ export.
   Scene units are meters. Origin = center of the water at ground level; y up; the coping top is at y = 0.
   x runs along the 24' length (Baja shelf at -x), z across the 12' width (water feature on the -z side). */

import { POOL, COLORWAYS, DEFAULT_COLORWAY, WATER, IN } from '../config.js';
import {
  ORDER, makeSharedUniforms, makeMaskMaterial, makeDepthOnlyMaterial, makeInteriorMaterial,
  makeWaterMaterial, makeSheetMaterial, makeSplashMaterial, addOcclusion,
} from './materials.js';
import { makeWaterNormalTexture, makeCausticsTexture, makeGrainTexture } from './textures.js';

const G = 9.81;

/* ---------- derived dimensions (all in meters) ---------- */
export function poolDimensions(pool = POOL) {
  const hl = pool.length / 2, hw = pool.width / 2, c = pool.coping, e = pool.entry;
  const yTop = -c.thickness;                     // interior walls start under the coping
  const yWater = -pool.waterlineBelowCoping;
  const profile = [];                            // (x, y) along the length, left wall top to right wall top
  let x = -hl;
  profile.push([x, yTop]);
  const edges = [];                              // step nosings: [x, y] of each tread's leading edge
  if (e.bajaLength > 0) {
    const y = yWater - e.bajaWaterDepth;
    profile.push([x, y]); x += e.bajaLength; profile.push([x, y]); edges.push([x, y]);
  }
  for (const s of e.steps) {
    const y = yWater - s.topBelowWater;
    profile.push([x, y]); x += s.tread; profile.push([x, y]); edges.push([x, y]);
  }
  const yFloor = yWater - e.floorBelowWater;
  profile.push([x, yFloor]);
  profile.push([hl, yFloor]);
  profile.push([hl, yTop]);
  const clean = profile.filter((p, i) => i === 0 || Math.hypot(p[0] - profile[i - 1][0], p[1] - profile[i - 1][1]) > 1e-6);

  const f = pool.waterFeature, sp = f.spillways;
  const wallFrontZ = -(hw + c.width);            // the feature stands directly behind the coping
  const spill = [];
  for (let i = 0; i < sp.count; i++) {
    const sx = -f.width / 2 + f.width * (i + 1) / (sp.count + 1);
    const z0 = wallFrontZ + sp.projection, y0 = sp.outletHeight + 0.4 * IN;
    const T = Math.sqrt(2 * (y0 - yWater) / G);
    spill.push({ x: sx, z0, y0, T, zImpact: z0 + sp.exitSpeed * T });
  }
  return { hl, hw, yTop, yWater, yFloor, profile: clean, edges, wallFrontZ, spill, outerL: hl + c.width, outerW: hw + c.width };
}

/* ---------- small geometry helpers ---------- */
function geomBuilder() {
  const pos = [], nor = [];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function tri(a, b, c, n) {
    if (dot(cross(sub(b, a), sub(c, a)), n) < 0) [b, c] = [c, b];   // front face toward n
    pos.push(...a, ...b, ...c); nor.push(...n, ...n, ...n);
  }
  return {
    tri,
    quad(a, b, c, d, n) { tri(a, b, c, n); tri(a, c, d, n); },
    build(THREE) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0), 2));
      g.computeBoundingSphere();
      return g;
    },
  };
}

/* Interior shell: the long profile extruded across the width (walls, shelf, steps, floor) plus the two side walls. */
export function buildInteriorGeometry(THREE, d) {
  const b = geomBuilder(), P = d.profile, hw = d.hw;
  for (let i = 0; i < P.length - 1; i++) {
    const [ax, ay] = P[i], [bx, by] = P[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    const n = [-(by - ay) / len, (bx - ax) / len, 0];
    b.quad([ax, ay, -hw], [bx, by, -hw], [bx, by, hw], [ax, ay, hw], n);
  }
  const contour = P.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const [i, j, k] of tris) {
    const A = contour[i], B = contour[j], C = contour[k];
    b.tri([A.x, A.y, -hw], [B.x, B.y, -hw], [C.x, C.y, -hw], [0, 0, 1]);
    b.tri([A.x, A.y, hw], [B.x, B.y, hw], [C.x, C.y, hw], [0, 0, -1]);
  }
  return b.build(THREE);
}

function mergeIndexed(THREE, geoms) {
  const attrs = ['position', 'normal', 'uv', 'color'].filter((a) => geoms.every((g) => g.getAttribute(a)));
  const out = {}; attrs.forEach((a) => (out[a] = []));
  const index = []; let offset = 0;
  for (const g of geoms) {
    attrs.forEach((a) => out[a].push(...g.getAttribute(a).array));
    const idx = g.getIndex();
    if (idx) for (const v of idx.array) index.push(v + offset);
    offset += g.getAttribute('position').count;
  }
  const m = new THREE.BufferGeometry();
  attrs.forEach((a) => m.setAttribute(a, new THREE.Float32BufferAttribute(out[a], g0Size(geoms[0], a))));
  m.setIndex(index);
  m.computeBoundingSphere();
  return m;
}
const g0Size = (g, a) => g.getAttribute(a).itemSize;

/* Coping: individual 24" pavers (one merged mesh) with slight per-paver color variation and grout joints. */
export function buildCopingGeometry(THREE, pool, d) {
  const c = pool.coping, o = c.overhang, t = c.thickness, parts = [];
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  function run(x0, x1, z0, z1, alongZ) {
    const len = alongZ ? z1 - z0 : x1 - x0, depth = alongZ ? x1 - x0 : z1 - z0;
    const n = Math.max(1, Math.round(len / c.paverLength)), pl = len / n;
    for (let i = 0; i < n; i++) {
      const g = new THREE.BoxGeometry(pl, t, depth);
      if (alongZ) g.rotateY(Math.PI / 2);
      const cx = alongZ ? (x0 + x1) / 2 : x0 + pl * (i + 0.5);
      const cz = alongZ ? z0 + pl * (i + 0.5) : (z0 + z1) / 2;
      g.translate(cx, -t / 2, cz);
      const v = 0.95 + rnd() * 0.07, col = [];
      for (let k = 0; k < g.getAttribute('position').count; k++) col.push(v, v, v * 0.995);
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      parts.push(g);
    }
  }
  const { hl, hw } = d, w = c.width;
  run(-(hl + w), hl + w, hw - o, hw + w, false);          // near long side
  run(-(hl + w), hl + w, -(hw + w), -(hw - o), false);    // far long side (feature side)
  run(-(hl + w), -(hl - o), -(hw - o), hw - o, true);     // shelf end
  run(hl - o, hl + w, -(hw - o), hw - o, true);           // deep end
  return mergeIndexed(THREE, parts);
}

function ringShape(THREE, outerX, outerZ, holeX, holeZ) {
  const s = new THREE.Shape();
  s.moveTo(-outerX, -outerZ); s.lineTo(outerX, -outerZ); s.lineTo(outerX, outerZ); s.lineTo(-outerX, outerZ); s.closePath();
  const h = new THREE.Path();
  h.moveTo(-holeX, -holeZ); h.lineTo(-holeX, holeZ); h.lineTo(holeX, holeZ); h.lineTo(holeX, -holeZ); h.closePath();
  s.holes.push(h);
  const g = new THREE.ShapeGeometry(s);
  g.rotateX(-Math.PI / 2);
  return g;
}

/* One falling sheet: a ribbon following the projectile arc from the scupper lip down to the water. */
function buildSheetGeometry(THREE, s, sheetWidth, exitSpeed, yWater, segments = 18) {
  const pos = [], uv = [], idx = [];
  let arc = 0, prev = null;
  for (let i = 0; i <= segments; i++) {
    const t = (s.T * i) / segments;
    const z = s.z0 + exitSpeed * t, y = s.y0 - 0.5 * G * t * t;
    if (prev) arc += Math.hypot(z - prev[0], y - prev[1]);
    prev = [z, Math.max(y, yWater)];
    const w = sheetWidth * (1 + 0.12 * (i / segments));   // spreads slightly as it falls
    pos.push(s.x - w / 2, prev[1], z, s.x + w / 2, prev[1], z);
    uv.push(0, arc, 1, arc);
    if (i > 0) { const a = (i - 1) * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }   // front faces toward the pool
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ---------- the live pool ---------- */
export function buildPool(THREE, { pool = POOL, colorway = DEFAULT_COLORWAY, preview = false } = {}) {
  const d = poolDimensions(pool);
  const cw = COLORWAYS[colorway] || COLORWAYS[DEFAULT_COLORWAY];
  const U = makeSharedUniforms(THREE);
  const tex = {
    normal: makeWaterNormalTexture(THREE),
    caustics: makeCausticsTexture(THREE),
    coping: makeGrainTexture(THREE, 128, { seed: 5, contrast: 0.12, joints: true }),
    stucco: makeGrainTexture(THREE, 128, { seed: 9, contrast: 0.16 }),
  };
  const root = new THREE.Group(); root.name = 'pool';
  const add = (mesh, order, name) => { mesh.renderOrder = order; mesh.name = name; root.add(mesh); return mesh; };

  // in-ground: stencil mask at the opening, or the depth-only ring fallback
  const mask = add(new THREE.Mesh(new THREE.PlaneGeometry(pool.length, pool.width).rotateX(-Math.PI / 2), makeMaskMaterial(THREE)), ORDER.mask, 'opening-mask');
  const depthRing = add(new THREE.Mesh(ringShape(THREE, 60, 60, d.outerL, d.outerW), makeDepthOnlyMaterial(THREE)), ORDER.mask, 'depth-ring');
  depthRing.visible = false;

  // coping
  const copingMat = addOcclusion(THREE, new THREE.MeshStandardMaterial({ color: cw.coping, map: tex.coping, roughness: 0.88, vertexColors: true }), U);
  tex.coping.repeat.set(1, 1);
  const coping = add(new THREE.Mesh(buildCopingGeometry(THREE, pool, d), copingMat), ORDER.above, 'coping');
  coping.receiveShadow = true; coping.castShadow = true;

  // interior
  const interiorMat = makeInteriorMaterial(THREE, U, {
    plaster: cw.interior, tile: cw.tile, waterY: d.yWater, tileBottomY: -pool.tileBandBelowCoping,
    halfL: d.hl, halfW: d.hw, edges: d.edges, caustics: tex.caustics, water: WATER,
  });
  add(new THREE.Mesh(buildInteriorGeometry(THREE, d), interiorMat), ORDER.interior, 'interior');

  // water surface
  const f = pool.waterFeature;
  const ripples = f.enabled ? d.spill.map((s) => [s.x, s.zImpact]) : [];
  const waterMat = makeWaterMaterial(THREE, U, { normalMap: tex.normal, water: WATER, ripples });
  add(new THREE.Mesh(new THREE.PlaneGeometry(pool.length, pool.width).rotateX(-Math.PI / 2).translate(0, d.yWater, 0), waterMat), ORDER.water, 'water');

  // raised water feature
  if (f.enabled) {
    const stuccoMat = addOcclusion(THREE, new THREE.MeshStandardMaterial({ color: '#D8C6AC', map: tex.stucco, roughness: 0.95 }), U);
    const capMat = addOcclusion(THREE, new THREE.MeshStandardMaterial({ color: cw.coping, map: tex.stucco, roughness: 0.85 }), U);
    const bodyH = f.height - f.capThickness, zc = d.wallFrontZ - f.thickness / 2;
    const wall = add(new THREE.Mesh(new THREE.BoxGeometry(f.width, bodyH, f.thickness).translate(0, bodyH / 2, zc), stuccoMat), ORDER.above, 'feature-wall');
    const cap = add(new THREE.Mesh(new THREE.BoxGeometry(f.width + 2 * f.capOverhang, f.capThickness, f.thickness + 2 * f.capOverhang)
      .translate(0, f.height - f.capThickness / 2, zc), capMat), ORDER.above, 'feature-cap');
    tex.stucco.repeat.set(3, 1);
    const sp = f.spillways, scH = 3 * IN, scuppers = [];
    for (const s of d.spill) {
      scuppers.push(new THREE.BoxGeometry(sp.width + 1 * IN, scH, sp.projection + 2 * IN)
        .translate(s.x, sp.outletHeight - scH / 2, d.wallFrontZ + sp.projection / 2 - 1 * IN));
    }
    const scupper = add(new THREE.Mesh(mergeIndexed(THREE, scuppers), capMat), ORDER.above, 'spillways');
    for (const m of [wall, cap, scupper]) { m.castShadow = true; m.receiveShadow = true; }

    const sheets = mergeIndexed(THREE, d.spill.map((s) => buildSheetGeometry(THREE, s, sp.width - 1.5 * IN, sp.exitSpeed, d.yWater)));
    add(new THREE.Mesh(sheets, makeSheetMaterial(THREE, U, { noise: tex.caustics, clipBelow: false })), ORDER.sheetAbove, 'falls-above');
    add(new THREE.Mesh(sheets, makeSheetMaterial(THREE, U, { noise: tex.caustics, clipBelow: true })), ORDER.sheetBelow, 'falls-below');
    const splashMat = makeSplashMaterial(THREE, U, { noise: tex.caustics });
    for (const s of d.spill) {
      add(new THREE.Mesh(new THREE.CircleGeometry(0.3, 28).rotateX(-Math.PI / 2).translate(s.x, d.yWater + 0.003, s.zImpact), splashMat), ORDER.splash, 'splash');
    }
  }

  // contact shadows: invisible ground ring around the coping that only shows shadow
  const shadowRing = add(new THREE.Mesh(ringShape(THREE, d.outerL + 4, d.outerW + 4, d.outerL, d.outerW),
    new THREE.ShadowMaterial({ opacity: 0.32, depthWrite: false })), ORDER.shadow, 'shadow-catcher');
  shadowRing.receiveShadow = true;
  shadowRing.position.y = 0.001;

  // 3D preview only: a visible ground (gravel) with the same hole, so the in-ground effect can be judged on a desktop
  let previewGround = null;
  if (preview) {
    const gTex = makeGrainTexture(THREE, 128, { seed: 21, contrast: 0.35 });
    gTex.repeat.set(40, 40);
    previewGround = add(new THREE.Mesh(ringShape(THREE, 40, 40, d.outerL, d.outerW),
      new THREE.MeshStandardMaterial({ color: '#CDBB9E', map: gTex, roughness: 1 })), ORDER.ground, 'preview-ground');
    previewGround.receiveShadow = true;
    shadowRing.visible = false;
  }

  return {
    root, uniforms: U, dims: d, pool,
    /** false when the device has no stencil buffer: switch to the depth-only ground ring. */
    setStencilAvailable(ok) {
      mask.visible = ok;
      depthRing.visible = !ok && !preview;
      root.traverse((o) => { if (o.material && o.material.stencilFunc === THREE.EqualStencilFunc) o.material.stencilWrite = ok; });
    },
    update(timeSec) {
      U.uTime.value = timeSec;
      root.updateMatrixWorld();
      U.uPoolMat.value.copy(root.matrixWorld);
      U.uPoolInv.value.copy(root.matrixWorld).invert();
    },
  };
}

/* Placement preview: the pool's footprint (coping outline + water area) that follows the reticle. */
export function buildFootprint(THREE, pool = POOL) {
  const d = poolDimensions(pool), g = new THREE.Group();
  const lineMat = new THREE.LineBasicMaterial({ color: '#C4521E', depthTest: false, transparent: true });
  const rect = (x, z, y) => new THREE.BufferGeometry().setFromPoints([[-x, -z], [x, -z], [x, z], [-x, z], [-x, -z]].map(([a, b]) => new THREE.Vector3(a, y, b)));
  const outer = new THREE.Line(rect(d.outerL, d.outerW, 0.005), lineMat);
  const inner = new THREE.Line(rect(d.hl, d.hw, 0.005), lineMat);
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(pool.length, pool.width).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: '#7FB6C8', transparent: true, opacity: 0.3, depthTest: false, depthWrite: false }));
  const coping = new THREE.Mesh(ringShape(THREE, d.outerL, d.outerW, d.hl, d.hw),
    new THREE.MeshBasicMaterial({ color: '#F3EBE1', transparent: true, opacity: 0.55, depthTest: false, depthWrite: false }));
  // the water feature's footprint, so the customer sees which side it stands on
  const f = pool.waterFeature;
  const feat = new THREE.Mesh(new THREE.PlaneGeometry(f.width, f.thickness).rotateX(-Math.PI / 2).translate(0, 0.004, d.wallFrontZ - f.thickness / 2),
    new THREE.MeshBasicMaterial({ color: '#C4521E', transparent: true, opacity: 0.45, depthTest: false, depthWrite: false }));
  for (const m of [fill, coping, feat, outer, inner]) { m.renderOrder = 100; g.add(m); }
  return g;
}

/* ---------- simplified model for Quick Look / Scene Viewer (no masking possible there) ----------
   Coping, a short tile band and an opaque water surface at the waterline, plus the water feature.
   It sits on the ground and reads as a footprint; the interior depth cannot be shown honestly in those viewers. */
export function buildExportModel(THREE, { pool = POOL, colorway = DEFAULT_COLORWAY } = {}) {
  const d = poolDimensions(pool), cw = COLORWAYS[colorway] || COLORWAYS[DEFAULT_COLORWAY];
  const root = new THREE.Group(); root.name = `AfterHours_${pool.name}`;
  const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...extra });
  const copingMat = std(cw.coping); copingMat.name = 'Coping';
  const cop = new THREE.Mesh(buildCopingGeometry(THREE, pool, d), copingMat); cop.geometry.deleteAttribute('color'); cop.name = 'Coping';
  root.add(cop);
  const tileMat = std(cw.tile, { roughness: 0.4 }); tileMat.name = 'WaterlineTile';
  const bandTop = d.yTop, bandBot = d.yWater - 0.02, bh = bandTop - bandBot;
  const band = (w, rotY, x, z) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, bh), tileMat); m.rotation.y = rotY; m.position.set(x, (bandTop + bandBot) / 2, z); root.add(m); };
  band(pool.length, 0, 0, -d.hw); band(pool.length, Math.PI, 0, d.hw); band(pool.width, Math.PI / 2, -d.hl, 0); band(pool.width, -Math.PI / 2, d.hl, 0);
  const waterMat = std('#3A9CC0', { roughness: 0.06 }); waterMat.name = 'Water';
  const water = new THREE.Mesh(new THREE.PlaneGeometry(pool.length, pool.width).rotateX(-Math.PI / 2).translate(0, d.yWater, 0), waterMat); water.name = 'Water';
  root.add(water);
  const f = pool.waterFeature;
  if (f.enabled) {
    const bodyH = f.height - f.capThickness, zc = d.wallFrontZ - f.thickness / 2;
    const wm = std('#D8C6AC', { roughness: 0.95 }); wm.name = 'FeatureWall';
    const cm = std(cw.coping); cm.name = 'FeatureCap';
    const wall = new THREE.Mesh(new THREE.BoxGeometry(f.width, bodyH, f.thickness).translate(0, bodyH / 2, zc), wm); wall.name = 'FeatureWall';
    const cap = new THREE.Mesh(new THREE.BoxGeometry(f.width + 2 * f.capOverhang, f.capThickness, f.thickness + 2 * f.capOverhang).translate(0, f.height - f.capThickness / 2, zc), cm); cap.name = 'FeatureCap';
    root.add(wall, cap);
    const sp = f.spillways, scH = 3 * IN;
    const sheetMat = std('#DCEFF4', { roughness: 0.2, transparent: true, opacity: 0.75 }); sheetMat.name = 'FallingWater';
    d.spill.forEach((s, i) => {
      const sc = new THREE.Mesh(new THREE.BoxGeometry(sp.width + 1 * IN, scH, sp.projection + 2 * IN).translate(s.x, sp.outletHeight - scH / 2, d.wallFrontZ + sp.projection / 2 - 1 * IN), cm);
      sc.name = `Spillway${i + 1}`;
      const sh = new THREE.Mesh(buildSheetGeometry(THREE, s, sp.width - 1.5 * IN, sp.exitSpeed, d.yWater), sheetMat); sh.name = `Sheet${i + 1}`;
      root.add(sc, sh);
    });
  }
  return root;
}
