import * as T from 'three';
import { makePortrait } from './portrait.mjs';
import { dressFigure } from './wardrobe.mjs';
import { makeMotion } from './figure-motion.mjs';

const WHITE = new T.Color(0xffffff);
const ROSE = new T.Color(0x793534);
const DARK_SKIN_MIX = new T.Color(0x2a1812);
const DARK_HAIR_MIX = new T.Color(0x161210);

export const CHARACTER_TYPES = ['male', 'female', 'child'];
export const CHARACTER_PRESETS = {
  male: { defaultHeight: 1760, defaultHair: '#3a2b20', defaultTop: '#477065', defaultBottom: '#39454c' },
  female: { defaultHeight: 1640, defaultHair: '#4a3122', defaultTop: '#6e5a63', defaultBottom: '#383d46' },
  child: { defaultHeight: 1200, defaultHair: '#5a4028', defaultTop: '#4c7696', defaultBottom: '#44505c' }
};

// Joint lengths are fractions of the requested height. Build changes the
// horizontal axes only; scaling a sleeve must never shorten its forearm.
const profiles = {
  male: {
    thighX: .048, thighLen: .242, calfLen: .230, headY: .328, armX: .108, armY: .260, upperArmLen: .148,
    headScale: [1, 1, 1], legWidth: 1.02, legDepth: 1.02, armWidth: 1.02, armDepth: 1.02,
    footScale: [1, 1, 1.04], lipTint: .49
  },
  female: {
    thighX: .047, thighLen: .242, calfLen: .228, headY: .334, armX: .093, armY: .257, upperArmLen: .146,
    headScale: [.95, .98, .96], legWidth: .92, legDepth: .94, armWidth: .84, armDepth: .85,
    footScale: [.88, .92, .93], lipTint: .62
  },
  child: {
    thighX: .049, thighLen: .224, calfLen: .214, headY: .328, armX: .098, armY: .256, upperArmLen: .136,
    headScale: [1.22, 1.24, 1.22], legWidth: 1.04, legDepth: 1.04, armWidth: .96, armDepth: .96,
    footScale: [1.02, .94, 1], lipTint: .52
  }
};

// Dressmaker's sections, bottom to top: [y, radiusX, front, back?, offsetZ].
// The UV seam is at the back; keep the weave continuous around the front.
function profile(rings, n = 32) {
  const stride = n + 1, count = stride * rings.length;
  const positions = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  const indices = [];
  const circumference = 2 * Math.PI * Math.max(...rings.map(r => r[1]));
  for (let j = 0; j < rings.length; j++) {
    const ring = rings[j];
    const [y, rx, front] = ring, back = ring.length > 4 ? ring[3] : front;
    const offset = ring.length > 3 ? ring.at(-1) : 0;
    for (let i = 0; i <= n; i++) {
      const angle = (2 * i / n - 1) * Math.PI, c = Math.cos(angle);
      const k = j * stride + i;
      positions[3*k] = Math.sin(angle) * rx;
      positions[3*k + 1] = y;
      positions[3*k + 2] = c * (c >= 0 ? front : back) + offset;
      uv[2*k] = i / n * circumference / .3;
      uv[2*k + 1] = y / .3;
      if (j && i) indices.push(k-stride-1, k-stride, k, k-stride-1, k, k-1);
    }
  }
  const end = count - stride;
  for (let i = 1; i < n-1; i++) indices.push(0, i+1, i, end, end+i, end+i+1);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(positions, 3));
  g.setAttribute('uv', new T.BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  const normal = g.attributes.normal;
  for (let i = 0; i < count; i += stride) {
    const x = normal.getX(i) + normal.getX(i+n), y = normal.getY(i) + normal.getY(i+n);
    const z = normal.getZ(i) + normal.getZ(i+n);
    normal.setXYZ(i, x, y, z);
    normal.setXYZ(i+n, x, y, z);
  }
  g.normalizeNormals();
  return g;
}

function joint(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

function mesh(parent, geometry, mat, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geometry, mat);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  m.userData.interactive = { type: 'person', label: 'Reference person' };
  parent.add(m);
  return m;
}

function variant(parent) {
  return { male: joint(parent), female: joint(parent), child: joint(parent) };
}

function material(color, roughness, extra) {
  return new T.MeshPhysicalMaterial({ color, roughness, envMapIntensity: .85, ...extra });
}

