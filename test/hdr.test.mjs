import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { decodeEnvironmentHdr, resolvePolyHavenHdr } from '../app/engine/hdr.mjs';

function hdr(width, height, data) {
  const header = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`);
  const bytes = new Uint8Array(header.length + data.length);
  bytes.set(header);
  bytes.set(data, header.length);
  return bytes.buffer;
}

test('Radiance panorama loading preserves linear light and clamps only half-float overflow', () => {
  const flat = hdr(2, 1, [255, 0, 0, 128, 0, 255, 0, 255]);
  assert.deepEqual([...decodeEnvironmentHdr(flat).data], [1, 0, 0, 1, 0, 65504, 0, 1]);
});

test('incomplete and unsupported panoramas cannot reach the GPU', () => {
  const row = [2, 2, 0, 8, 136, 255, 136, 128, 136, 64, 136, 128];
  const complete = hdr(8, 4, [...row, ...row, ...row, ...row]);
  assert.equal(decodeEnvironmentHdr(complete).data.length, 128);
  assert.throws(() => decodeEnvironmentHdr(complete.slice(0, -1)), /complete 2:1 Radiance/);
  assert.throws(() => decodeEnvironmentHdr(complete, 4), /complete 2:1 Radiance/);
  assert.throws(() => decodeEnvironmentHdr(hdr(8192, 4096, [])), /complete 2:1 Radiance/);
  assert.throws(() => decodeEnvironmentHdr(hdr(4, 1, Array(16).fill(0))), /complete 2:1 Radiance/);
});

test('the embedded panorama is a complete 1K HDR', async () => {
  const file = await readFile(new URL('../app/engine/lebombo_1k.hdr', import.meta.url));
  const { width, height } = decodeEnvironmentHdr(Uint8Array.from(file).buffer);
  assert.deepEqual([width, height], [1024, 512]);
});

test('Poly Haven inputs resolve only to bounded Radiance downloads on the official CDN', () => {
  const root = 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/';
  assert.equal(resolvePolyHavenHdr('https://polyhaven.com/a/lebombo?ref=copy', '2k').url, `${root}2k/lebombo_2k.hdr`);
  assert.equal(resolvePolyHavenHdr(`${root}4k/studio_small_09_4k.hdr`, '1k').resolution, '4k');
  assert.equal(resolvePolyHavenHdr('studio_small_09', '1k').name, 'studio_small_09_1k.hdr');
  for (const value of [
    '', 'https://example.com/lebombo.hdr', 'https://polyhaven.com.example.org/a/lebombo',
    'https://user@polyhaven.com/a/lebombo', 'https://polyhaven.com:9443/a/lebombo',
    'https://polyhaven.com/a/%2fsecret', `${root}8k/lebombo_8k.hdr`, `${root}2k/lebombo_1k.hdr`
  ]) assert.equal(resolvePolyHavenHdr(value, '1k'), null, value);
  assert.equal(resolvePolyHavenHdr('lebombo', '8k'), null);
});
