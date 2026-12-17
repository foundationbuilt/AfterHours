AFTER HOURS AR PROTOTYPE  (/lab/ar-test/)
==========================================

Layout
  index.html                 landing + AR overlay (noindex, not linked, not in the sitemap)
  css/ar.css                 brand UI
  js/config.js               ALL dimensions: pool size, coping, waterline, ENTRY (Baja shelf + steps + floor),
                             water feature, colorways, water look, default sun
  js/pool/build-pool.js      procedural geometry (interior shell, coping pavers, feature, falls) + export model
  js/pool/materials.js       in-ground stencil mask, interior/water/falls shaders, ground-aware occlusion
  js/pool/textures.js        procedural textures (no image downloads)
  js/engines/webxr.js        Android Chrome: WebXR immersive-ar (hit-test, anchors, DOM overlay,
                             light estimation, CPU depth occlusion, camera-access screenshots)
  js/engines/eighthwall.js   iPhone + non-WebXR Android: 8th Wall XR Engine (self-hosted, unmodified)
  js/engines/preview.js      3D orbit preview (not AR)
  js/engines/fallback.js     Quick Look (USDZ) / Scene Viewer (GLB)
  js/detect.js               picks the path for the device
  vendor/three/              three.js r187 (minified, MIT)
  vendor/8thwall/            xr.js + xr-slam.js + LICENSE, byte-for-byte from @8thwall/engine-binary 1.0.0
  models/                    generated fallback models
  tools/build-models.mjs     regenerates models/ from the same generator

Regenerate the fallback models (after any change to config.js or build-pool.js)
  cd lab/ar-test/tools
  npm install
  npm run build-models            (optional colorway: node build-models.mjs sand)

Test switches (URL parameters)
  ?debug                     on-screen panel: engine, fps, stencil, tracking state, enabled features
  ?engine=webxr|8thwall|quicklook|sceneviewer|preview   force a path (e.g. run 8th Wall on Android)
  ?ground=plane              force the depth-only ground-ring fallback instead of the stencil mask
  ?camflip                   Android screenshots: flip the camera image if it comes out upside down
  ?autostart=preview&view=x,y,z   open the 3D preview at a camera position (meters)
  ?debug&forcetrack          ignore 8th Wall tracking state (desktop testing only)

Coordinates
  meters; origin = center of the water at ground level; y up; coping top at y = 0.
  x = 24' length (Baja shelf at -x), z = 12' width (water feature on the -z side, which faces away from you
  when placing).

EXPANDING INTO THE CONFIGURATOR
-------------------------------
1. Sizes. Add PRIVATE and GATHERING objects shaped like POOL in config.js (length, width, entry.floorBelowWater
   = 54" / 66", bajaLength = 4' / 6'). buildPool(THREE, { pool }) already takes the pool object; every
   dimension downstream is derived from it.
2. Layouts. Standard = entry.bajaLength 0 (the generator skips a zero-length shelf; keep or drop the steps).
   Spa: add a spa object (size, position, raised height, spillover edge) and build it like the interior:
   its own profile, its own opening in the mask (a second stencil rectangle), and its water surface.
   Keep spa geometry in build-pool.js so the export model gets it too.
3. Colorways. COLORWAYS maps the /pools palette keys (ivory, sand, agave, clementine, sky-blue, slate) to coping,
   tile and interior colors. Swap live by updating uniforms/material colors (interior uPlaster/uTile, coping
   material.color) without rebuilding geometry. Sample the real values from the material boards first.
4. Water feature and other upgrades are flags on the pool object (waterFeature.enabled).
5. Link from /pools. The configurator already serializes the build as ?size=&palette=&add= (shareURL in
   pools.html). Add an "See it in your yard" button that opens /lab/ar-test/ (later /ar/) with the same query,
   and have app.js read size/palette/add and pass the matching pool + colorway to buildPool. Prebuild one GLB
   and USDZ per size/layout/colorway combination (36 x 2 files, ~60-130 KB each) with build-models.mjs so the
   fallbacks match too.
6. Before linking publicly: move off /lab, keep the 8th Wall attribution, and re-check the 8th Wall license
   terms with counsel (5-day termination clause, no-update clause, undefined "XR Engine Purposes").
