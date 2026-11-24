export const MIN_TEASER_SECONDS = 3;
export const MAX_TEASER_SECONDS = 60;
export const MIN_SHOT_SECONDS = 0.5;
export const MAX_SHOT_SECONDS = 30;

const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
const round1 = val => Math.round(val * 10) / 10;
const round2 = val => Math.round(val * 100) / 100;
const round3 = val => Math.round(val * 1000) / 1000;

export const EASINGS = {
  easeInOutCubic(u) {
    const t = clamp(u, 0, 1);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  },
  easeOutCubic(u) {
    const t = clamp(u, 0, 1);
    return 1 - Math.pow(1 - t, 3);
  },
  linear(u) {
    return clamp(u, 0, 1);
  }
};

export const CAMERA_ANIMATIONS = [
  {
    id: 'heroOrbit',
    labelKey: 'movieAnimHeroOrbit',
    startYaw: -32,
    endYaw: 28,
    startPitch: 16,
    endPitch: 14,
    startZoom: 0.95,
    endZoom: 1.08,
    easing: 'easeInOutCubic'
  },
  {
    id: 'dollyIn',
    labelKey: 'movieAnimDollyIn',
    startYaw: 14,
    endYaw: -4,
    startPitch: 14,
    endPitch: 11,
    startZoom: 0.92,
    endZoom: 1.38,
    easing: 'easeInOutCubic'
  },
  {
    id: 'dollyOut',
    labelKey: 'movieAnimDollyOut',
    startYaw: -12,
    endYaw: 26,
    startPitch: 11,
    endPitch: 18,
    startZoom: 1.36,
    endZoom: 0.94,
    easing: 'easeInOutCubic'
  },
  {
    id: 'sideSweep',
    labelKey: 'movieAnimSideSweep',
    startYaw: -64,
    endYaw: 58,
    startPitch: 15,
    endPitch: 15,
    startZoom: 1.0,
    endZoom: 1.05,
    easing: 'easeInOutCubic'
  },
  {
    id: 'craneReveal',
    labelKey: 'movieAnimCraneReveal',
    startYaw: -24,
    endYaw: 18,
    startPitch: 6,
    endPitch: 38,
    startZoom: 1.12,
    endZoom: 0.98,
    easing: 'easeInOutCubic'
  },
  {
    id: 'topDown',
    labelKey: 'movieAnimTopDown',
    startYaw: 0,
    endYaw: 26,
    startPitch: 68,
    endPitch: 24,
    startZoom: 0.98,
    endZoom: 1.08,
    easing: 'easeOutCubic'
  },
  {
    id: 'turntable360',
    labelKey: 'movieAnimTurntable360',
    startYaw: 24,
    endYaw: 384,
    startPitch: 17,
    endPitch: 17,
    startZoom: 1.0,
    endZoom: 1.0,
    easing: 'linear',
    cameraMode: 'orbit'
  },
  {
    id: 'nearGlide',
    labelKey: 'movieAnimNearGlide',
    startYaw: -34,
    endYaw: 34,
    startPitch: 11,
    endPitch: 13,
    startZoom: 1.58,
    endZoom: 1.82,
    easing: 'easeInOutCubic',
    cameraMode: 'orbit'
  },
  {
    id: 'nearInspect',
    labelKey: 'movieAnimNearInspect',
    startYaw: -18,
    endYaw: 16,
    startPitch: 9,
    endPitch: 16,
    startZoom: 1.75,
    endZoom: 2.15,
    easing: 'easeInOutCubic',
    cameraMode: 'orbit'
  },
  {
    id: 'lowHeroRise',
    labelKey: 'movieAnimLowHeroRise',
    startYaw: -42,
    endYaw: 18,
    startPitch: 4,
    endPitch: 22,
    startZoom: 1.24,
    endZoom: 0.98,
    easing: 'easeOutCubic',
    cameraMode: 'orbit'
  },
  {
    id: 'personPov',
    labelKey: 'movieAnimPersonPov',
    startYaw: -24,
    endYaw: 24,
    startPitch: -4,
    endPitch: 6,
    startZoom: 1.0,
    endZoom: 1.16,
    easing: 'easeInOutCubic',
    cameraMode: 'personPov'
  },
  {
    id: 'custom',
    labelKey: 'movieAnimCustom',
    startYaw: 28,
    endYaw: -28,
    startPitch: 18,
    endPitch: 18,
    startZoom: 1.0,
    endZoom: 1.0,
    easing: 'easeInOutCubic',
    cameraMode: 'orbit'
  }
];

