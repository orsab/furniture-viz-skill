import * as T from 'three'

// Portrait coordinates are thousandths of standing height, +Z towards the viewer.
const { PI, abs, sin, cos, sqrt } = Math
const { smoothstep } = T.MathUtils
const bell = t => Math.exp(-t * t)

// Periodic surfaces share their seam vertices so that the normals flow across it.
function surface(columns, rows, sample, wrap = true) {
  const stride = wrap ? columns : columns + 1
  const positions = new Float32Array(stride * (rows + 1) * 3)
  const indices = new Uint16Array(columns * rows * 6)
  const point = new T.Vector3()
  let k = 0
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < stride; i++) {
      const a = j * stride + i
      const u = 2 * i / columns - 1
      sample(point, wrap ? PI * u : u, j / rows)
      point.toArray(positions, a * 3)
      if (j === rows || i === columns) continue
      const b = i + 1 === stride ? a + 1 - stride : a + 1
      indices[k++] = a
      indices[k++] = b
      indices[k++] = a + stride
      indices[k++] = b
      indices[k++] = b + stride
      indices[k++] = a + stride
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3))
  geometry.setIndex(new T.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  return geometry
}

// Sections from chin to crown: half width, temple depth, face, occiput.
const skull = new T.CubicInterpolant(
  [0, 1, 4, 10, 18, 31, 47, 60, 72, 87, 102, 115, 126, 133, 136, 137],
  [ 0, 35, 35, 35,  10, 32, 42, 20,  20, 24, 47,  3,  29, 14, 50, -17,
   36,  7, 51,-31,  43,  2, 53,-44,  49, -1, 54,-54,  52, -2, 54,-59,
   52, -2, 54,-62,  52, -3, 54,-63,  49, -4, 51,-60,  43, -5, 44,-54,
   33, -6, 32,-43,  21, -6, 18,-30,  11, -6,  6,-18,   0, -6, -6, -6], 4)

function depth(section, c) {
  const mid = section[1]
  if (c < 0) return mid + (mid - section[3]) * c
  return mid + (section[2] - mid) * c * (1 + .27 * c * (1 - c * c))
}

function relief(x, y) {
  const cheek = 2.1 * bell((abs(x) - 27) / 15) * bell((y - 51) / 12)
  const socket = -1.45 * bell((abs(x) - 21) / 12) * bell((y - 67) / 8)
  const bridge = 5 * bell(x / 5.7) * bell((y - 57) / 15)
  const tip = 7.3 * bell(x / 6.3) * bell((y - 48) / 5.3)
  const wing = 3 * bell((abs(x) - 5.8) / 3.2) * bell((y - 46) / 3.6)
  const lips = 2.5 * bell(x / 14) * bell((y - 28) / 5.7)
  return cheek + socket + bridge + tip + wing + lips
}

// The same depth field seats the facial features, including the upturned corners.
function faceZ(x, y) {
  const section = skull.evaluate(y)
  return depth(section, sqrt(1 - (x / section[0]) ** 2)) + relief(x, y)
}

function head() {
  return surface(128, 88, (p, u, v) => {
    const angle = u - .61 * sin(u) // concentrate the topology over the nose and lips
    const y = 68.5 * (1 - cos(PI * v))
    const section = skull.evaluate(y)
    const x = section[0] * sin(angle), c = cos(angle)
    p.set(x, y, depth(section, c) + smoothstep(c, 0, .5) * relief(x, y))
  })
}

function stroke(width, center, thickness, z = faceZ) {
  return surface(24, 6, (p, u, v) => {
    const x = width * u, y = center(u) + (v - .5) * thickness(u) * sqrt(1 - u * u)
    p.set(x, y, z(x, y) + .24 + .43 * sin(PI * v) * (1 - u * u))
  }, false)
}

// Shape one continuous shell per haircut. The first few rows roll into the
// hairline; the ridges sweep sideways as they rise, then gather at the crown.
function haircut(style) {
  const tied = style === 'female', tousled = style === 'child'
  return surface(128, 36, (p, a, t) => {
    const c = cos(a), front = smoothstep(c, .18, .87)
    const temple = bell((abs(a) - 1.23) / .145)
    let edge = 26 + 50 * smoothstep(c, -.64, .05) + 29 * front - 17 * temple
    if (tied) edge += front * (6 * cos(3 * a - .6) - 4) - 19 * temple
    else if (tousled) edge -= front * (10 + 6 * sin(7 * a + .9) + 3.5 * sin(15 * a))
    else edge += front * (7 * sin(3 * a + .2) + 4 * bell((a - .42) / .16))

    const h = .5 - .5 * cos(PI * t)
    const y = edge + (137 - edge) * h
    const section = skull.evaluate(y)
    const sweep = a - (tied ? -.38 : .74) * h - .16 * sin(PI * h)
    const part = bell((a - (tied ? -.19 : .44) - .23 * h) / .085)
    const wave = bell((sweep + .5) / .58)
    const comb = tied ? 13 * a - 4 * h : 11 * sweep + .65 * sin(4 * a)
    let volume = 5.5 + front * (3 + 8 * wave - 5 * part) + 1.1 * cos(comb)
    if (tied) volume = 8 + 4 * temple - 4 * front * part + 1.45 * cos(comb)
    if (tousled) volume = 9 + 3 * front + 2.8 * cos(comb) + 1.45 * sin(17 * a - 5 * h)
    const roll = smoothstep(t, 0, .105)
    const radius = roll * volume * sqrt(1 - h) - 2.4 * (1 - roll)
    const lift = 12 * h + front * (volume - 8) * 1.7 * h * (1 - h)
    p.set((section[0] + radius) * sin(a), y + lift, depth(section, c) + radius * c)
  })
}

