// One reusable 2K workspace. RGBA8 stores linear tint, roughness and tangent
// normal XY. Linear channels can be filtered and mipmapped together on the GPU.
const CAPACITY = 2048 * 2048;
const pixels = new StaticArray<u32>(CAPACITY);
const relief = new StaticArray<f32>(CAPACITY);
const TAU = 2.0 * Math.PI;

// IDs match the physical finish recipes in materials.mjs.
const enum Surface {
  Wood, Fabric, Metal, Paint, Marble, Brick, Concrete, Stone, Terrazzo, Tile, Leather, Glass
}

function smooth(x: f64): f64 {
  const t = min(1.0, max(0.0, x));
  return t * t * (3.0 - 2.0 * t);
}

function mix(a: f64, b: f64, t: f64): f64 {
  return a + (b - a) * t;
}

function hash(x: i32, y: i32, seed: i32): f64 {
  let h: u32 = x * 0x1f123bb5 + y * 0x05491333 + seed * 0x3779b185;
  h = (h ^ (h >>> 16)) * 0x7feb352d;
  h = (h ^ (h >>> 15)) * 0x846ca68b;
  return f64(h ^ (h >>> 16)) / 4294967296.0;
}

// Periodic value noise. The lattice dimensions are powers of two; wrapping
// the corners rather than the input keeps interpolation smooth across UV seams.
function noise(u: f64, v: f64, cols: i32, rows: i32, seed: i32): f64 {
  const x = u * cols, y = v * rows;
  const ix = i32(Math.floor(x)), iy = i32(Math.floor(y));
  const x0 = ix & (cols - 1), x1 = (ix + 1) & (cols - 1);
  const y0 = iy & (rows - 1), y1 = (iy + 1) & (rows - 1);
  const t = smooth(x - ix);
  return mix(mix(hash(x0, y0, seed), hash(x1, y0, seed), t),
             mix(hash(x0, y1, seed), hash(x1, y1, seed), t), smooth(y - iy));
}

