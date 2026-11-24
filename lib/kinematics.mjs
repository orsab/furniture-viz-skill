import { resolveVec } from './coordinates.mjs';

const DEG_TO_RAD = Math.PI / 180;
const EPS = 1e-6;

export const JOINT_PHYSICS = {
  hinge: { stiffness: 74, damping: 15.2, maxSpeed: 3.4, softCloseZone: 0.14, softCloseDamp: 14, bounce: 0.14 },
  flap: { stiffness: 64, damping: 14.5, maxSpeed: 3.0, softCloseZone: 0.16, softCloseDamp: 14, bounce: 0.10 },
  slide: { stiffness: 105, damping: 19.0, maxSpeed: 4.2, softCloseZone: 0.12, softCloseDamp: 16, bounce: 0.12 },
  'slide-x': { stiffness: 95, damping: 18.0, maxSpeed: 3.8, softCloseZone: 0.12, softCloseDamp: 14, bounce: 0.12 },
  lift: { stiffness: 70, damping: 15.5, maxSpeed: 3.0, softCloseZone: 0.14, softCloseDamp: 14, bounce: 0.08 }
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

// Compute orthonormal basis columns for Three.js XYZ Euler angles in radians.
function eulerXYZBasis(rx, ry, rz) {
  const a = Math.cos(rx), b = Math.sin(rx);
  const c = Math.cos(ry), d = Math.sin(ry);
  const e = Math.cos(rz), f = Math.sin(rz);
  const ae = a * e, af = a * f, be = b * e, bf = b * f;
  return [
    [c * e, af + be * d, bf - ae * d],
    [-c * f, ae - bf * d, be + af * d],
    [d, -b * c, a * c]
  ];
}

function rotateY(v, theta) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

function rotateX(v, theta) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
}

// Compute world-space OBB for a resolved part under a joint state map.
export function computePartOBB(resolvedPart, jointDef, progress) {
  const [sx, sy, sz] = resolvedPart.size;
  const skin = Math.min(0.5, Math.min(sx, sy, sz) * 0.15);
  const e = [sx * 0.5 - skin, sy * 0.5 - skin, sz * 0.5 - skin];
  const r = Math.hypot(e[0], e[1], e[2]);
  const basis = resolvedPart.localBasis;

  if (!jointDef) {
    return { c: resolvedPart.center, u: basis, e, r };
  }

  const p = progress ?? 0;
  const amount = jointDef.travel * p;
  const pv = resolvedPart.pivot;
  let dx = resolvedPart.center[0] - pv[0];
  let dy = resolvedPart.center[1] - pv[1];
  let dz = resolvedPart.center[2] - pv[2];
  let u = basis;

  if (jointDef.type === 'hinge') {
    const theta = amount * DEG_TO_RAD;
    const rc = rotateY([dx, dy, dz], theta);
    dx = rc[0]; dy = rc[1]; dz = rc[2];
    u = [rotateY(basis[0], theta), rotateY(basis[1], theta), rotateY(basis[2], theta)];
  } else if (jointDef.type === 'flap') {
    const theta = amount * DEG_TO_RAD;
    const rc = rotateX([dx, dy, dz], theta);
    dx = rc[0]; dy = rc[1]; dz = rc[2];
    u = [rotateX(basis[0], theta), rotateX(basis[1], theta), rotateX(basis[2], theta)];
  } else if (jointDef.type === 'slide') {
    dz += amount;
  } else if (jointDef.type === 'slide-x') {
    dx += amount;
  } else if (jointDef.type === 'lift') {
    dy += amount;
  }

  return {
    c: [pv[0] + dx, pv[1] + dy, pv[2] + dz],
    u,
    e,
    r
  };
}

