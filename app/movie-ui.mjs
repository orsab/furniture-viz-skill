import {
  CAMERA_ANIMATIONS,
  MAX_SHOT_SECONDS,
  MAX_TEASER_SECONDS,
  MIN_SHOT_SECONDS,
  MIN_TEASER_SECONDS,
  SCENE_ACTIONS,
  TEASER_STYLES,
  getCameraPreset,
  getSequenceDuration
} from './movie.mjs';

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

const QUICK_SECONDS = [5, 10, 15, 30];

const EASING_KEYS = [
  { id: 'easeInOutCubic', labelKey: 'movieEaseSmooth' },
  { id: 'easeOutCubic', labelKey: 'movieEaseOut' },
  { id: 'linear', labelKey: 'movieEaseLinear' }
];

const formatSec = val => {
  const n = Math.max(0, Number(val) || 0);
  const mins = Math.floor(n / 60);
  const secs = (n % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${secs}`;
};

export function mountMoviePanel(host, spec, initialTr, ctrl) {
  let tr = initialTr;
  let teaserSeconds = ctrl.getTeaserSeconds?.() ?? 12;
  let teaserStyle = ctrl.getTeaserStyle?.() ?? 'showcase';

  const hasJoints = (spec?.joints?.length ?? 0) > 0;
  const hasXray = spec?.joints?.some(j => j.type === 'hinge' || j.type === 'flap') ?? false;
  const hasLights = spec?.switches?.some(s => Boolean(s.light)) ?? false;

  const isActionApplicable = actionId => {
    if ((actionId === 'openDoors' || actionId === 'closeDoors' || actionId === 'openDoorsWave' || actionId === 'closeDoorsWave') && !hasJoints) return false;
    if (actionId === 'xrayOn' && !hasXray) return false;
    if (actionId === 'eveningLights' && !hasLights && !spec?.switches?.length) return true;
    return true;
  };

  let scrubInput = null;
  let timeReadout = null;
  let shotBadge = null;
  let previewBtn = null;
  let recordBtn = null;
  let shotCards = [];

  function syncPlayback() {
    const shots = ctrl.getShots();
    const total = getSequenceDuration(shots);
    const cur = Math.max(0, Math.min(total, ctrl.getTime()));
    const playing = ctrl.isPlaying();
    const recording = ctrl.isRecording();
    const activeIdx = ctrl.getActiveShotIndex();

    if (scrubInput) {
      scrubInput.max = String(Math.max(0.1, total));
      scrubInput.value = String(cur);
      scrubInput.disabled = shots.length === 0 || recording;
    }
    if (timeReadout) {
      timeReadout.textContent = `${formatSec(cur)} / ${formatSec(total)}`;
    }
    if (shotBadge) {
      shotBadge.textContent = shots.length > 0
        ? tr.t('movieShotBadge', { current: Math.min(shots.length, Math.max(1, activeIdx + 1)), total: shots.length })
        : tr.t('movieNoShotsShort');
    }
    if (previewBtn) {
      previewBtn.textContent = playing ? `■ ${tr.t('movieStop')}` : `▶ ${tr.t('moviePreview')}`;
      previewBtn.setAttribute('aria-pressed', String(playing));
      previewBtn.disabled = shots.length === 0 || recording;
    }
    if (recordBtn) {
      recordBtn.textContent = recording
        ? `■ ${ctrl.getRecordProgressText?.() || tr.t('movieRecording')}`
        : `● ${tr.t('movieRecord')}`;
      recordBtn.dataset.recording = String(recording);
      recordBtn.setAttribute('aria-pressed', String(recording));
      recordBtn.disabled = shots.length === 0;
    }
    shotCards.forEach((card, i) => {
      card.classList.toggle('is-active', (playing || recording || cur > 0) && i === activeIdx);
    });
  }

  function render() {
    host.replaceChildren();
    shotCards = [];

    const panel = el('div', 'movie-panel');
    const shots = ctrl.getShots();
    const total = getSequenceDuration(shots);
    const isBusy = ctrl.isPlaying() || ctrl.isRecording();

    // 1. Automatic Teaser Generator Card
    const teaserCard = el('section', 'movie-card');
    const tHead = el('div', 'movie-card-head');
    tHead.append(el('h3', null, tr.t('movieTeaserTitle')));
    teaserCard.append(tHead, el('p', 'hint', tr.t('movieTeaserHint')));

    const chipRow = el('div', 'movie-sec-chips');
    for (const sec of QUICK_SECONDS) {
      const chip = el('button', 'chip-button', `${sec}${tr.t('movieSecShort')}`);
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(Math.abs(teaserSeconds - sec) < 0.05));
      chip.disabled = ctrl.isRecording();
      chip.addEventListener('click', () => {
        teaserSeconds = sec;
        ctrl.generateTeaser(teaserSeconds, teaserStyle);
        render();
      });
      chipRow.append(chip);
    }
    teaserCard.append(chipRow);

    const teaserGrid = el('div', 'movie-sec-row');
    const durLabel = el('label', 'field movie-field-compact');
    durLabel.append(el('span', 'field-title', tr.t('movieDurationLabel')));
    const durWrap = el('div', 'movie-input-unit');
    const durInput = el('input');
    durInput.type = 'number';
    durInput.min = String(MIN_TEASER_SECONDS);
    durInput.max = String(MAX_TEASER_SECONDS);
    durInput.step = '1';
    durInput.value = String(teaserSeconds);
    durInput.disabled = ctrl.isRecording();
    durInput.addEventListener('change', () => {
      const v = Math.max(MIN_TEASER_SECONDS, Math.min(MAX_TEASER_SECONDS, Number(durInput.value) || 12));
      teaserSeconds = Math.round(v * 10) / 10;
      durInput.value = String(teaserSeconds);
      for (const b of chipRow.querySelectorAll('button')) {
        b.setAttribute('aria-pressed', String(Math.abs(teaserSeconds - parseFloat(b.textContent)) < 0.05));
      }
    });
    durWrap.append(durInput, el('span', 'suffix', tr.t('movieSecondsUnit')));
    durLabel.append(durWrap);

    const styleLabel = el('label', 'field movie-field-compact');
    styleLabel.append(el('span', 'field-title', tr.t('movieStyleLabel')));
    const styleSel = el('select');
    styleSel.disabled = ctrl.isRecording();
    for (const st of TEASER_STYLES) styleSel.add(new Option(tr.t(st.labelKey), st.id));
    styleSel.value = teaserStyle;
    styleSel.addEventListener('change', () => { teaserStyle = styleSel.value; });
    styleLabel.append(styleSel);
    teaserGrid.append(durLabel, styleLabel);
    teaserCard.append(teaserGrid);

    const genRow = el('div', 'movie-gen-row');
    const genBtn = el('button', 'primary movie-gen-btn', tr.t('movieGenerateBtn'));
    genBtn.type = 'button';
    genBtn.disabled = ctrl.isRecording();
    genBtn.addEventListener('click', () => {
      const v = Math.max(MIN_TEASER_SECONDS, Math.min(MAX_TEASER_SECONDS, Number(durInput.value) || teaserSeconds));
      teaserSeconds = Math.round(v * 10) / 10;
      ctrl.generateTeaser(teaserSeconds, teaserStyle);
      render();
    });
    const rndBtn = el('button', 'movie-rnd-btn', `🎲 ${tr.t('movieRandomBtn')}`);
    rndBtn.type = 'button';
    rndBtn.disabled = ctrl.isRecording();
    rndBtn.addEventListener('click', () => {
      const v = Math.max(MIN_TEASER_SECONDS, Math.min(MAX_TEASER_SECONDS, Number(durInput.value) || teaserSeconds));
      teaserSeconds = Math.round(v * 10) / 10;
      ctrl.generateRandomTeaser?.(teaserSeconds);
      render();
    });
    genRow.append(genBtn, rndBtn);
    teaserCard.append(genRow);
    panel.append(teaserCard);

    // 2. Playback & Video Recording Card
    const transportCard = el('section', 'movie-card');
    const trBtns = el('div', 'movie-transport');
    previewBtn = el('button', null, '');
    previewBtn.type = 'button';
    previewBtn.addEventListener('click', () => {
      if (ctrl.isPlaying()) ctrl.stop();
      else ctrl.play();
    });

    recordBtn = el('button', 'movie-rec-btn', '');
    recordBtn.type = 'button';
    recordBtn.addEventListener('click', () => {
      if (ctrl.isRecording()) ctrl.stopRecording();
      else ctrl.record();
    });
    trBtns.append(previewBtn, recordBtn);
    transportCard.append(trBtns);

    const timeline = el('div', 'movie-timeline');
    scrubInput = el('input', 'range');
    scrubInput.type = 'range';
    scrubInput.min = '0';
    scrubInput.max = String(Math.max(0.1, total));
    scrubInput.step = '0.05';
    scrubInput.setAttribute('aria-label', tr.t('movieTimelineLabel'));
    scrubInput.addEventListener('input', () => {
      ctrl.seek(Number(scrubInput.value) || 0);
    });
    const timeRow = el('div', 'movie-time-row');
    timeReadout = el('span', 'movie-timecode');
    shotBadge = el('span', 'movie-shot-badge');
    timeRow.append(timeReadout, shotBadge);
    timeline.append(scrubInput, timeRow);
    transportCard.append(timeline);

    const exportRow = el('div', 'movie-export-opts');
    const fmtLabel = el('label', 'field movie-field-compact');
    fmtLabel.append(el('span', 'field-title', tr.t('movieFormatLabel')));
    const fmtSel = el('select');
    fmtSel.disabled = isBusy;
    fmtSel.add(new Option(tr.t('movieFormatMp4'), 'mp4'));
    fmtSel.add(new Option(tr.t('movieFormatWebm'), 'webm'));
    fmtSel.value = ctrl.getFormat?.() ?? 'mp4';
    fmtSel.addEventListener('change', () => ctrl.setFormat?.(fmtSel.value));
    fmtLabel.append(fmtSel);

    const resLabel = el('label', 'field movie-field-compact');
    resLabel.append(el('span', 'field-title', tr.t('movieResolution')));
    const resSel = el('select');
    resSel.disabled = isBusy;
    resSel.add(new Option(tr.t('movieRes720'), '720p'));
    resSel.add(new Option(tr.t('movieRes1080'), '1080p'));
    resSel.value = ctrl.getResolution?.() ?? '720p';
    resSel.addEventListener('change', () => ctrl.setResolution?.(resSel.value));
    resLabel.append(resSel);

    const ovLabel = el('label', 'check-row movie-ov-check');
    const ovBox = el('input');
    ovBox.type = 'checkbox';
    ovBox.checked = ctrl.getIncludeOverlay?.() ?? true;
    ovBox.disabled = isBusy;
    ovBox.addEventListener('change', () => ctrl.setIncludeOverlay?.(ovBox.checked));
    ovLabel.append(ovBox, el('span', null, tr.t('movieOverlayLabel')));
    exportRow.append(fmtLabel, resLabel);
    transportCard.append(exportRow, ovLabel);
    panel.append(transportCard);

    // 3. Sequence Editor
    const seqCard = el('section', 'movie-seq');
    const seqHead = el('div', 'movie-seq-head');
    const titleWrap = el('div', 'movie-seq-title');
    titleWrap.append(
      el('h3', null, tr.t('movieSequenceTitle')),
      el('span', 'muted movie-total-pill', tr.t('movieTotalLabel', { sec: total.toFixed(1) }))
    );
    const seqActions = el('div', 'movie-seq-actions');
    const addBtn = el('button', 'chip-button', tr.t('movieAddShot'));
    addBtn.type = 'button';
    addBtn.disabled = isBusy;
    addBtn.addEventListener('click', () => {
      ctrl.addPresetShot('heroOrbit');
      render();
    });
    const capBtn = el('button', 'chip-button', tr.t('movieCaptureView'));
    capBtn.type = 'button';
    capBtn.disabled = isBusy;
    capBtn.addEventListener('click', () => {
      ctrl.captureViewAsShot();
      render();
    });
    seqActions.append(addBtn, capBtn);
    seqHead.append(titleWrap, seqActions);
    seqCard.append(seqHead);

    if (shots.length === 0) {
      seqCard.append(el('p', 'hint', tr.t('movieEmptySequence')));
    } else {
      shots.forEach((shot, index) => {
        const card = el('article', 'movie-shot');
        shotCards.push(card);

        const sHead = el('div', 'movie-shot-head');
        const jumpBtn = el('button', 'movie-shot-num', `#${index + 1}`);
        jumpBtn.type = 'button';
        jumpBtn.disabled = isBusy;
        jumpBtn.title = tr.t('movieJumpToShot');
        jumpBtn.addEventListener('click', () => ctrl.seekToShot(index));

        const tools = el('div', 'movie-shot-tools');
        const mkTool = (txt, label, disabled, fn) => {
          const b = el('button', 'movie-tool-btn', txt);
          b.type = 'button';
          b.disabled = disabled || isBusy;
          b.title = label;
          b.setAttribute('aria-label', label);
          b.addEventListener('click', () => { fn(); render(); });
          return b;
        };
        tools.append(
          mkTool('↑', tr.t('movieMoveUp'), index === 0, () => ctrl.moveShot(index, -1)),
          mkTool('↓', tr.t('movieMoveDown'), index === shots.length - 1, () => ctrl.moveShot(index, 1)),
          mkTool('+', tr.t('movieDuplicate'), false, () => ctrl.duplicateShot(index)),
          mkTool('×', tr.t('movieDelete'), false, () => ctrl.deleteShot(index))
        );
        sHead.append(jumpBtn, tools);
        card.append(sHead);

        const grid = el('div', 'movie-shot-grid');
        // Camera move selector
        const animLab = el('label', 'field movie-field-compact');
        animLab.append(el('span', 'field-title', tr.t('movieCamMove')));
        const animSel = el('select');
        animSel.disabled = isBusy;
        for (const a of CAMERA_ANIMATIONS) animSel.add(new Option(tr.t(a.labelKey), a.id));
        animSel.value = shot.animation;
        animSel.addEventListener('change', () => {
          const preset = getCameraPreset(animSel.value);
          ctrl.updateShot(index, {
            animation: preset.id,
            cameraMode: preset.cameraMode || 'orbit',
            startYaw: preset.startYaw,
            endYaw: preset.endYaw,
            startPitch: preset.startPitch,
            endPitch: preset.endPitch,
            startZoom: preset.startZoom,
            endZoom: preset.endZoom,
            easing: preset.easing
          });
          render();
        });
        animLab.append(animSel);

        // Duration seconds
        const secLab = el('label', 'field movie-field-compact');
        secLab.append(el('span', 'field-title', tr.t('movieShotSec')));
        const secInp = el('input');
        secInp.type = 'number';
        secInp.min = String(MIN_SHOT_SECONDS);
        secInp.max = String(MAX_SHOT_SECONDS);
        secInp.step = '0.5';
        secInp.value = String(shot.durationSec);
        secInp.disabled = isBusy;
        secInp.addEventListener('change', () => {
          const v = Math.max(MIN_SHOT_SECONDS, Math.min(MAX_SHOT_SECONDS, Number(secInp.value) || shot.durationSec));
          ctrl.updateShot(index, { durationSec: Math.round(v * 10) / 10 });
          render();
        });
        secLab.append(secInp);
        grid.append(animLab, secLab);
        card.append(grid);

        // Scene action
        const actLab = el('label', 'field movie-field-compact');
        actLab.append(el('span', 'field-title', tr.t('movieSceneAction')));
        const actSel = el('select');
        actSel.disabled = isBusy;
        for (const act of SCENE_ACTIONS) {
          if (!isActionApplicable(act.id)) continue;
          actSel.add(new Option(tr.t(act.labelKey), act.id));
        }
        actSel.value = shot.sceneAction;
        actSel.addEventListener('change', () => {
          ctrl.updateShot(index, { sceneAction: actSel.value });
        });
        actLab.append(actSel);
        card.append(actLab);

        // Fine-tune keyframes collapsible
        const kf = el('details', 'movie-keyframes');
        kf.append(el('summary', null, tr.t('movieKeyframes')));
        const kfBody = el('div', 'movie-kf-body');

        const easeLab = el('label', 'field movie-field-compact');
        easeLab.append(el('span', 'field-title', tr.t('movieEasing')));
        const easeSel = el('select');
        easeSel.disabled = isBusy;
        for (const ez of EASING_KEYS) easeSel.add(new Option(tr.t(ez.labelKey), ez.id));
        easeSel.value = shot.easing;
        easeSel.addEventListener('change', () => ctrl.updateShot(index, { easing: easeSel.value }));
        easeLab.append(easeSel);
        kfBody.append(easeLab);

        const kfGrid = el('div', 'movie-kf-grid');
        const addNum = (labelTxt, val, min, max, step, key) => {
          const l = el('label', 'movie-kf-num');
          l.append(el('span', null, labelTxt));
          const inp = el('input');
          inp.type = 'number';
          inp.min = String(min);
          inp.max = String(max);
          inp.step = String(step);
          inp.value = String(val);
          inp.disabled = isBusy;
          inp.addEventListener('change', () => {
            const num = Number(inp.value);
            if (!Number.isFinite(num)) return;
            ctrl.updateShot(index, { [key]: num, animation: 'custom' });
            render();
          });
          l.append(inp);
          kfGrid.append(l);
        };
        const pitchMin = shot.cameraMode === 'personPov' || shot.animation === 'personPov' ? -35 : 2;
        const pitchMax = shot.cameraMode === 'personPov' || shot.animation === 'personPov' ? 45 : 84;
        addNum(`${tr.t('movieStartAngles')} · ${tr.t('movieYaw')}`, shot.startYaw, -720, 720, 1, 'startYaw');
        addNum(`${tr.t('movieEndAngles')} · ${tr.t('movieYaw')}`, shot.endYaw, -720, 720, 1, 'endYaw');
        addNum(`${tr.t('movieStartAngles')} · ${tr.t('moviePitch')}`, shot.startPitch, pitchMin, pitchMax, 1, 'startPitch');
        addNum(`${tr.t('movieEndAngles')} · ${tr.t('moviePitch')}`, shot.endPitch, pitchMin, pitchMax, 1, 'endPitch');
        addNum(`${tr.t('movieStartAngles')} · ${tr.t('movieZoom')}`, shot.startZoom, 0.45, 3, 0.05, 'startZoom');
        addNum(`${tr.t('movieEndAngles')} · ${tr.t('movieZoom')}`, shot.endZoom, 0.45, 3, 0.05, 'endZoom');
        kfBody.append(kfGrid);

        const kfActions = el('div', 'movie-kf-actions');
        const capStart = el('button', 'chip-button', tr.t('movieCaptureStart'));
        capStart.type = 'button';
        capStart.disabled = isBusy;
        capStart.addEventListener('click', () => {
          ctrl.capturePoseIntoShot(index, 'start');
          render();
        });
        const capEnd = el('button', 'chip-button', tr.t('movieCaptureEnd'));
        capEnd.type = 'button';
        capEnd.disabled = isBusy;
        capEnd.addEventListener('click', () => {
          ctrl.capturePoseIntoShot(index, 'end');
          render();
        });
        kfActions.append(capStart, capEnd);
        kfBody.append(kfActions);

        kf.append(kfBody);
        card.append(kf);
        seqCard.append(card);
      });
    }

    panel.append(seqCard);
    host.append(panel);
    syncPlayback();
  }

  render();

  return {
    sync: render,
    syncPlayback,
    setTranslator(nextTr) {
      tr = nextTr;
      render();
    }
  };
}
