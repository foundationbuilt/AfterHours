/* After Hours AR prototype: every dimension the pool generator uses lives here.
   Units: feet (FT) and inches (IN) in this file; the generator converts to meters (1 unit = 1 m in the scene). */

export const FT = 0.3048;
export const IN = FT / 12;

/* Baja shelf, steps and floor: one object, so these can be tuned after yard testing.
   Depths are measured down from the waterline. The Baja shelf is step 1. */
export const ENTRY = {
  bajaLength: 5 * FT,            // the shelf runs across the full 12' width and extends 5' into the pool
  bajaWaterDepth: 6 * IN,        // water over the shelf
  steps: [                        // steps 2 and 3, descending from the shelf edge toward the deep floor, full width
    { tread: 12 * IN, topBelowWater: 18 * IN },   // step 2 (12" riser from the shelf)
    { tread: 12 * IN, topBelowWater: 30 * IN },   // step 3 (12" riser from step 2)
  ],
  floorBelowWater: 60 * IN,      // flat floor, 5' deep, no slope
};

export const POOL = {
  key: 'social',
  name: 'Social',
  length: 24 * FT,               // interior water length (x axis); the shelf is at the -x end
  width: 12 * FT,                // interior water width (z axis); the water feature is on the -z long side
  coping: {
    width: 16 * IN,              // flush at ground level: top of coping = y 0
    thickness: 2 * IN,
    overhang: 1 * IN,            // bullnose lip past the interior wall
    paverLength: 24 * IN,        // joint spacing along the coping
  },
  waterlineBelowCoping: 6 * IN,  // waterline is 6" below the top of the coping
  tileBandBelowCoping: 9 * IN,   // waterline tile runs from the coping down to 3" below the waterline
  entry: ENTRY,
  waterFeature: {
    enabled: true,
    width: 10 * FT,
    height: 32 * IN,             // overall, including the 2" cap
    capThickness: 2 * IN,
    capOverhang: 1 * IN,
    thickness: 18 * IN,
    side: 'far-long-side',       // centered along one 24' side, standing directly behind the coping
    spillways: {
      count: 3,                  // evenly spaced
      width: 8 * IN,
      outletHeight: 24 * IN,     // lip height above the coping
      projection: 8 * IN,        // how far each scupper lip sticks out of the wall face
      exitSpeed: 1.15,           // m/s, sets the arc of the water sheet
    },
  },
};

/* Colorway = coping + waterline tile + interior finish (as on /pools). Phase 1 renders Ivory.
   Hex values are first-pass placeholders to replace with values sampled from the real material boards. */
export const COLORWAYS = {
  'ivory':      { name: 'Ivory',      coping: '#E8DDCB', tile: '#5F8496', interior: '#EEF0EC' },
  'sand':       { name: 'Sand',       coping: '#D9C4A4', tile: '#6F7F86', interior: '#E3D9C6' },
  'agave':      { name: 'Agave',      coping: '#CFC7B4', tile: '#4E6E64', interior: '#C9D3CA' },
  'clementine': { name: 'Clementine', coping: '#E2CFB6', tile: '#B8643A', interior: '#E9E3D8' },
  'sky-blue':   { name: 'Sky Blue',   coping: '#E6E1D6', tile: '#4E86A8', interior: '#D7E6EE' },
  'slate':      { name: 'Slate',      coping: '#9C9890', tile: '#3C4248', interior: '#7E8890' },
};
export const DEFAULT_COLORWAY = 'ivory';

/* Water look. Absorption per meter of water traveled (r, g, b): red dies first, so depth reads as blue. */
export const WATER = {
  absorption: [0.42, 0.075, 0.05],
  scatter: '#0E6C8C',
  scatterStrength: 0.55,
  skyZenith: '#5E8FC2',
  skyHorizon: '#D6E4EC',
  waveScale: 0.9,
  waveSpeed: 0.05,
};

/* Default sun when the device gives no light estimate (world space; y is up). */
export const SUN = { direction: [0.45, 0.8, 0.35], color: '#FFF4E3', intensity: 2.2, ambient: '#C9D6E0', ambientIntensity: 0.9 };

export const MODEL_FILES = {
  glb: 'models/social-baja-feature.glb',
  usdz: 'models/social-baja-feature.usdz',
};
