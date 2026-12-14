import { createDevice } from './webgl.mjs';
import { DEFAULT_SUN_TIME, sunAtMinute } from '../presets.mjs';

// Material modes shared with fragment.glsl. Floors reuse the furniture maps.
const floorModes = { oak: 5, stone: 6, concrete: 7 };

// Three.js remains the editor's scene graph, GLB reader and ray picker. The GPU
// never receives Three renderer objects: only buffers, texture handles and values.
export async function createRenderer(onRestore) {
  if (typeof WebAssembly === 'undefined') throw new Error('WebAssembly unavailable.');
  const canvas = document.createElement('canvas');
  const gpu = createDevice(canvas);
  const { gl, texture } = gpu;
  const binary = document.getElementById('renderer').textContent;
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(binary) : Uint8Array.from(atob(binary), c => c.charCodeAt(0));
  const { instance } = await WebAssembly.instantiate(bytes, {
    gpu: gpu.imports,
    env: { abort(_message, _file, line, column) { throw new Error(`Renderer error at ${line}:${column}`); } }
  });
  const engine = instance.exports;
  gpu.setMemory(engine.memory);
  const model = engine.modelPtr.value >>> 2, view = engine.viewPtr.value >>> 2, projection = engine.projectionPtr.value >>> 2;
  const maxTextureSize = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  let roomEnvironment = false;
  canvas.addEventListener('webglcontextlost', event => event.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => {
    gpu.init();
    if (roomEnvironment) gpu.ensureRoomEnvironment();
    engine.invalidate();
    onRestore();
  });

  function setRoomEnvironment(enabled) {
    if (roomEnvironment === enabled) return;
    roomEnvironment = enabled;
    if (enabled && !gl.isContextLost()) gpu.ensureRoomEnvironment();
    engine.setRoomEnvironment(enabled);
  }

  function setSunTime(minute) {
    const { direction: [x, y, z], power, warmth, sky } = sunAtMinute(minute);
    engine.setSunlight(x, y, z, power, warmth, sky);
  }
  setSunTime(DEFAULT_SUN_TIME);

  function setLighting(p) {
    engine.setColor(0, p.hemiSky, p.hemiIntensity);
    engine.setColor(1, p.hemiGround, p.exposure);
    engine.setColor(2, p.keyColor, p.keyIntensity);
    engine.setColor(3, p.fillColor, p.fillIntensity);
    engine.setColor(4, p.rimColor, p.rimIntensity);
    engine.setColor(5, p.envWall, p.envIntensity);
    engine.setColor(6, p.envFloor, 1);
    engine.setColor(7, p.envSoftbox, 1);
    engine.setColor(8, p.envWindow, 1);
    engine.setColor(9, p.envRim, 1);
    engine.setColor(10, parseInt(p.bgInner.slice(1), 16), 1);
    engine.setColor(11, parseInt(p.bgOuter.slice(1), 16), 1);
  }

  function submit(object, m, group) {
    if (!m?.visible) return;
    const g = object.geometry;
    const start = Math.max(g.drawRange.start, group?.start ?? 0);
    const end = Math.min(g.index?.count ?? g.attributes.position.count, g.drawRange.start + g.drawRange.count,
      group ? group.start + group.count : Infinity);
    if (end <= start) return;
    const id = gpu.geometry(g);
    const mode = object.isMesh ? gl.TRIANGLES : object.isLineSegments ? gl.LINES : object.isPoints ? gl.POINTS : gl.LINE_STRIP;
    const { min, max } = g.boundingBox;
    const floor = m.isShadowMaterial;
    gpu.heap().set(object.matrixWorld.elements, model);
    engine.mesh(id, mode, start, end-start, m.side, object.castShadow, m.transparent && !floor, m.depthWrite,
      object.renderOrder, m.polygonOffset ? m.polygonOffsetFactor : 0, m.polygonOffset ? m.polygonOffsetUnits : 0,
      min.x, min.y, min.z, max.x, max.y, max.z);
    const c = m.color, e = m.emissive, scale = m.normalScale;
    const shading = m.map?.bakeSurface ? floorModes[m.userData.roomFloor] ?? 4 :
      floor ? 2 : m.isMeshStandardMaterial ? 0 : 1;
    engine.surface(c.r, c.g, c.b, m.opacity, e?.r ?? 0, e?.g ?? 0, e?.b ?? 0, m.emissiveIntensity ?? 1,
      m.metalness ?? 0, m.roughness ?? 1, scale?.x ?? 1, scale?.y ?? 1, m.envMapIntensity ?? 1,
      m.clearcoat ?? 0, m.clearcoatRoughness ?? 0, m.sheen ?? 0, m.sheenRoughness ?? 1,
      shading, m.alphaTest, m.aoMapIntensity ?? 1, m.vertexColors);
    const uv = m.map ?? m.normalMap ?? m.roughnessMap;
    const uv1 = (m.map?.channel === 1) | ((m.normalMap?.channel === 1) << 1) | ((m.roughnessMap?.channel === 1) << 2)
      | ((m.metalnessMap?.channel === 1) << 3) | ((m.aoMap?.channel === 1) << 4) | ((m.emissiveMap?.channel === 1) << 5);
    engine.maps(texture(m.map), texture(m.normalMap, 1), texture(m.roughnessMap), texture(m.metalnessMap),
      texture(m.aoMap), texture(m.emissiveMap), uv?.repeat.x ?? 1, uv?.repeat.y ?? 1,
      uv?.offset.x ?? 0, uv?.offset.y ?? 0, uv?.rotation ?? 0, uv1, object.receiveShadow);
  }

  function collect(obj) {
    if (obj.isPointLight && obj.intensity > 0) {
      const m = obj.matrixWorld.elements, c = obj.color;
      engine.point(m[12], m[13], m[14], obj.distance, c.r, c.g, c.b, obj.intensity);
    } else if (obj.isMesh || obj.isLine || obj.isPoints) {
      if (Array.isArray(obj.material)) {
        for (const group of obj.geometry.groups) submit(obj, obj.material[group.materialIndex], group);
      } else submit(obj, obj.material, null);
    }
  }

  function render(scene, camera, bounds, ao, transparent) {
    if (gl.isContextLost()) return;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const heap = gpu.heap();
    heap.set(camera.matrixWorldInverse.elements, view);
    heap.set(camera.projectionMatrix.elements, projection);
    const { min, max } = bounds, eye = camera.position;
    engine.begin(eye.x, eye.y, eye.z, camera.isOrthographicCamera,
      (min.x + max.x)/2, (min.y + max.y)/2, (min.z + max.z)/2, Math.max(5, min.distanceTo(max) * 0.65));
    scene.traverseVisible(collect);
    engine.render(ao, transparent);
  }

  function resize(width, height, ratio = 1) {
    const scale = Math.min(ratio, maxTextureSize / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
  }
  return { canvas, engine, maxTextureSize, maxAnisotropy: gpu.maxAnisotropy,
    setLighting, setSunTime, setRoomEnvironment, setRoomHdr: gpu.setRoomHdr, resize, render };
}
