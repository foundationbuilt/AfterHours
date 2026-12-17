/* Procedural, tileable textures generated at startup (no image downloads).
   All take THREE as a parameter so the same code runs in the browser and in the Node export script. */

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/* Water normal map: a sum of sines with integer frequencies, so it tiles seamlessly. RGBA8, xy in rg. */
export function makeWaterNormalTexture(THREE, size = 256) {
  const rand = rng(7);
  const waves = [];
  for (let i = 0; i < 22; i++) {
    const kx = Math.round((rand() * 2 - 1) * (3 + i * 0.7));
    const ky = Math.round((rand() * 2 - 1) * (3 + i * 0.7));
    if (kx === 0 && ky === 0) continue;
    const k = Math.hypot(kx, ky);
    waves.push({ kx, ky, a: 1 / Math.pow(k, 1.25), p: rand() * Math.PI * 2 });
  }
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0;
    const u = (x / size) * Math.PI * 2, w = (y / size) * Math.PI * 2;
    for (const wv of waves) v += wv.a * Math.sin(wv.kx * u + wv.ky * w + wv.p);
    h[y * size + x] = v;
  }
  const data = new Uint8Array(size * size * 4);
  const s = 2.2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xl = h[y * size + ((x - 1 + size) % size)], xr = h[y * size + ((x + 1) % size)];
    const yd = h[((y - 1 + size) % size) * size + x], yu = h[((y + 1) % size) * size + x];
    let nx = (xl - xr) * s, ny = (yd - yu) * s, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * size + x) * 4;
    data[i] = (nx * 0.5 + 0.5) * 255; data[i + 1] = (ny * 0.5 + 0.5) * 255; data[i + 2] = (nz * 0.5 + 0.5) * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/* Caustics: tileable Worley F2-F1 pattern, inverted and sharpened into bright thin lines. Single channel in r. */
export function makeCausticsTexture(THREE, size = 256) {
  const rand = rng(31);
  const n = 7, pts = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push([(i + 0.15 + rand() * 0.7) / n, (j + 0.15 + rand() * 0.7) / n]);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    let f1 = 9, f2 = 9;
    const cx = Math.floor(u * n), cy = Math.floor(v * n);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {      // only the 3x3 neighboring cells (tiles seamlessly)
      const gx = cx + i, gy = cy + j, wx = ((gx % n) + n) % n, wy = ((gy % n) + n) % n;
      const [px, py] = pts[wy * n + wx];
      const d = Math.hypot(u - (px + (gx - wx) / n), v - (py + (gy - wy) / n));
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    const e = Math.min(1, (f2 - f1) * n * 1.4);
    const c = Math.pow(1 - e, 6);
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = c * 255; data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/* Grayscale stone/stucco grain, tileable value noise. Used as a color map (multiplied by the material color). */
export function makeGrainTexture(THREE, size = 128, { seed = 3, contrast = 0.1, joints = false } = {}) {
  const rand = rng(seed);
  const g = 16, grid = [];
  for (let i = 0; i < g * g; i++) grid.push(rand());
  const at = (x, y) => grid[((y % g + g) % g) * g + ((x % g + g) % g)];
  const smooth = (t) => t * t * (3 - 2 * t);
  const noise = (u, v, f) => {
    const x = u * f, y = v * f, xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return (a * (1 - xf) + b * xf) * (1 - yf) + (c * (1 - xf) + d * xf) * yf;
  };
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    let n = noise(u, v, 4) * 0.5 + noise(u, v, 8) * 0.3 + noise(u, v, 16) * 0.2;
    let c = 1 - contrast + n * contrast + (rand() - 0.5) * contrast * 0.6;
    if (joints) {                              // a soft grout joint on one edge of the tile
      const ex = Math.min(x, size - 1 - x);
      if (ex < 1.5) c *= 0.7;
    }
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = Math.max(0, Math.min(255, c * 255)); data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
