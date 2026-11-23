import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  CAMERA_ANIMATIONS,
  MAX_TEASER_SECONDS,
  MIN_TEASER_SECONDS,
  SCENE_ACTIONS,
  TEASER_STYLES,
  createShotFromCameraPose,
  createShotFromPreset,
  distributeDurations,
  evaluateMovieTimeline,
  generateAutoTeaser,
  getSequenceDuration
} from '../app/movie.mjs';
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
          assert.ok(shot.startPitch >= 2 && shot.startPitch <= 84);
          assert.ok(shot.endPitch >= 2 && shot.endPitch <= 84);
          assert.ok(shot.startZoom >= 0.45 && shot.startZoom <= 3);
          assert.ok(shot.endZoom >= 0.45 && shot.endZoom <= 3);
          if (spec === minimalSpec) {
            assert.notEqual(shot.sceneAction, 'openDoors');
            assert.notEqual(shot.sceneAction, 'closeDoors');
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

test('evaluateMovieTimeline smoothly interpolates camera angles, fades, and 360 spin', () => {
  assert.equal(evaluateMovieTimeline([], 0), null);

  const shots = [
    createShotFromPreset('turntable360', { durationSec: 10 }),
    createShotFromPreset('dollyIn', { durationSec: 5 })
  ];
  const atStart = evaluateMovieTimeline(shots, 0);
  assert.equal(atStart.shotIndex, 0);
  assert.equal(atStart.yawDeg, 24);
  assert.equal(atStart.fadeAlpha, 0);

  const atQuarterSpin = evaluateMovieTimeline(shots, 5);
  assert.equal(atQuarterSpin.shotIndex, 0);
  assert.ok(Math.abs(atQuarterSpin.yawDeg - 204) < 1e-6);
  assert.equal(atQuarterSpin.fadeAlpha, 1);

  const inSecondShot = evaluateMovieTimeline(shots, 12.5);
  assert.equal(inSecondShot.shotIndex, 1);
  assert.ok(inSecondShot.zoom > 1.0 && inSecondShot.zoom < 1.38);

  const atEnd = evaluateMovieTimeline(shots, 999);
  assert.equal(atEnd.shotIndex, 1);
  assert.equal(atEnd.totalT, 15);
  assert.equal(atEnd.fadeAlpha, 0);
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