export const TEASER_STYLES = [
  { id: 'showcase', labelKey: 'movieStyleShowcase' },
  { id: 'interior', labelKey: 'movieStyleInterior' },
  { id: 'dayToEvening', labelKey: 'movieStyleDayToEvening' },
  { id: 'turntable', labelKey: 'movieStyleTurntable' },
  { id: 'doorCascade', labelKey: 'movieStyleDoorCascade' },
  { id: 'nearMacro', labelKey: 'movieStyleNearMacro' },
  { id: 'personTour', labelKey: 'movieStylePersonTour' }
];

export const SCENE_ACTIONS = [
  { id: 'keep', labelKey: 'movieActKeep' },
  { id: 'openDoorsWave', labelKey: 'movieActOpenDoorsWave' },
  { id: 'closeDoorsWave', labelKey: 'movieActCloseDoorsWave' },
  { id: 'openDoors', labelKey: 'movieActOpenDoors' },
  { id: 'closeDoors', labelKey: 'movieActCloseDoors' },
  { id: 'xrayOn', labelKey: 'movieActXrayOn' },
  { id: 'eveningLights', labelKey: 'movieActEveningLights' },
  { id: 'daylightClean', labelKey: 'movieActDaylightClean' },
  { id: 'personWalk', labelKey: 'movieActPersonWalk' },
  { id: 'hidePerson', labelKey: 'movieActHidePerson' }
];

const ANIMATION_MAP = new Map(CAMERA_ANIMATIONS.map(p => [p.id, p]));
const ACTION_SET = new Set(SCENE_ACTIONS.map(a => a.id));

let shotSeqCounter = 0;

export function getCameraPreset(animationId) {
  return ANIMATION_MAP.get(animationId) || ANIMATION_MAP.get('heroOrbit');
}

export function createShotFromPreset(animationId = 'heroOrbit', overrides = {}) {
  const preset = getCameraPreset(animationId);
  const resolvedAnim = ANIMATION_MAP.has(animationId) ? animationId : 'heroOrbit';
  const cameraMode = overrides.cameraMode || preset.cameraMode || (resolvedAnim === 'personPov' ? 'personPov' : 'orbit');
  const pitchMin = cameraMode === 'personPov' ? -35 : 2;
  const pitchMax = cameraMode === 'personPov' ? 45 : 84;

  const rawDuration = Number.isFinite(Number(overrides.durationSec))
    ? Number(overrides.durationSec)
    : 3.5;
  const durationSec = round1(clamp(rawDuration, MIN_SHOT_SECONDS, MAX_SHOT_SECONDS));
  const easing = EASINGS[overrides.easing] ? overrides.easing : preset.easing;
  const sceneAction = ACTION_SET.has(overrides.sceneAction) ? overrides.sceneAction : 'keep';

  const startYaw = Number.isFinite(Number(overrides.startYaw)) ? round1(Number(overrides.startYaw)) : preset.startYaw;
  const endYaw = Number.isFinite(Number(overrides.endYaw)) ? round1(Number(overrides.endYaw)) : preset.endYaw;
  const startPitch = round1(clamp(Number.isFinite(Number(overrides.startPitch)) ? Number(overrides.startPitch) : preset.startPitch, pitchMin, pitchMax));
  const endPitch = round1(clamp(Number.isFinite(Number(overrides.endPitch)) ? Number(overrides.endPitch) : preset.endPitch, pitchMin, pitchMax));
  const startZoom = round2(clamp(Number.isFinite(Number(overrides.startZoom)) ? Number(overrides.startZoom) : preset.startZoom, 0.45, 3.0));
  const endZoom = round2(clamp(Number.isFinite(Number(overrides.endZoom)) ? Number(overrides.endZoom) : preset.endZoom, 0.45, 3.0));

  return {
    id: typeof overrides.id === 'string' && overrides.id ? overrides.id : `shot-${++shotSeqCounter}`,
    animation: resolvedAnim,
    cameraMode,
    durationSec,
    startYaw,
    endYaw,
    startPitch,
    endPitch,
    startZoom,
    endZoom,
    easing,
    sceneAction
  };
}

