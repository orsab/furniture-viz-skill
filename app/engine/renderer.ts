// AssemblyScript. Only resource handles and WebGL calls cross the browser boundary.
// The frame arena grows to the high-water mark of the scene, never per animation tick.
import * as gpu from './gpu';

const SCREEN = 0, SUN = 1, CONTACT = 2, CAMERA = 3, BULB = 4, FILL = 5, RIM = 6;
const DOUBLE_SIDE = 2, TRIANGLES = 4;
const MAX_BULBS = 32, SHADOW_BULBS = 4;
type Floats = StaticArray<f32>;

function floats(length: i32): Floats { return new StaticArray<f32>(length); }
const view = floats(16), projection = floats(16), model = floats(16);
export const viewPtr = changetype<usize>(view);
export const projectionPtr = changetype<usize>(projection);
export const modelPtr = changetype<usize>(model);
const camera = floats(16), sun = floats(16), fill = floats(16), rim = floats(16), light = floats(16);
const clip = floats(16), frame = floats(16), rig = floats(13 * 4);
const bulbs = floats(MAX_BULBS * 8), backdrop = floats(32);
let dirty = true, sunDirty = true, count = 0, lastCount = 0, bulbCount = 0, lastBulbs = 0;
let sunX: f32 = -1.4, sunY: f32 = 2.4, sunZ: f32 = 1.7;

function vec4(data: Floats, offset: i32, x: f32, y: f32, z: f32, w: f32): void {
  data[offset] = x; data[offset + 1] = y; data[offset + 2] = z; data[offset + 3] = w;
}

function product(out: Floats, a: Floats, b: Floats): void {
  for (let i = 0; i < 16; i += 4) {
    for (let j = 0; j < 4; j++) {
      out[i + j] = a[j] * b[i] + a[j+4] * b[i+1] + a[j+8] * b[i+2] + a[j+12] * b[i+3];
    }
  }
}

// Oriented studio projection centered on the actual furniture, in millimeters.
function studioLight(vp: Floats, a: f32, b: f32, c: f32): void {
  const k: f32 = 1 / Mathf.sqrt(a*a + b*b + c*c), h: f32 = 1 / Mathf.sqrt(a*a + c*c);
  const s: f32 = 1 / frame[7];
  vec4(vp, 0, c*h*s, -a*b*k*h*s, -0.5*a*k*s, 0);
  vec4(vp, 4, 0, k/h*s, -0.5*b*k*s, 0);
  vec4(vp, 8, -a*h*s, -c*b*k*h*s, -0.5*c*k*s, 0);
  for (let i = 0; i < 3; i++) vp[i+12] = -(frame[4]*vp[i] + frame[5]*vp[i+4] + frame[6]*vp[i+8]);
  vp[15] = 1;
}

// Six 90 degree frusta. The two axes after the major axis form each face's UVs.
function bulbFace(index: i32, face: i32): void {
  const axis = face >> 1, u = (axis+1)%3, v = (axis+2)%3, p = index*8;
  const sign: f32 = (face & 1) ? -1 : 1;
  const far = bulbs[p+3], near: f32 = 8;
  const scale = (far+near)/(far-near);
  memory.fill(changetype<usize>(light), 0, 64);
  light[4*u] = 1; light[4*v+1] = 1;
  light[4*axis+2] = sign*scale; light[4*axis+3] = sign;
  const w = -sign*bulbs[p+axis];
  vec4(light, 12, -bulbs[p+u], -bulbs[p+v], w*scale-2*far*near/(far-near), w);
}

class Item {
  world: Floats = floats(16);
  material: Floats = floats(32);
  textures: StaticArray<i32> = new StaticArray<i32>(6);
  geometry: i32 = 0; mode: i32 = 0; start: i32 = 0; size: i32 = 0;
  x: f32 = 0; y: f32 = 0; z: f32 = 0;
  rx: f32 = 0; ry: f32 = 0; rz: f32 = 0;
  side: i32 = 0; casts: bool = false; inverted: bool = false;
  blend: bool = false; write: bool = true;
  slope: f32 = 0; bias: f32 = 0; order: f32 = 0;
  depth: f32 = 0; onScreen: bool = false;

  // Evaluate all six clip planes against a transformed box, not a sphere around a long panel.
  visible(vp: Floats): bool {
    product(clip, vp, this.world);
    for (let i = 0; i < 3; i++) {
      for (let sign: f32 = -1; sign <= 1; sign += 2) {
        const a = clip[3] + sign*clip[i], b = clip[7] + sign*clip[i+4], c = clip[11] + sign*clip[i+8];
        const center = a*this.x + b*this.y + c*this.z + clip[15] + sign*clip[i+12];
        if (center + abs(a)*this.rx + abs(b)*this.ry + abs(c)*this.rz < 0) return false;
      }
    }
    return true;
  }

