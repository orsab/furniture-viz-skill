import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  CAMERA_ANIMATIONS,
  MAX_TEASER_SECONDS,
  MIN_TEASER_SECONDS,
  SCENE_ACTIONS,
  TEASER_STYLES,
  movieJointOpening,
  createShotFromCameraPose,
  createShotFromPreset,
  distributeDurations,
  evaluateMovieTimeline,
  generateAutoTeaser,
  generateRandomTeaser,
  getOrderedWaveJoints,
  getSequenceDuration
} from '../app/movie.mjs';
import { muxAvcToMp4 } from '../app/mp4-muxer.mjs';
import { STRINGS } from '../app/i18n.mjs';

test('generateAutoTeaser produces exact requested duration across styles and specs', async () => {
  const linea = JSON.parse(await readFile(new URL('../examples/linea.json', import.meta.url), 'utf8'));
  const minimalSpec = { name: 'Plain block', joints: [], switches: [] };

  const durations = [3, 5, 10, 12, 15, 25, 30, 45, 60];
  for (const spec of [linea, minimalSpec]) {
    for (const st of TEASER_STYLES) {
      for (const sec of durations) {
        const teaser = generateAutoTeaser({ totalSeconds: sec, style: st.id, spec });
        assert.ok(teaser.shots.length >= 2 && teaser.shots.length <= 6);
        const total = getSequenceDuration(teaser.shots);
        assert.ok(Math.abs(total - sec) < 1e-6, `Expected ${sec}s, got ${total}s for ${st.id}`);
        assert.ok(Math.abs(teaser.totalSeconds - sec) < 1e-6);

        for (const shot of teaser.shots) {
          assert.ok(shot.durationSec >= 0.5);
          assert.ok(Number.isFinite(shot.startYaw) && Number.isFinite(shot.endYaw));
          const pitchMin = shot.cameraMode === 'personPov' ? -35 : 2;
          const pitchMax = shot.cameraMode === 'personPov' ? 45 : 84;
          assert.ok(shot.startPitch >= pitchMin && shot.startPitch <= pitchMax);
          assert.ok(shot.endPitch >= pitchMin && shot.endPitch <= pitchMax);
          assert.ok(shot.startZoom >= 0.45 && shot.startZoom <= 3);
          assert.ok(shot.endZoom >= 0.45 && shot.endZoom <= 3);
          if (spec === minimalSpec) {
            assert.notEqual(shot.sceneAction, 'xrayOn');
          }
        }
      }
    }
  }
});

test('generateAutoTeaser clamps out-of-range durations cleanly', () => {
  const low = generateAutoTeaser({ totalSeconds: 1, style: 'showcase' });
  assert.equal(getSequenceDuration(low.shots), MIN_TEASER_SECONDS);

  const high = generateAutoTeaser({ totalSeconds: 120, style: 'showcase' });
  assert.equal(getSequenceDuration(high.shots), MAX_TEASER_SECONDS);
});

test('turntable style creates seamless continuous 360-degree camera rotation', () => {
  const teaser = generateAutoTeaser({ totalSeconds: 12, style: 'turntable' });
  const shots = teaser.shots;
  assert.ok(shots.length >= 3);
  for (let i = 0; i < shots.length - 1; i++) {
    assert.ok(Math.abs(shots[i].endYaw - shots[i + 1].startYaw) < 1e-6);
  }
  const span = shots[shots.length - 1].endYaw - shots[0].startYaw;
  assert.ok(Math.abs(span - 360) < 1e-6);
});

test('movie doors follow elevation order and keep internal drawers retracted', async () => {
  const v4 = JSON.parse(await readFile(new URL('../private/primary-bedroom-joinery-v4.json', import.meta.url), 'utf8'));
  const linea = JSON.parse(await readFile(new URL('../examples/linea.json', import.meta.url), 'utf8'));

  const v4Order = getOrderedWaveJoints(v4);
  assert.equal(v4Order.length, 10);
  assert.equal(v4Order[0], 'a-door-1');
  const d3Idx = v4Order.indexOf('b-door-3');
  const fridgeIdx = v4Order.indexOf('mini-fridge-door');
  assert.ok(d3Idx >= 0 && fridgeIdx === d3Idx + 1, `Expected mini-fridge-door right after b-door-3 in ${v4Order.join(', ')}`);
  assert.equal(v4Order[v4Order.length - 1], 'b-door-5');

  const lineaOrder = getOrderedWaveJoints(linea);
  assert.deepEqual(lineaOrder, ['door']);
  assert.deepEqual(getOrderedWaveJoints({ joints: [{ id: 'drawer', type: 'slide' }] }), ['drawer']);
});

