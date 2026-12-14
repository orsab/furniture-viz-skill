import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneModel } from 'three/addons/utils/SkeletonUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { createRenderer } from './engine/scene.mjs';
import { resolveVec } from '../lib/coordinates.mjs';
import {
  createKinematics,
  makePersonOBB,
  planJointClearance,
  planSafeOpenAll,
  planSequentialOpening,
  stepPhysicsSubstep
} from '../lib/kinematics.mjs';
import { STUDIO_PRESETS, LED_TEMPS, ROOM_WALL_PRESETS, ROOM_FLOOR_PRESETS } from './presets.mjs';
import {
  DEFAULT_ACTION_DELAY_MS,
  AUTO_CLOSE_HOLD_SEC,
  JOINT_AUTO_CLOSE_SEC,
  REACH_ZONE_COLORS,
  computePersonReachZones,
  isShelfLikePart,
  classifyShelfAccessibility,
  detectSeats,
  findJointHandleTarget,
  computeInteractionTarget,
  clampPersonOutsideObstacles,
  resolveWalkStandPoint,
  planFloorPath,
  pickNextPersonAction
} from './person-ai.mjs';
import { makeMannequin } from './mannequin.mjs';
import { STRIDE } from './figure-motion.mjs';
import { movieJointOpening } from './movie.mjs';
import { makeFinishes, makePlate, mapBoardUV, mapCylinderUV } from './materials.mjs';

const rad = T.MathUtils.degToRad;
const clamp = T.MathUtils.clamp;
const vector = () => new T.Vector3();
const corners = () => Array.from({ length: 8 }, vector);
const halfSign = (corner, axisBit) => (corner & axisBit) ? .5 : -.5;
const studioDirection = new T.Vector3(.85, .56, 1.55).normalize();

// A bin can reference an external buffer/image despite being a .glb. Inspect authored
// URIs before parsing (some optional texture failures are otherwise swallowed by glTF).
async function readAsset(name, base64) {
  try {
    if (typeof base64 !== 'string') throw new Error('Missing embedded bytes.');
    const raw = atob(base64), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const h = new DataView(bytes.buffer);
    if (bytes.length < 20 || h.getUint32(0, true) !== 0x46546c67 || h.getUint32(4, true) !== 2 ||
      h.getUint32(8, true) !== bytes.length || h.getUint32(16, true) !== 0x4e4f534a) {
      throw new Error('Expected a complete glTF 2.0 binary.');
    }
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes.buffer, 20, h.getUint32(12, true))));
    for (const item of [...(json.buffers || []), ...(json.images || [])]) {
      if (item.uri !== undefined && !/^data:/i.test(item.uri)) throw new Error('External buffer or image URI. Embed the resource in the GLB.');
    }
    const manager = new T.LoadingManager();
    manager.setURLModifier(url => {
      if (!/^(?:blob|data):/i.test(url)) throw new Error('External model resource blocked.');
      return url;
    });
    let resourceFailed = false;
    manager.onError = () => { resourceFailed = true; };
    const data = await new GLTFLoader(manager).parseAsync(bytes.buffer, '');
    if (resourceFailed) throw new Error('An embedded image or buffer could not be decoded.');
    const scene = data.scene;
    const lights = [];
    let meshCount = 0;
    scene.traverse(obj => {
      if (obj.isLight) lights.push(obj);
      if (obj.isMesh) { meshCount++; obj.castShadow = obj.receiveShadow = true; }
    });
    for (const light of lights) light.removeFromParent();
    const box = new T.Box3().setFromObject(scene, true), size = box.getSize(vector());
    if (!meshCount || ![size.x, size.y, size.z].every(x => Number.isFinite(x) && x > 0)) {
      throw new Error('The default scene must contain mesh geometry with three nonzero extents.');
    }
    const offset = new T.Group(), normalized = new T.Group();
    box.getCenter(offset.position).negate(); offset.add(scene); normalized.add(offset);
    normalized.scale.set(1 / size.x, 1 / size.y, 1 / size.z);
    return normalized;
  } catch (error) { throw new Error(`Cannot display ${name}: ${error.message}`, { cause: error }); }
}