const linear = new StaticArray<u32>(256);
for (let i = 0; i < 256; i++) {
  const c = f64(i) / 255;
  linear[i] = u32(0.5 + 255 * (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
}

function finish(i: i32, shade: f64, roughness: f64, height: f64): void {
  const tint = u32(min(255.0, max(0.0, shade + 0.5)));
  unchecked(pixels[i] = tint | (u32(255.0 * roughness + 0.5) << 8));
  unchecked(relief[i] = f32(height));
}

function wood(i: i32, u: f64, v: f64, grit: f64): void {
  // Warp a common grain coordinate at several scales. Growth lines vary in
  // width and fork locally, while fine fibres and vessel pits follow the cut.
  const sweep = noise(u, v, 2, 4, 17);
  const cut = v + 0.086 * noise(u, v, 4, 2, 23) + 0.066 * sweep
                + 0.020 * noise(u, v, 4, 8, 31) + 0.004 * noise(u, v, 8, 16, 47);
  const phase = 37.0 * cut + 2.1 * noise(u, cut, 2, 16, 54);
  const band = abs(phase - Math.floor(phase + 0.5));
  const tone = noise(u, cut, 4, 32, 71);
  const latewood = 1.0 - smooth(band * (3.4 + 2.3 * tone));
  const fibre = noise(u, cut, 16, 512, 83);
  const vessel = smooth((noise(u, cut, 256, 512, 93) - 0.61) * 3.5) * (0.19 + latewood);
  // Pale medullary rays cut across the darker repeated lines of earlywood.
  const ray = smooth((noise(u + cut, cut, 256, 64, 109) - 0.74) * 4.5);
  const ribbon = noise(u, cut, 2, 8, 53);
  const shade = 276.0 - 34.0 * ribbon - 22.0 * tone - 16.0 * fibre - (14.0 + 32.0 * tone) * latewood
                      - 46.0 * vessel + 28.0 * ray - 6.0 * grit;
  finish(i, shade, 0.33 + 0.09 * fibre + 0.13 * latewood + 0.14 * vessel - 0.08 * ray,
         0.7 - 0.18 * latewood - 0.12 * fibre - 0.38 * vessel + 0.05 * ray - 0.04 * grit);
}

function masonry(i: i32, u: f64, v: f64, grit: f64, brick: bool): void {
  // Work in courses so the same distance field describes running-bond brick
  // (225 x 75 mm) and glazed square tiles (100 mm), including the bevels.
  const y = brick ? v * 4 + 0.035 * noise(u, v, 16, 8, 2) : v * 4;
  const row = i32(y);
  const x = brick ? u * 2 + 0.5 * (row & 1) + 0.016 * noise(u, v, 8, 16, 3) : u * 4;
  const col = i32(x);
  const fx = x - col, fy = y - row;
  const edge = min(min(fx, 1 - fx) * (brick ? 225.0 : 100.0), min(fy, 1 - fy) * (brick ? 75.0 : 100.0));
  const distance = edge - (brick ? 5.0 : 2.0);
  const bevel = smooth(distance / 5.5);
  const tone = hash(col & (brick ? 1 : 3), row & 3, 7);
  const face = smooth(distance + 0.5);
  let shade: f64, height: f64, roughness: f64;
  if (brick) {
    const clay = noise(u, v, 16, 16, 11);
    const pit = smooth((noise(u, v, 256, 256, 14) - 0.76) * 4) + max(0.0, grit - 0.94) * 5.2;
    shade = 193 + 32 * tone + 14 * bevel + 10 * clay - 24 * pit - 12 * grit;
    height = 0.25 + 0.62 * bevel + 0.08 * clay - 0.28 * pit - 0.06 * grit;
    roughness = 0.88 - 0.08 * bevel + 0.06 * pit + 0.04 * grit;
  } else {
    const pillow = Math.sin(fx * Math.PI) * Math.sin(fy * Math.PI);
    const glaze = noise(u, v, 8, 8, 13);
    shade = 225 + 10 * tone + 6 * pillow + 10 * bevel + 4 * glaze + 3 * grit;
    height = 0.35 + 0.45 * bevel + 0.14 * pillow + 0.04 * glaze;
    roughness = 0.22 - 0.08 * bevel + 0.04 * glaze + 0.02 * grit;
  }
  finish(i, mix(168 + 14 * grit, shade, face), mix(0.93 + 0.04 * grit, roughness, face),
         mix(0.07 + 0.04 * grit, height, face));
}

// The gap between the two closest hide cell centres vanishes along creases.
function pebble(u: f64, v: f64): f64 {
  const x = u * 32, y = v * 32;
  let nearest = 9.0, second = 9.0;
  for (let cy = i32(y) - 1; cy <= i32(y) + 1; cy++) {
    for (let cx = i32(x) - 1; cx <= i32(x) + 1; cx++) {
      const dx = cx - x + 0.18 + 0.64 * hash(cx & 31, cy & 31, 4099);
      const dy = cy - y + 0.18 + 0.64 * hash(cx & 31, cy & 31, 4100);
      const d = dx * dx + dy * dy;
      second = min(second, max(nearest, d));
      nearest = min(nearest, d);
    }
  }
  return smooth((Math.sqrt(second) - Math.sqrt(nearest)) / 0.34);
}

// Clip each terrazzo chip to a handful of irregular half-planes. Wrap the
// covered texels instead of drawing duplicate polygons along the borders.
const edgeX = new StaticArray<f64>(7), edgeY = new StaticArray<f64>(7), offset = new StaticArray<f64>(7);
function chips(w: i32, h: i32): void {
  for (let chip = 0; chip < 850; chip++) {
    const cx = hash(chip, 0, 1) * w, cy = hash(chip, 0, 2) * h;
    const radius = w * (chip < 165 ? 0.010 + 0.037 * hash(chip, 0, 3) : 0.001 + 0.006 * hash(chip, 0, 3));
    const sides = 5 + chip % 3;
    const rotation = hash(chip, 0, 4) * TAU;
    for (let j = 0; j < sides; j++) {
      const angle = rotation + (j + hash(chip, j, 5) * 0.25) * TAU / sides;
      unchecked(edgeX[j] = Math.cos(angle));
      unchecked(edgeY[j] = Math.sin(angle));
      unchecked(offset[j] = radius * (0.48 + 0.40 * hash(chip, j, 6)));
    }
    const reach = i32(radius * 1.3) + 2;
    for (let y = i32(cy) - reach; y <= i32(cy) + reach; y++) {
      for (let x = i32(cx) - reach; x <= i32(cx) + reach; x++) {
        let coverage = 1.0;
        for (let j = 0; j < sides && coverage > 0; j++) {
          coverage = min(coverage, unchecked(offset[j] - (x - cx) * edgeX[j] - (y - cy) * edgeY[j]) + 0.5);
        }
        if (coverage <= 0) continue;
        const i = (x & (w - 1)) + (y & (h - 1)) * w;
        const grit = hash(x, y, chip);
        const base = unchecked(pixels[i]);
        const roughness = f64(base >> 8) / 255.0;
        finish(i, mix(base & 255, 113 + 34 * (chip % 5) + 6 * grit, coverage),
               mix(roughness, 0.21 + 0.06 * grit, coverage), mix(unchecked(relief[i]), 0.72 - 0.04 * grit, coverage));
      }
    }
  }
}

// Periodic Sobel derivatives in tangent space, encoded as unsigned RGB.
function normals(w: i32, h: i32, strength: f64): void {
  for (let y = 0; y < h; y++) {
    const top = ((y + 1) & (h - 1)) * w, bottom = ((y - 1) & (h - 1)) * w;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const l = (x - 1) & (w - 1), r = (x + 1) & (w - 1);
      const tl = unchecked(relief[top + l]), tr = unchecked(relief[top + r]);
      const bl = unchecked(relief[bottom + l]), br = unchecked(relief[bottom + r]);
      const nx = strength * (tl + bl - tr - br + 2 * unchecked(relief[row + l] - relief[row + r]));
      const ny = strength * (bl + br - tl - tr + 2 * unchecked(relief[bottom + x] - relief[top + x]));
      const scale = 127.5 / Math.sqrt(1 + nx * nx + ny * ny);
      const i = row + x, tint = unchecked(pixels[i]);
      unchecked(pixels[i] = linear[tint & 255] | (tint & 0xff00)
        | (u32(128 + nx * scale) << 16) | (u32(128 + ny * scale) << 24));
    }
  }
}

export function bakeSurface(kind: i32, w: i32, h: i32, strength: f64): usize {
  if (w <= 0 || h <= 0 || w > CAPACITY / h || (w & (w - 1)) || (h & (h - 1))) unreachable();
  for (let y = 0; y < h; y++) {
    const v = f64(y) / h;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const u = f64(x) / w;
      const grit = hash(x, y, kind + 1);
      switch (kind) {
        case Surface.Wood:
          wood(i, u, v, grit);
          break;
        case Surface.Fabric: {
          const over = (((x >> 4) + (y >> 4)) & 3) < 2;
          const warp = Math.sin((x & 15) * Math.PI / 16), weft = Math.sin((y & 15) * Math.PI / 16);
          const twist = Math.sin(((over ? y : x) * 4 + (over ? x : y)) * TAU / 16);
          const slub = over ? hash(x >> 4, y >> 7, 9) : hash(x >> 7, y >> 4, 10);
          const thread = mix(warp, weft, over ? 0.21 : 0.79) * (0.91 + 0.09 * twist);
          finish(i, 192 + 43 * thread + 17 * slub + 6 * grit, 0.96 - 0.13 * thread + 0.03 * grit,
                 thread + 0.11 * slub + 0.08 * grit);
          break;
        }
        case Surface.Metal: {
          const row = hash(0, y, 19), streak = noise(u, v, 8, 1024, 27);
          finish(i, 227 + 16 * streak + 10 * row + 4 * grit, 0.36 - 0.16 * streak + 0.03 * grit,
                 0.45 * streak + 0.35 * row + 0.2 * noise(u, v, 4, 32, 35));
          break;
        }
        case Surface.Paint: {
          const peel = 0.6 * noise(u, v, 32, 32, 13) + 0.4 * noise(u, v, 256, 256, 19);
          finish(i, 255, 0.36 + 0.08 * peel + 0.03 * grit, 0.8 * peel + 0.2 * grit);
          break;
        }
        case Surface.Marble: {
          const cloud = noise(u, v, 4, 4, 2);
          const vein = 2 * u + v + 1.2 * cloud + 0.32 * noise(u, v, 8, 8, 7) + 0.09 * noise(u, v, 32, 32, 9)
                      + 0.024 * noise(u, v, 128, 128, 4) + 0.006 * noise(u, v, 512, 512, 8);
          const d = abs(vein - Math.floor(vein + 0.5));
          const main = 1 - smooth(d * (9 + 19 * cloud));
          const branch = 2 * vein + 0.7 * noise(u, v, 4, 4, 13);
          const fine = 1 - smooth(abs(branch - Math.floor(branch + 0.5)) * 55);
          finish(i, 252 - 15 * cloud - 40 * main - 48 * fine - 41 * (1 - smooth(d * 110)) - 4 * grit,
                 0.14 + 0.07 * cloud + 0.11 * main + 0.05 * fine + 0.02 * grit,
                 0.78 + 0.08 * cloud - 0.32 * main - 0.18 * fine - 0.03 * grit);
          break;
        }
        case Surface.Brick:
        case Surface.Tile:
          masonry(i, u, v, grit, kind == Surface.Brick);
          break;
        case Surface.Concrete: {
          const cloud = noise(u, v, 4, 4, 3), mottling = noise(u, v, 16, 16, 7), sand = noise(u, v, 128, 128, 9);
          const pit = smooth((noise(u, v, 512, 512, 20) - 0.88) * 9) + max(0.0, 0.008 - grit) * 75;
          finish(i, 242 - 20 * cloud - 16 * mottling - 13 * sand - 36 * pit - 8 * grit,
                 0.72 + 0.10 * cloud + 0.08 * pit + 0.06 * grit,
                 0.75 - 0.14 * cloud - 0.1 * mottling - 0.08 * sand - 0.42 * pit - 0.07 * grit);
          break;
        }
        case Surface.Stone: {
          const strata = v + 0.08 * noise(u, v, 4, 4, 23);
          const band = noise(u, strata, 4, 16, 15), pore = smooth((noise(u, strata, 64, 128, 17) - 0.7) * 4);
          const mica = noise(u, strata, 256, 512, 12);
          finish(i, 250 - 20 * band - 28 * pore - 17 * mica - 8 * grit, 0.52 + 0.16 * band + 0.20 * pore + 0.06 * grit,
                 0.78 - 0.14 * band - 0.48 * pore - 0.16 * mica - 0.08 * grit);
          break;
        }
        case Surface.Terrazzo:
          finish(i, 223 + 22 * grit, 0.48 + 0.08 * grit, 0.63 - 0.07 * grit);
          break;
        case Surface.Leather: {
          const grain = pebble(u, v), hide = noise(u, v, 4, 4, 29), pores = noise(u, v, 256, 256, 6);
          finish(i, 201 + 38 * grain + 6 * hide + 11 * pores - 5 * grit, 0.66 - 0.24 * grain + 0.04 * grit,
                 0.25 + 0.65 * grain + 0.08 * hide + 0.10 * pores - 0.04 * grit);
          break;
        }
        case Surface.Glass: {
          const ripple = noise(u, v, 8, 8, 31);
          finish(i, 255, 0.07 + 0.04 * ripple, 0.5 + 0.18 * ripple);
          break;
        }
        default: unreachable();
      }
    }
  }
  if (kind == Surface.Terrazzo) chips(w, h);
  normals(w, h, strength);
  return changetype<usize>(pixels);
}