function chignon() {
  return surface(72, 28, (p, a, t) => {
    const v = PI * t, twist = 9 * a + 4 * v
    const r = sin(v) * (1 + .055 * cos(twist) + .022 * cos(2 * twist))
    p.set(33 * r * sin(a), 56 - 29 * cos(v), -61 + 27 * r * cos(a) - 4 * cos(v))
  })
}

function ear() {
  return surface(32, 20, (p, a, t) => {
    const v = PI * t, r = sin(v), y = r * sin(a)
    const fold = 2.5 * bell((r - .8) / .17) - 1.4 * bell(r / .55)
    p.set(8.2 * r * cos(a) * (1 + .16 * y) + 1.7 * y, 14 * y,
      -4.5 * cos(v) + smoothstep(t, .5, .7) * fold)
  })
}

const eyeX = 20.5, eyeY = 67, halfEye = 10.5
const eyeZ = (x, y) => faceZ(eyeX + x, eyeY) + .46 + 1.35 * (1 - (x / halfEye) ** 2) - .012 * y * y
const arch = u => (1 - u * u) ** .69
const upperLid = u => .45 * u + 4.9 * arch(u)

export function makePortrait(headVisual, kit) {
  const { joint, mesh, ellipsoid, material, skin, skinShadow, lip, hair, brow } = kit
  const groups = kit.variant(headVisual)
  const face = joint(headVisual)
  face.scale.setScalar(.001)
  mesh(face, head(), skin)
  for (const [style, group] of Object.entries(groups)) {
    group.scale.setScalar(.001)
    mesh(group, haircut(style), hair)
  }
  mesh(groups.female, chignon(), hair)

  const smile = u => 27.4 + 3.9 * u * u + .42 * u + .46 * bell(u / .2)
  mesh(face, stroke(14.5, smile, u => 2.35 + .7 * u * u), lip)
  const white = material(0xf6eee2, .42)
  const iris = material(0x51352b, .38)
  const ink = material(0x211b1c, .47)
  const glint = material(0xfffaf0, .25, { emissive: 0x99958d })
  const pinna = ear()
  const browLine = stroke(12, u => 80.1 + 3.35 * (1 - u * u) + .75 * u,
    u => 4.1 - 1.9 * u, (x, y) => faceZ(eyeX + x, y))
  const nostril = stroke(1.85, u => 44.5 + .4 * u, () => 1.15, (x, y) => faceZ(5 + x, y))
  const sclera = surface(32, 10, (p, u, v) => {
    const x = u * halfEye, y = .45 * u + (9.1 * v - 4.2) * arch(u)
    p.set(x, y, eyeZ(x, y))
  }, false)
  const lash = stroke(halfEye, upperLid, u => 1.95 + .6 * u, eyeZ)
  const z0 = eyeZ(0, 0)
  const travel = 1.55
  const inner = eyeZ(-travel, 0), outerZ = eyeZ(travel, 0)
  const slope = (outerZ - inner) / (2 * travel)
  const bend = (outerZ + inner - 2 * z0) / (2 * travel * travel)
  const disk = (rx, ry, offset) => surface(24, 8, (p, a, v) => {
    const x = rx * v * sin(a), y = ry * v * cos(a)
    p.set(x, y, eyeZ(x, y) - z0 + offset + .13 * (1 - v * v))
  })
  const color = disk(4.75, 4.18, .25), pupil = disk(3.12, 3.23, .54)
  const eyes = []
  for (const side of [-1, 1]) {
    const half = joint(face)
    half.scale.x = side
    const outer = joint(half, 51, 58, -1)
    outer.rotation.y = .82
    mesh(outer, pinna, skin)
    ellipsoid(outer, skinShadow, .6, -.7, 3.15, 3.4, 6.3, .75)
    mesh(half, nostril, skinShadow, 5)
    mesh(half, browLine, brow, eyeX)
    const eye = joint(half, eyeX, eyeY)
    const opening = joint(eye)
    mesh(opening, sclera, white)
    const lid = joint(eye)
    mesh(lid, lash, ink)
    const gaze = joint(opening, 0, .4, z0)
    mesh(gaze, color, iris)
    mesh(gaze, pupil, ink)
    const x = -side * 1.45
    ellipsoid(gaze, glint, x, 1.55, eyeZ(x, 1.55) - z0 + .82, 1.06, 1.06, .47)
    eyes.push({ side, opening, lid, gaze })
  }

  // Move the iris along the curved eye rather than sliding it on a flat plane.
  function express(blink, yaw, pitch) {
    const open = 1 - blink
    const dx = travel * Math.tanh(3 * yaw), dy = .4 - .48 * Math.tanh(3 * pitch)
    for (let i = 0; i < eyes.length; i++) {
      const { side, opening, lid, gaze } = eyes[i]
      opening.visible = open > .04
      opening.scale.y = Math.max(.04, open)
      lid.scale.y = 1 - .63 * blink
      lid.position.y = -1.75 * blink
      const x = side * dx
      gaze.position.set(x, dy, z0 + x * (slope + bend * x) - .012 * dy * dy)
      gaze.rotation.set(-.024 * dy, -2 * bend * x, 0)
    }
  }
  return { groups, express }
}