// Exact 3D OBB vs OBB Separating Axis Theorem (15 potential separating axes).
export function obbsIntersect(A, B) {
  const tx = B.c[0] - A.c[0], ty = B.c[1] - A.c[1], tz = B.c[2] - A.c[2];
  const rSum = A.r + B.r;
  if (tx * tx + ty * ty + tz * tz > rSum * rSum) return false;

  const tv = [tx, ty, tz];
  const t = [dot3(tv, A.u[0]), dot3(tv, A.u[1]), dot3(tv, A.u[2])];
  const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const AbsR = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const val = dot3(A.u[i], B.u[j]);
      R[i][j] = val;
      AbsR[i][j] = Math.abs(val) + EPS;
    }
  }

  const ae = A.e, be = B.e;
  // 1. Axes of A
  for (let i = 0; i < 3; i++) {
    const ra = ae[i];
    const rb = be[0] * AbsR[i][0] + be[1] * AbsR[i][1] + be[2] * AbsR[i][2];
    if (Math.abs(t[i]) > ra + rb) return false;
  }
  // 2. Axes of B
  for (let j = 0; j < 3; j++) {
    const ra = ae[0] * AbsR[0][j] + ae[1] * AbsR[1][j] + ae[2] * AbsR[2][j];
    const rb = be[j];
    if (Math.abs(t[0] * R[0][j] + t[1] * R[1][j] + t[2] * R[2][j]) > ra + rb) return false;
  }
  // 3. Cross products A_i x B_j
  let ra, rb;
  // A0 x B0
  ra = ae[1] * AbsR[2][0] + ae[2] * AbsR[1][0];
  rb = be[1] * AbsR[0][2] + be[2] * AbsR[0][1];
  if (Math.abs(t[2] * R[1][0] - t[1] * R[2][0]) > ra + rb) return false;
  // A0 x B1
  ra = ae[1] * AbsR[2][1] + ae[2] * AbsR[1][1];
  rb = be[0] * AbsR[0][2] + be[2] * AbsR[0][0];
  if (Math.abs(t[2] * R[1][1] - t[1] * R[2][1]) > ra + rb) return false;
  // A0 x B2
  ra = ae[1] * AbsR[2][2] + ae[2] * AbsR[1][2];
  rb = be[0] * AbsR[0][1] + be[1] * AbsR[0][0];
  if (Math.abs(t[2] * R[1][2] - t[1] * R[2][2]) > ra + rb) return false;
  // A1 x B0
  ra = ae[0] * AbsR[2][0] + ae[2] * AbsR[0][0];
  rb = be[1] * AbsR[1][2] + be[2] * AbsR[1][1];
  if (Math.abs(t[0] * R[2][0] - t[2] * R[0][0]) > ra + rb) return false;
  // A1 x B1
  ra = ae[0] * AbsR[2][1] + ae[2] * AbsR[0][1];
  rb = be[0] * AbsR[1][2] + be[2] * AbsR[1][0];
  if (Math.abs(t[0] * R[2][1] - t[2] * R[0][1]) > ra + rb) return false;
  // A1 x B2
  ra = ae[0] * AbsR[2][2] + ae[2] * AbsR[0][2];
  rb = be[0] * AbsR[1][1] + be[1] * AbsR[1][0];
  if (Math.abs(t[0] * R[2][2] - t[2] * R[0][2]) > ra + rb) return false;
  // A2 x B0
  ra = ae[0] * AbsR[1][0] + ae[1] * AbsR[0][0];
  rb = be[1] * AbsR[2][2] + be[2] * AbsR[2][1];
  if (Math.abs(t[1] * R[0][0] - t[0] * R[1][0]) > ra + rb) return false;
  // A2 x B1
  ra = ae[0] * AbsR[1][1] + ae[1] * AbsR[0][1];
  rb = be[0] * AbsR[2][2] + be[2] * AbsR[2][0];
  if (Math.abs(t[1] * R[0][1] - t[0] * R[1][1]) > ra + rb) return false;
  // A2 x B2
  ra = ae[0] * AbsR[1][2] + ae[1] * AbsR[0][2];
  rb = be[0] * AbsR[2][1] + be[1] * AbsR[2][0];
  if (Math.abs(t[1] * R[0][2] - t[0] * R[1][2]) > ra + rb) return false;

  return true;
}

