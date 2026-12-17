/* Pool materials. THREE is passed in so the module has no import-path dependency.

   Draw order (the in-ground trick):
     -10  opening mask: invisible rectangle at the coping's inner edge; writes stencil = 1, no color, no depth
          (fallback when the device has no stencil buffer: an invisible depth-only ground ring instead)
       0  above-ground opaque parts: coping, water feature
      10  pool interior: drawn only where stencil == 1, so it is seen through the opening and nowhere else
     transparent: shadow catcher, water surface, falling water (the below-grade part is stencil-masked too), splash */

export const ORDER = { mask: -10, ground: -5, above: 0, interior: 10, shadow: 20, water: 30, sheetBelow: 40, splash: 41, sheetAbove: 50, footprint: 100 };

/* Uniforms shared by every pool material (one object, updated once a frame). */
export function makeSharedUniforms(THREE) {
  const depthTex = new THREE.DataTexture(new Uint16Array(4), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
  depthTex.needsUpdate = true;
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.8, 0.35).normalize() },
    uSunColor: { value: new THREE.Color(1, 0.95, 0.88) },
    uAmbient: { value: new THREE.Color(0.6, 0.65, 0.7) },
    uLightScale: { value: 1 },
    uPoolMat: { value: new THREE.Matrix4() },
    uPoolInv: { value: new THREE.Matrix4() },
    // depth occlusion (Android WebXR depth sensing): a screen-aligned grid of real-world depth in meters
    uDepthTex: { value: depthTex },
    uOccl: { value: 0 },
    uViewSize: { value: new THREE.Vector2(1, 1) },
    uDepthFlip: { value: 0 },
  };
}

/* Real-world occlusion that respects the hole in the ground.
   The real ground is always in front of anything below grade, so a plain depth test would hide the whole pool.
   Below-grade fragments are instead tested at the point where the view ray crosses ground level (the opening),
   so only things that rise above the ground (a person, a chair) hide the pool. */
const OCCLUSION_GLSL = /* glsl */`
uniform sampler2D uDepthTex;
uniform float uOccl;
uniform vec2 uViewSize;
uniform float uDepthFlip;
uniform mat4 uPoolMat;
uniform mat4 uPoolInv;
void occlude(vec3 worldPos) {
  if (uOccl < 0.5) return;
  vec3 camL = (uPoolInv * vec4(cameraPosition, 1.0)).xyz;
  vec3 pL = (uPoolInv * vec4(worldPos, 1.0)).xyz;
  vec3 q = worldPos;
  if (pL.y < 0.0 && camL.y > 0.0) {
    float t = camL.y / (camL.y - pL.y);
    q = (uPoolMat * vec4(camL + (pL - camL) * t, 1.0)).xyz;
  }
  float d = -(viewMatrix * vec4(q, 1.0)).z;
  vec2 s = gl_FragCoord.xy / uViewSize;
  if (uDepthFlip < 0.5) s.y = 1.0 - s.y;   // grid row 0 is the top of the view (normalized view coordinates)
  float real = texture2D(uDepthTex, s).r;
  if (real > 0.05 && real < d - (0.15 + 0.05 * d)) discard;
}
`;