export function makeMannequin(finishes) {
  const root = new T.Group();
  const hip = joint(root), spine = joint(hip), head = joint(spine), headVisual = joint(head);
  const limbs = [-1, 1].map(s => {
    const thigh = joint(hip), calf = joint(thigh), foot = joint(calf);
    const arm = joint(spine), elbow = joint(arm);
    return { s, thigh, calf, foot, arm, elbow, thighVis: joint(thigh), calfVis: joint(calf),
      footVis: joint(foot), armVis: joint(arm), elbowVis: joint(elbow) };
  });
  const ball = new T.SphereGeometry(1, 20, 14);
  const ellipsoid = (parent, mat, x, y, z, w, h, d) => {
    const m = mesh(parent, ball, mat, x, y, z);
    m.scale.set(w, h, d);
    return m;
  };
  const skin = material('#ad8265', .66, { sheen: .14, sheenRoughness: .72 });
  const skinShadow = material('#936a50', .74), lip = material('#9c665a', .54);
  const hair = material('#3a2b20', .68, { sheen: .27, sheenRoughness: .6 });
  const brow = material('#2f2219', .78);
  const cloth = () => {
    const m = material('#ffffff', .94, { sheen: .38, sheenRoughness: .78 });
    finishes?.applySurface(m, 'fabric');
    return m;
  };
  const top = cloth(), bottom = cloth(), rib = cloth();
  const kit = { profile, mesh, joint, ellipsoid, variant, material, skin, skinShadow, lip, hair, brow, top, bottom, rib };
  const portrait = makePortrait(headVisual, kit);
  const clothes = dressFigure(hip, spine, limbs, kit);
  const styles = [portrait.groups, ...clothes.groups];
  const pose = makeMotion(root, hip, spine, head, limbs, clothes, portrait.express);
  let character, prof, seated;

  function fit(key) {
    // Invisible meshes still affect Box3 and camera framing. Only mount the
    // active silhouette, preserving each sculpt's native coordinate scale.
    for (const group of styles) {
      const parent = group[character ?? 'male'].parent;
      for (const type of CHARACTER_TYPES) if (type !== key) group[type].removeFromParent();
      if (!group[key].parent) parent.add(group[key]);
    }
    character = key;
    prof = profiles[key];
    head.position.y = prof.headY;
    headVisual.scale.set(...prof.headScale);
    for (let i = 0; i < limbs.length; i++) {
      const l = limbs[i];
      l.thigh.position.x = l.s * prof.thighX;
      l.calf.position.y = -prof.thighLen;
      l.foot.position.y = -prof.calfLen;
      l.arm.position.set(l.s * prof.armX, prof.armY, 0);
      l.elbow.position.y = -prof.upperArmLen;
      l.thighVis.scale.set(prof.legWidth, prof.thighLen / profiles.male.thighLen, prof.legDepth);
      l.calfVis.scale.set(prof.legWidth, prof.calfLen / profiles.male.calfLen, prof.legDepth);
      l.footVis.scale.set(...prof.footScale);
      clothes.soles[i].scale.set(...prof.footScale);
      l.armVis.scale.set(prof.armWidth, prof.upperArmLen / profiles.male.upperArmLen, prof.armDepth);
      l.elbowVis.scale.copy(l.armVis.scale);
    }
  }

  function update(p) {
    root.visible = p.visible;
    if (!p.visible) return;
    const key = Object.hasOwn(profiles, p.character) ? p.character : 'male';
    if (key !== character) fit(key);
    const build = p.build === 'slim' ? .84 : p.build === 'broad' ? 1.19 : 1;
    root.scale.set(p.height * build, p.height, p.height * (.45 + .55 * build));
    root.rotation.y = T.MathUtils.degToRad(p.yaw);
    skin.color.set(p.skin);
    skinShadow.color.copy(skin.color).lerp(DARK_SKIN_MIX, .42);
    lip.color.copy(skin.color).lerp(ROSE, prof.lipTint);
    hair.color.set(p.hair || CHARACTER_PRESETS[key].defaultHair);
    brow.color.copy(hair.color).lerp(DARK_HAIR_MIX, .45);
    top.color.set(p.top);
    bottom.color.set(p.bottom);
    rib.color.copy(top.color).multiplyScalar(.66);
    for (const m of [skin, hair, top, bottom, rib]) m.sheenColor.copy(m.color).lerp(WHITE, .28);
    seated = p.pose === 'seated';
    setMotion(null);
  }

  function setMotion(motion) {
    if (root.visible && prof) pose(prof, motion, seated);
  }

  return { root, update, setMotion };
}