export function makePersonOBB({ x, z, yaw = 0, height = 1700, build = 'regular', character = 'male', seated = false } = {}) {
  const buildScale = build === 'slim' ? 0.84 : build === 'broad' ? 1.19 : 1;
  const charScale = character === 'female' ? 0.94 : character === 'child' ? 0.96 : 1;
  const hx = height * 0.145 * buildScale * charScale;
  const hy = seated ? height * 0.37 : height * 0.49;
  const hz = height * 0.095 * (0.45 + 0.55 * buildScale) * charScale;
  return {
    c: [x, hy + 2, z],
    u: [rotateY([1, 0, 0], yaw), [0, 1, 0], rotateY([0, 0, 1], yaw)],
    e: [hx, hy, hz],
    r: Math.hypot(hx, hy, hz)
  };
}

export function createKinematics(spec) {
  const jointById = new Map(spec.joints.map(j => [j.id, j]));
  const slotById = new Map(spec.slots.map(s => [s.id, s]));
  let resolvedParts = [];
  let staticParts = [];
  let movingPartsByJoint = new Map();
  let ignoredStaticPairs = new Set();
  let personObstacle = null;

  function setPersonObstacle(obb) {
    personObstacle = obb || null;
  }

  function setDimensionsAndOptions(dims, options) {
    const pivots = new Map();
    for (const j of spec.joints) pivots.set(j.id, resolveVec(j.pivot, dims));

    resolvedParts = [];
    staticParts = [];
    movingPartsByJoint = new Map(spec.joints.map(j => [j.id, []]));

    for (const def of spec.parts) {
      const visible = def.when.every(c => options[c.option] === c.choice);
      if (!visible) continue;
      const size = resolveVec(def.size, dims);
      const center = resolveVec(def.center, dims);
      const localBasis = eulerXYZBasis(
        def.rotation[0] * DEG_TO_RAD,
        def.rotation[1] * DEG_TO_RAD,
        def.rotation[2] * DEG_TO_RAD
      );
      const jointDef = def.joint ? jointById.get(def.joint) : null;
      const pivot = def.joint ? pivots.get(def.joint) : null;
      const entry = { def, size, center, localBasis, jointDef, pivot };
      resolvedParts.push(entry);
      if (def.joint) {
        movingPartsByJoint.get(def.joint).push(entry);
      } else {
        staticParts.push({ entry, obb: computePartOBB(entry, null, 0) });
      }
    }

    // Exempt static carcass parts that intentionally touch/overlap a moving part at rest (progress = 0).
    // Moving-vs-moving pairs (door vs door, door vs drawer) are NEVER exempted.
    ignoredStaticPairs = new Set();
    for (const [jId, list] of movingPartsByJoint) {
      const jDef = jointById.get(jId);
      for (const mPart of list) {
        const restOBB = computePartOBB(mPart, jDef, 0);
        for (const sItem of staticParts) {
          if (obbsIntersect(restOBB, sItem.obb)) {
            ignoredStaticPairs.add(`${mPart.def.id}\0${sItem.entry.def.id}`);
          }
        }
      }
    }
  }

  function checkJointCollision(jointId, progress, jointPositions, { ignorePerson = false, overridePersonOBB = null } = {}) {
    const moving = movingPartsByJoint.get(jointId);
    if (!moving?.length) return null;
    const jDef = jointById.get(jointId);
    const activeOBBs = moving.map(p => ({ entry: p, obb: computePartOBB(p, jDef, progress) }));

    // 1. Check against all OTHER moving joints
    for (const [otherId, otherParts] of movingPartsByJoint) {
      if (otherId === jointId || !otherParts.length) continue;
      const otherDef = jointById.get(otherId);
      const otherProgress = jointPositions[otherId] ?? 0;
      for (const oPart of otherParts) {
        const oOBB = computePartOBB(oPart, otherDef, otherProgress);
        for (const a of activeOBBs) {
          if (obbsIntersect(a.obb, oOBB)) {
            return { partId: oPart.def.id, jointId: otherId, label: otherDef.label };
          }
        }
      }
    }

    // 2. Check against visible static carcass parts not exempted at rest
    for (const sItem of staticParts) {
      const sId = sItem.entry.def.id;
      for (const a of activeOBBs) {
        if (ignoredStaticPairs.has(`${a.entry.def.id}\0${sId}`)) continue;
        if (obbsIntersect(a.obb, sItem.obb)) {
          const slotLabel = sItem.entry.def.slot ? slotById.get(sItem.entry.def.slot)?.label : null;
          return { partId: sId, jointId: null, label: slotLabel || 'Cabinet structure' };
        }
      }
    }

    // 3. Check against 3D reference-person collision box when visible
    const pOBB = ignorePerson ? null : (overridePersonOBB || personObstacle);
    if (pOBB) {
      for (const a of activeOBBs) {
        if (obbsIntersect(a.obb, pOBB)) {
          return { partId: '__person__', jointId: null, isPerson: true, label: 'Reference person' };
        }
      }
    }

    return null;
  }

  function resolveJointMotion(jointId, fromProgress, desiredProgress, jointPositions, options = {}) {
    const from = clamp(fromProgress, 0, 1);
    const desired = clamp(desiredProgress, 0, 1);
    const jDef = jointById.get(jointId);
    if (!jDef || !movingPartsByJoint.get(jointId)?.length) {
      return { progress: desired, blocked: false, blocker: null };
    }
    if (Math.abs(desired - from) <= 1e-7) {
      return { progress: desired, blocked: false, blocker: null };
    }

    const startHit = checkJointCollision(jointId, from, jointPositions, options);
    const isAngular = jDef.type === 'hinge' || jDef.type === 'flap';
    const maxStepSpan = isAngular ? 2 / Math.max(1, Math.abs(jDef.travel)) : 6 / Math.max(1, Math.abs(jDef.travel));
    const span = Math.abs(desired - from);
    const steps = Math.min(96, Math.max(1, Math.ceil(span / Math.max(0.005, maxStepSpan))));

    // Escape-from-overlap: if already colliding (e.g. after resize), prevent opening deeper,
    // while allowing closing back toward 0 smoothly without deadlocking.
    if (startHit) {
      if (desired > from) {
        return { progress: from, blocked: true, blocker: startHit };
      }
      let cleared = false;
      let prevClear = from;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const probe = from + (desired - from) * t;
        const hit = checkJointCollision(jointId, probe, jointPositions, options);
        if (!hit) {
          cleared = true;
          prevClear = probe;
        } else if (cleared) {
          let lo = prevClear, hi = probe;
          for (let b = 0; b < 10; b++) {
            const mid = (lo + hi) * 0.5;
            if (checkJointCollision(jointId, mid, jointPositions, options)) hi = mid;
            else lo = mid;
          }
          return { progress: lo, blocked: true, blocker: hit };
        }
      }
      return { progress: desired, blocked: false, blocker: null };
    }

    let prev = from;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const probe = from + (desired - from) * t;
      const hit = checkJointCollision(jointId, probe, jointPositions, options);
      if (hit) {
        let lo = prev, hi = probe;
        for (let b = 0; b < 10; b++) {
          const mid = (lo + hi) * 0.5;
          if (checkJointCollision(jointId, mid, jointPositions, options)) hi = mid;
          else lo = mid;
        }
        return { progress: lo, blocked: true, blocker: hit };
      }
      prev = probe;
    }

    return { progress: desired, blocked: false, blocker: null };
  }

  function isPersonClearOfJointSweep(jointId, fromProgress, toProgress, jointPositions, candidatePersonOBB, { pad = 0 } = {}) {
    if (!candidatePersonOBB) return true;
    const moving = movingPartsByJoint.get(jointId);
    const jDef = jointById.get(jointId);
    if (!moving?.length || !jDef) return true;
    const testOBB = pad > 0
      ? {
          c: candidatePersonOBB.c,
          u: candidatePersonOBB.u,
          e: [candidatePersonOBB.e[0] + pad, candidatePersonOBB.e[1], candidatePersonOBB.e[2] + pad],
          r: Math.hypot(candidatePersonOBB.e[0] + pad, candidatePersonOBB.e[1], candidatePersonOBB.e[2] + pad)
        }
      : candidatePersonOBB;
    const isAngular = jDef.type === 'hinge' || jDef.type === 'flap';
    const maxStep = isAngular
      ? 3.5 / Math.max(1, Math.abs(jDef.travel))
      : 25 / Math.max(1, Math.abs(jDef.travel));
    const span = Math.abs(toProgress - fromProgress);
    const steps = Math.min(72, Math.max(12, Math.ceil(span / Math.max(0.005, maxStep))));
    for (let i = 0; i <= steps; i++) {
      const probe = fromProgress + (toProgress - fromProgress) * (i / steps);
      for (const p of moving) {
        const obb = computePartOBB(p, jDef, probe);
        if (obbsIntersect(obb, testOBB)) return false;
      }
    }
    return true;
  }

  function resolveAllOverlaps(jointPositions) {
    const pos = { ...jointPositions };
    const adjusted = {};
    for (const j of spec.joints) {
      const cur = clamp(pos[j.id] ?? 0, 0, 1);
      if (cur <= 0) continue;
      if (!checkJointCollision(j.id, cur, pos)) continue;
      // Search backward toward 0 for the nearest collision-free pose
      const steps = 48;
      let safe = 0;
      for (let i = steps - 1; i >= 0; i--) {
        const probe = cur * (i / steps);
        if (!checkJointCollision(j.id, probe, pos)) {
          let lo = probe, hi = cur * ((i + 1) / steps);
          for (let b = 0; b < 10; b++) {
            const mid = (lo + hi) * 0.5;
            if (checkJointCollision(j.id, mid, pos)) hi = mid;
            else lo = mid;
          }
          safe = lo;
          break;
        }
      }
      pos[j.id] = safe;
      adjusted[j.id] = safe;
    }
    return adjusted;
  }

  function getJointPhysics(jointId) {
    const j = jointById.get(jointId);
    return JOINT_PHYSICS[j?.type] || JOINT_PHYSICS.hinge;
  }

  return {
    setDimensionsAndOptions,
    setPersonObstacle,
    checkJointCollision,
    resolveJointMotion,
    isPersonClearOfJointSweep,
    resolveAllOverlaps,
    getJointPhysics
  };
}

