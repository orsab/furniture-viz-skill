import * as T from 'three';

const WHITE = new T.Color(0xffffff);

// Millimetres per tile, Sobel strength and final tangent-space normal scale.
// Keep the IDs in sync with Surface in engine/surfaces.ts.
const recipes = {
  wood:     { id: 0, mmX: 1550, mmY: 360, strength: 1.35, normalScale: 0.28 },
  fabric:   { id: 1, mmX: 46, mmY: 46, strength: 2.2, normalScale: 0.45 },
  metal:    { id: 2, mmX: 180, mmY: 180, strength: 0.9, normalScale: 0.14 },
  paint:    { id: 3, mmX: 120, mmY: 120, strength: 0.55, normalScale: 0.045 },
  marble:   { id: 4, mmX: 700, mmY: 700, strength: 0.85, normalScale: 0.1 },
  brick:    { id: 5, mmX: 450, mmY: 300, strength: 3, normalScale: 0.72 },
  concrete: { id: 6, mmX: 650, mmY: 650, strength: 1.8, normalScale: 0.34 },
  stone:    { id: 7, mmX: 600, mmY: 600, strength: 2, normalScale: 0.42 },
  terrazzo: { id: 8, mmX: 500, mmY: 500, strength: 1.3, normalScale: 0.18 },
  tile:     { id: 9, mmX: 400, mmY: 400, strength: 2.4, normalScale: 0.48 },
  leather:  { id: 10, mmX: 180, mmY: 180, strength: 2.1, normalScale: 0.38 },
  glass:    { id: 11, mmX: 500, mmY: 500, strength: 0.35, normalScale: 0.025 }
};

function makeSurfaceTexture({ id, mmX, mmY, strength }, { engine, maxAnisotropy }) {
  // Long grain needs more texels along a board; a fine woven swatch repeats
  // every 46 mm and doesn't need the same budget as a slab of stone.
  const width = mmX > 500 ? 2048 : 1024;
  const height = mmY > 500 ? 2048 : 1024;
  const tex = new T.DataTexture(null, width, height);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.repeat.set(500 / mmX, 500 / mmY);
  tex.anisotropy = Math.min(8, maxAnisotropy);
  // The device uploads synchronously before another bake can reuse the buffer.
  // Context restoration regenerates the same tile, not a retained CPU copy.
  tex.bakeSurface = () => {
    const address = engine.bakeSurface(id, width, height, strength);
    return new Uint8Array(engine.memory.buffer, address, width * height * 4);
  };
  return tex;
}

export const SURFACE_PROPS = {
  wood: { roughness: 1, metalness: 0, clearcoat: 0.16, clearcoatRoughness: 0.38, sheen: 0, sheenRoughness: 1, envMapIntensity: 0.95 },
  fabric: { roughness: 1, metalness: 0, clearcoat: 0, clearcoatRoughness: 0, sheen: 0.55, sheenRoughness: 0.72, envMapIntensity: 0.78 },
  metal: { roughness: 1, metalness: 0.88, clearcoat: 0.08, clearcoatRoughness: 0.25, sheen: 0, sheenRoughness: 1, envMapIntensity: 1.35 },
  paint: { roughness: 1, metalness: 0, clearcoat: 0.14, clearcoatRoughness: 0.42, sheen: 0, sheenRoughness: 1, envMapIntensity: 0.9 },
  marble: { roughness: 1, metalness: 0, clearcoat: 0.52, clearcoatRoughness: 0.14, sheen: 0, sheenRoughness: 1, envMapIntensity: 1.15 },
  brick: { roughness: 1, metalness: 0, clearcoat: 0, clearcoatRoughness: 0, sheen: 0, sheenRoughness: 1, envMapIntensity: 0.72 },
  concrete: { roughness: 1, metalness: 0, clearcoat: 0.04, clearcoatRoughness: 0.65, sheen: 0, sheenRoughness: 1, envMapIntensity: 0.78 },
  stone: { roughness: 1, metalness: 0, clearcoat: 0.1, clearcoatRoughness: 0.45, sheen: 0, sheenRoughness: 1, envMapIntensity: 0.88 },
  terrazzo: { roughness: 1, metalness: 0, clearcoat: 0.34, clearcoatRoughness: 0.22, sheen: 0, sheenRoughness: 1, envMapIntensity: 1.02 },
  tile: { roughness: 1, metalness: 0, clearcoat: 0.62, clearcoatRoughness: 0.12, sheen: 0, sheenRoughness: 1, envMapIntensity: 1.18 },
  leather: { roughness: 1, metalness: 0, clearcoat: 0.18, clearcoatRoughness: 0.36, sheen: 0.18, sheenRoughness: 0.62, envMapIntensity: 0.96 },
  glass: { roughness: 1, metalness: 0.06, clearcoat: 0.9, clearcoatRoughness: 0.05, sheen: 0, sheenRoughness: 1, envMapIntensity: 1.45, transparent: true, opacity: 0.44, depthWrite: false }
};

