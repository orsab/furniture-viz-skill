import { FloatType } from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export const MAX_HDR_BYTES = 40 * 1024 * 1024;
const MAX_HDR_WIDTH = 4096;
const HEADER = /^#\?(?:RADIANCE|RGBE)\r?\n([\s\S]*?)\r?\n\r?\n-Y[ \t]+(\d+)[ \t]+\+X[ \t]+(\d+)\r?\n/;

export function decodeEnvironmentHdr(bytes, textureLimit = MAX_HDR_WIDTH) {
  const invalid = () => new Error('Expected a complete 2:1 Radiance HDR panorama up to 4096 × 2048.');
  if (bytes.byteLength > MAX_HDR_BYTES) throw invalid();
  const input = new Uint8Array(bytes);
  const header = HEADER.exec(new TextDecoder('latin1').decode(input.subarray(0, 8192)));
  if (!header || !/^FORMAT=32-bit_rle_rgbe\r?$/m.test(header[1])) throw invalid();
  const [height, width] = [Number(header[2]), Number(header[3])];
  if (height < 1 || width !== 2 * height || width > Math.min(textureLimit, MAX_HDR_WIDTH)) throw invalid();

  // The library decodes RGBE; check the payload bounds first so a truncated
  // scanline or an oversized header can't silently replace the current map.
  let offset = header[0].length;
  if (width >= 8 && input[offset] === 2 && input[offset + 1] === 2 && !(input[offset + 2] & 128)) {
    for (let row = 0; row < height; row++) {
      if (offset + 4 > input.length || input[offset] !== 2 || input[offset + 1] !== 2 ||
          (input[offset + 2] * 256 + input[offset + 3]) !== width) throw invalid();
      offset += 4;
      let count = 0;
      while (count < 4 * width) {
        const packet = input[offset++];
        if (!packet) throw invalid();
        count += packet > 128 ? packet - 128 : packet;
        offset += packet > 128 ? 1 : packet;
        if (count > 4 * width || offset > input.length) throw invalid();
      }
    }
  } else if (input.length - offset !== width * height * 4) {
    throw invalid();
  }

  const image = new HDRLoader().setDataType(FloatType).parse(bytes);
  if (image.width !== width || image.height !== height || image.data.length !== width * height * 4) throw invalid();
  // RGBA16F stores radiance directly; keep very bright sun pixels finite.
  for (let i = 0; i < image.data.length; i++) {
    if (image.data[i] > 65504) image.data[i] = 65504;
  }
  return image;
}

export function resolvePolyHavenHdr(value, resolution) {
  if (!['1k', '2k', '4k'].includes(resolution)) return null;
  const text = value.trim();
  const asset = /^[a-z0-9][a-z0-9_-]{0,99}$/;
  let id = text;
  if (!asset.test(id)) {
    let url;
    try { url = new URL(text); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (url.hostname === 'polyhaven.com' || url.hostname === 'www.polyhaven.com') {
      id = /^\/(?:[a-z]{2}\/)?a\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? '';
    } else if (url.hostname === 'dl.polyhaven.org') {
      const match = /^\/file\/ph-assets\/HDRIs\/hdr\/(1k|2k|4k)\/([^/]+)_\1\.hdr$/.exec(url.pathname);
      if (!match) return null;
      [, resolution, id] = match;
    } else return null;
    if (!asset.test(id)) return null;
  }
  const name = `${id}_${resolution}.hdr`;
  return { id, name, resolution, url: `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/${resolution}/${name}` };
}