  submit(depthOnly: bool, shadow: bool): void {
    gpu.state(shadow ? DOUBLE_SIDE : this.side, this.inverted, depthOnly || this.write,
      !depthOnly && this.blend, this.slope, this.bias);
    gpu.matrix('uWorld', changetype<usize>(this.world));
    gpu.vectors('uMaterial', changetype<usize>(this.material), 8);
    if (!depthOnly || this.material[21] > 0) gpu.bind(0, this.textures[0]);
    if (!depthOnly) for (let i = 1; i < 6; i++) gpu.bind(i, this.textures[i]);
    gpu.draw(this.geometry, this.mode, this.start, this.size);
  }
}

const items = new Array<Item>(), transparent = new Array<Item>();

export function setColor(slot: i32, rgb: i32, intensity: f32): void {
  const offset = slot * 4;
  for (let j = 0; j < 3; j++) {
    const c = f32((rgb >> (16-j*8)) & 255)/255;
    rig[offset+j] = c <= 0.04045 ? c / 12.92 : Mathf.pow((c+0.055)/1.055, 2.4);
  }
  rig[offset+3] = intensity;
}

export function begin(ex: f32, ey: f32, ez: f32, ortho: bool, x: f32, y: f32, z: f32, r: f32): void {
  count = 0; bulbCount = 0;
  product(camera, projection, view);
  vec4(frame, 0, ex, ey, ez, ortho ? 1 : 0);
  if (x != frame[4] || y != frame[5] || z != frame[6] || r != frame[7]) dirty = true;
  vec4(frame, 4, x, y, z, r);
  vec4(frame, 8, 1/projection[0], 1/projection[5], projection[10], projection[14]);
}

export function point(x: f32, y: f32, z: f32, distance: f32, r: f32, g: f32, b: f32, power: f32): void {
  const p = bulbCount * 8;
  if (bulbs[p] != x || bulbs[p+1] != y || bulbs[p+2] != z || bulbs[p+3] != distance) dirty = true;
  vec4(bulbs, p, x, y, z, distance);
  vec4(bulbs, p+4, r*power, g*power, b*power, 0);
  bulbCount++;
}

export function mesh(geometry: i32, mode: i32, start: i32, size: i32, side: i32, casts: bool,
  blend: bool, write: bool, order: f32, slope: f32, bias: f32,
  x0: f32, y0: f32, z0: f32, x1: f32, y1: f32, z1: f32): void {
  if (count == items.length) items.push(new Item());
  const item = items[count++];
  if (item.casts != casts || (casts && (item.geometry != geometry || item.start != start || item.size != size))) dirty = true;
  for (let i = 0; i < 16; i++) {
    if (casts && item.world[i] != model[i]) dirty = true;
    item.world[i] = model[i];
  }
  item.geometry = geometry; item.mode = mode; item.start = start; item.size = size;
  item.x = (x0+x1)*0.5; item.y = (y0+y1)*0.5; item.z = (z0+z1)*0.5;
  item.rx = (x1-x0)*0.5; item.ry = (y1-y0)*0.5; item.rz = (z1-z0)*0.5;
  item.inverted = model[0]*(model[5]*model[10]-model[6]*model[9])
    + model[1]*(model[6]*model[8]-model[4]*model[10]) + model[2]*(model[4]*model[9]-model[5]*model[8]) < 0;
  item.side = side; item.casts = casts; item.blend = blend; item.write = write;
  item.order = order; item.slope = slope; item.bias = bias;
  item.onScreen = item.visible(camera);
  if (item.onScreen && blend) {
    const z = clip[2]*item.x + clip[6]*item.y + clip[10]*item.z + clip[14];
    const w = clip[3]*item.x + clip[7]*item.y + clip[11]*item.z + clip[15];
    item.depth = z/max<f32>(w, 0.0001);
  }
}

export function surface(r: f32, g: f32, b: f32, opacity: f32, er: f32, eg: f32, eb: f32, emission: f32,
  metal: f32, rough: f32, nx: f32, ny: f32, env: f32, coat: f32, gloss: f32, sheen: f32, fuzz: f32,
  kind: f32, cutoff: f32, ao: f32, colors: bool): void {
  const item = items[count-1], m = item.material;
  if (item.casts && m[21] != cutoff) dirty = true;
  vec4(m, 0, r, g, b, opacity);
  vec4(m, 4, er*emission, eg*emission, eb*emission, metal);
  vec4(m, 8, rough, nx, ny, env);
  vec4(m, 12, coat, gloss, sheen, fuzz);
  vec4(m, 20, kind, cutoff, ao, colors ? 1 : 0);
}

