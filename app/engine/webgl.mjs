import vertex from './vertex.glsl';
import fragment from './fragment.glsl';
import { RepeatWrapping, MirroredRepeatWrapping, SRGBColorSpace } from 'three';
import { decodeEnvironmentHdr } from './hdr.mjs';
import roomHdr from './lebombo_1k.hdr';

const attributes = ['position', 'normal', 'uv', 'uv1', 'color'];
const samplers = ['uBase', 'uNormal', 'uRough', 'uMetal', 'uAO', 'uEmission',
  'uShadowDepth', 'uShadow', 'uUnderside', 'uDepth', 'uLampShadow', 'uFillShadow', 'uRimShadow', 'uRoomEnv'];
const ROOM_UNIT = samplers.length - 1;

function link(gl, depth) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, `#version 300 es\n${depth ? '#define DEPTH_ONLY\n' : ''}${source}`);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  samplers.forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, name), i));
  return { program, locations: new Map() };
}

// WebAssembly owns the render passes; this adapter owns the opaque browser objects.
export function createDevice(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL 2 unavailable.');
  const types = new Map([[Float32Array, gl.FLOAT], [Uint32Array, gl.UNSIGNED_INT], [Uint16Array, gl.UNSIGNED_SHORT],
    [Int16Array, gl.SHORT], [Uint8Array, gl.UNSIGNED_BYTE], [Uint8ClampedArray, gl.UNSIGNED_BYTE], [Int8Array, gl.BYTE]]);
  const wrap = n => n === RepeatWrapping ? gl.REPEAT : n === MirroredRepeatWrapping ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
  const meshes = new Map(), textures = new Map(), targets = new Map();
  const bound = new Int32Array(6);
  let anisotropy, programs, current, floats, memory, roomTexture, hasRoomEnvironment;
  let selectedHdr = null;
  const defaultHdr = () => (Uint8Array.fromBase64 ? Uint8Array.fromBase64(roomHdr) : Uint8Array.from(atob(roomHdr), ch => ch.charCodeAt(0))).buffer;

  function heap() {
    if (floats?.buffer !== memory.buffer) floats = new Float32Array(memory.buffer);
    return floats;
  }

  function location(ptr) {
    if (!current.locations.has(ptr)) {
      // AssemblyScript strings store the UTF-16 byte length immediately before the data.
      const length = new Uint32Array(memory.buffer, ptr - 4, 1)[0] / 2;
      const name = String.fromCharCode(...new Uint16Array(memory.buffer, ptr, length));
      current.locations.set(ptr, gl.getUniformLocation(current.program, name));
    }
    return current.locations.get(ptr);
  }

  function releaseMesh({ target }) {
    const mesh = meshes.get(target.id + 1);
    if (mesh) {
      for (const buffer of mesh.buffers) gl.deleteBuffer(buffer);
      gl.deleteVertexArray(mesh.vao);
      meshes.delete(target.id + 1);
    }
    target.removeEventListener('dispose', releaseMesh);
  }

  function geometry(g) {
    const id = g.id + 1;
    if (meshes.has(id)) return id;
    if (!g.boundingBox) g.computeBoundingBox();
    const vao = gl.createVertexArray(), buffers = [], uploaded = new Map();
    gl.bindVertexArray(vao);
    function upload(target, array) {
      let buffer = uploaded.get(array);
      if (!buffer) {
        buffer = gl.createBuffer();
        buffers.push(buffer);
        uploaded.set(array, buffer);
        gl.bindBuffer(target, buffer);
        gl.bufferData(target, array, gl.STATIC_DRAW);
      } else gl.bindBuffer(target, buffer);
    }
    attributes.forEach((key, index) => {
      const attr = g.attributes[key];
      if (!attr) return;
      const { array, itemSize, normalized } = attr;
      const bytes = array.BYTES_PER_ELEMENT;
      upload(gl.ARRAY_BUFFER, array);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, itemSize, types.get(array.constructor), normalized,
        attr.isInterleavedBufferAttribute ? attr.data.stride * bytes : 0, (attr.offset ?? 0) * bytes);
    });
    const indices = g.index?.array;
    if (indices) upload(gl.ELEMENT_ARRAY_BUFFER, indices);
    meshes.set(id, { vao, buffers, type: indices && types.get(indices.constructor), stride: indices?.BYTES_PER_ELEMENT });
    g.addEventListener('dispose', releaseMesh);
    return id;
  }

  function releaseTexture({ target }) {
    const id = target.id + 2;
    gl.deleteTexture(textures.get(id)?.handle ?? null);
    textures.delete(id);
    target.removeEventListener('dispose', releaseTexture);
  }

  function texture(map, fallback = 0) {
    if (!map) return fallback;
    const id = map.id + 2;
    let entry = textures.get(id);
    if (entry?.version === map.version) return id;
    if (!entry) {
      entry = { handle: gl.createTexture() };
      textures.set(id, entry);
      map.addEventListener('dispose', releaseTexture);
    }
    const target = gl.TEXTURE_2D;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(target, entry.handle);
    bound[0] = id;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, map.flipY);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const format = map.colorSpace === SRGBColorSpace ? gl.SRGB8_ALPHA8 : gl.RGBA8;
    const image = map.image;
    if (map.isDataTexture) {
      const data = map.bakeSurface ? map.bakeSurface() : image.data;
      gl.texImage2D(target, 0, format, image.width, image.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    } else {
      gl.texImage2D(target, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, image);
    }
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrap(map.wrapS));
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrap(map.wrapT));
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (anisotropy && map.anisotropy > 1) gl.texParameterf(target, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, map.anisotropy);
    gl.generateMipmap(target);
    entry.version = map.version;
    return id;
  }

  function uploadRoomHdr(bytes) {
    const { data, width, height } = decodeEnvironmentHdr(bytes, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const nextTexture = gl.createTexture();
    if (!nextTexture) throw new Error('HDR texture allocation failed.');
    gl.activeTexture(gl.TEXTURE0 + ROOM_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, nextTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    // Filter in linear radiance, not RGBE. Build mips in place so this also
    // works on WebGL2 devices without float framebuffer attachments.
    let w = width, h = height, level = 0;
    for (;;) {
      gl.texImage2D(gl.TEXTURE_2D, level, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data);
      if (w === 1 && h === 1) break;
      const nextW = Math.max(1, w >> 1), nextH = Math.max(1, h >> 1);
      for (let y = 0; y < nextH; y++) for (let x = 0; x < nextW; x++) {
        const i = (2*y*w + 2*x)*4, dx = w > 1 ? 4 : 0, dy = h > 1 ? w*4 : 0;
        const j = (y*nextW+x)*4;
        for (let c = 0; c < 4; c++) data[j+c] = .25*(data[i+c] + data[i+dx+c] + data[i+dy+c] + data[i+dy+dx+c]);
      }
      w = nextW;
      h = nextH;
      level++;
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, level);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) {
      gl.deleteTexture(nextTexture);
      gl.bindTexture(gl.TEXTURE_2D, roomTexture);
      throw new Error('HDR texture upload failed.');
    }
    gl.deleteTexture(roomTexture);
    roomTexture = nextTexture;
    hasRoomEnvironment = true;
  }

  function ensureRoomEnvironment() {
    if (!hasRoomEnvironment) uploadRoomHdr(selectedHdr ?? defaultHdr());
  }

  function setRoomHdr(bytes) {
    if (bytes === selectedHdr) return;
    if (!gl.isContextLost()) uploadRoomHdr(bytes ?? defaultHdr());
    else if (bytes) throw new Error('WebGL context is unavailable.');
    selectedHdr = bytes;
  }

  function comparisonSampler(unit) {
    const sampler = gl.createSampler();
    gl.samplerParameteri(sampler, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.samplerParameteri(sampler, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindSampler(unit, sampler);
  }

  // One depth-only FBO per target. The sun has both raw and hardware-filtered views.
  function depthTarget(kind, width, height, layer) {
    const array = kind === 4, type = array ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    let entry = targets.get(kind);
    if (!entry || entry.width !== width || entry.height !== height) {
      if (entry) { gl.deleteTexture(entry.handle); gl.deleteFramebuffer(entry.fbo); }
      entry = { handle: gl.createTexture(), fbo: gl.createFramebuffer(), width, height };
      targets.set(kind, entry);
      gl.activeTexture(gl.TEXTURE0 + 6 + kind);
      gl.bindTexture(type, entry.handle);
      if (array) gl.texStorage3D(type, 1, gl.DEPTH_COMPONENT24, width, height, 24);
      else gl.texStorage2D(type, 1, gl.DEPTH_COMPONENT24, width, height);
      gl.texParameteri(type, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(type, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(type, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(type, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (kind === 1) { gl.activeTexture(gl.TEXTURE6); gl.bindTexture(type, entry.handle); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, entry.fbo);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
      if (!array) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, type, entry.handle, 0);
    } else gl.bindFramebuffer(gl.FRAMEBUFFER, entry.fbo);
    if (array) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, entry.handle, 0, layer);
  }

  function init() {
    meshes.clear(); textures.clear(); targets.clear(); bound.fill(-1);
    programs = [link(gl, false), link(gl, true)];
    anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.vertexAttrib4f(4, 1, 1, 1, 1);
    for (let i = 0; i < 2; i++) {
      const handle = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, handle);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
        new Uint8Array(i ? [128, 128, 255, 255] : [255, 255, 255, 255]));
      textures.set(i, { handle });
    }
    roomTexture = gl.createTexture();
    hasRoomEnvironment = false;
    gl.activeTexture(gl.TEXTURE0 + ROOM_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, roomTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    for (const unit of [7, 10, 11, 12]) comparisonSampler(unit);
    // WebGL requires complete samplers even when AO or all LEDs are off.
    depthTarget(3, 1, 1, 0);
    depthTarget(4, 1, 1, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  const imports = {
    target(kind, size, layer) {
      const w = size || gl.drawingBufferWidth, h = size || gl.drawingBufferHeight;
      if (kind) depthTarget(kind, w, h, layer);
      else gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT | (kind ? 0 : gl.COLOR_BUFFER_BIT));
    },
    program(depthOnly) {
      current = programs[depthOnly];
      gl.useProgram(current.program);
    },
    matrix(name, ptr) { gl.uniformMatrix4fv(location(name), false, heap(), ptr >>> 2, 16); },
    vectors(name, ptr, count) { gl.uniform4fv(location(name), heap(), ptr >>> 2, count * 4); },
    bind(unit, id) {
      if (bound[unit] === id) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, textures.get(id).handle);
      bound[unit] = id;
    },
    state(side, inverted, write, blend, slope, bias) {
      gl.frontFace(inverted ? gl.CW : gl.CCW);
      if (side === 2) gl.disable(gl.CULL_FACE);
      else { gl.enable(gl.CULL_FACE); gl.cullFace(side ? gl.FRONT : gl.BACK); }
      gl.depthMask(write);
      if (blend) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
      if (slope || bias) { gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(slope, bias); }
      else gl.disable(gl.POLYGON_OFFSET_FILL);
    },
    draw(id, mode, start, count) {
      const mesh = meshes.get(id);
      gl.bindVertexArray(mesh?.vao ?? null);
      if (mesh?.type) gl.drawElements(mode, count, mesh.type, start * mesh.stride);
      else gl.drawArrays(mode, start, count);
    }
  };
  init();
  return {
    gl, imports, geometry, texture, heap, init, ensureRoomEnvironment, setRoomHdr,
    setMemory(value) { memory = value; },
    maxAnisotropy: anisotropy ? gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1
  };
}