export function makeFinishes(spec, renderer) {
  const textures = new Map(), entries = new Map();
  for (const slot of spec.slots) {
    const base = new T.MeshPhysicalMaterial();
    entries.set(slot.id, { slot, base, instances: [base], index: -1, tint: null, preset: null });
  }

  function applySurface(m, kind) {
    const recipe = recipes[kind];
    if (!textures.has(kind)) textures.set(kind, makeSurfaceTexture(recipe, renderer));
    m.map = textures.get(kind);
    m.normalScale.setScalar(recipe.normalScale);
  }

  function applyToMaterial(m, preset, tint) {
    const kind = Object.hasOwn(SURFACE_PROPS, preset.surface) ? preset.surface : 'paint';
    const props = SURFACE_PROPS[kind];
    applySurface(m, kind);
    m.roughness = props.roughness;
    m.metalness = props.metalness;
    m.clearcoat = props.clearcoat;
    m.clearcoatRoughness = props.clearcoatRoughness;
    m.sheen = props.sheen;
    m.sheenRoughness = props.sheenRoughness;
    m.envMapIntensity = props.envMapIntensity;
    m.transparent = Boolean(props.transparent);
    m.opacity = props.opacity ?? 1;
    m.depthWrite = props.depthWrite ?? true;
    m.color.set(tint || preset.color);
    if (kind === 'fabric') {
      m.sheenColor.copy(m.color).lerp(WHITE, 0.45);
    } else if (kind === 'leather') {
      m.sheenColor.copy(m.color).lerp(WHITE, 0.25);
    } else {
      m.sheenColor.set(0x000000);
    }
  }

  function update(finishes) {
    for (const [id, e] of entries) {
      const { index, tint } = finishes[id];
      const preset = e.slot.finishes[index];
      if (!preset || (e.index === index && e.tint === tint && e.preset === preset)) continue;
      e.index = index;
      e.tint = tint;
      e.preset = preset;
      for (const m of e.instances) applyToMaterial(m, preset, tint);
    }
  }

  function getForPart(id) {
    const e = entries.get(id);
    if (!e) return null;
    const m = new T.MeshPhysicalMaterial();
    e.instances.push(m);
    if (e.index >= 0) applyToMaterial(m, e.slot.finishes[e.index], e.tint);
    return m;
  }

  return { get: id => entries.get(id).base, getForPart, update, applySurface };
}

// Give each face a physically sized grain chart. Board edges and the adjacent panel face
// share their long direction; slender uprights run lengthwise instead of across the grain.
export function mapBoardUV(g, size, phase) {
  const p = g.getAttribute('position'), normal = g.getAttribute('normal'), uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const nx = Math.abs(normal.getX(i)), ny = Math.abs(normal.getY(i)), nz = Math.abs(normal.getZ(i));
    let a, b;
    if (nx >= ny && nx >= nz) {
      if (size[1] > size[2]) { a = y; b = z; } else { a = z; b = y; }
    } else if (ny >= nz) {
      if (size[0] >= size[2]) { a = x; b = z; } else { a = z; b = x; }
    } else if (size[1] > size[0]) { a = y; b = x; } else { a = x; b = y; }
    uv.setXY(i, a / 500 + phase, b / 500 + 0.618 * phase);
  }
  uv.needsUpdate = true;
}

// Map cylinder barrels so grain/brushing runs along cylinder height without seam stretch,
// and end caps map planar XZ at matching physical scale.
export function mapCylinderUV(g, size, phase) {
  const p = g.getAttribute('position'), normal = g.getAttribute('normal'), uv = g.getAttribute('uv');
  const circ = Math.PI * (size[0] + size[2]) * 0.5;
  for (let i = 0; i < p.count; i++) {
    const ny = Math.abs(normal.getY(i));
    if (ny < 0.9) {
      const u = uv.getX(i), v = uv.getY(i);
      uv.setXY(i, v * (size[1] / 500) + phase, u * (circ / 500) + 0.618 * phase);
    } else {
      uv.setXY(i, (p.getX(i) * size[0]) / 500 + phase, (p.getZ(i) * size[2]) / 500 + 0.618 * phase);
    }
  }
  uv.needsUpdate = true;
}

export function makePlate(width, height) {
  const canvas = document.createElement('canvas');
  const aspect = width / height;
  canvas.width = Math.max(256, Math.min(2048, Math.round(640 * aspect)));
  canvas.height = Math.max(96, Math.min(1024, Math.round(canvas.width / aspect)));
  const ctx = canvas.getContext('2d'), tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  const mat = new T.MeshPhysicalMaterial({
    map: tex, metalness: 0.62, roughness: 0.32, clearcoat: 0.15, clearcoatRoughness: 0.3,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(width, height), mat);
  mesh.receiveShadow = true; mesh.visible = false;
  let previous;
  return {
    mesh,
    setText(text) {
      if (text === previous) return;
      previous = text; mesh.visible = Boolean(text.trim());
      if (!mesh.visible) return;
      const w = canvas.width, h = canvas.height;
      const wash = ctx.createLinearGradient(0, 0, w, h);
      wash.addColorStop(0, '#f3e2b8'); wash.addColorStop(0.5, '#dbc18d'); wash.addColorStop(1, '#ead4a7');
      ctx.fillStyle = wash; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,250,235,0.08)';
      for (let y = 2; y < h; y += 3) ctx.fillRect(0, y, w, 1);
      ctx.strokeStyle = '#977f54'; ctx.lineWidth = Math.max(1.5, h * 0.022);
      ctx.strokeRect(w * 0.024, h * 0.08, w * 0.952, h * 0.84);
      ctx.strokeStyle = 'rgba(255,248,228,0.45)'; ctx.lineWidth = Math.max(1, h * 0.01);
      ctx.strokeRect(w * 0.032, h * 0.12, w * 0.936, h * 0.76);
      let fontSize = h * 0.56;
      ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
      const measured = ctx.measureText(text).width;
      if (measured > w * 0.84) fontSize *= (w * 0.84) / measured;
      ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
      ctx.fillStyle = '#2d2920'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(text, w / 2, h * 0.52); tex.needsUpdate = true;
    }
  };
}