// Architectural room enclosure: procedural tiled oak/travertine/microcement floor,
// single-sided +Z rear wall (visible from front/studio, never blocks Back view), and non-clipping skirting.
function createRoomShell(finishes) {
  const group = new T.Group();
  group.visible = false;
  let wallColor = ROOM_WALL_PRESETS[0].hex;
  const floorMat = new T.MeshStandardMaterial({ metalness: 0.03 });
  function setFloor(preset) {
    floorMat.color.set(preset.baseHex);
    floorMat.userData.roomFloor = preset.id;
    finishes.applySurface(floorMat, preset.surface);
  }
  setFloor(ROOM_FLOOR_PRESETS[0]);
  const wallMat = new T.MeshStandardMaterial({
    color: wallColor,
    roughness: 0.94,
    metalness: 0,
    side: T.FrontSide
  });
  const skirtMat = new T.MeshStandardMaterial({
    color: new T.Color(wallColor).multiplyScalar(0.92),
    roughness: 0.78,
    metalness: 0.02
  });

  const floorMesh = new T.Mesh(new T.PlaneGeometry(1, 1), floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = true;

  const wallMesh = new T.Mesh(new T.PlaneGeometry(1, 1), wallMat);
  wallMesh.receiveShadow = true;

  const skirtGeo = new T.BoxGeometry(1, 1, 1);
  const leftSkirt = new T.Mesh(skirtGeo, skirtMat);
  const rightSkirt = new T.Mesh(skirtGeo, skirtMat);
  leftSkirt.castShadow = leftSkirt.receiveShadow = true;
  rightSkirt.castShadow = rightSkirt.receiveShadow = true;

  group.add(floorMesh, wallMesh, leftSkirt, rightSkirt);

  function fit(furnitureBounds, personBounds, personVisible) {
    const empty = furnitureBounds.isEmpty();
    const minX = empty ? -600 : furnitureBounds.min.x;
    const maxX = empty ? 600 : furnitureBounds.max.x;
    const minZ = empty ? -300 : furnitureBounds.min.z;
    const maxZ = empty ? 300 : furnitureBounds.max.z;
    const maxY = empty ? 1800 : furnitureBounds.max.y;

    let sceneMinX = minX;
    let sceneMaxX = maxX;
    if (personVisible && !personBounds.isEmpty()) {
      sceneMinX = Math.min(sceneMinX, personBounds.min.x);
      sceneMaxX = Math.max(sceneMaxX, personBounds.max.x);
    }
    const cx = (sceneMinX + sceneMaxX) * 0.5;
    const spanX = Math.max(1200, sceneMaxX - sceneMinX);
    const spanZ = Math.max(800, maxZ - minZ);
    const roomW = Math.max(9000, spanX * 4);
    const roomD = Math.max(7000, spanZ * 6);
    const wallH = Math.max(3600, maxY * 2.1);
    const wallZ = minZ - 4;

    floorMesh.position.set(cx, -0.3, wallZ + roomD * 0.45);
    floorMesh.scale.set(roomW, roomD, 1);
    wallMesh.position.set(cx, wallH * 0.5 - 0.5, wallZ);
    wallMesh.scale.set(roomW, wallH, 1);

    const roomLeft = cx - roomW * 0.5;
    const roomRight = cx + roomW * 0.5;
    const gapLeft = minX - 2;
    const gapRight = maxX + 2;
    const skirtH = 80;
    const skirtD = 14;
    const skirtZ = wallZ + skirtD * 0.5;

    if (empty) {
      leftSkirt.visible = true;
      rightSkirt.visible = false;
      leftSkirt.scale.set(roomW, skirtH, skirtD);
      leftSkirt.position.set(cx, skirtH * 0.5 - 0.3, skirtZ);
    } else {
      const lw = Math.max(0, gapLeft - roomLeft);
      const rw = Math.max(0, roomRight - gapRight);
      leftSkirt.visible = lw > 1;
      if (leftSkirt.visible) {
        leftSkirt.scale.set(lw, skirtH, skirtD);
        leftSkirt.position.set(roomLeft + lw * 0.5, skirtH * 0.5 - 0.3, skirtZ);
      }
      rightSkirt.visible = rw > 1;
      if (rightSkirt.visible) {
        rightSkirt.scale.set(rw, skirtH, skirtD);
        rightSkirt.position.set(gapRight + rw * 0.5, skirtH * 0.5 - 0.3, skirtZ);
      }
    }
  }

  function setStyle({ wallColor: nextWall, floorKind: nextFloor } = {}) {
    if (typeof nextWall === 'string' && /^#[\da-f]{6}$/i.test(nextWall)) {
      wallColor = nextWall;
      wallMat.color.set(wallColor);
      skirtMat.color.set(wallColor).multiplyScalar(0.92);
    }
    const preset = ROOM_FLOOR_PRESETS.find(f => f.id === nextFloor);
    if (preset) setFloor(preset);
  }

  function setVisible(visible) {
    group.visible = Boolean(visible);
  }

  return { group, fit, setStyle, setVisible };
}

const DEFAULT_LOCALE = {
  lang: 'en',
  dir: 'ltr',
  axes: ['W', 'H', 'D'],
  mmUnit: 'mm',
  term: x => x,
  formatCanvasLabel: name => `Interactive 3D view of ${name}. Shift-click furniture or the floor to move the camera. Click parts to interact, or pinch/scroll with two fingers to zoom.`,
  formatHotspot: (kind, label, val) => kind === 'joint'
    ? `${label}: ${val > 0.02 ? `Open (${Math.round(val * 100)}%), click to close` : 'Closed, click to open'}`
    : `${label}: ${val >= 0.5 ? 'On, click to turn off' : 'Off, click to turn on'}`
};

// Shared W/H/D guide layout used identically by live SVG overlay and offscreen PNG export canvas.
function computeGuideLayout(endpoints, cam, w, h, dims, uiScale = 1, locale = DEFAULT_LOCALE, measureTextFn = null) {
  const projected = corners();
  for (let i = 0; i < 8; i++) {
    const p = projected[i].copy(endpoints[i]).project(cam);
    p.x = (1 + p.x) * w / 2;
    p.y = (1 - p.y) * h / 2;
  }
  const letters = locale?.axes ?? DEFAULT_LOCALE.axes;
  const mmUnit = locale?.mmUnit ?? DEFAULT_LOCALE.mmUnit;
  const values = [dims.width, dims.height, dims.depth];
  const items = [];
  for (let axis = 0; axis < 3; axis++) {
    const str = `${letters[axis]}  ${values[axis].toLocaleString('en-US')} ${mmUnit}`;
    const half = measureTextFn
      ? Math.ceil(measureTextFn(str) * 0.5 + 8 * uiScale)
      : Math.ceil((str.length * 4.1 + 8) * uiScale);
    const bit = 1 << axis;
    const dx = projected[bit].x - projected[0].x;
    const dy = projected[bit].y - projected[0].y;
    const length = Math.hypot(dx, dy);
    const endOn = length < 8 * uiScale;
    const tx = length ? dx / length : 1;
    const ty = length ? dy / length : 0;
    let nx = -ty, ny = tx;
    const preferred = axis === 0 ? ny : axis === 1 ? -nx : nx;
    if (preferred < 0 || (Math.abs(preferred) < 0.001 && ny < 0)) { nx = -nx; ny = -ny; }
    if (endOn) { nx = axis === 1 ? -1 : 1; ny = axis === 0 ? 0.65 : -0.65; }
    let best = -Infinity, start = 0;
    for (let i = 0; i < 8; i++) if (!(i & bit)) {
      const p = projected[i], score = p.x * nx + p.y * ny;
      if (score > best) { best = score; start = i; }
    }
    const p = projected[start], q = projected[start | bit];
    const offset = (w < 450 * uiScale ? 13 : 20) * uiScale;
    const x1 = p.x + nx * offset, y1 = p.y + ny * offset;
    const x2 = q.x + nx * offset, y2 = q.y + ny * offset;
    let lx = (x1 + x2) / 2 + nx * 10 * uiScale;
    let ly = (y1 + y2) / 2 + ny * 10 * uiScale;
    lx = clamp(lx, half + 4 * uiScale, Math.max(half + 4 * uiScale, w - half - 4 * uiScale));
    ly = clamp(ly, 14 * uiScale, Math.max(14 * uiScale, h - 14 * uiScale));
    const badgeStep = 24 * uiScale;
    for (let j = 0; j < axis; j++) {
      const b = items[j];
      if (Math.abs(lx - b.lx) < half + b.half + 3 * uiScale && Math.abs(ly - b.ly) < badgeStep) {
        ly = b.ly + badgeStep < h - 13 * uiScale ? b.ly + badgeStep : b.ly - badgeStep;
      }
    }
    items.push({ letter: letters[axis], axis, str, half, px: p.x, py: p.y, qx: q.x, qy: q.y, x1, y1, x2, y2, nx, ny, tx, ty, lx, ly, endOn });
  }
  return items;
}

const svgNS = 'http://www.w3.org/2000/svg';
function svgNode(tag, attrs, parent) {
  const node = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  parent.appendChild(node);
  return node;
}

function measureOverlay(container, initialLocale = DEFAULT_LOCALE) {
  const svg = svgNode('svg', { 'aria-hidden': 'true' }, container);
  svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;display:none';
  const endpoints = corners();
  const indicators = ['W', 'H', 'D'].map(() => {
    const g = svgNode('g', {}, svg);
    const ink = svgNode('path', { fill: 'none', stroke: '#686858', 'stroke-width': '1.2', 'stroke-linecap': 'round' }, g);
    const badge = svgNode('g', {}, g);
    const bg = svgNode('rect', { height: 21, y: -10.5, rx: 3, fill: '#faf7ef', stroke: '#a6a494', 'stroke-width': '.75' }, badge);
    const text = svgNode('text', { 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#343a31', 'font-family': 'system-ui,sans-serif', 'font-size': 12, 'font-weight': 600 }, badge);
    return { ink, badge, bg, text };
  });
  let visible = false, currentDims = { width: 1, height: 1, depth: 1 }, locale = initialLocale;
  let lastCam = null, lastW = 0, lastH = 0;
  function set(on, dims) {
    visible = on;
    currentDims = { ...dims };
    svg.style.display = on ? 'block' : 'none';
    for (let i = 0; i < 8; i++) endpoints[i].set(halfSign(i, 1) * dims.width, i & 2 ? dims.height : 0, halfSign(i, 4) * dims.depth);
  }
  function draw(cam, w, h) {
    lastCam = cam; lastW = w; lastH = h;
    if (!visible || !w || !h || !cam) return;
    const layout = computeGuideLayout(endpoints, cam, w, h, currentDims, 1, locale);
    for (let i = 0; i < 3; i++) {
      const a = layout[i], ui = indicators[i];
      if (a.str !== ui.text.textContent) {
        ui.text.textContent = a.str;
        ui.bg.setAttribute('x', -a.half);
        ui.bg.setAttribute('width', a.half * 2);
      }
      const tickX = a.nx * 4 + a.tx * 2, tickY = a.ny * 4 + a.ty * 2;
      ui.ink.setAttribute('d', a.endOn
        ? `M${a.px},${a.py}L${a.lx},${a.ly}`
        : `M${a.px + a.nx * 3},${a.py + a.ny * 3}L${a.x1},${a.y1}L${a.x2},${a.y2}L${a.qx + a.nx * 3},${a.qy + a.ny * 3}M${a.x1 - tickX},${a.y1 - tickY}l${2 * tickX},${2 * tickY}M${a.x2 - tickX},${a.y2 - tickY}l${2 * tickX},${2 * tickY}M${(a.x1 + a.x2) / 2},${(a.y1 + a.y2) / 2}L${a.lx},${a.ly}`);
      ui.badge.setAttribute('transform', `translate(${a.lx},${a.ly})`);
    }
  }
  function setLocale(nextLocale) {
    locale = nextLocale || DEFAULT_LOCALE;
    draw(lastCam, lastW, lastH);
  }
  return { set, draw, setLocale, endpoints };
}

function drawGuidesToCanvas(ctx, endpoints, cam, w, h, dims, scale, locale = DEFAULT_LOCALE) {
  ctx.save();
  ctx.font = `600 ${Math.round(12 * scale)}px system-ui, -apple-system, sans-serif`;
  const layout = computeGuideLayout(endpoints, cam, w, h, dims, scale, locale, s => ctx.measureText(s).width);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const a of layout) {
    const tickX = a.nx * 4 * scale + a.tx * 2 * scale;
    const tickY = a.ny * 4 * scale + a.ty * 2 * scale;
    ctx.strokeStyle = '#686858';
    ctx.lineWidth = 1.2 * scale;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (a.endOn) {
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(a.lx, a.ly);
    } else {
      ctx.moveTo(a.px + a.nx * 3 * scale, a.py + a.ny * 3 * scale);
      ctx.lineTo(a.x1, a.y1);
      ctx.lineTo(a.x2, a.y2);
      ctx.lineTo(a.qx + a.nx * 3 * scale, a.qy + a.ny * 3 * scale);
      ctx.moveTo(a.x1 - tickX, a.y1 - tickY);
      ctx.lineTo(a.x1 + tickX, a.y1 + tickY);
      ctx.moveTo(a.x2 - tickX, a.y2 - tickY);
      ctx.lineTo(a.x2 + tickX, a.y2 + tickY);
      ctx.moveTo((a.x1 + a.x2) / 2, (a.y1 + a.y2) / 2);
      ctx.lineTo(a.lx, a.ly);
    }
    ctx.stroke();

    const bh = 21 * scale;
    const bw = a.half * 2;
    const rx = a.lx - a.half, ry = a.ly - bh / 2, radPx = 3 * scale;
    ctx.fillStyle = '#faf7ef';
    ctx.strokeStyle = '#a6a494';
    ctx.lineWidth = 0.75 * scale;
    ctx.beginPath();
    ctx.roundRect(rx, ry, bw, bh, radPx);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#343a31';
    ctx.fillText(a.str, a.lx, a.ly);
  }
  ctx.restore();
}

export async function createStudio(container, spec, assets, callbacks = {}, initialLocale = null) {
  let locale = initialLocale || DEFAULT_LOCALE;
  const models = new Map();
  for (const part of spec.parts) if (part.shape === 'glb' && !models.has(part.asset)) {
    models.set(part.asset, await readAsset(part.asset, assets[part.asset]));
  }
  const renderer = await createRenderer(schedule);
  const { canvas } = renderer;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', locale.formatCanvasLabel(locale.term(spec.name)));
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;cursor:grab';
  container.appendChild(canvas);

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const scene = new T.Scene();
  let lighting = STUDIO_PRESETS.daylight;
  renderer.setLighting(lighting);
  const finishes = makeFinishes(spec, renderer);
  const room = createRoomShell(finishes);
  const studioFloor = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShadowMaterial());
  studioFloor.rotation.x = -Math.PI / 2;
  studioFloor.receiveShadow = true;
  scene.add(studioFloor, room.group);
  const kinematics = createKinematics(spec);

  const perspCam = new T.PerspectiveCamera(28, 1, 10, 50000);
  const orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10000);
  let projectionMode = 'perspective';
  let activeCam = perspCam;
  activeCam.position.copy(studioDirection).multiplyScalar(3000);

  let aoEnabled = true;
  let xrayEnabled = false;
  let accessibilityEnabled = false;
  let ledTempId = '3500';
  let backdropMode = 'studio';

  const orbit = new OrbitControls(activeCam, canvas);
  orbit.enablePan = false;
  orbit.enableZoom = false; // Handled smoothly via custom capture-phase trackpad/wheel/gesture zoom on container.
  orbit.enableDamping = !reducedMotion;
  orbit.dampingFactor = 0.09;
  orbit.minPolarAngle = 0.0001;
  orbit.maxPolarAngle = Math.PI / 2;
  orbit.minZoom = 0.3;
  orbit.maxZoom = 8;
  orbit.zoomSpeed = 0.85;
  orbit.touches = { ONE: T.TOUCH.ROTATE, TWO: T.TOUCH.DOLLY_ROTATE };

  const furnitureRoot = new T.Group(), person = makeMannequin(finishes);
  scene.add(furnitureRoot, person.root);

  const joints = new Map(spec.joints.map(def => {
    const group = new T.Group();
    furnitureRoot.add(group);
    return [def.id, {
      id: def.id,
      label: def.label,
      def,
      group,
      pivot: [0, 0, 0],
      current: 0,
      target: 0,
      velocity: 0,
      initialized: false
    }];
  }));

  const ellipsoid = new T.SphereGeometry(0.5, 40, 24);
  const slotMap = new Map(spec.slots.map(s => [s.id, s]));
  const optionMap = new Map(spec.options.map(o => [o.id, o]));
  const partMap = new Map();
  const partToSwitch = new Map();
  for (const sw of spec.switches ?? []) {
    for (const id of sw.parts) partToSwitch.set(id, sw);
    for (const id of sw.light?.emissiveParts ?? []) partToSwitch.set(id, sw);
  }

  const interactiveMeshes = [];
  const registerMeshInteractive = (mesh, info) => {
    mesh.userData.interactive = info;
    interactiveMeshes.push(mesh);
  };

  const parts = spec.parts.map((def, index) => {
    const anchor = new T.Group(), joint = joints.get(def.joint);
    (joint ? joint.group : furnitureRoot).add(anchor);
    anchor.rotation.set(rad(def.rotation[0]), rad(def.rotation[1]), rad(def.rotation[2]));
    const mat = def.slot === null ? null : finishes.getForPart(def.slot);
    let visual;
    if (def.shape === 'glb') {
      visual = new T.Group();
      const model = cloneModel(models.get(def.asset));
      if (mat) model.traverse(obj => { if (obj.isMesh) obj.material = mat; });
      visual.add(model);
    } else {
      visual = new T.Mesh(
        def.shape === 'ellipsoid' ? ellipsoid : new T.BufferGeometry(),
        mat
      );
      visual.castShadow = visual.receiveShadow = true;
    }
    anchor.add(visual);
    const part = {
      def, anchor, joint, visual,
      size: [0, 0, 0],
      closedCenter: [0, 0, 0],
      points: corners(),
      grain: (index * 0.754877666) % 1,
      ledColor: null,
      ledIntensity: 0,
      hovered: false,
      contactFlash: 0,
      isShelf: false,
      accessZone: null,
      accessHeightMm: 0
    };
    partMap.set(def.id, part);

    let action = null;
    const sw = partToSwitch.get(def.id);
    if (sw) action = { type: 'switch', id: sw.id, label: sw.label };
    else if (joint) action = { type: 'joint', id: joint.def.id, label: joint.def.label };
    else if (def.when.length === 1) {
      const opt = optionMap.get(def.when[0].option);
      action = { type: 'option', id: opt.id, label: opt.label };
    } else if (def.slot !== null) {
      const slot = slotMap.get(def.slot);
      action = { type: 'slot', id: slot.id, label: slot.label };
    }
    if (action) {
      visual.traverse(obj => {
        if (obj.isMesh) {
          obj.userData.part = part;
          registerMeshInteractive(obj, action);
        }
      });
    }
    return part;
  });

  const switches = new Map((spec.switches ?? []).map(def => {
    const joint = joints.get(def.joint) ?? null;
    const actuatorParts = def.parts.map(id => partMap.get(id)).filter(Boolean);
    const emissiveParts = (def.light?.emissiveParts ?? []).map(id => partMap.get(id)).filter(Boolean);
    let light = null;
    if (def.light) {
      light = new T.PointLight(def.light.color, 0, def.light.distance, 1.5);
      (joint ? joint.group : furnitureRoot).add(light);
      for (const ep of emissiveParts) {
        ep.noShadowCast = true;
        ep.visual.traverse(obj => { if (obj.isMesh) obj.castShadow = false; });
      }
    }
    return [def.id, {
      def, joint, light, actuatorParts, emissiveParts,
      current: def.defaultOn ? 1 : 0,
      target: def.defaultOn ? 1 : 0,
      from: def.defaultOn ? 1 : 0,
      startTime: 0, duration: 0, initialized: false
    }];
  }));

  const inscription = spec.inscription, plate = inscription ? makePlate(inscription.width, inscription.height) : null;
  const plateJoint = inscription ? joints.get(inscription.joint) : null;
  if (plate) {
    (plateJoint ? plateJoint.group : furnitureRoot).add(plate.mesh);
    if (plateJoint) {
      registerMeshInteractive(plate.mesh, { type: 'joint', id: plateJoint.def.id, label: plateJoint.def.label });
    }
  }
  const platePoints = plate ? Array.from({ length: 4 }, vector) : [];

  // Interactive 3D hotspot pins overlay (off by default; toggleable from toolbar)
  const hotspotLayer = document.createElement('div');
  hotspotLayer.className = 'hotspot-layer';
  container.appendChild(hotspotLayer);
  let hotspotsEnabled = false;
  const hotspotNodes = [];
  for (const j of joints.values()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hotspot hotspot-joint';
    btn.innerHTML = '<span class="hotspot-dot" aria-hidden="true"></span><span class="hotspot-tag"></span>';
    btn.querySelector('.hotspot-tag').textContent = locale.term(j.def.label);
    btn.addEventListener('click', e => {
      e.stopPropagation();
      callbacks.onInteract?.({ type: 'joint', id: j.def.id, label: j.def.label });
    });
    hotspotLayer.appendChild(btn);
    hotspotNodes.push({ kind: 'joint', id: j.def.id, entry: j, btn, pos: vector(), ndc: vector() });
  }
  for (const sw of switches.values()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hotspot hotspot-switch';
    btn.innerHTML = '<span class="hotspot-dot" aria-hidden="true"></span><span class="hotspot-tag"></span>';
    btn.querySelector('.hotspot-tag').textContent = locale.term(sw.def.label);
    btn.addEventListener('click', e => {
      e.stopPropagation();
      callbacks.onInteract?.({ type: 'switch', id: sw.def.id, label: sw.def.label });
    });
    hotspotLayer.appendChild(btn);
    hotspotNodes.push({ kind: 'switch', id: sw.def.id, entry: sw, btn, pos: vector(), ndc: vector() });
  }

  const guides = measureOverlay(container, locale);
  const staticFurnitureBounds = new T.Box3(), liveFurnitureBounds = new T.Box3();
  const personBounds = new T.Box3(), staticBounds = new T.Box3(), shadowBounds = new T.Box3();
  const personCorners = corners(), focus = vector(), direction = vector(), delta = vector(), right = vector(), up = vector(), forward = vector();
  const spherical = new T.Spherical();
  let width = 0, height = 0, raf = 0, ready = false, showGuides = false, dims = null, optionsCache = null, personGeometry = null;
  let projectionDirty = true, baseDist = 3000;
  let camAnim = null;
  let activeHoverAction = null;
  let lastFrameTime = 0;
  let zoomFactorPending = 1;
  let movieRecState = null;
  let movieModeActive = false;
  let movieDoorPlan = null;
  let povHiddenPerson = false;
  let savedPerspNear = null;

  function applyJointTransform(j, p) {
    j.group.position.fromArray(j.pivot);
    j.group.rotation.set(0, 0, 0);
    const amount = j.def.travel * p;
    if (j.def.type === 'hinge') j.group.rotation.y = rad(amount);
    else if (j.def.type === 'flap') j.group.rotation.x = rad(amount);
    else if (j.def.type === 'slide') j.group.position.z += amount;
    else if (j.def.type === 'slide-x') j.group.position.x += amount;
    else if (j.def.type === 'lift') j.group.position.y += amount;
  }

  function liveJointPositions() {
    const out = {};
    for (const j of joints.values()) out[j.id] = j.current;
    return out;
  }

  function triggerBlockerFlash(collision) {
    if (reducedMotion) return;
    const targets = collision.blockerJointId
      ? parts.filter(p => p.joint?.id === collision.blockerJointId && p.anchor.visible)
      : parts.filter(p => p.def.id === collision.blockerPartId && p.anchor.visible);
    const expires = performance.now() + 260;
    for (const part of targets) {
      part.contactFlash = expires;
      syncPartEmissive(part);
    }
  }

  function applySwitchState(sw, p) {
    const anyVisible = sw.actuatorParts.some(part => part.anchor.visible) || sw.emissiveParts.some(part => part.anchor.visible);
    const boost = lighting.lightBoost;
    const kelvinPreset = LED_TEMPS[ledTempId] || LED_TEMPS['3500'];
    if (sw.light) {
      sw.light.color.set(kelvinPreset.color);
      sw.light.intensity = anyVisible ? sw.def.light.intensity * Math.pow(200, 1.5) * boost * p : 0;
    }
    const glowColor = sw.def.light ? new T.Color(kelvinPreset.emissive) : null;
    const emissiveMult = 3.2 * (1 + (boost - 1) * 0.45);
    for (const part of sw.emissiveParts) {
      part.ledColor = glowColor;
      part.ledIntensity = emissiveMult * p;
      syncPartEmissive(part);
    }
    for (const part of sw.actuatorParts) {
      if (sw.emissiveParts.includes(part)) continue;
      if (sw.def.kind === 'toggle') {
        const axis = Math.abs(part.def.rotation[2]) >= 45 || part.size[0] > part.size[2] ? 'z' : 'x';
        part.visual.rotation.set(0, 0, 0);
        part.visual.rotation[axis] = (p - 0.5) * rad(44);
      } else if (sw.def.kind === 'rocker') {
        const axis = part.size[1] >= part.size[0] ? 'x' : 'z';
        part.visual.rotation.set(0, 0, 0);
        part.visual.rotation[axis] = (p - 0.5) * rad(24);
      } else {
        part.visual.position.z = -2 * p;
      }
    }
  }

  function refreshSwitches() {
    for (const sw of switches.values()) applySwitchState(sw, sw.current);
  }

  const isXrayFront = part => part?.joint?.def.type === 'hinge' || part?.joint?.def.type === 'flap';
  const hasXrayTargets = parts.some(isXrayFront);
  const xrayWireMat = new T.LineBasicMaterial({ color: 0x3b4d42, transparent: true, opacity: 0.42, depthWrite: false });
  const accessMats = {
    green: new T.MeshPhysicalMaterial({
      color: REACH_ZONE_COLORS.green,
      emissive: new T.Color(REACH_ZONE_COLORS.green),
      emissiveIntensity: 0.24,
      roughness: 0.48,
      metalness: 0.04
    }),
    yellow: new T.MeshPhysicalMaterial({
      color: REACH_ZONE_COLORS.yellow,
      emissive: new T.Color(REACH_ZONE_COLORS.yellow),
      emissiveIntensity: 0.24,
      roughness: 0.48,
      metalness: 0.04
    }),
    red: new T.MeshPhysicalMaterial({
      color: REACH_ZONE_COLORS.red,
      emissive: new T.Color(REACH_ZONE_COLORS.red),
      emissiveIntensity: 0.26,
      roughness: 0.48,
      metalness: 0.04
    })
  };
  const accessEdgeMats = {
    green: new T.LineBasicMaterial({ color: 0x165934, transparent: true, opacity: 0.85 }),
    yellow: new T.LineBasicMaterial({ color: 0x7c5308, transparent: true, opacity: 0.85 }),
    red: new T.LineBasicMaterial({ color: 0x7a1b12, transparent: true, opacity: 0.85 })
  };

  function clearPartAccessWire(visual) {
    visual.traverse(obj => {
      for (let i = obj.children.length - 1; i >= 0; i--) {
        const child = obj.children[i];
        if (child.userData?.isAccessWire) {
          obj.remove(child);
          child.geometry.dispose();
        }
      }
    });
  }

  function applyAccessibilityState() {
    const personH = personGeometry?.height || 1700;
    const encH = dims?.height || 0;
    for (const part of parts) {
      part.isShelf = isShelfLikePart(part.def, part.size, encH);
      clearPartAccessWire(part.visual);
      if (part.isShelf) {
        const topY = (part.closedCenter?.[1] ?? 0) + (part.size?.[1] ?? 0) * 0.5;
        const info = classifyShelfAccessibility(topY, personH);
        part.accessZone = info.zone;
        part.accessHeightMm = info.shelfHeight;
      } else {
        part.accessZone = null;
        part.accessHeightMm = 0;
      }
      part.visual.traverse(obj => {
        if (!obj.isMesh) return;
        if (accessibilityEnabled && part.isShelf && part.accessZone) {
          if (!obj.userData.origAccessMat) obj.userData.origAccessMat = obj.material;
          obj.material = accessMats[part.accessZone] || obj.userData.origAccessMat;
          if ((part.def.shape === 'box' || part.def.shape === 'cylinder') && obj.geometry?.attributes?.position?.count) {
            const edges = new T.EdgesGeometry(obj.geometry, 28);
            const lines = new T.LineSegments(edges, accessEdgeMats[part.accessZone]);
            lines.userData.isAccessWire = true;
            lines.raycast = () => { };
            obj.add(lines);
          }
        } else if (obj.userData.origAccessMat) {
          obj.material = obj.userData.origAccessMat;
          delete obj.userData.origAccessMat;
        }
      });
    }
  }

  function clearPartXrayWire(visual) {
    visual.traverse(obj => {
      for (let i = obj.children.length - 1; i >= 0; i--) {
        const child = obj.children[i];
        if (child.userData?.isXrayWire) {
          obj.remove(child);
          child.geometry.dispose();
        }
      }
    });
  }

  function applyXrayState(active) {
    for (const part of parts) {
      const ghost = active && isXrayFront(part);
      clearPartXrayWire(part.visual);
      part.visual.traverse(obj => {
        if (!obj.isMesh || !obj.material) return;
        const m = obj.material;
        if (m.userData.xrayOrig === undefined) {
          m.userData.xrayOrig = {
            transparent: Boolean(m.transparent),
            opacity: m.opacity ?? 1,
            depthWrite: m.depthWrite ?? true,
            castShadow: obj.castShadow,
            receiveShadow: obj.receiveShadow
          };
        }
        const orig = m.userData.xrayOrig;
        if (ghost) {
          m.userData.xrayApplied = true;
          m.transparent = true;
          m.opacity = 0.16;
          m.depthWrite = false;
          m.needsUpdate = true;
          obj.castShadow = false;
          obj.receiveShadow = false;
          if ((part.def.shape === 'box' || part.def.shape === 'cylinder') && obj.geometry?.attributes?.position?.count) {
            const edges = new T.EdgesGeometry(obj.geometry, 28);
            const lines = new T.LineSegments(edges, xrayWireMat);
            lines.userData.isXrayWire = true;
            lines.raycast = () => { };
            obj.add(lines);
          }
        } else {
          m.transparent = orig.transparent;
          m.opacity = orig.opacity;
          m.depthWrite = orig.depthWrite;
          m.needsUpdate = true;
          obj.castShadow = part.noShadowCast ? false : orig.castShadow;
          obj.receiveShadow = orig.receiveShadow;
          delete m.userData.xrayApplied;
          delete m.userData.xrayOrig;
        }
      });
    }
  }

  function drawScene(transparent = false) {
    renderer.render(scene, activeCam, shadowBounds, aoEnabled && !xrayEnabled && !accessibilityEnabled, transparent);
  }

  function resizePreview() {
    renderer.resize(width, height, Math.min(window.devicePixelRatio || 1, 2));
  }

  function updateFloor() {
    shadowBounds.getCenter(studioFloor.position);
    studioFloor.position.y = -0.05;
    studioFloor.scale.setScalar(Math.max(200, shadowBounds.min.distanceTo(shadowBounds.max) * 40));
  }

  function syncPartEmissive(part, now = performance.now()) {
    const flashing = part.contactFlash > now;
    part.visual.traverse(obj => {
      if (!obj.isMesh || !obj.material || !('emissive' in obj.material)) return;
      if (obj.material.userData.baseEmissive === undefined) {
        obj.material.userData.baseEmissive = obj.material.emissive.getHex();
        obj.material.userData.baseEmissiveIntensity = obj.material.emissiveIntensity ?? 0;
      }
      if (part.ledColor && part.ledIntensity > 0.001) {
        obj.material.emissive.copy(part.ledColor);
        obj.material.emissiveIntensity = part.ledIntensity + (part.hovered ? 0.25 : 0);
      } else if (flashing) {
        obj.material.emissive.setHex(0xe59d3c);
        obj.material.emissiveIntensity = 0.22;
      } else if (part.hovered) {
        obj.material.emissive.setHex(0x3b7a5e);
        obj.material.emissiveIntensity = 0.22;
      } else {
        obj.material.emissive.setHex(obj.material.userData.baseEmissive);
        obj.material.emissiveIntensity = obj.material.userData.baseEmissiveIntensity;
      }
    });
  }

  function updatePartLiveCorners() {
    furnitureRoot.updateMatrixWorld(true);
    liveFurnitureBounds.makeEmpty();
    for (const part of parts) if (part.anchor.visible) {
      const [x, y, z] = part.size;
      for (let i = 0; i < 8; i++) {
        const v = part.points[i].set(halfSign(i, 1) * x, halfSign(i, 2) * y, halfSign(i, 4) * z).applyMatrix4(part.anchor.matrixWorld);
        liveFurnitureBounds.expandByPoint(v);
      }
    }
    if (plate?.mesh.visible) for (let i = 0; i < 4; i++) {
      const v = platePoints[i].set(halfSign(i, 1) * inscription.width, halfSign(i, 2) * inscription.height, 0).applyMatrix4(plate.mesh.matrixWorld);
      liveFurnitureBounds.expandByPoint(v);
    }
    shadowBounds.copy(liveFurnitureBounds);
    if (shadowBounds.isEmpty() || showGuides) for (const v of guides.endpoints) shadowBounds.expandByPoint(v);
    if (person.root.visible && !personBounds.isEmpty()) shadowBounds.union(personBounds);
    updateFloor();
  }

  function computeProjectionMetrics() {
    activeCam.updateMatrixWorld();
    right.setFromMatrixColumn(activeCam.matrixWorld, 0);
    up.setFromMatrixColumn(activeCam.matrixWorld, 1);
    forward.setFromMatrixColumn(activeCam.matrixWorld, 2);
    const mx = showGuides ? Math.min(width * 0.17, 85) : Math.min(width * 0.085, 65);
    const my = showGuides ? Math.min(height * 0.16, 62) : Math.min(height * 0.13, 62);
    const sx = height / Math.max(1, width - 2 * mx), sy = height / Math.max(1, height - 2 * my);
    const focal = 1 / Math.tan(rad(perspCam.fov * 0.5));
    let reqHalfH = 1, distance = 1;
    // Frame live corners about the neutral pivot. A swinging door projects much
    // larger than the closed case when its near edge approaches the camera.
    const measurePt = p => {
      delta.subVectors(p, focus);
      const span = Math.max(Math.abs(delta.dot(right)) * sx, Math.abs(delta.dot(up)) * sy);
      reqHalfH = Math.max(reqHalfH, span);
      distance = Math.max(distance, delta.dot(forward) + Math.max(perspCam.near, span * focal));
    };
    for (const p of parts) if (p.anchor.visible) for (const v of p.points) measurePt(v);
    if (person.root.visible) for (const v of personCorners) measurePt(v);
    if (plate?.mesh.visible) for (const v of platePoints) measurePt(v);
    if (showGuides || liveFurnitureBounds.isEmpty()) for (const v of guides.endpoints) measurePt(v);
    return { reqHalfH, distance };
  }

  function fitProjection() {
    if (!width || !height) return;
    const aspect = width / height;
    if (projectionMode === 'orthographic') {
      const { reqHalfH } = computeProjectionMetrics();
      orthoCam.top = reqHalfH;
      orthoCam.bottom = -reqHalfH;
      orthoCam.right = reqHalfH * aspect;
      orthoCam.left = -orthoCam.right;
      orthoCam.updateProjectionMatrix();
    } else {
      perspCam.aspect = aspect;
      perspCam.updateProjectionMatrix();
    }
    guides.draw(activeCam, width, height);
    updateHotspots();
    projectionDirty = false;
  }

  function updateHotspots() {
    hotspotLayer.hidden = !hotspotsEnabled || !ready || !width || !height;
    if (hotspotLayer.hidden) return;
    const tempBox = new T.Box3();
    for (const node of hotspotNodes) {
      let visible = false;
      if (node.kind === 'joint') {
        const j = node.entry;
        const attached = parts.filter(p => p.joint === j && p.anchor.visible);
        if (attached.length) {
          visible = true;
          const hardware = attached.filter(p => p.def.slot === 'hardware' || Math.max(...p.size) < 220);
          const targets = hardware.length ? hardware : attached;
          tempBox.makeEmpty();
          for (const part of targets) {
            for (const v of part.points) tempBox.expandByPoint(v);
          }
          tempBox.getCenter(node.pos);
          if (!hardware.length) node.pos.z = tempBox.max.z;
        }
        const pct = Math.round(j.current * 100);
        node.btn.setAttribute('aria-pressed', String(j.current > 0.02));
        node.btn.setAttribute('aria-label', locale.formatHotspot('joint', locale.term(j.def.label), j.current));
      } else {
        const sw = node.entry;
        const targets = sw.actuatorParts.filter(p => p.anchor.visible);
        if (targets.length) {
          visible = true;
          tempBox.makeEmpty();
          for (const part of targets) {
            for (const v of part.points) tempBox.expandByPoint(v);
          }
          tempBox.getCenter(node.pos);
        }
        const isOn = sw.target >= 0.5;
        node.btn.setAttribute('aria-pressed', String(isOn));
        node.btn.setAttribute('aria-label', locale.formatHotspot('switch', locale.term(sw.def.label), sw.target));
      }
      node.btn.hidden = !visible;
      if (!visible) continue;
      node.ndc.copy(node.pos).project(activeCam);
      if (node.ndc.z < -1 || node.ndc.z > 1) { node.btn.hidden = true; continue; }
      const x = clamp((1 + node.ndc.x) * width * 0.5, 22, Math.max(22, width - 22));
      const y = clamp((1 - node.ndc.y) * height * 0.5, 22, Math.max(22, height - 22));
      node.btn.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
    }
  }

  function applyZoomStep(factor) {
    if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) < 1e-6) return;
    if (projectionMode === 'orthographic') {
      orthoCam.zoom = clamp(orthoCam.zoom * factor, orbit.minZoom, orbit.maxZoom);
      orthoCam.updateProjectionMatrix();
    } else {
      direction.subVectors(perspCam.position, orbit.target);
      const dist = clamp(direction.length() / factor, orbit.minDistance, orbit.maxDistance);
      direction.normalize();
      perspCam.position.copy(orbit.target).addScaledVector(direction, dist);
    }
    orbit.update();
    projectionDirty = true;
  }

  function queueZoom(factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    camAnim = null;
    if (reducedMotion || !ready) {
      applyZoomStep(factor);
      schedule();
      return;
    }
    zoomFactorPending = clamp(zoomFactorPending * factor, 0.25, 4);
    schedule();
  }

  const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
  const lerpAngle = (cur, target, t) => cur + wrapAngle(target - cur) * t;

  const personActor = {
    running: false,
    directed: false,
    queue: [],
    hasMoved: false,
    phase: 'stopped',
    waitTimer: 0,
    phaseTime: 0,
    path: [],
    pathIdx: 0,
    currentAction: null,
    actionFired: false,
    lastActionId: null,
    walkPhase: 0,
    walkBlend: 0,
    sitBlend: 0,
    seatHeightNorm: 0,
    posture: null,
    reachBlend: 0,
    reachProgress: 0,
    reachSide: 1,
    reachTarget: vector(),
    headYaw: 0,
    headPitch: 0,
    idleTime: 0,
    turn: null,
    inspect: null,
    seatedSeat: null,
    posX: 0,
    posZ: 0,
    yaw: 0
  };

  function collectWorldPartBoxes() {
    const boxes = [];
    for (const p of parts) {
      if (!p.anchor.visible) continue;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const v of p.points) {
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
        if (v.z < minZ) minZ = v.z;
        if (v.z > maxZ) maxZ = v.z;
      }
      const slot = slotMap.get(p.def.slot);
      boxes.push({
        id: p.def.id,
        slotId: p.def.slot,
        slotLabel: slot?.label || '',
        jointId: p.joint?.id ?? null,
        minX, maxX, minY, maxY, minZ, maxZ
      });
    }
    return boxes;
  }

  function updateKinematicsPersonObstacle() {
    if ((movieModeActive && !personActor.running && !personActor.directed) || !person.root.visible || !personGeometry) {
      kinematics.setPersonObstacle(null);
      return;
    }
    kinematics.setPersonObstacle(makePersonOBB({
      x: person.root.position.x,
      z: person.root.position.z,
      yaw: person.root.rotation.y,
      height: personGeometry.height,
      build: personGeometry.build,
      character: personGeometry.character || 'male',
      seated: personActor.sitBlend > 0.5 || personGeometry.pose === 'seated'
    }));
  }

  function makeStandClearChecker(jointId, fromP, toP) {
    const posMap = liveJointPositions();
    const h = personGeometry?.height || 1700;
    const b = personGeometry?.build || 'regular';
    const c = personGeometry?.character || 'male';
    return (sx, sz, yaw) => kinematics.isPersonClearOfJointSweep(
      jointId,
      fromP,
      toP,
      posMap,
      makePersonOBB({ x: sx, z: sz, yaw, height: h, build: b, character: c, seated: false }),
      { pad: 65 }
    );
  }

  function getLiveJointHandlePos(jointId) {
    const j = joints.get(jointId);
    if (!j) return null;
    const jBoxes = [];
    for (const p of parts) {
      if (!p.anchor.visible || p.joint?.id !== jointId) continue;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const v of p.points) {
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
        if (v.z < minZ) minZ = v.z;
        if (v.z > maxZ) maxZ = v.z;
      }
      jBoxes.push({ id: p.def.id, slotId: p.def.slot, jointId, minX, maxX, minY, maxY, minZ, maxZ });
    }
    const aim = findJointHandleTarget(jBoxes, j.pivot, j.def);
    return aim ? { x: aim.cx, y: aim.cy, z: aim.cz } : null;
  }

  const jointAutoCloseTimers = new Map();

  function armJointAutoClose(jointId, delaySec = JOINT_AUTO_CLOSE_SEC) {
    if (!jointId) return;
    jointAutoCloseTimers.set(jointId, delaySec);
  }

  function clearJointAutoClose(jointId) {
    if (!jointId) return;
    jointAutoCloseTimers.delete(jointId);
  }

  function buildFurnitureInteractions(allBoxes, staticBoxes) {
    const movingBoxes = allBoxes.filter(b => b.jointId);
    const byJoint = new Map();
    for (const b of movingBoxes) {
      const arr = byJoint.get(b.jointId) || [];
      arr.push(b);
      byJoint.set(b.jointId, arr);
    }
    const byPartId = new Map(allBoxes.map(b => [b.id, b]));
    const posMap = liveJointPositions();
    const candidates = [];

    for (const j of joints.values()) {
      const tBoxes = byJoint.get(j.id);
      if (!tBoxes?.length) continue;
      const goal = j.current > 0.45 ? 0 : 1;
      const res = kinematics.resolveJointMotion(j.id, j.current, goal, posMap, { ignorePerson: true });
      if (Math.abs(res.progress - j.current) <= 0.12) continue;
      if (goal > j.current && res.blocked && Math.abs(res.progress - j.current) < 0.5) continue;
      if (goal < j.current && res.blocked && res.progress > 0.15) continue;
      const target = computeInteractionTarget({
        kind: 'joint',
        id: j.id,
        label: j.label,
        def: j.def,
        targetBoxes: tBoxes,
        staticBoxes,
        movingObstacles: movingBoxes.filter(b => b.jointId !== j.id),
        pivot: j.pivot,
        isStandClear: makeStandClearChecker(j.id, j.current, res.progress),
        currentProgress: j.current,
        goal,
        currentPos: [personActor.posX, personActor.posZ]
      });
      if (target) candidates.push({ ...target, goal, isOpening: goal > 0.5 });
    }

    for (const sw of switches.values()) {
      const tBoxes = switchTargets(sw, byPartId);
      if (!tBoxes.length) continue;
      const goal = sw.target >= 0.5 ? 0 : 1;
      const target = computeInteractionTarget({
        kind: 'switch',
        id: sw.def.id,
        label: sw.def.label,
        def: null,
        targetBoxes: tBoxes,
        staticBoxes,
        movingObstacles: movingBoxes
      });
      if (target) candidates.push({ ...target, goal, isOpening: goal > 0.5 });
    }

    const seats = detectSeats(spec, staticBoxes);
    for (const seat of seats) {
      if (personActor.seatedSeat?.id === seat.id) {
        candidates.push({
          kind: 'stand',
          id: `stand:${seat.id}`,
          label: seat.label,
          seat,
          standX: seat.approachX,
          standZ: seat.approachZ,
          faceYaw: seat.faceYaw,
          tx: seat.seatX,
          ty: seat.seatY,
          tz: seat.seatZ
        });
      } else {
        candidates.push({
          kind: 'sit',
          id: `sit:${seat.id}`,
          label: seat.label,
          seat,
          standX: seat.approachX,
          standZ: seat.approachZ,
          faceYaw: seat.faceYaw,
          tx: seat.seatX,
          ty: seat.seatY,
          tz: seat.seatZ
        });
      }
    }

    return candidates;
  }

  function buildPersonCandidates() {
    const allBoxes = collectWorldPartBoxes();
    const staticBoxes = allBoxes.filter(b => !b.jointId);
    const candidates = movieModeActive ? [] : buildFurnitureInteractions(allBoxes, staticBoxes);
    if (!candidates.length && !staticFurnitureBounds.isEmpty()) {
      const b = staticFurnitureBounds;
      const fx = (b.min.x + b.max.x) * 0.5;
      const fy = (b.min.y + b.max.y) * 0.5;
      const fz = (b.min.z + b.max.z) * 0.5;
      for (const [id, sx, sz] of [
        ['inspect:front', fx, b.max.z + 620],
        ['inspect:right', b.max.x + 620, fz],
        ['inspect:left', b.min.x - 620, fz]
      ]) {
        candidates.push({
          kind: 'inspect',
          id,
          label: spec.name,
          tx: fx,
          ty: fy,
          tz: fz,
          standX: sx,
          standZ: sz,
          faceYaw: Math.atan2(fx - sx, fz - sz)
        });
      }
    }

    return { candidates, staticBoxes, allBoxes };
  }

  function switchTargets(sw, boxes) {
    const active = sw.actuatorParts.map(p => boxes.get(p.def.id)).filter(Boolean);
    return active.length ? active : sw.emissiveParts.map(p => boxes.get(p.def.id)).filter(Boolean);
  }

  function advanceStride(dx, dz) {
    const travel = Math.hypot(dx, dz) / (person.root.scale.z * STRIDE);
    const backward = dx * Math.sin(personActor.yaw) + dz * Math.cos(personActor.yaw) < 0;
    const cycle = personActor.walkPhase / (2 * Math.PI) + (backward ? -travel : travel);
    personActor.walkPhase = (cycle - Math.floor(cycle)) * 2 * Math.PI;
  }

  function syncPersonBoundsFromRoot() {
    if (!person.root.visible) return;
    person.root.updateMatrixWorld(true);
    personBounds.setFromObject(person.root);
    for (let i = 0; i < 8; i++) {
      personCorners[i].set(
        i & 1 ? personBounds.max.x : personBounds.min.x,
        i & 2 ? personBounds.max.y : personBounds.min.y,
        i & 4 ? personBounds.max.z : personBounds.min.z
      );
    }
    shadowBounds.copy(liveFurnitureBounds);
    if (!personBounds.isEmpty()) shadowBounds.union(personBounds);
    updateFloor();
    updateKinematicsPersonObstacle();
  }

  function finishStanding() {
    const seat = personActor.seatedSeat;
    personActor.sitBlend = 0;
    personActor.seatHeightNorm = 0;
    personActor.seatedSeat = null;
    // The inspector handles pose events without repainting the scene.
    personGeometry.pose = 'standing';
    callbacks.onPersonAutoAction?.({
      phase: 'action', actionType: 'stand', id: seat?.id, label: seat?.label
    });
  }

  function stepPersonActor(dt) {
    const activeDriver = personActor.running || personActor.directed;
    const posture = personActor.posture;
    const needsSettle = personActor.walkBlend > 0 || personActor.reachBlend > 0 ||
      Math.abs(personActor.headYaw) + Math.abs(personActor.headPitch) > .001;
    if (!activeDriver && !needsSettle && !posture) return false;
    if (!person.root.visible) {
      if (activeDriver) {
        personActor.directed = false;
        personActor.queue = [];
        setPersonAutoRun(false);
      }
      return false;
    }

    personActor.idleTime += dt;
    const h = Math.max(800, personGeometry?.height || 1700);

    if (!activeDriver || !personActor.currentAction) {
      personActor.headYaw *= Math.exp(-dt * 7);
      personActor.headPitch *= Math.exp(-dt * 7);
    }
    if (!activeDriver) {
      if (posture) {
        posture.time += dt;
        const t = T.MathUtils.smoothstep(posture.time, 0, .78);
        personActor.sitBlend = T.MathUtils.lerp(posture.from, posture.to, t);
        if (t === 1) personActor.posture = null;
      }
      personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 5);
      personActor.reachBlend = Math.max(0, personActor.reachBlend - dt * 4);
      person.setMotion(personActor);
      syncPersonBoundsFromRoot();
      return true;
    }

    const enterWaiting = () => {
      personActor.currentAction = null;
      personActor.phaseTime = 0;
      personActor.turn = null;
      personActor.inspect = null;
      if (personActor.queue.length > 0) {
        personActor.phase = 'queue_wait';
        personActor.waitTimer = personActor.queue[0]?.holdBeforeSec ?? 0.35;
      } else if (personActor.directed && !personActor.running) {
        personActor.directed = false;
        personActor.phase = 'stopped';
        callbacks.onPersonAutoAction?.({ phase: 'directed_done' });
      } else {
        personActor.phase = 'idle_wait';
        personActor.waitTimer = DEFAULT_ACTION_DELAY_MS / 1000;
        callbacks.onPersonAutoAction?.({
          phase: 'waiting',
          nextDelaySec: Math.round(DEFAULT_ACTION_DELAY_MS / 1000)
        });
      }
    };

    const startActionStep = (next, staticBoxes, allBoxes = []) => {
      personActor.currentAction = next;
      personActor.actionFired = false;
      personActor.lastActionId = next.id;
      personActor.phaseTime = 0;
      personActor.turn = null;
      personActor.inspect = null;
      if (personActor.seatedSeat) {
        personActor.phase = 'standing_up';
      } else if (next.kind === 'stand') {
        enterWaiting();
      } else {
        const destX = next.approachX ?? next.standX;
        const destZ = next.approachZ ?? next.standZ;
        const walkObs = allBoxes.length ? allBoxes : staticBoxes;
        personActor.path = planFloorPath([personActor.posX, personActor.posZ], [destX, destZ], walkObs);
        personActor.pathIdx = 0;
        const d0 = Math.hypot(destX - personActor.posX, destZ - personActor.posZ);
        personActor.phase = d0 < 20 ? 'turning' : 'walking';
      }
    };

    if (personActor.phase === 'queue_wait') {
      personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 5);
      personActor.reachBlend = Math.max(0, personActor.reachBlend - dt * 5);
      personActor.waitTimer -= dt;
      if (personActor.waitTimer <= 0) {
        const next = personActor.queue.shift();
        if (!next) {
          enterWaiting();
        } else {
          const allBoxes = collectWorldPartBoxes();
          const staticBoxes = allBoxes.filter(b => !b.jointId);
          const movingBoxes = allBoxes.filter(b => b.jointId);
          // Recompute stand target against live door geometry when closing or opening a queued joint.
          if (next.kind === 'joint') {
            const j = joints.get(next.id);
            const tBoxes = movingBoxes.filter(b => b.jointId === next.id);
            if (j && tBoxes.length) {
              const refreshed = computeInteractionTarget({
                kind: 'joint',
                id: j.id,
                label: j.label,
                def: j.def,
                targetBoxes: tBoxes,
                staticBoxes,
                movingObstacles: movingBoxes.filter(b => b.jointId !== j.id),
                pivot: j.pivot,
                isStandClear: makeStandClearChecker(j.id, j.current, next.goal),
                currentProgress: j.current,
                goal: next.goal,
                currentPos: [personActor.posX, personActor.posZ]
              });
              if (refreshed) Object.assign(next, refreshed);
            }
          }
          startActionStep(next, staticBoxes, allBoxes);
        }
      }
    } else if (personActor.phase === 'idle_wait') {
      personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 5);
      personActor.reachBlend = Math.max(0, personActor.reachBlend - dt * 5);
      personActor.waitTimer -= dt;
      if (personActor.waitTimer <= 0) {
        const { candidates, staticBoxes, allBoxes } = buildPersonCandidates();
        const next = pickNextPersonAction({
          candidates,
          lastActionId: personActor.lastActionId,
          isSeated: Boolean(personActor.seatedSeat)
        });
        if (!next) {
          personActor.waitTimer = DEFAULT_ACTION_DELAY_MS / 1000;
        } else {
          if (next.kind === 'joint' && next.goal > 0.5) {
            personActor.queue.push({
              ...next,
              goal: 0,
              isOpening: false,
              holdBeforeSec: AUTO_CLOSE_HOLD_SEC
            });
          }
          startActionStep(next, staticBoxes, allBoxes);
        }
      }
    } else if (personActor.phase === 'standing_up') {
      const seat = personActor.seatedSeat;
      if (!seat) {
        personActor.phase = 'walking';
      } else {
        const dur = 0.65;
        personActor.phaseTime = Math.min(dur, personActor.phaseTime + dt);
        const u = personActor.phaseTime / dur;
        const smooth = u * u * (3 - 2 * u);
        personActor.sitBlend = 1 - smooth;
        personActor.posX = seat.seatX + (seat.approachX - seat.seatX) * smooth;
        personActor.posZ = seat.seatZ + (seat.approachZ - seat.seatZ) * smooth;
        personActor.hasMoved = true;
        if (personActor.phaseTime >= dur) {
          finishStanding();
          if (personActor.currentAction?.kind === 'stand') {
            enterWaiting();
          } else {
            const { staticBoxes, allBoxes } = buildPersonCandidates();
            const walkObs = allBoxes.length ? allBoxes : staticBoxes;
            const destX = personActor.currentAction.approachX ?? personActor.currentAction.standX;
            const destZ = personActor.currentAction.approachZ ?? personActor.currentAction.standZ;
            personActor.path = planFloorPath(
              [personActor.posX, personActor.posZ],
              [destX, destZ],
              walkObs
            );
            personActor.pathIdx = 0;
            personActor.phase = 'walking';
            personActor.phaseTime = 0;
          }
        }
      }
    } else if ((personActor.phase === 'walking' || personActor.phase === 'turning') &&
               (personActor.sitBlend > 0 || personGeometry.pose === 'seated')) {
      // A manually seated figure rises in place, keeping its planned route.
      personActor.sitBlend = Math.max(0, personActor.sitBlend - dt / .75);
      if (personActor.sitBlend === 0) finishStanding();
    } else if (personActor.phase === 'walking') {
      const wp = personActor.path[personActor.pathIdx];
      if (!wp) {
        personActor.phase = 'turning';
        personActor.phaseTime = 0;
      } else {
        const dx = wp[0] - personActor.posX;
        const dz = wp[1] - personActor.posZ;
        const dist = Math.hypot(dx, dz);
        const lastWaypoint = personActor.pathIdx === personActor.path.length - 1;
        if (dist < (lastWaypoint ? 10 : 18)) {
          personActor.pathIdx++;
          if (personActor.pathIdx >= personActor.path.length) {
            personActor.phase = 'turning';
            personActor.phaseTime = 0;
          }
        } else {
          const heading = Math.atan2(dx, dz);
          personActor.yaw = lerpAngle(personActor.yaw, heading, 1 - Math.exp(-dt * 8));
          const alignment = Math.max(0, Math.cos(heading - personActor.yaw));
          const speed = Math.min(h * .70, 165 + personActor.walkBlend * h * .62,
            lastWaypoint ? 140 + dist * 3.8 : Infinity);
          const step = Math.min(dist, speed * dt * alignment);
          const nextX = personActor.posX + (dx / dist) * step;
          const nextZ = personActor.posZ + (dz / dist) * step;
          const liveBoxes = collectWorldPartBoxes();
          const clamped = clampPersonOutsideObstacles(nextX, nextZ, liveBoxes, 165);
          advanceStride(clamped.x - personActor.posX, clamped.z - personActor.posZ);
          personActor.posX = clamped.x;
          personActor.posZ = clamped.z;
          personActor.hasMoved = true;
          if (Math.hypot(clamped.x - nextX, clamped.z - nextZ) > 2 && personActor.currentAction) {
            const destX = personActor.currentAction.approachX ?? personActor.currentAction.standX;
            const destZ = personActor.currentAction.approachZ ?? personActor.currentAction.standZ;
            const replanned = planFloorPath(
              [personActor.posX, personActor.posZ],
              [destX, destZ],
              liveBoxes
            );
            if (replanned?.length) {
              personActor.path = replanned;
              personActor.pathIdx = 0;
            }
          }
          const stride = alignment * (lastWaypoint ? clamp(dist / (h * .19), .18, 1) : 1);
          personActor.walkBlend += clamp(stride - personActor.walkBlend, -dt * 4, dt * 4);
          const act = personActor.currentAction;
          if (act) {
            const aimYaw = Math.atan2(act.tx - personActor.posX, act.tz - personActor.posZ);
            const gaze = clamp(wrapAngle(aimYaw - personActor.yaw), -.55, .55);
            personActor.headYaw = T.MathUtils.damp(personActor.headYaw, gaze, 7, dt);
            personActor.headPitch = T.MathUtils.damp(personActor.headPitch, clamp((h * .88 - act.ty) / 1600, -.3, .32), 6, dt);
          }
        }
      }
    } else if (personActor.phase === 'turning') {
      personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 6);
      const act = personActor.currentAction;
      if (!act) {
        enterWaiting();
      } else {
        const aim = Math.atan2(act.tx - personActor.posX, act.tz - personActor.posZ);
        const reaching = act.kind === 'joint' || act.kind === 'switch';
        if (!personActor.turn) {
          // Choose the nearer hand before turning. Leave the handle slightly
          // off centre instead of aiming it at the middle of the chest.
          personActor.reachSide = wrapAngle(aim - personActor.yaw) >= 0 ? 1 : -1;
          const facing = act.kind === 'sit' ? act.faceYaw : aim - (reaching ? .21 * personActor.reachSide : 0);
          personActor.turn = { start: personActor.yaw, angle: wrapAngle(facing - personActor.yaw), progress: 0 };
        }
        const turn = personActor.turn;
        const duration = Math.min(1.6, .32 + Math.abs(turn.angle) * .48);
        personActor.phaseTime += dt;
        turn.progress = Math.min(1, personActor.phaseTime / duration);
        turn.yawProgress = T.MathUtils.smoothstep(turn.progress, 0, 1);
        personActor.yaw = turn.start + turn.angle * turn.yawProgress;
        personActor.headYaw *= Math.exp(-dt * 8);
        personActor.headPitch = T.MathUtils.damp(personActor.headPitch, clamp((h * .88 - act.ty) / 1400, -.35, .35), 7, dt);
        if (turn.progress === 1) {
          personActor.headYaw = 0;
          personActor.turn = null;
          personActor.phase = 'acting';
          personActor.phaseTime = 0;
          personActor.actionFired = false;
          if (reaching) personActor.reachTarget.set(act.tx, act.ty, act.tz);
        }
      }
    } else if (personActor.phase === 'acting') {
      const act = personActor.currentAction;
      if (!act) {
        enterWaiting();
      } else {
        personActor.phaseTime += dt;
        if (act.kind === 'sit') {
          personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 8);
          const seat = act.seat;
          const dur = 0.9;
          const u = clamp(personActor.phaseTime / dur, 0, 1);
          const smooth = u * u * (3 - 2 * u);
          personActor.posX = seat.approachX + (seat.seatX - seat.approachX) * smooth;
          personActor.posZ = seat.approachZ + (seat.seatZ - seat.approachZ) * smooth;
          personActor.yaw = lerpAngle(personActor.yaw, seat.faceYaw, Math.min(1, dt * 8));
          personActor.sitBlend = smooth;
          personActor.seatHeightNorm = seat.seatY / h;
          personActor.hasMoved = true;
          if (personActor.phaseTime >= 0.45 && !personActor.actionFired) {
            personActor.actionFired = true;
            personActor.seatedSeat = seat;
            personGeometry.pose = 'seated';
            callbacks.onPersonAutoAction?.({
              phase: 'action',
              actionType: 'sit',
              id: seat.id,
              label: act.label
            });
          }
          if (personActor.phaseTime >= dur) enterWaiting();
        } else if (act.kind === 'joint') {
          const dur = 1.75;
          const u = clamp(personActor.phaseTime / dur, 0, 1);
          const targetJoint = joints.get(act.id);
          if (act.startProgress === undefined) act.startProgress = targetJoint?.current ?? 0;
          if (act.startX === undefined) act.startX = personActor.posX;
          if (act.startZ === undefined) act.startZ = personActor.posZ;

          personActor.reachProgress = u;
          personActor.reachBlend = 1;

          // Step smoothly back from the handle grasp point into the sweep-clear zone just before/as the door swings
          const stepDist = Math.hypot(act.standX - act.startX, act.standZ - act.startZ);
          if (stepDist > 20) {
            const stepU = clamp((u - 0.22) / 0.46, 0, 1);
            const stepSmooth = stepU * stepU * (3 - 2 * stepU);
            const prevX = personActor.posX;
            const prevZ = personActor.posZ;
            const rawX = act.startX + (act.standX - act.startX) * stepSmooth;
            const rawZ = act.startZ + (act.standZ - act.startZ) * stepSmooth;
            const staticBoxes = collectWorldPartBoxes().filter(b => !b.jointId);
            const safe = clampPersonOutsideObstacles(rawX, rawZ, staticBoxes, 165);
            personActor.posX = safe.x;
            personActor.posZ = safe.z;
            advanceStride(personActor.posX - prevX, personActor.posZ - prevZ);
            const stepBlend = stepU > 0 && stepU < 1 ? Math.sin(stepU * Math.PI) * 0.45 : 0;
            personActor.walkBlend = stepBlend;
            personActor.hasMoved = true;
          } else {
            personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 8);
          }

          if (u >= 0.28) {
            if (!personActor.actionFired) {
              personActor.actionFired = true;
              callbacks.onPersonAutoAction?.({
                phase: 'action',
                actionType: 'joint',
                id: act.id,
                label: act.label,
                goal: act.goal,
                isOpening: act.isOpening,
                managed: true
              });
            }
            const pullU = clamp((u - 0.28) / 0.60, 0, 1);
            const pullSmooth = pullU * pullU * (3 - 2 * pullU);
            if (targetJoint) {
              targetJoint.target = act.startProgress + (act.goal - act.startProgress) * pullSmooth;
              if (act.goal > 0.45) armJointAutoClose(act.id);
              else clearJointAutoClose(act.id);
            }
          }

          // Live hand & gaze tracking of the moving door handle
          const liveHandle = getLiveJointHandlePos(act.id);
          const target = personActor.reachTarget;
          if (liveHandle) target.copy(liveHandle);
          const aimYaw = Math.atan2(target.x - personActor.posX, target.z - personActor.posZ);
          personActor.yaw = lerpAngle(personActor.yaw, aimYaw - .21 * personActor.reachSide, 1 - Math.exp(-dt * 5));
          personActor.headYaw = clamp(wrapAngle(aimYaw - personActor.yaw) * .74, -.48, .48);
          personActor.headPitch = clamp((h * .88 - target.y) / 1400, -.35, .42);

          if (personActor.phaseTime >= dur) {
            if (targetJoint) {
              targetJoint.target = act.goal;
              if (act.goal > 0.45) armJointAutoClose(act.id);
              else clearJointAutoClose(act.id);
            }
            personActor.reachBlend = 0;
            personActor.walkBlend = 0;
            personActor.headYaw = 0;
            enterWaiting();
          }
        } else if (act.kind === 'switch') {
          personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 8);
          const dur = 1.5;
          personActor.reachProgress = clamp(personActor.phaseTime / dur, 0, 1);
          personActor.reachBlend = 1;
          if (personActor.reachProgress >= .34 && !personActor.actionFired) {
            personActor.actionFired = true;
            callbacks.onPersonAutoAction?.({
              phase: 'action',
              actionType: act.kind,
              id: act.id,
              label: act.label,
              goal: act.goal,
              isOpening: act.isOpening
            });
          }
          if (personActor.phaseTime >= dur) {
            personActor.reachBlend = 0;
            enterWaiting();
          }
        } else if (act.kind === 'walk') {
          personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 8);
          if (!personActor.actionFired) {
            personActor.actionFired = true;
            callbacks.onPersonAutoAction?.({
              phase: 'action',
              actionType: 'walk',
              id: act.id,
              label: act.label
            });
          }
          if (personActor.phaseTime >= 0.35) enterWaiting();
        } else {
          personActor.walkBlend = Math.max(0, personActor.walkBlend - dt * 8);
          const dur = 1.8;
          personActor.inspect = clamp(personActor.phaseTime / dur, 0, 1);
          if (personActor.phaseTime >= 0.35 && !personActor.actionFired) {
            personActor.actionFired = true;
            callbacks.onPersonAutoAction?.({
              phase: 'action',
              actionType: 'inspect',
              id: act.id,
              label: act.label
            });
          }
          if (personActor.phaseTime >= dur) enterWaiting();
        }
      }
    }

    person.root.position.set(personActor.posX, 0, personActor.posZ);
    person.root.rotation.y = personActor.yaw;
    person.setMotion(personActor);
    syncPersonBoundsFromRoot();
    return true;
  }

  function setPersonAutoRun(run, { waitFirst = false } = {}) {
    const next = Boolean(run);
    if (next) {
      personActor.posture = null;
      personActor.posX = person.root.position.x;
      personActor.posZ = person.root.position.z;
      personActor.yaw = person.root.rotation.y;
      if (personGeometry?.pose !== 'seated') {
        personActor.sitBlend = 0;
        personActor.seatHeightNorm = 0;
        personActor.seatedSeat = null;
      } else {
        personActor.sitBlend = 1;
      }
      personActor.running = true;
      personActor.phase = 'idle_wait';
      personActor.waitTimer = waitFirst ? DEFAULT_ACTION_DELAY_MS / 1000 : 0.25;
      personActor.phaseTime = 0;
      personActor.currentAction = null;
      if (waitFirst) callbacks.onPersonAutoAction?.({ phase: 'waiting', nextDelaySec: personActor.waitTimer });
      schedule();
    } else {
      personActor.running = false;
      personActor.directed = false;
      personActor.queue = [];
      personActor.phase = 'stopped';
      personActor.currentAction = null;
      personActor.turn = null;
      personActor.inspect = null;
      callbacks.onPersonAutoAction?.({ phase: 'stopped' });
      schedule();
    }
  }

  function resetPersonPosition(start = null) {
    personActor.running = false;
    personActor.directed = false;
    personActor.queue = [];
    personActor.hasMoved = Boolean(start);
    if (start) {
      personActor.posX = start.x;
      personActor.posZ = start.z;
      personActor.yaw = rad(start.yaw);
      personActor.idleTime = 0;
      personActor.walkPhase = 0;
    }
    personActor.phase = 'stopped';
    personActor.currentAction = null;
    personActor.turn = null;
    personActor.inspect = null;
    personActor.seatedSeat = null;
    personActor.walkBlend = 0;
    personActor.reachBlend = 0;
    personActor.sitBlend = personGeometry?.pose === 'seated' ? 1 : 0;
    personActor.posture = null;
    personActor.headYaw = personActor.headPitch = 0;
    personActor.seatHeightNorm = 0;
    person.setMotion({ sitBlend: personActor.sitBlend });
    if (personGeometry) updateLayout(personGeometry);
    schedule();
  }

  function commandPerson(cmd) {
    if (!cmd || !ready) return false;
    if (!personActor.hasMoved && !personActor.running && !personActor.directed) {
      personActor.posX = person.root.position.x;
      personActor.posZ = person.root.position.z;
      personActor.yaw = person.root.rotation.y;
    }

    const allBoxes = collectWorldPartBoxes();
    const staticBoxes = allBoxes.filter(b => !b.jointId);
    const movingBoxes = allBoxes.filter(b => b.jointId);
    const byJoint = new Map();
    for (const b of movingBoxes) {
      const arr = byJoint.get(b.jointId) || [];
      arr.push(b);
      byJoint.set(b.jointId, arr);
    }
    const byPartId = new Map(allBoxes.map(b => [b.id, b]));
    const steps = [];

    if (cmd.kind === 'joint') {
      const j = joints.get(cmd.id);
      const tBoxes = j ? byJoint.get(j.id) : null;
      if (!j || !tBoxes?.length) return false;
      const goal = cmd.goal !== undefined ? cmd.goal : (j.current > 0.45 ? 0 : 1);
      const posMap = liveJointPositions();
      const res = kinematics.resolveJointMotion(j.id, j.current, goal, posMap, { ignorePerson: true });
      const needsUnblock = res.blocked && res.blocker?.jointId && res.blocker.jointId !== j.id && Math.abs(res.progress - goal) > 0.08;
      const blockerJ = needsUnblock ? joints.get(res.blocker.jointId) : null;
      const blockerBoxes = blockerJ ? byJoint.get(blockerJ.id) : null;

      if (blockerJ && blockerBoxes?.length) {
        const blockerGoal = blockerJ.current > 0.45 ? 0 : 1;
        const bRes = kinematics.resolveJointMotion(blockerJ.id, blockerJ.current, blockerGoal, posMap, { ignorePerson: true });
        if (Math.abs(bRes.progress - blockerJ.current) > 0.12) {
          const blockerTarget = computeInteractionTarget({
            kind: 'joint',
            id: blockerJ.id,
            label: blockerJ.label,
            def: blockerJ.def,
            targetBoxes: blockerBoxes,
            staticBoxes,
            movingObstacles: movingBoxes.filter(b => b.jointId !== blockerJ.id),
            pivot: blockerJ.pivot,
            isStandClear: makeStandClearChecker(blockerJ.id, blockerJ.current, bRes.progress),
            currentProgress: blockerJ.current,
            goal: blockerGoal,
            currentPos: [personActor.posX, personActor.posZ]
          });
          if (blockerTarget) steps.push({ ...blockerTarget, goal: blockerGoal, isOpening: blockerGoal > 0.5 });
        }
      }

      const mainTarget = computeInteractionTarget({
        kind: 'joint',
        id: j.id,
        label: j.label,
        def: j.def,
        targetBoxes: tBoxes,
        staticBoxes,
        movingObstacles: movingBoxes.filter(b => b.jointId !== j.id),
        pivot: j.pivot,
        isStandClear: makeStandClearChecker(j.id, j.current, needsUnblock ? goal : res.progress),
        currentProgress: j.current,
        goal,
        currentPos: [personActor.posX, personActor.posZ]
      });
      if (!mainTarget) return false;
      steps.push({ ...mainTarget, goal, isOpening: goal > 0.5 });

      if (cmd.autoClose !== false && goal > 0.5) {
        steps.push({
          ...mainTarget,
          goal: 0,
          isOpening: false,
          holdBeforeSec: AUTO_CLOSE_HOLD_SEC
        });
        if (steps[0]?.id && steps[0].id !== j.id && steps[0].goal > 0.5) {
          steps.push({
            ...steps[0],
            goal: 0,
            isOpening: false,
            holdBeforeSec: 0.45
          });
        }
      }
    } else if (cmd.kind === 'switch') {
      const sw = switches.get(cmd.id);
      if (!sw) return false;
      const tBoxes = switchTargets(sw, byPartId);
      if (!tBoxes.length) return false;
      const goal = cmd.goal !== undefined ? cmd.goal : (sw.target >= 0.5 ? 0 : 1);
      const target = computeInteractionTarget({
        kind: 'switch',
        id: sw.def.id,
        label: sw.def.label,
        def: null,
        targetBoxes: tBoxes,
        staticBoxes,
        movingObstacles: movingBoxes
      });
      if (!target) return false;
      steps.push({ ...target, goal, isOpening: goal > 0.5 });
    } else if (cmd.kind === 'sit') {
      const seats = detectSeats(spec, staticBoxes);
      const seat = (cmd.seatId ? seats.find(s => s.id === cmd.seatId) : null) || seats[0];
      if (!seat) return false;
      steps.push({
        kind: 'sit',
        id: `sit:${seat.id}`,
        label: seat.label,
        seat,
        standX: seat.approachX,
        standZ: seat.approachZ,
        faceYaw: seat.faceYaw,
        tx: seat.seatX,
        ty: seat.seatY,
        tz: seat.seatZ
      });
    } else if (cmd.kind === 'stand') {
      if (!personActor.seatedSeat) return false;
      steps.push({
        kind: 'stand',
        id: `stand:${personActor.seatedSeat.id}`,
        label: personActor.seatedSeat.label,
        seat: personActor.seatedSeat,
        standX: personActor.seatedSeat.approachX,
        standZ: personActor.seatedSeat.approachZ,
        faceYaw: personActor.seatedSeat.faceYaw,
        tx: personActor.seatedSeat.seatX,
        ty: personActor.seatedSeat.seatY,
        tz: personActor.seatedSeat.seatZ
      });
    } else if (cmd.kind === 'walk') {
      if (cmd.partId) {
        const box = byPartId.get(cmd.partId);
        if (!box) return false;
        const target = computeInteractionTarget({
          kind: 'part',
          id: cmd.partId,
          label: cmd.label || spec.name,
          def: null,
          targetBoxes: [box],
          staticBoxes,
          movingObstacles: movingBoxes
        });
        if (!target) return false;
        steps.push({ ...target, kind: cmd.inspect ? 'inspect' : 'walk' });
      } else if (Array.isArray(cmd.targetPoint)) {
        const pt = resolveWalkStandPoint(cmd.targetPoint, allBoxes, staticFurnitureBounds);
        const fx = staticFurnitureBounds.isEmpty() ? pt.standX : (staticFurnitureBounds.min.x + staticFurnitureBounds.max.x) * 0.5;
        const fy = staticFurnitureBounds.isEmpty() ? 900 : (staticFurnitureBounds.min.y + staticFurnitureBounds.max.y) * 0.5;
        const fz = staticFurnitureBounds.isEmpty() ? pt.standZ + 500 : (staticFurnitureBounds.min.z + staticFurnitureBounds.max.z) * 0.5;
        steps.push({
          kind: cmd.inspect ? 'inspect' : 'walk',
          id: `walk:${Math.round(pt.standX)}:${Math.round(pt.standZ)}`,
          label: cmd.label || spec.name,
          tx: fx,
          ty: fy,
          tz: fz,
          standX: pt.standX,
          standZ: pt.standZ,
          faceYaw: pt.faceYaw
        });
      }
    }

    if (!steps.length) return false;
    const first = steps.shift();
    personActor.posture = null;
    personActor.queue = steps;
    personActor.directed = true;
    personActor.currentAction = first;
    personActor.actionFired = false;
    personActor.phaseTime = 0;
    personActor.turn = null;
    personActor.inspect = null;
    if (personActor.seatedSeat) {
      personActor.phase = 'standing_up';
    } else if (first.kind === 'stand') {
      personActor.phase = 'stopped';
      personActor.directed = false;
    } else {
      const destX = first.approachX ?? first.standX;
      const destZ = first.approachZ ?? first.standZ;
      personActor.path = planFloorPath([personActor.posX, personActor.posZ], [destX, destZ], allBoxes);
      personActor.pathIdx = 0;
      const d0 = Math.hypot(destX - personActor.posX, destZ - personActor.posZ);
      personActor.phase = d0 < 20 ? 'turning' : 'walking';
    }
    schedule();
    return true;
  }

  function stepAnimations(now, dt) {
    let active = false;
    let cornersNeedUpdate = false;

    if (stepPersonActor(dt)) active = true;

    if (!movieModeActive && jointAutoCloseTimers.size > 0) {
      const posMap = liveJointPositions();
      const synced = {};
      for (const [jId, rem] of [...jointAutoCloseTimers.entries()]) {
        const j = joints.get(jId);
        if (!j || (j.target <= 0.05 && j.current <= 0.05)) {
          jointAutoCloseTimers.delete(jId);
          continue;
        }
        const personBusyWithJoint =
          personActor.currentAction?.id === jId ||
          personActor.queue.some(q => q.id === jId);
        if (personBusyWithJoint) {
          active = true;
          continue;
        }
        const nextRem = rem - dt;
        if (nextRem > 0) {
          jointAutoCloseTimers.set(jId, nextRem);
          active = true;
        } else {
          const res = kinematics.resolveJointMotion(jId, j.current, 0, posMap);
          if (res.blocked && res.progress > 0.08) {
            // Wait for internal drawer or person in doorway to clear, then retry.
            jointAutoCloseTimers.set(jId, 1.5);
            active = true;
          } else {
            j.target = 0;
            posMap[jId] = 0;
            jointAutoCloseTimers.delete(jId);
            synced[jId] = 0;
            active = true;
          }
        }
      }
      if (Object.keys(synced).length > 0) {
        callbacks.onJointSync?.(synced);
      }
    }

    const phys = stepPhysicsSubstep(kinematics, joints, dt);
    if (phys.moved) {
      for (const j of joints.values()) applyJointTransform(j, j.current);
      cornersNeedUpdate = true;
    }
    if (phys.collisions.length) {
      for (const col of phys.collisions) {
        triggerBlockerFlash(col);
        callbacks.onJointBlocked?.(col);
      }
    }
    if (phys.animating) active = true;

    for (const part of parts) {
      if (part.contactFlash > 0) {
        if (now >= part.contactFlash) {
          part.contactFlash = 0;
          syncPartEmissive(part, now);
        } else {
          active = true;
        }
      }
    }

    for (const sw of switches.values()) {
      if (Math.abs(sw.current - sw.target) > 0.0005) {
        const elapsed = now - sw.startTime;
        const t = sw.duration > 0 ? clamp(elapsed / sw.duration, 0, 1) : 1;
        const eased = 1 - Math.pow(1 - t, 3);
        sw.current = t >= 1 ? sw.target : sw.from + (sw.target - sw.from) * eased;
        applySwitchState(sw, sw.current);
        active = true;
      } else if (sw.current !== sw.target) {
        sw.current = sw.target;
        applySwitchState(sw, sw.current);
      }
    }

    if (camAnim) {
      const t = camAnim.duration > 0 ? clamp((now - camAnim.startTime) / camAnim.duration, 0, 1) : 1;
      const eased = 1 - Math.pow(1 - t, 3);
      direction.lerpVectors(camAnim.fromDir, camAnim.toDir, eased).normalize();
      const dist = camAnim.fromDist + (camAnim.toDist - camAnim.fromDist) * eased;
      orbit.target.lerpVectors(camAnim.fromTarget, camAnim.toTarget, eased);
      activeCam.position.copy(orbit.target).addScaledVector(direction, dist);
      if (projectionMode === 'orthographic') {
        orthoCam.zoom = camAnim.fromZoom + (camAnim.toZoom - camAnim.fromZoom) * eased;
      }
      orbit.update();
      projectionDirty = true;
      if (t >= 1) camAnim = null;
      else active = true;
    }

    if (Math.abs(zoomFactorPending - 1) > 0.0005) {
      const alpha = reducedMotion ? 1 : Math.min(1, dt * 16);
      const step = Math.pow(zoomFactorPending, alpha);
      applyZoomStep(step);
      zoomFactorPending /= step;
      if (Math.abs(zoomFactorPending - 1) <= 0.0005) {
        applyZoomStep(zoomFactorPending);
        zoomFactorPending = 1;
      } else {
        active = true;
      }
    }

    if (cornersNeedUpdate) {
      updatePartLiveCorners();
      projectionDirty = true;
    }
    return active;
  }

  function render(now = performance.now()) {
    raf = 0;
    if (!ready || !width || !height || movieRecState) return;
    const dt = lastFrameTime ? clamp((now - lastFrameTime) / 1000, 0.001, 0.05) : 1 / 60;
    lastFrameTime = now;
    const animating = stepAnimations(now, dt);
    const damped = orbit.enableDamping ? orbit.update() : false;
    if (projectionDirty) fitProjection();
    drawScene();
    if (animating || damped) schedule();
    else lastFrameTime = 0;
  }

  function schedule() {
    if (!raf && !movieRecState) raf = requestAnimationFrame(render);
  }

  function cameraChanged() {
    projectionDirty = true;
    schedule();
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (width === w && height === h) return;
    const prevBase = baseDist;
    const prevDist = activeCam.position.distanceTo(orbit.target) || baseDist;
    const zoomRatio = prevBase / prevDist;
    width = w; height = h;
    if (w && h) {
      if (!movieRecState) resizePreview();
      if (projectionMode === 'perspective' && ready) {
        baseDist = computeProjectionMetrics().distance;
        direction.subVectors(perspCam.position, orbit.target).normalize();
        perspCam.position.copy(orbit.target).addScaledVector(direction, baseDist / clamp(zoomRatio, orbit.minZoom, orbit.maxZoom));
        orbit.minDistance = baseDist / orbit.maxZoom;
        orbit.maxDistance = baseDist / orbit.minZoom;
        orbit.update();
      }
    }
    cameraChanged();
  }

  orbit.addEventListener('change', cameraChanged);
  orbit.addEventListener('start', () => { camAnim = null; zoomFactorPending = 1; });
  new ResizeObserver(resize).observe(container);
  resize();

  function positionPart(anchor, center, joint) {
    anchor.position.fromArray(center);
    if (joint) { const p = joint.pivot; anchor.position.x -= p[0]; anchor.position.y -= p[1]; anchor.position.z -= p[2]; }
  }

  function applyCoplanarOffsetMitigation() {
    const boxes = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      part.visual.traverse(obj => {
        if (!obj.isMesh || !obj.material) return;
        obj.material.polygonOffset = false;
        obj.material.polygonOffsetFactor = 0;
        obj.material.polygonOffsetUnits = 0;
      });
      if (!part.anchor.visible) continue;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const v of part.points) {
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.y < minY) minY = v.y;
        if (v.y > maxY) maxY = v.y;
        if (v.z < minZ) minZ = v.z;
        if (v.z > maxZ) maxZ = v.z;
      }
      const vol = Math.max(1, (maxX - minX) * (maxY - minY) * (maxZ - minZ));
      boxes.push({ idx: i, part, minX, maxX, minY, maxY, minZ, maxZ, vol });
    }
    const tiers = new Map();
    for (let i = 0; i < boxes.length; i++) {
      const A = boxes[i];
      for (let j = i + 1; j < boxes.length; j++) {
        const B = boxes[j];
        const ox = Math.min(A.maxX, B.maxX) - Math.max(A.minX, B.minX);
        const oy = Math.min(A.maxY, B.maxY) - Math.max(A.minY, B.minY);
        const oz = Math.min(A.maxZ, B.maxZ) - Math.max(A.minZ, B.minZ);
        if (ox <= 0.25 || oy <= 0.25 || oz <= 0.25) continue;
        const coplanar =
          Math.abs(A.minX - B.minX) < 0.5 || Math.abs(A.maxX - B.maxX) < 0.5 ||
          Math.abs(A.minY - B.minY) < 0.5 || Math.abs(A.maxY - B.maxY) < 0.5 ||
          Math.abs(A.minZ - B.minZ) < 0.5 || Math.abs(A.maxZ - B.maxZ) < 0.5;
        if (!coplanar) continue;
        const target = A.vol <= B.vol ? A.part : B.part;
        const nextTier = (tiers.get(target) ?? 0) + 1;
        tiers.set(target, nextTier);
        target.visual.traverse(obj => {
          if (!obj.isMesh || !obj.material) return;
          obj.material.polygonOffset = true;
          obj.material.polygonOffsetFactor = -(nextTier * 0.75);
          obj.material.polygonOffsetUnits = -(nextTier * 1.5);
        });
      }
    }
  }

  function updateLayout(p) {
    // Compute neutral/static bounds so opening a door or drawer never shifts orbit.target.
    const savedJoints = [];
    for (const j of joints.values()) {
      savedJoints.push([j, j.current]);
      applyJointTransform(j, 0);
    }
    furnitureRoot.updateMatrixWorld(true);
    staticFurnitureBounds.makeEmpty();
    for (const part of parts) if (part.anchor.visible) {
      const [x, y, z] = part.size;
      for (let i = 0; i < 8; i++) {
        const v = vector().set(halfSign(i, 1) * x, halfSign(i, 2) * y, halfSign(i, 4) * z).applyMatrix4(part.anchor.matrixWorld);
        staticFurnitureBounds.expandByPoint(v);
      }
    }
    for (const [j, progress] of savedJoints) applyJointTransform(j, progress);

    staticBounds.copy(staticFurnitureBounds);
    if (staticBounds.isEmpty() || showGuides) for (const v of guides.endpoints) staticBounds.expandByPoint(v);

    personBounds.makeEmpty();
    if (p.visible) {
      if (!personActor.running && !personActor.directed && !personActor.hasMoved) {
        person.root.position.set(0, 0, 0);
        personBounds.setFromObject(person.root);
        const gap = p.height * 0.09;
        const offset = p.side === 'right' ? staticBounds.max.x + gap - personBounds.min.x : staticBounds.min.x - gap - personBounds.max.x;
        person.root.position.x = offset;
        personActor.posX = offset;
        personActor.posZ = 0;
        personActor.yaw = person.root.rotation.y;
        personBounds.min.x += offset; personBounds.max.x += offset;
        staticBounds.union(personBounds);
      } else {
        person.root.position.set(personActor.posX, 0, personActor.posZ);
        person.root.rotation.y = personActor.yaw;
        person.root.updateMatrixWorld(true);
        personBounds.setFromObject(person.root);
      }
      for (let i = 0; i < 8; i++) personCorners[i].set(
        i & 1 ? personBounds.max.x : personBounds.min.x,
        i & 2 ? personBounds.max.y : personBounds.min.y,
        i & 4 ? personBounds.max.z : personBounds.min.z
      );
    }
    updateKinematicsPersonObstacle();

    const prevBase = baseDist;
    const prevDist = activeCam.position.distanceTo(orbit.target) || prevBase;
    const zoomRatio = ready && !camAnim ? clamp(prevBase / prevDist, orbit.minZoom, orbit.maxZoom) : 1;

    // A pending preset still targets the old bounds. Finish its orientation
    // here and frame the new figure instead of restoring a furniture-only fit.
    if (camAnim) {
      direction.copy(camAnim.toDir);
      orthoCam.zoom = camAnim.toZoom;
      camAnim = null;
    } else direction.subVectors(activeCam.position, orbit.target).normalize();
    staticBounds.getCenter(focus);
    orbit.target.copy(focus);

    const radius = Math.max(5, staticBounds.min.distanceTo(staticBounds.max) * 0.5);
    perspCam.near = Math.max(10, radius * 0.08);
    perspCam.far = Math.max(10000, radius * 24);
    orthoCam.near = radius * 0.08;
    orthoCam.far = radius * 16;

    activeCam.position.copy(focus).addScaledVector(direction, Math.max(5, radius * 4));
    activeCam.lookAt(focus);
    updatePartLiveCorners();
    baseDist = width && height ? computeProjectionMetrics().distance : radius * 4.2;

    orbit.minDistance = baseDist / orbit.maxZoom;
    orbit.maxDistance = baseDist / orbit.minZoom;
    const targetDist = projectionMode === 'perspective' ? baseDist / zoomRatio : radius * 4;
    activeCam.position.copy(focus).addScaledVector(direction, targetDist);
    orbit.update();
    applyCoplanarOffsetMitigation();
    room.fit(staticFurnitureBounds, personBounds, p.visible);
    projectionDirty = true;
  }

  function update(state, { animate = false, restoreJoints = false } = {}) {
    const now = performance.now();
    const d = state.dimensions, resized = !dims || dims.width !== d.width || dims.height !== d.height || dims.depth !== d.depth;
    let layout = resized || showGuides !== state.showDimensions;
    if (layout) { dims = { ...d }; showGuides = state.showDimensions; guides.set(showGuides, d); }
    if (xrayEnabled || accessibilityEnabled) applyXrayState(false);
    if (accessibilityEnabled) {
      for (const part of parts) {
        clearPartAccessWire(part.visual);
        part.visual.traverse(obj => {
          if (obj.isMesh && obj.userData.origAccessMat) {
            obj.material = obj.userData.origAccessMat;
            delete obj.userData.origAccessMat;
          }
        });
      }
    }
    finishes.update(state.finishes);

    let optionChanged = false;
    if (!optionsCache) optionChanged = true;
    else {
      for (const k of Object.keys(state.options)) if (optionsCache[k] !== state.options[k]) { optionChanged = true; break; }
    }
    if (resized || optionChanged) {
      optionsCache = { ...state.options };
      kinematics.setDimensionsAndOptions(d, state.options);
      movieDoorPlan = null;
    }

    for (const p of parts) {
      if (resized) {
        const center = resolveVec(p.def.center, d);
        p.closedCenter = center;
        positionPart(p.anchor, center, p.joint ?? null);
        const s = resolveVec(p.def.size, d), prev = p.size;
        if (s[0] !== prev[0] || s[1] !== prev[1] || s[2] !== prev[2]) {
          p.size = s;
          if (p.def.shape === 'box') {
            const bevel = Math.min(1.8, Math.min(...s) * 0.1);
            p.visual.geometry.dispose();
            p.visual.geometry = new RoundedBoxGeometry(...s, 2, bevel);
            mapBoardUV(p.visual.geometry, s, p.grain);
          } else if (p.def.shape === 'cylinder') {
            p.visual.geometry.dispose();
            p.visual.geometry = new T.CylinderGeometry(0.5, 0.5, 1, 48);
            mapCylinderUV(p.visual.geometry, s, p.grain);
            p.visual.scale.fromArray(s);
          } else {
            p.visual.scale.fromArray(s);
          }
        }
      }
      const visible = p.def.when.every(rule => state.options[rule.option] === rule.choice);
      if (p.anchor.visible !== visible) { p.anchor.visible = visible; layout = true; }
    }
    if (xrayEnabled || accessibilityEnabled) applyXrayState(true);

    let jointImmediate = false;
    for (const j of joints.values()) {
      if (resized) j.pivot = resolveVec(j.def.pivot, d);
    }
    for (const p of parts) {
      if (resized && p.joint) positionPart(p.anchor, p.closedCenter, p.joint);
    }

    if (!restoreJoints && (resized || optionChanged) && ready) {
      const adjusted = kinematics.resolveAllOverlaps(liveJointPositions());
      const adjKeys = Object.keys(adjusted);
      if (adjKeys.length) {
        for (const id of adjKeys) {
          const j = joints.get(id);
          j.current = j.target = adjusted[id];
          j.velocity = 0;
          applyJointTransform(j, j.current);
          jointImmediate = true;
        }
        callbacks.onJointSync?.(adjusted);
      }
    }

    const posMap = liveJointPositions();
    if (restoreJoints) jointAutoCloseTimers.clear();
    const immediate = !animate || reducedMotion;
    const retractFirst = ready && immediate && !restoreJoints;
    // Immediate updates have no physics frames in which a door can wait.
    // Retract drawers before resolving the door sweeps against the live pose.
    for (let pass = retractFirst ? 0 : 1; pass < 2; pass++) {
      for (const j of joints.values()) {
        const requested = state.joints[j.id];
        const retracting = retractFirst && requested === 0 && (j.def.type === 'slide' || j.def.type === 'slide-x');
        if (retracting !== (pass === 0)) continue;
        if (!j.initialized || restoreJoints || immediate) {
          if (!j.initialized || restoreJoints) {
            j.current = j.target = requested;
            j.velocity = 0;
            j.initialized = true;
            applyJointTransform(j, j.current);
            posMap[j.id] = j.current;
            jointImmediate = true;
          } else if (resized || Math.abs(j.current - requested) > 1e-6) {
            const res = kinematics.resolveJointMotion(j.id, j.current, requested, posMap);
            j.current = j.target = res.progress;
            j.velocity = 0;
            posMap[j.id] = res.progress;
            applyJointTransform(j, j.current);
            jointImmediate = true;
            if (res.blocked) {
              const col = {
                id: j.id,
                label: j.label,
                blockerLabel: res.blocker.label,
                blockerJointId: res.blocker.jointId,
                blockerPartId: res.blocker.partId,
                progress: res.progress
              };
              triggerBlockerFlash(col);
              callbacks.onJointBlocked?.(col);
            }
          }
        } else {
          const actorDrivingJoint =
            personActor.phase === 'acting' &&
            personActor.currentAction?.kind === 'joint' &&
            personActor.currentAction.id === j.id &&
            Math.abs(requested - personActor.currentAction.goal) < 0.05;
          if (!actorDrivingJoint) {
            j.target = requested;
            if (requested > 0.45) armJointAutoClose(j.id);
            else clearJointAutoClose(j.id);
          }
        }
      }
    }

    for (const sw of switches.values()) {
      const target = state.switches?.[sw.def.id] ? 1 : 0;
      if (resized && sw.light) {
        positionPart(sw.light, resolveVec(sw.def.light.center, d), sw.joint);
      }
      if (!sw.initialized || !animate || reducedMotion) {
        sw.current = sw.target = sw.from = target;
        sw.initialized = true;
        applySwitchState(sw, sw.current);
      } else if (sw.target !== target) {
        sw.from = sw.current;
        sw.target = target;
        sw.startTime = now;
        sw.duration = 200;
      }
    }

    if (plate) {
      if (resized) positionPart(plate.mesh, resolveVec(inscription.center, d), plateJoint);
      const wasVisible = plate.mesh.visible; plate.setText(state.inscription);
      if (wasVisible !== plate.mesh.visible) layout = true;
    }

    const actorActive = personActor.running || personActor.directed;
    const personState = state.person, prior = personGeometry;
    if (prior && prior.side !== personState.side && !actorActive) {
      personActor.hasMoved = false;
    }
    if (!actorActive && (prior?.pose !== personState.pose || prior?.visible !== personState.visible || restoreJoints)) {
      const to = personState.pose === 'seated' ? 1 : 0;
      const canAnimate = prior?.visible && personState.visible && !reducedMotion && !restoreJoints;
      personActor.posture = canAnimate ? { from: personActor.sitBlend, to, time: 0 } : null;
      if (!personActor.posture) personActor.sitBlend = to;
      personActor.seatHeightNorm = 0;
      personActor.seatedSeat = null;
    }
    const poseOrYawChanged = !actorActive && (prior?.pose !== personState.pose || prior?.yaw !== personState.yaw);
    if (!prior || prior.visible !== personState.visible || (personState.visible &&
      (prior.height !== personState.height || prior.build !== personState.build || prior.character !== personState.character || prior.side !== personState.side || poseOrYawChanged))) {
      personGeometry = { ...personState };
      layout = true;
    } else if (actorActive) {
      personGeometry = { ...personState };
    }
    person.update(personState);
    applyAccessibilityState();
    // Frame the whole standing silhouette throughout a manual sit or rise.
    if (personActor.posture && layout) person.setMotion({ sitBlend: 0 });
    if (actorActive || personActor.hasMoved) {
      person.root.position.set(personActor.posX, 0, personActor.posZ);
      person.root.rotation.y = personActor.yaw;
      person.setMotion(personActor);
    }

    if (layout) updateLayout(personState);
    else if (jointImmediate) { updatePartLiveCorners(); projectionDirty = true; }
    updateKinematicsPersonObstacle();
    ready = true;
    schedule();
  }

  function transitionCamera(toTarget, toDir, toDist, toZoom, immediate = false) {
    zoomFactorPending = 1;
    if (immediate || reducedMotion || !ready) {
      camAnim = null;
      orbit.target.copy(toTarget);
      activeCam.position.copy(toTarget).addScaledVector(toDir, toDist);
      orthoCam.zoom = toZoom;
      orbit.update();
      cameraChanged();
    } else {
      const fromDir = vector().subVectors(activeCam.position, orbit.target);
      const fromDist = fromDir.length();
      camAnim = {
        fromTarget: orbit.target.clone(), toTarget: toTarget.clone(),
        fromDir: fromDir.normalize(), toDir, fromDist, toDist,
        fromZoom: orthoCam.zoom, toZoom,
        startTime: performance.now(), duration: 380
      };
      schedule();
    }
  }

  function focusCameraAt(point) {
    // A shallow ray near the horizon can meet the floor far outside the room.
    if (point.distanceToSquared(focus) > 4 * staticBounds.min.distanceToSquared(staticBounds.max)) return;
    const offset = vector().subVectors(activeCam.position, orbit.target);
    const distance = offset.length();
    transitionCamera(point, offset.normalize(), distance, orthoCam.zoom);
  }

  function view(name, { yaw = 0, immediate = false } = {}) {
    const toDir = vector();
    if (name === 'studio') toDir.copy(studioDirection);
    else if (name === 'front') toDir.set(0, 0, 1);
    else if (name === 'side') toDir.set(1, 0, 0);
    else if (name === 'top') toDir.set(0, 1, 0.0001).normalize();
    else if (name === 'back') toDir.set(0, 0, -1);
    else throw new Error(`Unknown camera view: ${name}`);
    if (yaw) toDir.applyAxisAngle(up.set(0, 1, 0), rad(yaw));

    const radius = Math.max(5, staticBounds.min.distanceTo(staticBounds.max) * 0.5);
    let toDist = radius * 2;
    if (projectionMode === 'perspective') {
      if (width && height) {
        const savedPos = activeCam.position.clone();
        activeCam.position.copy(focus).addScaledVector(toDir, Math.max(5, radius * 4));
        activeCam.lookAt(focus);
        baseDist = computeProjectionMetrics().distance;
        orbit.minDistance = baseDist / orbit.maxZoom;
        orbit.maxDistance = baseDist / orbit.minZoom;
        activeCam.position.copy(savedPos);
        activeCam.lookAt(orbit.target);
      }
      toDist = baseDist;
    }

    transitionCamera(focus, toDir, toDist, 1, immediate);
  }

  function zoom(factor) {
    if (!Number.isFinite(factor) || factor <= 0) throw new Error('Zoom factor must be positive.');
    queueZoom(factor);
  }

  function turn(yawDegrees, pitchDegrees) {
    camAnim = null;
    spherical.setFromVector3(delta.subVectors(activeCam.position, orbit.target));
    spherical.theta += rad(yawDegrees);
    spherical.phi = clamp(spherical.phi - rad(pitchDegrees), orbit.minPolarAngle, orbit.maxPolarAngle);
    activeCam.position.copy(orbit.target).add(delta.setFromSpherical(spherical));
    orbit.update();
    cameraChanged();
  }

  function setProjection(mode) {
    if (mode !== 'perspective' && mode !== 'orthographic') throw new Error(`Unknown projection: ${mode}`);
    if (projectionMode === mode) return;
    camAnim = null;
    zoomFactorPending = 1;
    const prevCam = activeCam;
    direction.subVectors(prevCam.position, orbit.target).normalize();
    const prevDist = prevCam.position.distanceTo(orbit.target);
    const radius = Math.max(5, staticBounds.min.distanceTo(staticBounds.max) * 0.5);

    projectionMode = mode;
    if (mode === 'orthographic') {
      const zoomEquiv = clamp(baseDist / prevDist, orbit.minZoom, orbit.maxZoom);
      orthoCam.position.copy(orbit.target).addScaledVector(direction, radius * 4);
      orthoCam.zoom = zoomEquiv;
      orthoCam.near = radius * 0.08;
      orthoCam.far = radius * 16;
      activeCam = orthoCam;
    } else {
      const dist = clamp(baseDist / clamp(orthoCam.zoom, orbit.minZoom, orbit.maxZoom), orbit.minDistance, orbit.maxDistance);
      perspCam.position.copy(orbit.target).addScaledVector(direction, dist);
      activeCam = perspCam;
    }
    orbit.object = activeCam;
    orbit.update();
    cameraChanged();
  }

  function setLighting(name) {
    lighting = STUDIO_PRESETS[name] ?? STUDIO_PRESETS.daylight;
    renderer.setLighting(lighting);
    refreshSwitches();
    schedule();
  }

  function setSunTime(minute) {
    renderer.setSunTime(minute);
    schedule();
  }

  function setBackdrop(mode) {
    backdropMode = mode === 'room' ? 'room' : 'studio';
    const isRoom = backdropMode === 'room';
    room.setVisible(isRoom);
    studioFloor.visible = !isRoom;
    renderer.setRoomEnvironment(isRoom);
    schedule();
  }

  function setRoomHdr(bytes) {
    renderer.setRoomHdr(bytes);
    schedule();
  }

  function setRoomStyle(style) {
    room.setStyle(style);
    schedule();
  }

  function setXray(enabled) {
    xrayEnabled = Boolean(enabled);
    applyXrayState(xrayEnabled || accessibilityEnabled);
    schedule();
  }

  function setAccessibility(enabled) {
    accessibilityEnabled = Boolean(enabled);
    applyXrayState(xrayEnabled || accessibilityEnabled);
    applyAccessibilityState();
    schedule();
  }

  function setLedTemp(tempId) {
    if (!LED_TEMPS[tempId]) return;
    ledTempId = tempId;
    refreshSwitches();
    schedule();
  }

  function setAO(enabled) {
    aoEnabled = Boolean(enabled);
    schedule();
  }

  function setHotspots(visible) {
    hotspotsEnabled = Boolean(visible);
    updateHotspots();
  }

  // Smooth cross-browser two-finger trackpad zoom (pinch + vertical two-finger scroll + Safari gestures).
  container.addEventListener('wheel', e => {
    if (!ready) return;
    e.preventDefault();
    e.stopPropagation();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= 100;
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(dy) * 2 && Math.abs(dy) < 0.5) return;
    if (Math.abs(dy) < 0.01) return;
    const factor = e.ctrlKey
      ? Math.exp(-clamp(dy, -120, 120) * 0.012)
      : Math.exp(-clamp(dy, -200, 200) * 0.0018);
    queueZoom(factor);
  }, { passive: false, capture: true });

  let gestureScale = 1;
  container.addEventListener('gesturestart', e => {
    e.preventDefault();
    gestureScale = e.scale || 1;
  }, { passive: false });
  container.addEventListener('gesturechange', e => {
    e.preventDefault();
    const next = e.scale || 1;
    if (gestureScale > 0 && next > 0) queueZoom(next / gestureScale);
    gestureScale = next;
  }, { passive: false });
  container.addEventListener('gestureend', e => {
    e.preventDefault();
    gestureScale = 1;
  }, { passive: false });

  // Pointer interaction: raycast click vs orbit drag + fine hover feedback + multi-touch safety.
  const raycaster = new T.Raycaster();
  const pointer = new T.Vector2();
  const floorPlane = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const floorHitPoint = new T.Vector3();
  const activePointers = new Set();
  const clickSlop = 6;
  const root = canvas.ownerDocument.documentElement;
  let pointerDown = null;
  let rightDown = null;

  function setPickRay(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, activeCam);
    return true;
  }

  function pickInteractive() {
    const hits = raycaster.intersectObjects(interactiveMeshes, false);
    if (person.root.visible) raycaster.intersectObject(person.root, true, hits);
    const preferInner = xrayEnabled || accessibilityEnabled;
    let front = null;
    for (const hit of hits) {
      let visible = true;
      for (let o = hit.object; o; o = o.parent) { if (!o.visible) { visible = false; break; } }
      if (!visible || !hit.object.userData.interactive) continue;
      if (!preferInner || !isXrayFront(hit.object.userData.part)) return hit;
      front ??= hit;
    }
    return front;
  }

  let activeHoverKey = null;

  function setHoverHit(hit, clientX = 0, clientY = 0) {
    const action = hit ? hit.userData.interactive : null;
    const partObj = hit?.userData.part ?? null;
    const slotId = partObj?.def.slot ?? null;
    const partId = partObj?.def.id ?? null;
    const key = action ? `${action.type}:${action.id ?? ''}:${partId ?? ''}` : null;

    if (key !== activeHoverKey) {
      activeHoverKey = key;
      for (const part of parts) {
        const match =
          (action?.type === 'switch' && partToSwitch.get(part.def.id)?.id === action.id) ||
          (action?.type === 'joint' && part.joint?.def.id === action.id) ||
          (action?.type === 'option' && part.def.when.length === 1 && part.def.when[0].option === action.id) ||
          (action?.type === 'slot' && part.def.slot === action.id);
        if (part.hovered !== Boolean(match)) {
          part.hovered = Boolean(match);
          syncPartEmissive(part);
        }
      }
      canvas.style.cursor = action ? 'pointer' : 'grab';
      schedule();
    }

    if (!action) {
      callbacks.onHover?.(null);
      return;
    }
    const rect = container.getBoundingClientRect();
    callbacks.onHover?.({
      action,
      slotId,
      partId,
      accessZone: accessibilityEnabled && partObj?.isShelf ? partObj.accessZone : null,
      accessHeightMm: accessibilityEnabled && partObj?.isShelf ? partObj.accessHeightMm : 0,
      x: clientX - rect.left,
      y: clientY - rect.top
    });
  }

  function finishPrimaryPointer() {
    const down = pointerDown;
    pointerDown = null;
    if (down?.navigate) {
      orbit.enablePan = false;
      orbit.enableDamping = !reducedMotion;
      root.classList.remove('camera-grip');
    }
    return down;
  }

  canvas.addEventListener('pointerdown', e => {
    activePointers.add(e.pointerId);
    if (activePointers.size > 1) {
      finishPrimaryPointer();
      rightDown = null;
      setHoverHit(null);
      return;
    }
    if (e.button === 0) {
      const navigate = e.shiftKey && e.pointerType !== 'touch';
      pointerDown = { x: e.clientX, y: e.clientY, id: e.pointerId, navigate, dragged: false };
      if (navigate) {
        // OrbitControls captures the pointer and maps Shift + primary to pan.
        // Enable that path before its listener sees the press.
        orbit.enablePan = true;
        root.classList.add('camera-grip');
        setHoverHit(null);
      }
      canvas.style.cursor = 'grabbing';
    } else if (e.button === 2) {
      rightDown = { x: e.clientX, y: e.clientY };
    }
  }, { capture: true });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    e.stopPropagation();
    const movedRight = rightDown ? Math.hypot(e.clientX - rightDown.x, e.clientY - rightDown.y) : 0;
    rightDown = null;
    if (movedRight > 8 || !ready) return;
    const stageRect = container.getBoundingClientRect();
    const x = e.clientX - stageRect.left;
    const y = e.clientY - stageRect.top;
    if (!setPickRay(e.clientX, e.clientY)) return;
    const hit = pickInteractive()?.object;
    if (hit) {
      const action = hit.userData.interactive;
      const partObj = hit.userData.part ?? null;
      const partId = partObj?.def.id ?? null;
      const slotId = partObj?.def.slot ?? null;
      const allBoxes = collectWorldPartBoxes();
      const staticBoxes = allBoxes.filter(b => !b.jointId);
      const seats = detectSeats(spec, staticBoxes);
      const seatHit = partId ? seats.find(s => s.id === partId) ?? null : null;
      callbacks.onContextMenu?.({
        kind: 'hit',
        action,
        partId,
        slotId,
        seat: seatHit ? { id: seatHit.id, label: seatHit.label, isSeated: personActor.seatedSeat?.id === seatHit.id } : null,
        isOpen: action?.type === 'joint' ? (joints.get(action.id)?.current ?? 0) > 0.45 : undefined,
        isOn: action?.type === 'switch' ? (switches.get(action.id)?.target ?? 0) >= 0.5 : undefined,
        x,
        y
      });
      return;
    }

    if (raycaster.ray.intersectPlane(floorPlane, floorHitPoint)) {
      callbacks.onContextMenu?.({
        kind: 'floor',
        floorPoint: [floorHitPoint.x, floorHitPoint.z],
        x,
        y
      });
    }
  }, { capture: true });
  canvas.addEventListener('pointermove', e => {
    if (activePointers.size > 1) return;
    if (pointerDown && e.pointerId === pointerDown.id) {
      if (!pointerDown.dragged && Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y) >= clickSlop) {
        pointerDown.dragged = true;
        if (pointerDown.navigate) orbit.enableDamping = false;
        setHoverHit(null);
      }
      // Do not pan on tiny movements during a Shift-click.
      if (pointerDown.navigate && !pointerDown.dragged) e.stopPropagation();
      return;
    }
    if (e.pointerType !== 'mouse') return;
    const hit = setPickRay(e.clientX, e.clientY) ? pickInteractive()?.object : null;
    setHoverHit(hit, e.clientX, e.clientY);
  });
  canvas.addEventListener('pointerleave', () => {
    setHoverHit(null);
  });
  canvas.addEventListener('pointerup', e => {
    activePointers.delete(e.pointerId);
    if (!pointerDown || e.pointerId !== pointerDown.id) {
      if (activePointers.size === 0) canvas.style.cursor = activeHoverKey ? 'pointer' : 'grab';
      return;
    }
    const { x, y, navigate, dragged } = finishPrimaryPointer();
    if (ready && !dragged && Math.hypot(e.clientX - x, e.clientY - y) < clickSlop && setPickRay(e.clientX, e.clientY)) {
      const hit = pickInteractive();
      if (navigate) {
        const point = hit?.point ?? raycaster.ray.intersectPlane(floorPlane, floorHitPoint);
        setHoverHit(null);
        if (point) focusCameraAt(point);
      } else if (hit) callbacks.onInteract?.(hit.object.userData.interactive);
    }
    canvas.style.cursor = activeHoverKey ? 'pointer' : 'grab';
  });
  function cancelPointer(e) {
    activePointers.delete(e.pointerId);
    if (e.pointerId === pointerDown?.id) finishPrimaryPointer();
    if (activePointers.size === 0) canvas.style.cursor = 'grab';
  }
  canvas.addEventListener('pointercancel', cancelPointer);
  canvas.addEventListener('lostpointercapture', cancelPointer);

  function loadDataImage(dataUri) {
    return new Promise(resolve => {
      if (typeof dataUri !== 'string' || !dataUri.startsWith('data:image/')) { resolve(null); return; }
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = dataUri;
    });
  }

  async function exportPng({ scale = 2, transparent = false, includeGuides = false, includeCaption = false, caption = null } = {}) {
    if (!ready || !width || !height) throw new Error('3D view is not ready yet.');
    const maxTex = Math.min(4096, renderer.maxTextureSize);
    const safeScale = Math.min(Math.max(1, scale), maxTex / Math.max(width, height));
    const exportW = Math.max(1, Math.round(width * safeScale));
    const exportH = Math.max(1, Math.round(height * safeScale));
    const footerH = includeCaption ? Math.round(74 * safeScale) : 0;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = exportW;
    outCanvas.height = exportH + footerH;
    const ctx = outCanvas.getContext('2d');

    try {
      renderer.resize(exportW, exportH);
      const aspect = exportW / exportH;
      if (projectionMode === 'orthographic') {
        const { reqHalfH } = computeProjectionMetrics();
        orthoCam.top = reqHalfH;
        orthoCam.bottom = -reqHalfH;
        orthoCam.right = reqHalfH * aspect;
        orthoCam.left = -orthoCam.right;
        orthoCam.updateProjectionMatrix();
      } else {
        perspCam.aspect = aspect;
        perspCam.updateProjectionMatrix();
      }

      drawScene(transparent);
      ctx.drawImage(canvas, 0, 0, exportW, exportH);

      if (includeGuides) {
        drawGuidesToCanvas(ctx, guides.endpoints, activeCam, exportW, exportH, dims, safeScale, locale);
      }

      if (includeCaption && caption) {
        ctx.fillStyle = transparent ? 'rgba(255, 254, 250, 0.96)' : '#fffefa';
        ctx.fillRect(0, exportH, exportW, footerH);
        ctx.fillStyle = '#d8dacf';
        ctx.fillRect(0, exportH, exportW, Math.max(1, safeScale));

        const padX = Math.round(22 * safeScale);
        const midY = exportH + footerH * 0.5;
        const rtl = Boolean(caption.rtl);
        let textOffset = 0;

        if (caption.brand?.logo) {
          const logoImg = await loadDataImage(caption.brand.logo);
          if (logoImg) {
            const natW = logoImg.naturalWidth || 120;
            const natH = logoImg.naturalHeight || 40;
            const maxH = 40 * safeScale;
            const maxW = 120 * safeScale;
            const ratio = Math.min(maxW / natW, maxH / natH);
            const drawW = Math.max(1, Math.round(natW * ratio));
            const drawH = Math.max(1, Math.round(natH * ratio));
            const logoX = rtl ? exportW - padX - drawW : padX;
            const logoY = Math.round(midY - drawH * 0.5);
            ctx.drawImage(logoImg, logoX, logoY, drawW, drawH);
            textOffset = drawW + Math.round(14 * safeScale);
          }
        }

        const titleX = rtl ? exportW - padX - textOffset : padX + textOffset;
        const metaX = rtl ? padX : exportW - padX;
        const titleMaxW = Math.max(80 * safeScale, exportW * 0.54 - textOffset);
        const finishesMaxW = Math.max(80 * safeScale, exportW * 0.58 - textOffset);

        ctx.fillStyle = '#222b26';
        ctx.font = `600 ${Math.round(17 * safeScale)}px Georgia, "Times New Roman", serif`;
        ctx.textAlign = rtl ? 'right' : 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(caption.name, titleX, midY - 2 * safeScale, titleMaxW);

        ctx.fillStyle = '#56635b';
        ctx.font = `500 ${Math.round(11 * safeScale)}px system-ui, -apple-system, sans-serif`;
        ctx.textBaseline = 'top';
        ctx.fillText(caption.finishes, titleX, midY + 4 * safeScale, finishesMaxW);

        ctx.textAlign = rtl ? 'left' : 'right';
        ctx.fillStyle = '#222b26';
        ctx.font = `600 ${Math.round(12.5 * safeScale)}px ui-monospace, SFMono-Regular, Consolas, monospace`;
        ctx.textBaseline = 'bottom';
        ctx.fillText(caption.dimensions, metaX, midY - 2 * safeScale);

        ctx.fillStyle = '#56635b';
        ctx.font = `500 ${Math.round(10 * safeScale)}px system-ui, -apple-system, sans-serif`;
        ctx.textBaseline = 'top';
        ctx.fillText(caption.disclaimer || 'Form Study · Visual reference only', metaX, midY + 4 * safeScale);
      }
    } finally {
      resizePreview();
      fitProjection();
      drawScene();
    }

    const blob = await new Promise((resolve, reject) => {
      outCanvas.toBlob(b => (b ? resolve(b) : reject(new Error('Failed to encode PNG image.'))), 'image/png');
    });
    return { blob, width: outCanvas.width, height: outCanvas.height };
  }

  async function captureSpecSheetViews() {
    if (!ready || !width || !height) throw new Error('3D view is not ready yet.');
    const snapW = 1200;
    const snapH = 820;
    const aspect = snapW / snapH;

    const savedMode = projectionMode;
    const savedCamPos = activeCam.position.clone();
    const savedTarget = orbit.target.clone();
    const savedZoom = orthoCam.zoom;
    const savedShowGuides = showGuides;
    const savedPersonVis = person.root.visible;
    const savedPersonPos = person.root.position.clone();
    const savedPersonRotY = person.root.rotation.y;
    const savedXray = xrayEnabled;
    const savedHotspots = hotspotsEnabled;

    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = snapW;
    snapCanvas.height = snapH;
    const ctx = snapCanvas.getContext('2d');

    const snapView = async (viewKey, projMode, guidesOn, xrayOn, personOn) => {
      const toDir = vector();
      if (viewKey === 'studio') toDir.copy(studioDirection);
      else if (viewKey === 'front') toDir.set(0, 0, 1);
      else if (viewKey === 'side') toDir.set(1, 0, 0);
      else toDir.set(0, 1, 0.0001).normalize();

      hotspotLayer.hidden = true;
      person.root.visible = Boolean(personOn && personGeometry?.visible);
      xrayEnabled = Boolean(xrayOn);
      applyXrayState(xrayEnabled);

      projectionMode = projMode;
      activeCam = projMode === 'orthographic' ? orthoCam : perspCam;

      const box = person.root.visible
        ? staticBounds
        : (staticFurnitureBounds.isEmpty() ? staticBounds : staticFurnitureBounds);
      const snapTarget = box.getCenter(vector());
      const radius = Math.max(50, box.min.distanceTo(box.max) * 0.5);

      activeCam.position.copy(snapTarget).addScaledVector(toDir, radius * 4);
      activeCam.lookAt(snapTarget);
      activeCam.updateMatrixWorld(true);

      right.setFromMatrixColumn(activeCam.matrixWorld, 0);
      up.setFromMatrixColumn(activeCam.matrixWorld, 1);
      forward.setFromMatrixColumn(activeCam.matrixWorld, 2);

      let hx = 1, hy = 1, hz = 1;
      const measureSnap = pt => {
        delta.subVectors(pt, snapTarget);
        hx = Math.max(hx, Math.abs(delta.dot(right)));
        hy = Math.max(hy, Math.abs(delta.dot(up)));
        hz = Math.max(hz, Math.abs(delta.dot(forward)));
      };
      for (const p of parts) if (p.anchor.visible) for (const v of p.points) measureSnap(v);
      if (person.root.visible) for (const v of personCorners) measureSnap(v);
      if (plate?.mesh.visible) for (const v of platePoints) measureSnap(v);
      if (guidesOn) for (const v of guides.endpoints) measureSnap(v);

      const reqHalfH = Math.max(hy, hx / aspect) * (guidesOn ? 1.24 : 1.15);
      if (projMode === 'orthographic') {
        orthoCam.zoom = 1;
        orthoCam.near = radius * 0.08;
        orthoCam.far = radius * 16;
        orthoCam.top = reqHalfH;
        orthoCam.bottom = -reqHalfH;
        orthoCam.right = reqHalfH * aspect;
        orthoCam.left = -orthoCam.right;
        orthoCam.updateProjectionMatrix();
        orthoCam.lookAt(snapTarget);
      } else {
        const dist = reqHalfH / Math.tan(rad(perspCam.fov * 0.5)) + hz * 0.55;
        perspCam.near = Math.max(10, radius * 0.08);
        perspCam.far = Math.max(10000, radius * 24);
        perspCam.position.copy(snapTarget).addScaledVector(toDir, dist);
        perspCam.aspect = aspect;
        perspCam.updateProjectionMatrix();
        perspCam.lookAt(snapTarget);
      }

      renderer.resize(snapW, snapH);
      drawScene();
      ctx.clearRect(0, 0, snapW, snapH);
      ctx.drawImage(canvas, 0, 0, snapW, snapH);
      if (guidesOn) {
        drawGuidesToCanvas(ctx, guides.endpoints, activeCam, snapW, snapH, dims, 1.35, locale);
      }
      return snapCanvas.toDataURL('image/png');
    };

    try {
      const studio = await snapView('studio', 'perspective', false, savedXray, true);
      const front = await snapView('front', 'orthographic', true, false, false);
      const side = await snapView('side', 'orthographic', true, false, false);
      const interior = await snapView(
        hasXrayTargets ? 'studio' : 'top',
        hasXrayTargets ? 'perspective' : 'orthographic',
        !hasXrayTargets,
        hasXrayTargets,
        false
      );
      return { studio, front, side, interior };
    } finally {
      xrayEnabled = savedXray;
      applyXrayState(xrayEnabled);
      person.root.visible = savedPersonVis;
      person.root.position.copy(savedPersonPos);
      person.root.rotation.y = savedPersonRotY;
      if (personActor.running || personActor.directed || personActor.hasMoved) person.setMotion(personActor);
      showGuides = savedShowGuides;
      guides.set(showGuides, dims);
      projectionMode = savedMode;
      activeCam = savedMode === 'orthographic' ? orthoCam : perspCam;
      orbit.object = activeCam;
      orbit.target.copy(savedTarget);
      activeCam.position.copy(savedCamPos);
      orthoCam.zoom = savedZoom;
      orthoCam.updateProjectionMatrix();
      orbit.update();
      hotspotsEnabled = savedHotspots;
      resizePreview();
      updatePartLiveCorners();
      fitProjection();
      drawScene();
    }
  }

  function setLocale(nextLocale) {
    locale = nextLocale || DEFAULT_LOCALE;
    canvas.setAttribute('aria-label', locale.formatCanvasLabel(locale.term(spec.name)));
    guides.setLocale(locale);
    for (const node of hotspotNodes) {
      node.btn.querySelector('.hotspot-tag').textContent = locale.term(node.entry.def.label);
    }
    fitProjection();
    schedule();
  }

  function getCameraPose() {
    delta.subVectors(activeCam.position, orbit.target);
    spherical.setFromVector3(delta);
    const yawDeg = Math.round(T.MathUtils.radToDeg(spherical.theta) * 10) / 10;
    const pitchDeg = Math.round(clamp(90 - T.MathUtils.radToDeg(spherical.phi), 2, 84) * 10) / 10;
    const safeBase = baseDist > 1 ? baseDist : Math.max(100, spherical.radius);
    const zoomVal = projectionMode === 'orthographic'
      ? orthoCam.zoom
      : safeBase / Math.max(1, spherical.radius);
    const zoom = Math.round(clamp(zoomVal, 0.45, 3.0) * 100) / 100;
    return { yawDeg, pitchDeg, zoom };
  }

  function setMovieMode(active) {
    if (movieModeActive === Boolean(active)) return;
    movieModeActive = Boolean(active);
    updateKinematicsPersonObstacle();
    if (!movieModeActive) {
      jointAutoCloseTimers.clear();
      if (povHiddenPerson) {
        person.root.visible = Boolean(personGeometry?.visible);
        povHiddenPerson = false;
      }
      if (savedPerspNear !== null) {
        perspCam.near = savedPerspNear;
        perspCam.updateProjectionMatrix();
        savedPerspNear = null;
      }
      orbit.target.copy(focus);
      orbit.update();
      projectionDirty = true;
      schedule();
    }
  }

  function planJointToggle(id, goal = 1) {
    return planJointClearance(kinematics, spec.joints, liveJointPositions(), id, goal).updates;
  }

  function planOpenAllJoints() {
    return planSafeOpenAll(kinematics, spec.joints, liveJointPositions());
  }

  function setMovieDoorProgress(orderedIds, progress) {
    if (!orderedIds.length) return;
    if (!movieModeActive && (personActor.running || personActor.directed)) setPersonAutoRun(false);
    movieDoorPlan ??= new Map(planSequentialOpening(kinematics, orderedIds)
      .map(({ id, limit }, i) => [id, { limit, i }]));
    if (jointAutoCloseTimers.size) jointAutoCloseTimers.clear();
    let synced;
    for (const j of joints.values()) {
      const step = movieDoorPlan.get(j.id);
      const value = step ? step.limit * movieJointOpening(progress, step.i, movieDoorPlan.size) : 0;
      if (j.current === value && j.target === value && j.velocity === 0) continue;
      j.current = j.target = value;
      j.velocity = 0;
      applyJointTransform(j, value);
      (synced ??= {})[j.id] = value;
    }
    if (synced) {
      updatePartLiveCorners();
      projectionDirty = true;
      callbacks.onJointSync?.(synced);
      schedule();
    }
  }

  function setCameraPose({ yawDeg = 28, pitchDeg = 18, zoom = 1, cameraMode = 'orbit', localProgress = 0 } = {}) {
    if (!ready) return;
    camAnim = null;
    zoomFactorPending = 1;
    if (projectionMode !== 'perspective') setProjection('perspective');
    if (!(baseDist > 1)) {
      const radius = Math.max(5, staticBounds.min.distanceTo(staticBounds.max) * 0.5);
      baseDist = radius * 4.2;
    }

    if (cameraMode === 'personPov') {
      if (savedPerspNear === null) savedPerspNear = perspCam.near;
      perspCam.near = Math.min(perspCam.near, 30);
      perspCam.updateProjectionMatrix();

      const pH = personGeometry?.height || 1700;
      const zones = computePersonReachZones(pH);
      const sitFactor = personActor.sitBlend > 0
        ? personActor.sitBlend
        : (personGeometry?.pose === 'seated' ? 1 : 0);
      const eyeY = zones.eyeHeight * (1 - 0.30 * sitFactor);

      const fBox = staticFurnitureBounds.isEmpty() ? staticBounds : staticFurnitureBounds;
      const fCenter = fBox.getCenter(vector());
      const fSize = fBox.getSize(vector());

      let camX = 0, camY = eyeY, camZ = fBox.max.z + 1200;
      let lookX = fCenter.x, lookY = eyeY, lookZ = fCenter.z;

      if (personActor.running || personActor.directed) {
        if (person.root.visible) {
          person.root.visible = false;
          povHiddenPerson = true;
        }
        const bobY = Math.sin((personActor.walkPhase || 0) * 2) * 14 * (personActor.walkBlend || 0);
        camX = personActor.posX + Math.sin(personActor.yaw) * 75;
        camY = clamp(eyeY + bobY, 350, 2400);
        camZ = personActor.posZ + Math.cos(personActor.yaw) * 75;

        const gazeYaw = personActor.yaw + rad(clamp(Number(yawDeg) || 0, -60, 60) * 0.45);
        const fwdX = camX + Math.sin(gazeYaw) * 1800;
        const fwdZ = camZ + Math.cos(gazeYaw) * 1800;
        lookX = fwdX * 0.6 + fCenter.x * 0.4;
        lookZ = fwdZ * 0.6 + fCenter.z * 0.4;
        lookY = clamp(eyeY + Math.tan(rad(clamp(Number(pitchDeg) || 0, -35, 45))) * 1100, 180, Math.max(eyeY + 550, fBox.max.y));
      } else {
        const safeZoom = clamp(Number(zoom) || 1, 0.7, 2.5);
        const povDist = clamp(Math.max(fSize.x * 0.52, fSize.z * 1.45, 1100) / safeZoom, 720, 3200);
        const ang = rad(clamp(Number(yawDeg) || 0, -75, 75));
        camX = fCenter.x + Math.sin(ang) * povDist;
        camZ = Math.max(fBox.max.z + 420, fCenter.z + Math.cos(ang) * povDist);
        const bobY = Math.sin((Number(localProgress) || 0) * Math.PI * 4) * 12;
        camY = clamp(eyeY + bobY, 350, 2400);

        const distToMannequin = Math.hypot(camX - person.root.position.x, camZ - person.root.position.z);
        if (distToMannequin < 420 && person.root.visible) {
          person.root.visible = false;
          povHiddenPerson = true;
        } else if (distToMannequin >= 420 && povHiddenPerson) {
          person.root.visible = Boolean(personGeometry?.visible);
          povHiddenPerson = false;
        }

        lookX = fCenter.x + Math.sin(ang * 0.35) * fSize.x * 0.12;
        lookY = clamp(eyeY + Math.tan(rad(clamp(Number(pitchDeg) || 0, -35, 45))) * povDist * 0.52, 180, Math.max(eyeY + 550, fBox.max.y));
        lookZ = fCenter.z;
      }

      perspCam.position.set(camX, camY, camZ);
      orbit.target.set(lookX, lookY, lookZ);
      perspCam.lookAt(orbit.target);
      const prevDamp = orbit.enableDamping;
      orbit.enableDamping = false;
      orbit.update();
      orbit.enableDamping = prevDamp;
      projectionDirty = true;
      schedule();
      return;
    }

    if (povHiddenPerson) {
      person.root.visible = Boolean(personGeometry?.visible);
      povHiddenPerson = false;
    }
    orbit.target.copy(focus);

    const safeZoom = clamp(Number(zoom) || 1, 0.45, 3.0);
    if (safeZoom > 1.4) {
      if (savedPerspNear === null) savedPerspNear = perspCam.near;
      perspCam.near = Math.min(perspCam.near, 28);
      perspCam.updateProjectionMatrix();
    } else if (savedPerspNear !== null) {
      perspCam.near = savedPerspNear;
      perspCam.updateProjectionMatrix();
      savedPerspNear = null;
    }

    const dist = clamp(
      baseDist / safeZoom,
      orbit.minDistance || 10,
      orbit.maxDistance || 100000
    );
    const clampedPitch = clamp(Number(pitchDeg) || 18, 2, 84);
    spherical.set(dist, clamp(rad(90 - clampedPitch), 0.04, Math.PI / 2 - 0.015), rad(Number(yawDeg) || 0));
    perspCam.position.copy(orbit.target).add(delta.setFromSpherical(spherical));
    perspCam.lookAt(orbit.target);
    const prevDamp = orbit.enableDamping;
    orbit.enableDamping = false;
    orbit.update();
    orbit.enableDamping = prevDamp;
    projectionDirty = true;
    schedule();
  }

  function beginMovieRecording(outW = 1280, outH = 720) {
    if (!ready || !width || !height) throw new Error('3D view is not ready yet.');
    if (movieRecState) endMovieRecording();
    const saved = {
      savedMode: projectionMode,
      savedHotspots: hotspotsEnabled,
      savedShowGuides: showGuides,
      lastNow: performance.now()
    };
    if (projectionMode !== 'perspective') setProjection('perspective');
    hotspotsEnabled = false;
    updateHotspots();
    if (dims) guides.set(false, dims);
    renderer.resize(outW, outH);
    perspCam.aspect = outW / outH;
    perspCam.updateProjectionMatrix();
    movieRecState = saved;
    return true;
  }

  function renderMovieFrame(ctx, outW, outH, now = performance.now(), fixedDt = null) {
    if (!movieRecState) return;
    const dt = Number.isFinite(fixedDt) && fixedDt > 0
      ? clamp(fixedDt, 0.001, 0.05)
      : clamp((now - movieRecState.lastNow) / 1000, 0.001, 0.05);
    movieRecState.lastNow = now;
    stepAnimations(now, dt);
    perspCam.aspect = outW / outH;
    perspCam.updateProjectionMatrix();
    drawScene();
    ctx.drawImage(canvas, 0, 0, outW, outH);
  }

  function endMovieRecording() {
    if (!movieRecState) return;
    const saved = movieRecState;
    movieRecState = null;
    resizePreview();
    hotspotsEnabled = saved.savedHotspots;
    showGuides = saved.savedShowGuides;
    if (dims) guides.set(showGuides, dims);
    if (saved.savedMode !== projectionMode) setProjection(saved.savedMode);
    fitProjection();
    drawScene();
    lastFrameTime = 0;
  }

  return {
    update,
    view,
    zoom,
    turn,
    setProjection,
    setLighting,
    setSunTime,
    setBackdrop,
    setRoomHdr,
    setRoomStyle,
    setXray,
    setAccessibility,
    isAccessibilityEnabled: () => accessibilityEnabled,
    setLedTemp,
    setAO,
    setPersonAutoRun,
    isPersonAutoRunning: () => personActor.running,
    resetPersonPosition,
    commandPerson,
    hasXrayTargets,
    setHotspots,
    setLocale,
    exportPng,
    captureSpecSheetViews,
    getCameraPose,
    setCameraPose,
    setMovieMode,
    planJointToggle,
    planOpenAllJoints,
    setMovieDoorProgress,
    beginMovieRecording,
    renderMovieFrame,
    endMovieRecording
  };
}
