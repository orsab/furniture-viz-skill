function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new Error('Expected Uint8Array, ArrayBufferView, or ArrayBuffer.');
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
}

function asciiBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

function u16(val) {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, val >>> 0, false);
  return b;
}

function u32(val) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, false);
  return b;
}

function i32(val) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, val | 0, false);
  return b;
}

function box(type, ...parts) {
  const payload = parts.length === 1 ? parts[0] : concatBytes(parts);
  const size = 8 + payload.byteLength;
  return concatBytes([u32(size), asciiBytes(type), payload]);
}

function fullBox(type, version, flags, ...parts) {
  const vf = ((version & 0xff) << 24) | (flags & 0xffffff);
  return box(type, u32(vf), ...parts);
}

const UNITY_MATRIX = concatBytes([
  i32(0x00010000), i32(0), i32(0),
  i32(0), i32(0x00010000), i32(0),
  i32(0), i32(0), i32(0x40000000)
]);

/**
 * Minimal, zero-dependency ISO-BMFF (.mp4) muxer for H.264/AVC WebCodecs bitstreams.
 */
export function muxAvcToMp4({ width, height, fps = 30, avcDecoderConfig, samples }) {
  const w = Math.round(Number(width));
  const h = Math.round(Number(height));
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) {
    throw new Error('MP4 muxer requires positive width and height.');
  }
  const safeFps = Number.isFinite(Number(fps)) && Number(fps) > 0 ? Number(fps) : 30;
  const avcCData = toUint8Array(avcDecoderConfig);
  if (avcCData.byteLength === 0) {
    throw new Error('MP4 muxer requires non-empty avcDecoderConfig.');
  }
  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Error('MP4 muxer requires at least one encoded video sample.');
  }

  const timescale = 90000;
  const defaultDelta = Math.max(1, Math.round(timescale / safeFps));

  const sampleBuffers = [];
  const deltas = [];
  const keyIndices = [];
  let totalDuration = 0;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const bytes = toUint8Array(s.data);
    sampleBuffers.push(bytes);
    const delta = Number.isFinite(Number(s.durationUs)) && Number(s.durationUs) > 0
      ? Math.max(1, Math.round((Number(s.durationUs) * timescale) / 1_000_000))
      : defaultDelta;
    deltas.push(delta);
    totalDuration += delta;
    if (s.isKey) keyIndices.push(i + 1);
  }
  if (keyIndices.length === 0) keyIndices.push(1);

  const ftyp = box(
    'ftyp',
    asciiBytes('isom'),
    u32(0x00000200),
    asciiBytes('isomiso2avc1mp41')
  );

  const mdatPayload = concatBytes(sampleBuffers);
  const mdat = box('mdat', mdatPayload);

  // Offsets start immediately after ftyp + 8-byte mdat header.
  const firstSampleOffset = ftyp.byteLength + 8;
  const sampleOffsets = new Uint32Array(sampleBuffers.length);
  const sampleSizes = new Uint32Array(sampleBuffers.length);
  let cursor = firstSampleOffset;
  for (let i = 0; i < sampleBuffers.length; i++) {
    sampleOffsets[i] = cursor;
    sampleSizes[i] = sampleBuffers[i].byteLength;
    cursor += sampleBuffers[i].byteLength;
  }

  const mvhd = fullBox(
    'mvhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(totalDuration),
    u32(0x00010000),
    u16(0x0100),
    u16(0),
    new Uint8Array(8),
    UNITY_MATRIX,
    new Uint8Array(24),
    u32(2)
  );

  const tkhd = fullBox(
    'tkhd',
    0,
    0x000003,
    u32(0),
    u32(0),
    u32(1),
    u32(0),
    u32(totalDuration),
    new Uint8Array(8),
    u16(0),
    u16(0),
    u16(0),
    u16(0),
    UNITY_MATRIX,
    u32((w << 16) >>> 0),
    u32((h << 16) >>> 0)
  );

  const mdhd = fullBox(
    'mdhd',
    0,
    0,
    u32(0),
    u32(0),
    u32(timescale),
    u32(totalDuration),
    u16(0x55c4),
    u16(0)
  );

  const hdlr = fullBox(
    'hdlr',
    0,
    0,
    u32(0),
    asciiBytes('vide'),
    new Uint8Array(12),
    asciiBytes('VideoHandler\0')
  );

  const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));
  const drefUrl = fullBox('url ', 0, 1);
  const dinf = box('dinf', fullBox('dref', 0, 0, u32(1), drefUrl));

  const avcC = box('avcC', avcCData);
  const pasp = box('pasp', u32(1), u32(1));
  const avc1 = box(
    'avc1',
    new Uint8Array(6),
    u16(1),
    new Uint8Array(16),
    u16(w),
    u16(h),
    u32(0x00480000),
    u32(0x00480000),
    u32(0),
    u16(1),
    new Uint8Array(32),
    u16(0x0018),
    u16(0xffff),
    avcC,
    pasp
  );
  const stsd = fullBox('stsd', 0, 0, u32(1), avc1);

  // Run-length encode stts entries.
  const sttsRuns = [];
  for (const d of deltas) {
    const last = sttsRuns[sttsRuns.length - 1];
    if (last && last.delta === d) last.count++;
    else sttsRuns.push({ count: 1, delta: d });
  }
  const sttsBody = new Uint8Array(4 + sttsRuns.length * 8);
  const sttsView = new DataView(sttsBody.buffer);
  sttsView.setUint32(0, sttsRuns.length, false);
  for (let i = 0; i < sttsRuns.length; i++) {
    sttsView.setUint32(4 + i * 8, sttsRuns[i].count, false);
    sttsView.setUint32(8 + i * 8, sttsRuns[i].delta, false);
  }
  const stts = fullBox('stts', 0, 0, sttsBody);

  const stssBody = new Uint8Array(4 + keyIndices.length * 4);
  const stssView = new DataView(stssBody.buffer);
  stssView.setUint32(0, keyIndices.length, false);
  for (let i = 0; i < keyIndices.length; i++) stssView.setUint32(4 + i * 4, keyIndices[i], false);
  const stss = fullBox('stss', 0, 0, stssBody);

  const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));

  const stszBody = new Uint8Array(8 + sampleSizes.length * 4);
  const stszView = new DataView(stszBody.buffer);
  stszView.setUint32(0, 0, false);
  stszView.setUint32(4, sampleSizes.length, false);
  for (let i = 0; i < sampleSizes.length; i++) stszView.setUint32(8 + i * 4, sampleSizes[i], false);
  const stsz = fullBox('stsz', 0, 0, stszBody);

  const stcoBody = new Uint8Array(4 + sampleOffsets.length * 4);
  const stcoView = new DataView(stcoBody.buffer);
  stcoView.setUint32(0, sampleOffsets.length, false);
  for (let i = 0; i < sampleOffsets.length; i++) stcoView.setUint32(4 + i * 4, sampleOffsets[i], false);
  const stco = fullBox('stco', 0, 0, stcoBody);

  const stbl = box('stbl', stsd, stts, stss, stsc, stsz, stco);
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', tkhd, mdia);
  const moov = box('moov', mvhd, trak);

  return concatBytes([ftyp, mdat, moov]);
}
