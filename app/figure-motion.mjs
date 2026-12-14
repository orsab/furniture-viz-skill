import * as T from 'three';

const { clamp, lerp, smoothstep } = T.MathUtils;
const { PI, sin, cos, sqrt, abs } = Math;
const TAU = 2 * PI;
// Travel in local +Z for one complete left/right cycle, not a timer.
export const STRIDE = .70;
const down = new T.Vector3(0, -1, 0);
const empty = {};

// Solve in the first joint's parent space, preserving both segment lengths.
// The pole selects a forward knee or a tucked, slightly outboard elbow.
function makeSolver() {
  const ray = new T.Vector3(), link = new T.Vector3(), bend = new T.Vector3();
  const first = new T.Quaternion(), second = new T.Quaternion();
  return (upper, lower, a, b, delta, pole, weight) => {
    const d = clamp(delta.length(), abs(a - b) + .0001, a + b - .00001);
    ray.copy(delta).normalize();
    bend.copy(pole).addScaledVector(ray, -pole.dot(ray)).normalize();
    const along = (a*a - b*b + d*d) / (2*d);
    link.copy(ray).multiplyScalar(along).addScaledVector(bend, sqrt(Math.max(0, a*a - along*along)));
    first.setFromUnitVectors(down, bend.copy(link).normalize());
    second.setFromUnitVectors(down, ray.multiplyScalar(d).sub(link).normalize());
    upper.quaternion.slerp(first, weight);
    lower.quaternion.slerp(second.premultiply(first.invert()), weight);
  };
}

// Roll the sole about the actual lowest point rather than swinging the ankle
// through the ground. Both legs get a contact target before we place the hip.
function contact(sole, pitch) {
  const p = sole.geometry.attributes.position;
  const dy = -cos(pitch) * sole.scale.y, dz = sin(pitch) * sole.scale.z;
  let drop = 0;
  for (let i = 0; i < p.count; i++) drop = Math.max(drop, p.getY(i) * dy + p.getZ(i) * dz);
  return drop;
}

function plant(step, sole, side, cycle, walk, turn, seated, profile, seatY) {
  const phase = (cycle + (side > 0 ? .5 : 0)) % 1;
  // The planted foot travels backwards at exactly the speed of the root for
  // 58% of a stride. The other 42% carries the toe forward into heel strike.
  const swing = smoothstep(phase, .58, 1);
  const heel = 1 - smoothstep(phase, 0, .12) + smoothstep(phase, .82, .99);
  const toe = smoothstep(phase, .40, .63) * (1 - smoothstep(phase, .63, .84));
  const pitch = (.50 * toe - .20 * heel) * walk;
  const lead = turn.angle * side > 0;
  const pivot = smoothstep(turn.progress, lead ? .02 : .43, lead ? .57 : .98);
  const lift = sin(PI * pivot) * Math.min(1, abs(turn.angle));
  const stride = STRIDE * (.275 - phase + swing);
  const soleZ = (pitch > 0 ? .103 : -.038) * sole.scale.z;
  const drop = .052 * sole.scale.y;
  const footY = pitch ? contact(sole, pitch) : drop;
  // Allow a seated thigh to slope down by up to 25° before the feet dangle.
  // A fixed knee-height cutoff lifts a child's feet on a reachable bench.
  const hang = Math.max(0, seatY - drop - profile.calfLen - profile.thighLen * sin(PI * 25 / 180));
  step.x = side * (profile.thighX + .007 + .011 * seated + .012 * lift);
  step.y = footY + .044 * sin(PI * swing) * walk + .025 * lift + hang * seated;
  step.z = lerp(.009 * side * (1 - walk) + stride * walk, profile.thighLen + side * .016, seated)
    + sin(pitch) * drop + (1 - cos(pitch)) * soleZ;
  step.pitch = pitch;
  step.yaw = side * (.10 - .07 * walk) + (pivot - turn.yawProgress) * turn.angle;
}

const noTurn = { angle: 0, progress: 0, yawProgress: 0 };