// Step damped spring-mass + soft-close physics in fixed 1/120s substeps with swept CCD collision stopping.
export function stepPhysicsSubstep(kinematics, jointMap, dt) {
  const clampedDt = clamp(dt, 0, 0.05);
  if (clampedDt <= 0) return { moved: false, animating: false, collisions: [] };

  const SUB_DT = 1 / 120;
  const substeps = Math.max(1, Math.ceil(clampedDt / SUB_DT));
  const h = clampedDt / substeps;
  const pos = {};
  for (const j of jointMap.values()) pos[j.id] = j.current;

  let moved = false;
  const collisions = [];
  const reportedInStep = new Set();

  for (let s = 0; s < substeps; s++) {
    for (const j of jointMap.values()) {
      const diff = j.target - j.current;
      if (Math.abs(diff) <= 0.0003 && Math.abs(j.velocity) <= 0.002) {
        if (j.current !== j.target) {
          const snap = kinematics.resolveJointMotion(j.id, j.current, j.target, pos);
          j.current = snap.progress;
          pos[j.id] = snap.progress;
          moved = true;
        }
        j.velocity = 0;
        continue;
      }

      const prof = kinematics.getJointPhysics(j.id);
      let acc = prof.stiffness * diff - prof.damping * j.velocity;
      if (j.velocity < 0 && j.target < j.current && j.current < prof.softCloseZone) {
        const zoneFactor = 1 - j.current / prof.softCloseZone;
        acc -= prof.softCloseDamp * zoneFactor * j.velocity;
      }

      j.velocity = clamp(j.velocity + acc * h, -prof.maxSpeed, prof.maxSpeed);
      let next = j.current + j.velocity * h;

      if (next <= 0 && j.target <= 0) {
        next = 0;
        j.velocity = 0;
      } else if (next >= 1 && j.target >= 1) {
        next = 1;
        j.velocity = 0;
      } else {
        next = clamp(next, 0, 1);
      }

      const res = kinematics.resolveJointMotion(j.id, j.current, next, pos);
      if (Math.abs(res.progress - j.current) > 1e-6) moved = true;
      j.current = res.progress;
      pos[j.id] = res.progress;

      if (res.blocked) {
        j.target = res.progress;
        j.velocity = Math.abs(j.velocity) > 0.08 ? -j.velocity * prof.bounce : 0;
        if (!reportedInStep.has(j.id)) {
          reportedInStep.add(j.id);
          collisions.push({
            id: j.id,
            label: j.label,
            blockerLabel: res.blocker.label,
            blockerJointId: res.blocker.jointId,
            blockerPartId: res.blocker.partId,
            progress: res.progress
          });
        }
      }
    }
  }

  let animating = false;
  for (const j of jointMap.values()) {
    if (Math.abs(j.target - j.current) > 0.0003 || Math.abs(j.velocity) > 0.002) {
      animating = true;
      break;
    }
  }

  return { moved, animating, collisions };
}