const COMMON_VERT = /* glsl */`
uniform mat4 uPoolInv;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormalW;
varying vec2 vUv;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vLocal = (uPoolInv * w).xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const FRAG_HEAD = /* glsl */`
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uLightScale;
varying vec3 vWorld;
varying vec3 vLocal;
varying vec3 vNormalW;
varying vec2 vUv;
${OCCLUSION_GLSL}
`;

const FRAG_TAIL = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

function stencilTest(THREE, m) {
  m.stencilWrite = true;            // enables the stencil test in three.js
  m.stencilWriteMask = 0x00;        // ...without changing the mask
  m.stencilRef = 1;
  m.stencilFunc = THREE.EqualStencilFunc;
  m.stencilFail = m.stencilZFail = m.stencilZPass = THREE.KeepStencilOp;
  return m;
}

export function makeMaskMaterial(THREE) {
  return new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: false, depthTest: true,
    stencilWrite: true, stencilRef: 1, stencilWriteMask: 0xff,
    stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp,
  });
}

export function makeDepthOnlyMaterial(THREE) {
  return new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
}

/* Interior: plaster + waterline tile + step-edge tile, sunlight and caustics attenuated by depth,
   and color absorbed along the view path through the water (so the deep end reads deeper). */
export function makeInteriorMaterial(THREE, U, { plaster, tile, waterY, tileBottomY, halfL, halfW, edges, caustics, water }) {
  const edgeArr = [];
  for (let i = 0; i < 4; i++) edgeArr.push(new THREE.Vector2(edges[i] ? edges[i][0] : -1e5, edges[i] ? edges[i][1] : -1e5));
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...U,
      uPlaster: { value: new THREE.Color(plaster) },
      uTile: { value: new THREE.Color(tile) },
      uWaterY: { value: waterY },
      uTileBottomY: { value: tileBottomY },
      uHalf: { value: new THREE.Vector2(halfL, halfW) },
      uEdges: { value: edgeArr },
      uCaustics: { value: caustics },
      uAbsorb: { value: new THREE.Vector3(...water.absorption) },
      uScatter: { value: new THREE.Color(water.scatter) },
      uScatterStrength: { value: water.scatterStrength },
    },
    vertexShader: COMMON_VERT,
    fragmentShader: FRAG_HEAD + /* glsl */`
