import * as T from 'three';

// Pattern pieces use the same cross sections as the shell they sit on. This
// keeps piping, patch pockets and laces against the cloth even on a curved chest.
function surface(rings, x, y, back = false) {
  let i = 1;
  while (rings[i][0] < y) i++;
  const a = rings[i - 1], b = rings[i];
  const t = (y - a[0]) / (b[0] - a[0]);
  const width = T.MathUtils.lerp(a[1], b[1], t);
  const depth = T.MathUtils.lerp(a[back ? 3 : 2], b[back ? 3 : 2], t);
  const z = T.MathUtils.lerp(a[4], b[4], t);
  return z + (back ? -depth : depth) * Math.sqrt(1 - (x / width) ** 2);
}

function piping(shell, points, radius, back = false) {
  const path = points.map(([x, y, lift = .0004]) =>
    new T.Vector3(x, y, surface(shell, x, y, back) + (back ? -lift : lift)));
  return new T.TubeGeometry(new T.CatmullRomCurve3(path), 4 * path.length, radius, 6);
}

// Rows run from the bottom edge up, with independent left and right edges.
function panel(shell, rows) {
  const vertices = [], uv = [], indices = [];
  for (const [y, left, right] of rows) {
    for (let i = 0; i <= 8; i++) {
      const x = T.MathUtils.lerp(left, right, i / 8);
      const k = vertices.length / 3;
      vertices.push(x, y, surface(shell, x, y) + .0006 + .0007 * Math.sin(Math.PI * i / 8));
      uv.push(x / .3, y / .3);
      if (k >= 9 && i) indices.push(k - 10, k - 9, k, k - 10, k, k - 1);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Waist shaping, chest ease, shoulder slope and neckline are cut separately.
// [height, half width, front depth, back depth, fore/aft offset]
const cuts = {
  male: [
    [.013, .097, .066, .071, -.002], [.020, .101, .069, .074, -.002],
    [.030, .102, .070, .073, -.002], [.045, .099, .068, .071, -.002],
    [.078, .095, .067, .066, -.001], [.119, .093, .065, .062, 0],
    [.165, .101, .069, .066, 0], [.205, .111, .074, .070, -.002],
    [.232, .117, .073, .071, -.003], [.257, .123, .066, .067, -.004],
    [.275, .124, .059, .062, -.004], [.286, .117, .052, .056, -.004],
    [.294, .103, .046, .049, -.004], [.300, .071, .039, .043, -.004],
    [.304, .035, .031, .035, -.004]
  ],
  female: [
    [.024, .096, .066, .072, -.002], [.031, .098, .068, .073, -.002],
    [.046, .095, .066, .070, -.001], [.082, .083, .059, .060, 0],
    [.116, .076, .054, .054, 0], [.140, .077, .056, .053, 0],
    [.171, .085, .067, .057, 0], [.201, .094, .076, .062, -.002],
    [.219, .096, .077, .063, -.003], [.239, .097, .070, .062, -.003],
    [.258, .101, .059, .059, -.004], [.272, .103, .052, .055, -.004],
    [.285, .096, .047, .050, -.004], [.293, .081, .042, .046, -.004],
    [.299, .059, .036, .040, -.004], [.303, .031, .028, .032, -.004]
  ],
  child: [
    [.007, .101, .069, .073, -.003], [.014, .104, .072, .075, -.003],
    [.031, .104, .073, .074, -.002], [.048, .100, .071, .071, -.001],
    [.093, .096, .070, .066, 0], [.135, .094, .068, .064, 0],
    [.185, .096, .066, .064, 0], [.213, .101, .067, .066, -.002],
    [.246, .106, .064, .065, -.003], [.270, .109, .057, .060, -.004],
    [.284, .104, .052, .054, -.004], [.292, .091, .046, .049, -.004],
    [.299, .067, .039, .043, -.004], [.304, .036, .031, .035, -.004]
  ]
};

function pullover(parent, type, button, { mesh, ellipsoid, profile, top, rib, skin }) {
  const shell = cuts[type];
  const fitted = type === 'female';
  const child = type === 'child';
  const scale = fitted ? .89 : child ? 1.04 : 1;
  const [hem, w, f, b, z] = shell[0];
  mesh(parent, profile(shell, 48), top);
  mesh(parent, profile([
    [hem - .019, w - .003, f - .003, b - .003, z],
    [hem - .018, w + .001, f + .001, b + .001, z],
    [hem - .015, w + .002, f + .002, b + .002, z],
    [hem + .002, w + .003, f + .003, b + .003, z],
    [hem + .004, w + .001, f, b, z]
  ], 48), rib);

  const neck = mesh(parent, profile([
    [.282, .047, .044, -.004], [.304, .035, .035, -.004],
    [.319, .032, .032, -.004], [fitted ? .350 : .344, .034, .035, -.002]
  ]), skin);
  neck.scale.set(scale, 1, scale);
  const collar = mesh(parent, profile([
    [-.005, .051, .043, 0], [-.002, .052, .045, 0], [.002, .049, .043, 0],
    [.008, .041, .038, 0], [.009, .038, .036, 0], [.0095, .033, .032, 0]
  ], 40), rib, 0, .303, -.004);
  collar.scale.set(scale, 1, scale);
  collar.rotation.x = .105;

  for (const side of [-1, 1]) {
    const line = shell.filter(([y]) => y >= .20 && y <= .300).map(([y, width]) => {
      const t = (.300 - y) / .1;
      return [side * width * (.53 + .46 * (1 - (1 - t) ** 2)), y];
    });
    mesh(parent, piping(shell, line, .0014), rib);
    mesh(parent, piping(shell, line, .0012, true), rib);
  }

  if (child) {
    mesh(parent, panel(shell, [
      [.164, .038, .048], [.171, .022, .064], [.175, .021, .065],
      [.185, .021, .065], [.207, .021, .065], [.213, .021, .065]
    ]), rib);
    mesh(parent, piping(shell, [[.021, .208, .0016], [.043, .208, .002], [.065, .208, .0016]], .0015), top);
    ellipsoid(parent, button, .054, .202, surface(shell, .054, .202) + .002, .0036, .0036, .002);
  } else {
    const start = fitted ? .253 : .235;
    const rows = [[start, -.006, .006], [start + .003, -.009, .009]];
    for (const [y] of shell) if (y > start + .003 && y < .294) rows.push([y, -.009, .009]);
    rows.push([.295, -.009, .009]);
    mesh(parent, panel(shell, rows), rib);
    for (let i = 0; i < (fitted ? 2 : 3); i++) {
      const y = .282 - .018 * i;
      ellipsoid(parent, button, 0, y, surface(shell, 0, y) + .002, .0041, .0041, .002);
    }
  }
}

function sneakers({ material, profile, mesh }) {
  const rubber = material('#57524d', .82);
  const ivory = material('#eae5d9', .68);
  const cotton = material('#fffaf0', .9);
  const suede = material('#c9bca9', .86);
  const sole = profile([
    [-.052, .030, .060, .081, .043], [-.051, .033, .063, .083, .043],
    [-.047, .0335, .064, .084, .043], [-.045, .033, .063, .083, .043]
  ], 40);
  const welt = profile([
    [-.046, .033, .063, .083, .043], [-.044, .034, .064, .084, .043],
    [-.036, .034, .064, .084, .043], [-.034, .032, .062, .082, .043]
  ], 40);
  const last = [
    [-.038, .031, .063, .081, .042], [-.032, .033, .064, .081, .042],
    [-.025, .0325, .063, .080, .041], [-.020, .032, .063, .076, .037],
    [-.016, .031, .057, .065, .026], [-.012, .030, .050, .056, .017],
    [-.006, .029, .043, .048, .009], [.002, .028, .035, .041, .004],
    [.008, .027, .031, .036, .001], [.011, .025, .029, .034, .001],
    [.012, .021, .025, .029, .001]
  ];
  const upper = profile(last, 40);
  const heel = profile([
    [-.036, .024, .020, -.020], [-.031, .026, .021, -.020],
    [-.018, .025, .021, -.020], [.001, .020, .019, -.020], [.004, .017, .018, -.019]
  ]);
  const tongue = panel(last, last.slice(4, 9).map(([y]) => [y, -.016, .016]));
  const laces = [-1, 1].map(side => {
    const points = [];
    for (const y of [.004, -.003, -.008, -.012, -.015]) {
      if (points.length) points.push([0, (points.at(-1)[1] + y) / 2, side > 0 ? .004 : .0025]);
      points.push([side * .014, y, .001]);
      side = -side;
    }
    return piping(last, points, .0016);
  });
  // Follow the shin into the shoe. A sock fixed to a planted sole pokes
  // through the back of the trousers as soon as the knee moves forward.
  const sock = profile([[-.238, .018, .020, 0], [-.220, .021, .023, 0], [-.194, .022, .023, 0]]);
  return ({ foot, footVis, calfVis }) => {
    mesh(calfVis, sock, cotton);
    mesh(footVis, welt, cotton);
    mesh(footVis, upper, ivory);
    mesh(footVis, heel, suede);
    mesh(footVis, tongue, suede);
    for (const lace of laces) mesh(footVis, lace, cotton);
    // The rig uses this exact, untransformed mesh for ground contact.
    return mesh(foot, sole, rubber);
  };
}

function trousers(hip, { profile, mesh, bottom }) {
  mesh(hip, profile([
    [-.058, .031, .023, .032, -.007], [-.049, .065, .042, .056, -.007],
    [-.035, .085, .053, .065, -.006], [-.010, .095, .059, .071, -.004],
    [.009, .093, .059, .065, -.003], [.027, .087, .055, .060, -.002],
    [.040, .079, .051, .046, 0]
  ], 40), bottom);
  // Rounded ends extend beyond the pivots so that a bent knee remains covered.
  const leg = [
    [-.276, .008, .009, .009, 0], [-.271, .019, .021, .020, 0],
    [-.260, .030, .033, .030, 0], [-.244, .035, .039, .035, 0],
    [-.225, .036, .039, .036, 0], [-.211, .036, .039, .038, 0],
    [-.197, .037, .040, .038, 0], [-.153, .040, .045, .043, 0],
    [-.096, .046, .052, .049, .001], [-.048, .050, .056, .055, 0],
    [-.013, .049, .055, .061, -.002], [.011, .046, .052, .058, -.003],
    [.032, .035, .041, .045, -.003], [.045, .016, .023, .025, -.003]
  ];
  const thigh = profile(leg);
  const pocket = piping(leg, [[.027, .005], [.036, -.019], [.044, -.044], [.047, -.063]], .0016);
  const calf = profile([
    [-.208, .026, .028, -.002], [-.199, .030, .031, -.002],
    [-.193, .031, .033, -.001], [-.184, .029, .032, -.002],
    [-.164, .029, .032, -.003], [-.124, .032, .036, -.005],
    [-.083, .036, .041, -.006], [-.060, .037, .041, -.005],
    [-.032, .035, .037, -.002], [-.009, .034, .037, 0],
    [.004, .034, .036, 0], [.017, .029, .031, 0], [.030, .016, .018, 0]
  ]);
  const turnup = profile([
    [-.215, .027, .029, -.002], [-.214, .030, .032, -.002],
    [-.201, .031, .033, -.002], [-.199, .030, .031, -.002]
  ]);
  return ({ s, thighVis, calfVis }) => {
    mesh(thighVis, thigh, bottom);
    mesh(thighVis, pocket, bottom).scale.x = s;
    mesh(calfVis, calf, bottom);
    mesh(calfVis, turnup, bottom);
  };
}

function sleeves({ profile, mesh, top, rib, skin }) {
  const sleeve = profile([
    [-.178, .009, .010, 0], [-.174, .017, .018, 0], [-.164, .026, .027, 0],
    [-.149, .030, .032, 0], [-.126, .031, .033, 0], [-.116, .032, .035, 0],
    [-.085, .033, .037, 0], [-.053, .035, .039, 0], [-.022, .038, .042, 0],
    [.001, .037, .041, 0], [.013, .033, .036, 0], [.022, .024, .027, 0],
    [.026, .009, .012, 0]
  ]);
  const forearm = profile([
    [-.106, .023, .024, 0], [-.101, .027, .029, 0], [-.096, .028, .030, 0],
    [-.088, .027, .029, 0], [-.064, .029, .032, 0], [-.034, .031, .034, 0],
    [-.009, .030, .032, 0], [.006, .029, .030, 0], [.019, .023, .024, 0],
    [.029, .010, .011, 0]
  ]);
  const cuff = profile([
    [-.127, .019, .021, 0], [-.126, .022, .024, 0], [-.123, .023, .025, 0],
    [-.105, .025, .027, 0], [-.102, .026, .028, 0], [-.100, .023, .024, 0]
  ]);
  const wrist = profile([
    [-.156, .011, .015, 0], [-.146, .014, .017, 0],
    [-.130, .016, .018, 0], [-.106, .019, .021, 0]
  ], 20);
  return ({ armVis, elbowVis }) => {
    mesh(armVis, sleeve, top);
    mesh(elbowVis, forearm, top);
    mesh(elbowVis, cuff, rib);
    mesh(elbowVis, wrist, skin);
  };
}

function hands({ mesh, profile, skin }) {
  const palm = profile([
    [-.032, .005, .012, 0], [-.029, .009, .019, 0], [-.025, .011, .021, 0],
    [-.016, .012, .022, .001], [-.006, .013, .019, .001],
    [.002, .013, .016, 0], [.008, .011, .014, 0]
  ], 20);
  // Local origin at the knuckle. Rounded ends overlap the next pivot.
  const digit = (length, r) => profile([
    [-length - .84 * r, .3 * r, .3 * r, 0], [-length - .6 * r, .7 * r, .7 * r, 0],
    [-length, .9 * r, .9 * r, 0], [-length * .4, r, r, 0],
    [0, r, r, 0], [.6 * r, .75 * r, .75 * r, 0], [.9 * r, .3 * r, .3 * r, 0]
  ], 12);
  const base = digit(.013, .0052), middle = digit(.009, .0049), tip = digit(.006, .0044);
  const thumbBase = digit(.014, .0077), thumbTip = digit(.009, .006);
  const poses = {};
  function attach({ s, elbowVis }) {
    const wrist = mesh(elbowVis, palm, skin, 0, -.147, 0);
    const fingers = [1, 1.06, .98, .82].map((size, i) => {
      const root = mesh(wrist, base, skin, s * .002, i === 3 ? -.024 : -.027, .0144 - i * .0096);
      root.scale.setScalar(size);
      const bend = mesh(root, middle, skin, 0, -.013, 0);
      const end = mesh(bend, tip, skin, 0, -.009, 0);
      return { root, bend, end };
    });
    const thumb = mesh(wrist, thumbBase, skin, -s * .007, -.009, .012);
    const pad = mesh(thumb, thumbTip, skin, 0, -.014, 0);
    poses[s] = { wrist, fingers, thumb, pad };
    grip(s, 0, false);
  }
  function grip(side, amount, point, rest = 0) {
    const { wrist, fingers, thumb, pad } = poses[side];
    const reach = point ? amount : 0;
    wrist.rotation.x = .24 * reach;
    wrist.rotation.y = -side * 1.34 * rest;
    wrist.rotation.z = side * (.31 * amount - .345 * reach);
    for (let i = 0; i < 4; i++) {
      const { root, bend, end } = fingers[i];
      const relax = (1 - amount) * (.13 + i * .065);
      const curl = i === 0 && point ? 0 : amount;
      root.rotation.z = -side * (relax + 1.32 * curl);
      bend.rotation.z = -side * (relax * 1.3 + 1.38 * curl);
      end.rotation.z = -side * (relax * .6 + .86 * curl);
    }
    thumb.rotation.x = -.65 + .51 * amount;
    thumb.rotation.z = -side * (.4 + .63 * amount);
    pad.rotation.x = .33 + .55 * amount;
    pad.rotation.z = side * (.15 + .52 * amount);
  }
  return { attach, grip };
}

export function dressFigure(hip, spine, limbs, kit) {
  const shirts = kit.variant(spine);
  const button = kit.material('#cfa573', .53);
  for (const type of Object.keys(cuts)) pullover(shirts[type], type, button, kit);
  const pants = trousers(hip, kit);
  const shirt = sleeves(kit);
  const shoes = sneakers(kit);
  const { attach, grip } = hands(kit);
  const soles = [];
  for (const limb of limbs) {
    pants(limb);
    shirt(limb);
    attach(limb);
    soles.push(shoes(limb));
  }
  return { groups: [shirts], soles, grip };
}