/**
 * Computes a collision-free map of joint updates needed so `targetId` can safely reach `goal`.
 * Opens closed enclosing doors (e.g. for internal drawers) and retracts obstructing open doors.
 */
export function planJointClearance(kinematics, jointsDef = [], currentPosMap = {}, targetId, goal = 1, depth = 0) {
  const pos = { ...currentPosMap };
  const updates = {};
  const jointMap = new Map(jointsDef.map(j => [j.id, j]));
  if (!jointMap.has(targetId)) return { updates: { [targetId]: goal }, pos: { ...pos, [targetId]: goal } };

  for (let iter = 0; iter < 6; iter++) {
    const cur = clamp(pos[targetId] ?? 0, 0, 1);
    const res = kinematics.resolveJointMotion(targetId, cur, goal, pos, { ignorePerson: true });
    if (!res.blocked || Math.abs(res.progress - goal) <= 0.02) break;
    const bId = res.blocker?.jointId;
    if (!bId || bId === targetId) break;

    const bCur = clamp(pos[bId] ?? 0, 0, 1);
    if (bCur < 0.45 && depth < 2) {
      // Closed enclosing door (e.g. door hiding internal drawers or recessed door): open it first.
      const sub = planJointClearance(kinematics, jointsDef, pos, bId, 1, depth + 1);
      for (const [k, v] of Object.entries(sub.updates)) {
        pos[k] = v;
        updates[k] = v;
      }
      pos[bId] = 1;
      updates[bId] = 1;
    } else {
      // Obstructing open door / extended drawer: retract just enough to clear `targetId`'s swing/travel.
      let chosen = 0;
      for (const cand of [0.8, 0.75, 0.65, 0.55, 0.45, 0.25, 0]) {
        if (cand >= bCur - 0.04) continue;
        const probe = { ...pos, [bId]: cand };
        const probeRes = kinematics.resolveJointMotion(targetId, cur, goal, probe, { ignorePerson: true });
        if (!probeRes.blocked && Math.abs(probeRes.progress - goal) <= 0.02) {
          chosen = cand;
          break;
        }
      }
      pos[bId] = chosen;
      updates[bId] = chosen;
    }
  }

  pos[targetId] = goal;
  updates[targetId] = goal;
  return { updates, pos };
}