export function createShotFromCameraPose(pose = {}, overrides = {}) {
  const yawDeg = Number.isFinite(Number(pose.yawDeg)) ? Number(pose.yawDeg) : 28;
  const pitchDeg = clamp(Number.isFinite(Number(pose.pitchDeg)) ? Number(pose.pitchDeg) : 18, 2, 84);
  const zoom = clamp(Number.isFinite(Number(pose.zoom)) ? Number(pose.zoom) : 1, 0.45, 3.0);
  return createShotFromPreset('custom', {
    startYaw: round1(yawDeg - 12),
    endYaw: round1(yawDeg + 12),
    startPitch: round1(pitchDeg),
    endPitch: round1(pitchDeg),
    startZoom: round2(clamp(zoom * 0.96, 0.45, 3.0)),
    endZoom: round2(clamp(zoom * 1.04, 0.45, 3.0)),
    durationSec: 3.5,
    ...overrides
  });
}

export function getSequenceDuration(shots = []) {
  if (!Array.isArray(shots) || shots.length === 0) return 0;
  let sum = 0;
  for (const s of shots) {
    const d = Number(s?.durationSec);
    if (Number.isFinite(d) && d > 0) sum += d;
  }
  return round3(sum);
}

/**
 * Splits `totalSeconds` (clamped to 3..60s) across `weights.length` shots in 0.1s tenths
 * so that every shot is at least 0.5s and Σ durations === totalSeconds cleanly.
 */