export function maps(base: i32, normal: i32, rough: i32, metal: i32, ao: i32, emissive: i32,
  sx: f32, sy: f32, ox: f32, oy: f32, rotation: f32, uv1: i32, receive: bool): void {
  const item = items[count-1], t = item.textures, m = item.material;
  if (item.casts && m[21] > 0 && t[0] != base) dirty = true;
  t[0] = base; t[1] = normal; t[2] = rough; t[3] = metal; t[4] = ao; t[5] = emissive;
  vec4(m, 16, sx, sy, ox, oy);
  vec4(m, 24, f32(uv1&1), f32((uv1>>1)&1), f32((uv1>>2)&1), f32((uv1>>3)&1));
  vec4(m, 28, f32((uv1>>4)&1), f32((uv1>>5)&1), rotation, receive ? 1 : 0);
}

function depthPass(kind: i32, vp: Floats, size: i32, layer: i32 = 0): void {
  gpu.target(kind, size, layer);
  gpu.matrix('uVP', changetype<usize>(vp));
  const shadow = kind != CAMERA;
  for (let i = 0; i < count; i++) {
    const item = items[i];
    if (shadow ? (item.casts && item.visible(vp)) : (item.onScreen && item.write && !item.blend)) {
      item.submit(true, shadow);
    }
  }
}

// Called on context restoration as well as first use; orbiting needs no new light maps.
export function invalidate(): void { dirty = true; }

export function setRoomEnvironment(enabled: bool): void { rig[48] = enabled ? 1 : 0; }

export function setSunlight(x: f32, y: f32, z: f32, power: f32, warmth: f32, sky: f32): void {
  if (x != sunX || y != sunY || z != sunZ) {
    sunX = x; sunY = y; sunZ = z;
    sunDirty = true;
  }
  rig[49] = power;
  rig[50] = warmth;
  rig[51] = sky;
}

export function render(ao: bool, clear: bool): void {
  if (count != lastCount || bulbCount != lastBulbs) dirty = true;
  lastCount = count; lastBulbs = bulbCount;
  if (dirty || sunDirty || ao) gpu.program(true);
  if (dirty || sunDirty) {
    studioLight(sun, sunX, sunY, sunZ);
    depthPass(SUN, sun, 2048);
    sunDirty = false;
  }
  if (dirty) {
    const x = frame[4], z = frame[6], r = frame[7];
    studioLight(fill, 1, 0.8, -0.55);
    studioLight(rim, -0.6, 0.9, -1.25);
    depthPass(FILL, fill, 1024);
    depthPass(RIM, rim, 1024);
    // Height above the floor of the nearest underside, including feet and open doors.
    vec4(light, 0, 1/r, 0, 0, 0); vec4(light, 4, 0, 0, 1/r, 0);
    vec4(light, 8, 0, 1/r, 0, 0); vec4(light, 12, -x/r, -z/r, -1, 1);
    depthPass(CONTACT, light, 1024);
    for (let i = 0; i < min(SHADOW_BULBS, bulbCount); i++) {
      for (let j = 0; j < 6; j++) {
        bulbFace(i, j);
        depthPass(BULB, light, 384, i*6+j);
      }
    }
    dirty = false;
  }
  if (ao) depthPass(CAMERA, camera, 0);
  gpu.target(SCREEN, 0, 0);
  gpu.program(false);
  gpu.matrix('uVP', changetype<usize>(camera));
  gpu.matrix('uView', viewPtr);
  gpu.matrix('uSun', changetype<usize>(sun));
  gpu.matrix('uFill', changetype<usize>(fill));
  gpu.matrix('uRim', changetype<usize>(rim));
  vec4(frame, 12, ao ? 1 : 0, clear ? 1 : 0, f32(bulbCount), f32(min(SHADOW_BULBS, bulbCount)));
  gpu.vectors('uFrame', changetype<usize>(frame), 4);
  gpu.vectors('uRig', changetype<usize>(rig), 13);
  if (bulbCount > 0) gpu.vectors('uBulbs', changetype<usize>(bulbs), bulbCount*2);
  let n = 0;
  for (let i = 0; i < count; i++) {
    const item = items[i];
    if (!item.onScreen) continue;
    if (!item.blend) { item.submit(false, false); continue; }
    // Stable back-to-front order for glazing, X-ray panels and wire overlays.
    let j = n++;
    while (j > 0) {
      const other = transparent[j-1];
      if (other.order < item.order || (other.order == item.order && other.depth >= item.depth)) break;
      transparent[j] = other;
      j--;
    }
    transparent[j] = item;
  }
  if (!clear) {
    backdrop[20] = 3;
    gpu.state(DOUBLE_SIDE, false, false, false, 0, 0);
    gpu.vectors('uMaterial', changetype<usize>(backdrop), 8);
    gpu.draw(0, TRIANGLES, 0, 3);
  }
  for (let i = 0; i < n; i++) transparent[i].submit(false, false);
}