/**
 * Plans maximum collision-free simultaneous open angles across all exterior hinge/flap doors.
 */
export function planSafeOpenAll(kinematics, jointsDef = [], _currentPosMap = {}) {
  const closed = Object.fromEntries(jointsDef.map(j => [j.id, 0]));
  const primary = jointsDef.filter(j => {
    if (j.type !== 'hinge' && j.type !== 'flap') return false;
    const r = kinematics.resolveJointMotion(j.id, 0, 1, closed, { ignorePerson: true });
    return !r.blocked && r.progress >= 0.9;
  });
  const pool = primary.length ? primary : jointsDef;
  const pos = { ...closed };
  const activeOrder = [];

  for (const j of pool) {
    const res = kinematics.resolveJointMotion(j.id, 0, 1, pos, { ignorePerson: true });
    if (!res.blocked && res.progress >= 0.98) {
      pos[j.id] = 1;
      activeOrder.push(j.id);
      continue;
    }

    const bId = res.blocker?.jointId;
    if (bId && pos[bId] > 0.4) {
      let paired = false;
      for (const pairAngle of [0.85, 0.8, 0.75, 0.65, 0.55, 0.48, 0.45, 0.4]) {
        const probe = { ...pos, [bId]: pairAngle };
        const rOther = kinematics.resolveJointMotion(bId, 0, pairAngle, { ...probe, [bId]: 0 }, { ignorePerson: true });
        const rCur = kinematics.resolveJointMotion(j.id, 0, pairAngle, probe, { ignorePerson: true });
        if (!rOther.blocked && !rCur.blocked && rOther.progress >= pairAngle - 0.02 && rCur.progress >= pairAngle - 0.02) {
          pos[bId] = pairAngle;
          pos[j.id] = pairAngle;
          paired = true;
          break;
        }
      }
      if (paired) {
        activeOrder.push(j.id);
        continue;
      }
    }

    if (res.progress > 0.15) {
      pos[j.id] = Math.round(res.progress * 100) / 100;
      activeOrder.push(j.id);
    }
  }
  return pos;
}