export function distributeDurations(weights, totalSeconds) {
  if (!Array.isArray(weights) || weights.length === 0) return [];
  const count = weights.length;
  const clampedTotal = round1(clamp(Number(totalSeconds) || 12, Math.max(MIN_TEASER_SECONDS, count * MIN_SHOT_SECONDS), MAX_TEASER_SECONDS));
  const totalTenths = Math.round(clampedTotal * 10);
  const minTenths = Math.round(MIN_SHOT_SECONDS * 10);

  const safeWeights = weights.map(w => (Number.isFinite(Number(w)) && Number(w) > 0 ? Number(w) : 1));
  const weightSum = safeWeights.reduce((a, b) => a + b, 0);

  const tenths = safeWeights.map(w => Math.max(minTenths, Math.round((w / weightSum) * totalTenths)));
  let diff = totalTenths - tenths.reduce((a, b) => a + b, 0);

  // Adjust last shot first when possible; spread remainder across largest shots if needed.
  if (diff !== 0) {
    const lastIdx = count - 1;
    if (tenths[lastIdx] + diff >= minTenths && tenths[lastIdx] + diff <= MAX_SHOT_SECONDS * 10) {
      tenths[lastIdx] += diff;
      diff = 0;
    }
    const maxTenths = Math.round(MAX_SHOT_SECONDS * 10);
    while (diff !== 0) {
      const step = diff > 0 ? 1 : -1;
      let moved = false;
      for (let i = count - 1; i >= 0 && diff !== 0; i--) {
        const nextVal = tenths[i] + step;
        if (nextVal >= minTenths && nextVal <= maxTenths) {
          tenths[i] = nextVal;
          diff -= step;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  return tenths.map(t => round1(t / 10));
}

function selectTemplates(pool, shotCount) {
  if (shotCount >= pool.length) return pool.slice(0, pool.length);
  if (shotCount === 2) return [pool[0], pool[pool.length - 1]];
  // Keep establishing first, key middle beats, and closing hero last.
  const picked = [pool[0]];
  const middleNeed = shotCount - 2;
  for (let i = 1; i <= middleNeed; i++) {
    const idx = Math.min(pool.length - 2, i);
    picked.push(pool[idx]);
  }
  picked.push(pool[pool.length - 1]);
  return picked;
}

function parsePivotCoord(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const n = parseFloat(val);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export function getOrderedWaveJoints(spec) {
  const joints = Array.isArray(spec?.joints) ? spec.joints : [];
  if (joints.length === 0) return [];
  const primary = joints.filter(j => j.type === 'hinge' || j.type === 'flap');
  // On multi-door cabinets with internal drawers, sweep exterior doors only so internal drawers don't collide.
  const pool = primary.length >= 3 ? primary : [...primary, ...joints.filter(j => j.type !== 'hinge' && j.type !== 'flap')];
  const isNestedFridge = j => /fridge/i.test(j.id);
  const exterior = pool.filter(j => !isNestedFridge(j));
  const fridgeDoors = pool.filter(isNestedFridge);
  const scored = exterior.map((j, idx) => {
    const px = parsePivotCoord(j.pivot?.[0]);
    const pz = parsePivotCoord(j.pivot?.[2]);
    return { id: j.id, px, pz, idx };
  });
  scored.sort((a, b) => (a.px - b.px) || (b.pz - a.pz) || (a.idx - b.idx));
  const ids = scored.map(item => item.id);
  for (const fd of fridgeDoors) {
    const anchorIdx = ids.indexOf('b-door-3');
    if (anchorIdx >= 0) ids.splice(anchorIdx + 1, 0, fd.id);
    else ids.push(fd.id);
  }
  return ids;
}

export function computeJointWaveTargets(jointIds = [], localProgress = 0, mode = 'openDoorsWave') {
  if (!Array.isArray(jointIds) || jointIds.length === 0) return {};
  const u = clamp(Number(localProgress) || 0, 0, 1);
  const n = jointIds.length;
  const out = {};
  if (mode === 'closeDoorsWave') {
    for (let i = 0; i < n; i++) {
      const id = jointIds[n - 1 - i];
      const threshold = n === 1 ? 0 : (i / n) * 0.82;
      out[id] = u >= threshold ? 0 : 1;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const id = jointIds[i];
      const threshold = n === 1 ? 0 : (i / n) * 0.82;
      out[id] = u >= threshold ? 1 : 0;
    }
  }
  return out;
}

export function generateAutoTeaser({ totalSeconds = 12, style = 'showcase', spec = null } = {}) {
  const safeStyle = TEASER_STYLES.some(s => s.id === style) ? style : 'showcase';
  const total = round1(clamp(Number(totalSeconds) || 12, MIN_TEASER_SECONDS, MAX_TEASER_SECONDS));

  const joints = Array.isArray(spec?.joints) ? spec.joints : [];
  const hasJoints = joints.length > 0;
  const hasXray = joints.some(j => j.type === 'hinge' || j.type === 'flap');
  const hasLights = Array.isArray(spec?.switches) && spec.switches.some(sw => Boolean(sw.light));

  let shotCount = 4;
  if (total <= 5) shotCount = 2;
  else if (total <= 9) shotCount = 3;
  else if (total <= 18) shotCount = 4;
  else if (total <= 35) shotCount = 5;
  else shotCount = 6;

  let templates;
  if (safeStyle === 'turntable') {
    const stepDeg = 360 / shotCount;
    const baseYaw = 24;
    templates = [];
    for (let i = 0; i < shotCount; i++) {
      const startYaw = round1(baseYaw + stepDeg * i);
      const endYaw = round1(baseYaw + stepDeg * (i + 1));
      let sceneAction = 'keep';
      if (i === 0) sceneAction = 'daylightClean';
      else if (i === 1 && hasJoints) sceneAction = joints.length >= 2 ? 'openDoorsWave' : 'openDoors';
      else if (i === shotCount - 1 && hasJoints) sceneAction = joints.length >= 2 ? 'closeDoorsWave' : 'closeDoors';
      templates.push({
        animation: 'turntable360',
        startYaw,
        endYaw,
        startPitch: 17,
        endPitch: 17,
        startZoom: 1.0,
        endZoom: 1.0,
        easing: 'linear',
        sceneAction,
        weight: 1
      });
    }
  } else {
    let pool;
    if (safeStyle === 'interior') {
      pool = [
        { animation: 'dollyIn', sceneAction: hasJoints ? 'openDoorsWave' : 'daylightClean', weight: 1.15 },
        { animation: 'sideSweep', sceneAction: hasXray ? 'xrayOn' : hasJoints ? 'openDoors' : 'keep', weight: 1.2 },
        { animation: 'nearInspect', sceneAction: hasXray ? 'xrayOn' : 'keep', weight: 1.05 },
        { animation: 'topDown', sceneAction: hasJoints ? 'openDoors' : 'keep', weight: 0.9 },
        { animation: 'heroOrbit', sceneAction: hasLights ? 'eveningLights' : 'daylightClean', weight: 1.0 },
        { animation: 'dollyOut', sceneAction: hasJoints ? 'closeDoorsWave' : 'daylightClean', weight: 1.1 }
      ];
    } else if (safeStyle === 'dayToEvening') {
      pool = [
        { animation: 'heroOrbit', sceneAction: 'daylightClean', weight: 1.1 },
        { animation: 'nearGlide', sceneAction: hasJoints ? 'openDoorsWave' : 'keep', weight: 1.05 },
        { animation: 'dollyIn', sceneAction: 'eveningLights', weight: 1.25 },
        { animation: 'craneReveal', sceneAction: 'eveningLights', weight: 1.05 },
        { animation: 'lowHeroRise', sceneAction: hasJoints ? 'closeDoorsWave' : 'eveningLights', weight: 0.95 },
        { animation: 'dollyOut', sceneAction: 'eveningLights', weight: 1.1 }
      ];
    } else if (safeStyle === 'doorCascade') {
      pool = [
        { animation: 'heroOrbit', sceneAction: 'daylightClean', weight: 1.0 },
        { animation: 'nearGlide', sceneAction: hasJoints ? 'openDoorsWave' : 'keep', weight: 1.4 },
        { animation: 'sideSweep', sceneAction: 'keep', weight: 1.0 },
        { animation: 'nearInspect', sceneAction: hasJoints ? 'closeDoorsWave' : 'keep', weight: 1.35 },
        { animation: 'craneReveal', sceneAction: hasLights ? 'eveningLights' : 'keep', weight: 0.95 },
        { animation: 'dollyOut', sceneAction: 'daylightClean', weight: 1.0 }
      ];
    } else if (safeStyle === 'nearMacro') {
      pool = [
        { animation: 'nearGlide', sceneAction: 'daylightClean', weight: 1.15 },
        { animation: 'nearInspect', sceneAction: hasJoints ? 'openDoorsWave' : 'keep', weight: 1.3 },
        { animation: 'lowHeroRise', sceneAction: 'keep', weight: 1.05 },
        { animation: 'nearGlide', sceneAction: hasJoints ? 'closeDoorsWave' : 'keep', weight: 1.2 },
        { animation: 'sideSweep', sceneAction: hasLights ? 'eveningLights' : 'keep', weight: 1.0 },
        { animation: 'dollyOut', sceneAction: 'daylightClean', weight: 1.0 }
      ];
    } else if (safeStyle === 'personTour') {
      pool = [
        { animation: 'heroOrbit', sceneAction: 'daylightClean', weight: 1.0 },
        { animation: 'personPov', sceneAction: hasJoints ? 'openDoorsWave' : 'keep', weight: 1.35 },
        { animation: 'nearGlide', sceneAction: 'keep', weight: 1.05 },
        { animation: 'personPov', sceneAction: hasJoints ? 'closeDoorsWave' : 'keep', weight: 1.25 },
        { animation: 'craneReveal', sceneAction: hasLights ? 'eveningLights' : 'keep', weight: 0.95 },
        { animation: 'dollyOut', sceneAction: 'daylightClean', weight: 1.0 }
      ];
    } else {
      // Balanced showcase
      pool = [
        { animation: 'heroOrbit', sceneAction: 'daylightClean', weight: 1.15 },
        { animation: 'nearGlide', sceneAction: hasJoints ? 'openDoorsWave' : 'keep', weight: 1.2 },
        { animation: 'sideSweep', sceneAction: hasLights ? 'eveningLights' : 'keep', weight: 1.1 },
        { animation: 'craneReveal', sceneAction: hasJoints ? 'closeDoorsWave' : 'keep', weight: 1.05 },
        { animation: 'topDown', sceneAction: 'daylightClean', weight: 0.9 },
        { animation: 'dollyOut', sceneAction: 'daylightClean', weight: 1.05 }
      ];
    }
    templates = selectTemplates(pool, shotCount);
  }

  const durations = distributeDurations(templates.map(t => t.weight), total);
  const shots = templates.map((tpl, i) => {
    const { weight, animation, ...rest } = tpl;
    return createShotFromPreset(animation, { ...rest, durationSec: durations[i] });
  });

  return {
    totalSeconds: getSequenceDuration(shots),
    style: safeStyle,
    shots
  };
}

export function generateRandomTeaser({ totalSeconds = 12, spec = null, rng = Math.random } = {}) {
  const rand = typeof rng === 'function' ? rng : Math.random;
  const total = round1(clamp(Number(totalSeconds) || 12, MIN_TEASER_SECONDS, MAX_TEASER_SECONDS));

  const joints = Array.isArray(spec?.joints) ? spec.joints : [];
  const hasJoints = joints.length > 0;
  const hasXray = joints.some(j => j.type === 'hinge' || j.type === 'flap');
  const hasLights = Array.isArray(spec?.switches) && spec.switches.some(sw => Boolean(sw.light));

  let shotCount = 4;
  if (total <= 5) shotCount = 2;
  else if (total <= 9) shotCount = 3;
  else if (total <= 18) shotCount = 4;
  else if (total <= 35) shotCount = 5;
  else shotCount = 6;

  const movePool = [
    'heroOrbit',
    'dollyIn',
    'dollyOut',
    'sideSweep',
    'craneReveal',
    'topDown',
    'nearGlide',
    'nearInspect',
    'lowHeroRise',
    'personPov'
  ];

  const chosenMoves = [];
  for (let i = 0; i < shotCount; i++) {
    const prev = chosenMoves[i - 1];
    const candidates = movePool.filter(id => id !== prev);
    const pick = candidates[Math.floor(clamp(rand(), 0, 0.9999) * candidates.length)];
    chosenMoves.push(pick);
  }

  const openShotIdx = shotCount >= 3 ? 1 : 0;
  const closeShotIdx = shotCount >= 3 ? shotCount - 1 : -1;
  const weights = [];
  const templates = chosenMoves.map((animId, i) => {
    const preset = getCameraPreset(animId);
    const yawFlip = rand() < 0.45 ? -1 : 1;
    const yawShift = (rand() - 0.5) * 18;
    const startYaw = round1(preset.startYaw * yawFlip + yawShift);
    const endYaw = round1(preset.endYaw * yawFlip + yawShift);
    const zoomJitter = (rand() - 0.5) * 0.12;
    const easing = rand() < 0.72 ? 'easeInOutCubic' : 'easeOutCubic';

    let sceneAction = 'keep';
    if (i === 0 && !hasJoints) {
      sceneAction = 'daylightClean';
    } else if (hasJoints && i === openShotIdx) {
      sceneAction = rand() < 0.75 ? 'openDoorsWave' : 'openDoors';
    } else if (hasJoints && i === closeShotIdx) {
      sceneAction = rand() < 0.7 ? 'closeDoorsWave' : 'closeDoors';
    } else {
      const extras = ['keep', 'daylightClean'];
      if (hasLights) extras.push('eveningLights');
      if (hasXray) extras.push('xrayOn');
      extras.push('personWalk');
      sceneAction = extras[Math.floor(clamp(rand(), 0, 0.9999) * extras.length)];
    }

    const w = 0.85 + rand() * 0.5;
    weights.push(w);
    return {
      animation: animId,
      cameraMode: preset.cameraMode,
      startYaw,
      endYaw,
      startPitch: preset.startPitch,
      endPitch: preset.endPitch,
      startZoom: clamp(preset.startZoom + zoomJitter, 0.45, 3.0),
      endZoom: clamp(preset.endZoom + zoomJitter, 0.45, 3.0),
      easing,
      sceneAction
    };
  });

  const durations = distributeDurations(weights, total);
  const shots = templates.map((tpl, i) => createShotFromPreset(tpl.animation, { ...tpl, durationSec: durations[i] }));
  return {
    totalSeconds: getSequenceDuration(shots),
    style: 'random',
    shots
  };
}

export function evaluateMovieTimeline(shots = [], timeSec = 0) {
  if (!Array.isArray(shots) || shots.length === 0) return null;
  const validShots = shots.filter(s => Number.isFinite(Number(s?.durationSec)) && Number(s.durationSec) > 0);
  if (validShots.length === 0) return null;

  const totalDuration = getSequenceDuration(validShots);
  const t = clamp(Number(timeSec) || 0, 0, totalDuration);

  let cursor = 0;
  let shotIndex = validShots.length - 1;
  let localT = validShots[shotIndex].durationSec;

  for (let i = 0; i < validShots.length; i++) {
    const d = Number(validShots[i].durationSec);
    if (t <= cursor + d || i === validShots.length - 1) {
      shotIndex = i;
      localT = clamp(t - cursor, 0, d);
      break;
    }
    cursor += d;
  }

  const shot = validShots[shotIndex];
  const rawU = shot.durationSec > 0 ? clamp(localT / shot.durationSec, 0, 1) : 1;
  const easeFn = EASINGS[shot.easing] || EASINGS.easeInOutCubic;
  const eased = easeFn(rawU);

  const yawDeg = shot.startYaw + (shot.endYaw - shot.startYaw) * eased;
  const pitchDeg = shot.startPitch + (shot.endPitch - shot.startPitch) * eased;
  const zoom = shot.startZoom + (shot.endZoom - shot.startZoom) * eased;

  const fadeInLen = Math.min(0.4, totalDuration * 0.12);
  const fadeOutLen = Math.min(0.45, totalDuration * 0.14);
  let fadeAlpha = 1;
  if (fadeInLen > 0 && t < fadeInLen) {
    fadeAlpha = Math.min(fadeAlpha, t / fadeInLen);
  }
  if (fadeOutLen > 0 && t > totalDuration - fadeOutLen) {
    fadeAlpha = Math.min(fadeAlpha, (totalDuration - t) / fadeOutLen);
  }
  fadeAlpha = clamp(fadeAlpha, 0, 1);

  return {
    shotIndex,
    shotCount: validShots.length,
    shot,
    cameraMode: shot.cameraMode || (shot.animation === 'personPov' ? 'personPov' : 'orbit'),
    localT,
    localProgress: rawU,
    totalT: t,
    totalDuration,
    progress: totalDuration > 0 ? t / totalDuration : 1,
    yawDeg,
    pitchDeg,
    zoom,
    fadeAlpha
  };
}