export function makeMotion(root, hip, spine, head, limbs, { soles, grip }, express) {
  const solve = makeSolver();
  const steps = [{}, {}];
  const target = new T.Vector3(), delta = new T.Vector3(), pole = new T.Vector3();
  const inverse = new T.Quaternion(), torso = new T.Quaternion();
  const ankle = new T.Euler(0, 0, 0, 'YXZ');

  return (p, motion, staticSeat) => {
    const m = motion ?? empty;
    const seated = m.sitBlend ?? (staticSeat ? 1 : 0);
    const walk = smoothstep(m.walkBlend ?? 0, 0, 1) * (1 - seated);
    const phase = m.walkPhase ?? 0, cycle = phase / TAU;
    const t = m.idleTime ?? 0;
    const breath = sin(1.64 * t), sway = sin(1.13 * t);
    const turn = m.turn ?? noTurn;
    const lead = sin(PI * turn.progress) * clamp(turn.angle, -1.5, 1.5);
    const scan = m.inspect ?? 0;
    const inspecting = sin(scan * PI);
    const u = m.reachProgress ?? 0;
    const point = m.currentAction?.kind === 'switch';
    const release = point ? smoothstep(u, .45, .78) : smoothstep(u, .86, 1);
    const reach = (m.reachBlend ?? 0) * smoothstep(u, 0, .275) * (1 - release);
    const bend = 4 * seated * (1 - seated);
    const seatY = (m.seatHeightNorm || .247) + .056;
    const hipYaw = .08 * walk * cos(phase) - .12 * lead;
    const torsoYaw = -.85 * hipYaw + .075 * lead - .20 * (m.reachSide ?? 1) * reach;
    let lean = .042 * walk + .08 * inspecting + .36 * bend + .045 * seated - .009 * breath;
    let hipY = p.thighLen + p.calfLen + .052 * p.footScale[1] - .00045;
    hipY = lerp(hipY - (.011 + .012 * cos(phase * 2)) * walk, seatY, seated);
    const shift = -.018 * walk * sin(phase - .18) + .004 * sway * (1 - seated);
    hip.position.set(shift, hipY, -.035 * reach);
    hip.rotation.y = hipYaw;
    if (reach > 0) {
      root.worldToLocal(target.copy(m.reachTarget));
      const pitch = clamp((.68 - target.y) * 1.6 + (target.z - .24) * 1.45, .02, .91);
      lean += pitch * reach;
      // Bend the knees if the hand would otherwise fall short vertically.
      const forward = p.armY * sin(pitch) - .035;
      const length = p.upperArmLen + (point ? .206 : .171) * limbs[0].elbowVis.scale.y;
      const vertical = sqrt(Math.max(0, length*length - (target.z-forward)**2 - (target.x-m.reachSide*p.armX)**2));
      hip.position.y -= reach * clamp(hipY + p.armY * cos(pitch) - target.y - vertical + .014, 0, .19);
    }

    // Find the highest feasible hip position over both planted ankles. This
    // couples the knee flexion, step length and vertical weight transfer.
    for (let i = 0; i < limbs.length; i++) {
      const step = steps[i], { s } = limbs[i];
      plant(step, soles[i], s, cycle, walk, turn, seated, p, seatY);
      const dx = step.x - hip.position.x - s*p.thighX*cos(hipYaw);
      const dz = step.z - hip.position.z + s*p.thighX*sin(hipYaw);
      const maxDrop = sqrt(Math.max(0, (p.thighLen+p.calfLen-.0001)**2 - dx*dx - dz*dz));
      hip.position.y = Math.min(hip.position.y, step.y + maxDrop);
    }
    inverse.copy(hip.quaternion).invert();
    for (let i = 0; i < limbs.length; i++) {
      const { s, thigh, calf, foot } = limbs[i], step = steps[i];
      delta.copy(step).sub(hip.position).applyQuaternion(inverse).sub(thigh.position);
      solve(thigh, calf, p.thighLen, p.calfLen, delta, pole.set(s * .1, 0, 1), 1);
      // Cancel the entire chain before applying the shoe's independent roll.
      foot.quaternion.copy(hip.quaternion).multiply(thigh.quaternion).multiply(calf.quaternion).invert()
        .multiply(torso.setFromEuler(ankle.set(step.pitch, step.yaw, 0)));
    }

    spine.rotation.set(lean, torsoYaw - hipYaw, -.66 * shift - .032 * lead, 'YXZ');
    torso.copy(hip.quaternion).multiply(spine.quaternion).invert();
    const look = (m.headYaw ?? 0) + .31 * lead + .37 * sin(TAU * scan) * inspecting;
    const pitch = (m.headPitch ?? 0) + .10 * inspecting + .012 * sin(1.87 * t);
    head.rotation.set(pitch - .62 * lean, look - .68 * torsoYaw + .035 * sway, .024 * sway, 'YXZ');
    const blink = t % 4.3;
    express(smoothstep(blink, 1.61, 1.68) * (1 - smoothstep(blink, 1.68, 1.79)), look, pitch);

    const rest = smoothstep(seated, .46, 1);
    for (const { s, thigh, arm, elbow, elbowVis } of limbs) {
      const swing = s * cos(phase - .18) * walk;
      const hand = s === m.reachSide ? reach : 0;
      arm.rotation.set(.085 - .32 * swing - .21 * bend - .6 * lean + .016 * sway + .037 * s,
        -.07 * lead, s * (.105 + .025 * walk + .09 * reach));
      elbow.rotation.set(-.26 - .13 * walk + .085 * swing - .36 * bend - .09 * inspecting, 0, 0);
      if (hand > 0) {
        delta.copy(target).sub(hip.position).applyQuaternion(torso).sub(arm.position);
        solve(arm, elbow, p.upperArmLen, (point ? .206 : .171) * elbowVis.scale.y,
          delta, pole.set(s * .59, -.86, -.82), hand);
      } else if (rest) {
        // Track the top of the actual trouser leg, including seat-height tilt.
        delta.set(0, -.74 * p.thighLen, .057 * p.legDepth).applyQuaternion(thigh.quaternion)
          .add(thigh.position).applyQuaternion(hip.quaternion).applyQuaternion(torso).sub(arm.position);
        solve(arm, elbow, p.upperArmLen, .164 * elbowVis.scale.y,
          delta, pole.set(s * .62, -.5, -1), rest);
      }
      grip(s, hand * smoothstep(u, point ? .08 : .23, .32), point, rest);
    }
  };
}