test('generateRandomTeaser varies flows, never repeats adjacent moves, and preserves exact seconds', async () => {
  const linea = JSON.parse(await readFile(new URL('../examples/linea.json', import.meta.url), 'utf8'));
  const minimal = { name: 'Plain block', joints: [], switches: [] };

  let seedA = 0.17;
  const rngA = () => { seedA = (seedA * 9301 + 49297) % 233280; return seedA / 233280; };
  let seedB = 0.73;
  const rngB = () => { seedB = (seedB * 9301 + 49297) % 233280; return seedB / 233280; };

  const resA = generateRandomTeaser({ totalSeconds: 14, spec: linea, rng: rngA });
  const resB = generateRandomTeaser({ totalSeconds: 14, spec: linea, rng: rngB });
  assert.equal(resA.style, 'random');
  assert.ok(Math.abs(getSequenceDuration(resA.shots) - 14) < 1e-6);
  assert.ok(Math.abs(getSequenceDuration(resB.shots) - 14) < 1e-6);

  for (let i = 0; i < resA.shots.length - 1; i++) {
    assert.notEqual(resA.shots[i].animation, resA.shots[i + 1].animation);
  }
  assert.notDeepEqual(resA.shots.map(s => s.animation), resB.shots.map(s => s.animation));

  const resMin = generateRandomTeaser({ totalSeconds: 10, spec: minimal, rng: rngA });
  for (const s of resMin.shots) {
    assert.notEqual(s.sceneAction, 'xrayOn');
  }
});

test('all movie styles and single-shot movies start closed, reveal the doors, and end closed', () => {
  const spec = { joints: [{ id: 'door', type: 'hinge' }] };
  const sequences = [
    ...TEASER_STYLES.map(({ id }) => generateAutoTeaser({ totalSeconds: 12, style: id, spec }).shots),
    generateRandomTeaser({ totalSeconds: 3, spec, rng: () => .4 }).shots,
    [createShotFromPreset('heroOrbit', { durationSec: .5 })]
  ];
  for (const shots of sequences) {
    const duration = getSequenceDuration(shots);
    const at = fraction => evaluateMovieTimeline(shots, duration * fraction).doorProgress;
    assert.equal(at(0), 0, 'first frame must start with every door closed');
    assert.ok(at(.23) > 0 && at(.23) < 1, 'opening must take time');
    assert.equal(at(.5), 1, 'middle holds the doors open');
    assert.ok(at(.77) > 0 && at(.77) < 1, 'closing must take time');
    assert.equal(at(1), 0, 'last frame must end with every door closed');
    let prev = Array(6).fill(0);
    for (let step = 0; step <= 500; step++) {
      const t = step / 500;
      const frame = evaluateMovieTimeline(shots, duration * t);
      const pose = prev.map((_, i) => movieJointOpening(frame.doorProgress, i, prev.length));
      if (pose.some(v => v > 0)) assert.equal(frame.fadeAlpha, 1, 'door motion stays visible through the fades');
      assert.ok(pose.filter(v => v > 0 && v < 1).length <= 1, 'only one door may be in motion');
      assert.ok(pose.every((v, i) => step <= 250 ? v >= prev[i] : v <= prev[i]), 'no door changes direction during a wave');
      assert.ok(pose.every((v, i) => i === 0 || pose[i-1] >= v), 'close in reverse opening order');
      prev = pose;
    }
  }
});