uniform vec3 uPlaster;
uniform vec3 uTile;
uniform float uWaterY;
uniform float uTileBottomY;
uniform vec2 uHalf;
uniform vec2 uEdges[4];
uniform sampler2D uCaustics;
uniform vec3 uAbsorb;
uniform vec3 uScatter;
uniform float uScatterStrength;
void main() {
  occlude(vWorld);
  vec3 n = normalize(vNormalW);
  vec3 nL = normalize(mat3(uPoolInv) * n);
  vec3 sunL = normalize(mat3(uPoolInv) * uSunDir);

  // finish: waterline tile band, 2" contrasting tile on each step nosing, plaster elsewhere
  bool isTile = vLocal.y > uTileBottomY;
  for (int i = 0; i < 4; i++) {
    if (nL.y > 0.5 && abs(vLocal.y - uEdges[i].y) < 0.01 && vLocal.x <= uEdges[i].x + 0.001 && vLocal.x > uEdges[i].x - 0.0508) isTile = true;
  }
  vec3 base = isTile ? uTile : uPlaster;
  float mott = texture2D(uCaustics, vLocal.xz * 0.9 + vLocal.y * 0.7).r;
  base *= isTile ? 1.0 : (0.97 + 0.05 * mott);

  float under = vLocal.y < uWaterY ? 1.0 : 0.0;
  float depthBelow = max(uWaterY - vLocal.y, 0.0);
  vec3 lightT = mix(vec3(1.0), exp(-uAbsorb * depthBelow * 1.2), under);

  // soft corner darkening on the floor and steps
  float dEdge = min(uHalf.x - abs(vLocal.x), uHalf.y - abs(vLocal.z));
  float ao = mix(0.72, 1.0, smoothstep(0.0, 0.45, dEdge));
  ao *= mix(1.0, 0.9, under * (1.0 - smoothstep(0.0, 0.6, depthBelow)) * step(nL.y, 0.5)); // walls just under the surface

  // caustics: two scrolling copies, their minimum gives the moving bright web
  vec2 cuv = (vLocal.xz + nL.xz * vLocal.y) * 0.62 + sunL.xz * vLocal.y * 0.3;
  float c1 = texture2D(uCaustics, cuv + vec2(uTime * 0.035, uTime * 0.021)).r;
  float c2 = texture2D(uCaustics, cuv * 1.27 + vec2(-uTime * 0.027, uTime * 0.033)).r;
  float caust = under * min(c1, c2) * 1.1 * (0.12 + 0.88 * max(nL.y, 0.0)) * smoothstep(0.05, 0.3, depthBelow) * exp(-depthBelow * 0.3);

  float ndl = max(dot(nL, sunL), 0.0);
  vec3 col = base * (uAmbient * uLightScale * ao * mix(vec3(1.0), exp(-uAbsorb * depthBelow * 0.6), under)
                     + uSunColor * uLightScale * lightT * (ndl * ao + caust));

  // the view path through water: absorb, then add in-scattered blue
  vec3 camL = (uPoolInv * vec4(cameraPosition, 1.0)).xyz;
  if (under > 0.5 && camL.y > uWaterY) {
    float tw = (uWaterY - vLocal.y) / max(camL.y - vLocal.y, 1e-3);
    float viewLen = length(camL - vLocal) * tw;
    col *= exp(-uAbsorb * viewLen);
    col += uScatter * uScatterStrength * (1.0 - exp(-viewLen * 0.45)) * (uAmbient * 0.7 + uSunColor * 0.3) * uLightScale;
  }
  gl_FragColor = vec4(col, 1.0);
` + FRAG_TAIL + '}',
  });
  return stencilTest(THREE, m);
}

/* Water surface: two scrolling normal maps, ripples at the spillway impacts, Fresnel reflection of an analytic sky,
   and a sun glint. The interior behind it already carries the absorption, so the surface is mostly reflection. */
export function makeWaterMaterial(THREE, U, { normalMap, water, ripples }) {
  const r = [];
  for (let i = 0; i < 3; i++) r.push(new THREE.Vector3(ripples[i] ? ripples[i][0] : 1e5, ripples[i] ? ripples[i][1] : 1e5, ripples[i] ? 1 : 0));
  const m = new THREE.ShaderMaterial({
    uniforms: {
      ...U,
      uNormal: { value: normalMap },
      uZenith: { value: new THREE.Color(water.skyZenith) },
      uHorizon: { value: new THREE.Color(water.skyHorizon) },
      uScatter: { value: new THREE.Color(water.scatter) },
      uWaveScale: { value: water.waveScale },
      uWaveSpeed: { value: water.waveSpeed },
      uRipple: { value: r },
    },
    vertexShader: COMMON_VERT,
    fragmentShader: FRAG_HEAD + /* glsl */`
uniform sampler2D uNormal;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uScatter;
uniform float uWaveScale;
uniform float uWaveSpeed;
uniform vec3 uRipple[3];
void main() {
  occlude(vWorld);
  vec2 p = vLocal.xz;
  vec2 n1 = texture2D(uNormal, p * 0.32 * uWaveScale + vec2(uTime * uWaveSpeed, uTime * uWaveSpeed * 0.6)).xy * 2.0 - 1.0;
  vec2 n2 = texture2D(uNormal, p * 0.85 * uWaveScale + vec2(-uTime * uWaveSpeed * 1.4, uTime * uWaveSpeed * 0.8)).xy * 2.0 - 1.0;
  vec2 slope = (n1 * 0.6 + n2 * 0.4) * 0.16;
  for (int i = 0; i < 3; i++) {
    vec2 d = p - uRipple[i].xy;
    float rr = length(d);
    float a = uRipple[i].z * exp(-rr * 2.6) * sin(rr * 42.0 - uTime * 10.0);
    slope += d / (rr + 1e-3) * a * 0.22;
  }
  vec3 n = normalize(mat3(uPoolMat) * normalize(vec3(slope.x, 1.0, slope.y)));
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(dot(n, V), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, n);
  vec3 sky = mix(uHorizon, uZenith, smoothstep(0.0, 0.6, R.y)) * (0.55 + 0.45 * uLightScale);
  float sd = max(dot(R, uSunDir), 0.0);
  vec3 spec = uSunColor * uLightScale * (pow(sd, 1200.0) * 18.0 + pow(sd, 90.0) * 0.18);
  vec3 tint = uScatter * (uAmbient * 0.5 + uSunColor * 0.2) * uLightScale;
  float baseA = 0.1;
  vec3 col = sky * F + spec + tint * baseA * (1.0 - F);
  float a = clamp(F + baseA * (1.0 - F) + dot(spec, vec3(0.333)), 0.0, 1.0);
  gl_FragColor = vec4(col / max(a, 1e-3), a);
` + FRAG_TAIL + '}',
    transparent: true,
    depthWrite: false,
  });
  return stencilTest(THREE, m);
}

/* Falling water sheet. clipBelow = 0 draws the part above ground; 1 draws the part below ground (stencil-masked). */
export function makeSheetMaterial(THREE, U, { noise, clipBelow }) {
  const m = new THREE.ShaderMaterial({
    uniforms: { ...U, uNoise: { value: noise }, uClipBelow: { value: clipBelow ? 1 : 0 } },
    vertexShader: COMMON_VERT,
    fragmentShader: FRAG_HEAD + /* glsl */`
uniform sampler2D uNoise;
uniform float uClipBelow;
void main() {
  if (uClipBelow > 0.5 ? vLocal.y >= 0.0 : vLocal.y < 0.0) discard;
  occlude(vWorld);
  float s1 = texture2D(uNoise, vec2(vUv.x * 1.6, vUv.y * 0.9 - uTime * 2.4)).r;
  float s2 = texture2D(uNoise, vec2(vUv.x * 3.1 + 0.37, vUv.y * 1.7 - uTime * 3.1)).r;
  float streak = clamp(s1 * 0.6 + s2 * 0.6, 0.0, 1.0);
  float edge = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
  float aer = smoothstep(0.15, 0.75, vUv.y);                  // whiter as it falls
  vec3 n = normalize(vNormalW);
  float lit = 0.55 + 0.45 * abs(dot(n, uSunDir));
  vec3 col = mix(vec3(0.62, 0.80, 0.86), vec3(0.97), 0.35 + 0.65 * max(streak, aer * 0.6));
  col *= (uAmbient * 0.75 + uSunColor * 0.35 * lit) * uLightScale;
  float a = edge * (0.42 + 0.4 * streak + 0.15 * aer);
  gl_FragColor = vec4(col, a);
` + FRAG_TAIL + '}',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  return clipBelow ? stencilTest(THREE, m) : m;
}

export function makeSplashMaterial(THREE, U, { noise }) {
  const m = new THREE.ShaderMaterial({
    uniforms: { ...U, uNoise: { value: noise } },
    vertexShader: COMMON_VERT,
    fragmentShader: FRAG_HEAD + /* glsl */`
uniform sampler2D uNoise;
void main() {
  occlude(vWorld);
  vec2 c = vUv - 0.5;
  float r = length(c) * 2.0;
  float f1 = texture2D(uNoise, vUv * 1.7 + vec2(uTime * 0.21, -uTime * 0.17)).r;
  float f2 = texture2D(uNoise, vUv * 2.9 - vec2(uTime * 0.31, uTime * 0.12)).r;
  float foam = clamp((f1 + f2) * 1.1, 0.0, 1.0);
  float a = (1.0 - smoothstep(0.15, 1.0, r)) * (0.35 + 0.55 * foam);
  vec3 col = vec3(0.95) * (uAmbient * 0.7 + uSunColor * 0.35) * uLightScale;
  gl_FragColor = vec4(col, a * 0.85);
` + FRAG_TAIL + '}',
    transparent: true,
    depthWrite: false,
  });
  return stencilTest(THREE, m);
}

/* Adds the occlusion test to a built-in material (coping, water feature). */
export function addOcclusion(THREE, material, U) {
  material.onBeforeCompile = (shader) => {
    for (const k of ['uDepthTex', 'uOccl', 'uViewSize', 'uDepthFlip', 'uPoolMat', 'uPoolInv']) shader.uniforms[k] = U[k];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOcclWorld;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvOcclWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vOcclWorld;\n' + OCCLUSION_GLSL)
      .replace(/void main\(\) \{/, 'void main() {\n  occlude(vOcclWorld);');
  };
  material.customProgramCacheKey = () => 'ah-occl';
  return material;
}