/**
 * Generates progressive one-by-one open/close targets where each newly opening door
 * retracts any previously opened conflicting door just enough so every door opens to 100%.
 */
export function planConflictFreeWaveTargets(kinematics, orderedJointIds = [], localProgress = 0, currentPosMap = {}, mode = 'openDoorsWave') {
  if (!Array.isArray(orderedJointIds) || orderedJointIds.length === 0) return {};
  const u = clamp(Number(localProgress) || 0, 0, 1);
  const n = orderedJointIds.length;
  const pos = { ...currentPosMap };

  if (mode === 'closeDoorsWave') {
    const startMap = { ...pos };
    for (let i = 0; i < n; i++) {
      const id = orderedJointIds[i];
      if ((startMap[id] ?? 0) < 0.2) startMap[id] = 1;
    }
    const targets = {};
    for (const id of orderedJointIds) targets[id] = startMap[id];
    for (let i = 0; i < n; i++) {
      const id = orderedJointIds[n - 1 - i];
      const threshold = n === 1 ? 0 : (i / n) * 0.82;
      if (u >= threshold) targets[id] = 0;
    }
    return targets;
  }

  // openDoorsWave: reset ordered wave joints before active wave steps and clear blockers sequentially
  for (const id of orderedJointIds) pos[id] = 0;
  let activeEnd = -1;
  for (let i = 0; i < n; i++) {
    const threshold = n === 1 ? 0 : (i / n) * 0.82;
    if (u >= threshold) activeEnd = i;
  }

  const touched = {};
  for (const id of orderedJointIds) touched[id] = 0;

  for (let i = 0; i <= activeEnd; i++) {
    const id = orderedJointIds[i];
    for (let iter = 0; iter < 4; iter++) {
      const res = kinematics.resolveJointMotion(id, 0, 1, pos, { ignorePerson: true });
      if (!res.blocked || res.progress >= 0.98) break;
      const bId = res.blocker?.jointId;
      if (!bId || bId === id) break;
      const bCur = pos[bId] ?? 0;
      if (bCur < 0.45) {
        pos[bId] = 1;
        touched[bId] = 1;
      } else {
        let safe = 0;
        for (const cand of [0.8, 0.75, 0.65, 0.5, 0.45, 0]) {
          if (cand >= bCur - 0.04) continue;
          const rProbe = kinematics.resolveJointMotion(id, 0, 1, { ...pos, [bId]: cand }, { ignorePerson: true });
          if (!rProbe.blocked && rProbe.progress >= 0.98) {
            safe = cand;
            break;
          }
        }
        pos[bId] = safe;
        touched[bId] = safe;
      }
    }
    pos[id] = 1;
    touched[id] = 1;
  }

  return touched;
}