test('evaluateMovieTimeline supports near camera flows, personPov cameraMode, and localProgress', () => {
  assert.equal(evaluateMovieTimeline([], 0), null);

  const shots = [
    createShotFromPreset('turntable360', { durationSec: 10 }),
    createShotFromPreset('personPov', { durationSec: 5 }),
    createShotFromPreset('nearInspect', { durationSec: 4 })
  ];
  const atStart = evaluateMovieTimeline(shots, 0);
  assert.equal(atStart.shotIndex, 0);
  assert.equal(atStart.cameraMode, 'orbit');
  assert.equal(atStart.yawDeg, 24);
  assert.equal(atStart.fadeAlpha, 0);

  const atQuarterSpin = evaluateMovieTimeline(shots, 5);
  assert.equal(atQuarterSpin.shotIndex, 0);
  assert.ok(Math.abs(atQuarterSpin.yawDeg - 204) < 1e-6);
  assert.equal(atQuarterSpin.fadeAlpha, 1);

  const inPov = evaluateMovieTimeline(shots, 12.5);
  assert.equal(inPov.shotIndex, 1);
  assert.equal(inPov.cameraMode, 'personPov');
  assert.ok(Math.abs(inPov.localProgress - 0.5) < 1e-6);

  const inNear = evaluateMovieTimeline(shots, 17);
  assert.equal(inNear.shotIndex, 2);
  assert.equal(inNear.cameraMode, 'orbit');
  assert.ok(inNear.zoom >= 1.75 && inNear.zoom <= 2.15);

  const atEnd = evaluateMovieTimeline(shots, 999);
  assert.equal(atEnd.shotIndex, 2);
  assert.equal(atEnd.totalT, 19);
  assert.equal(atEnd.fadeAlpha, 0);
});

test('muxAvcToMp4 builds valid ISO-BMFF MP4 boxes with accurate chunk offsets', () => {
  const sample0 = new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x65, 0x88]);
  const sample1 = new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x41, 0x9a]);
  const avcConfig = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x04, 0x67, 0x64, 0x00, 0x28, 0x01, 0x00, 0x02, 0x68, 0xee]);

  const mp4 = muxAvcToMp4({
    width: 1280,
    height: 720,
    fps: 30,
    avcDecoderConfig: avcConfig,
    samples: [
      { data: sample0, durationUs: 33333, isKey: true },
      { data: sample1, durationUs: 33333, isKey: false }
    ]
  });

  const view = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
  const tagAt = off => String.fromCharCode(mp4[off], mp4[off + 1], mp4[off + 2], mp4[off + 3]);

  // Top-level boxes: ftyp -> mdat -> moov
  let off = 0;
  const topBoxes = [];
  while (off < mp4.byteLength) {
    const size = view.getUint32(off, false);
    const name = tagAt(off + 4);
    assert.ok(size >= 8);
    topBoxes.push({ name, offset: off, size });
    off += size;
  }
  assert.equal(off, mp4.byteLength);
  assert.deepEqual(topBoxes.map(b => b.name), ['ftyp', 'mdat', 'moov']);

  // Verify sample payloads sit right inside mdat at firstSampleOffset
  const firstSampleOff = topBoxes[1].offset + 8;
  assert.deepEqual(mp4.slice(firstSampleOff, firstSampleOff + sample0.length), sample0);
  assert.deepEqual(mp4.slice(firstSampleOff + sample0.length, firstSampleOff + sample0.length + sample1.length), sample1);

  // Verify required atoms exist inside moov
  const asciiAll = Array.from(mp4, b => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
  for (const atom of ['mvhd', 'trak', 'tkhd', 'mdia', 'mdhd', 'hdlr', 'minf', 'vmhd', 'stbl', 'stsd', 'avc1', 'avcC', 'pasp', 'stts', 'stss', 'stsc', 'stsz', 'stco']) {
    assert.ok(asciiAll.includes(atom), `Expected MP4 atom "${atom}"`);
  }
});

test('createShotFromCameraPose captures custom shot centered near current pose', () => {
  const shot = createShotFromCameraPose({ yawDeg: -40, pitchDeg: 22, zoom: 1.4 });
  assert.equal(shot.animation, 'custom');
  assert.equal(shot.startYaw, -52);
  assert.equal(shot.endYaw, -28);
  assert.equal(shot.startPitch, 22);
  assert.equal(shot.endPitch, 22);
  assert.ok(shot.endZoom > shot.startZoom);
});

test('distributeDurations hits exact target sum even with uneven weights', () => {
  const out = distributeDurations([1.15, 1.25, 0.9, 1.05, 1.1], 17.3);
  const sum = out.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 17.3) < 1e-6);
});

test('movie presets, styles, and scene actions have Hebrew and English translations', () => {
  const keys = [
    ...CAMERA_ANIMATIONS.map(a => a.labelKey),
    ...TEASER_STYLES.map(s => s.labelKey),
    ...SCENE_ACTIONS.map(a => a.labelKey)
  ];
  for (const k of keys) {
    assert.ok(STRINGS.he[k], `Missing he string for ${k}`);
    assert.ok(STRINGS.en[k], `Missing en string for ${k}`);
  }
});
