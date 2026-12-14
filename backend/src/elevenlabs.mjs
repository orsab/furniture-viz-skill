export const HTML_MOVIE_STYLE_PROMPTS = {
  showcase: {
    label: 'Balanced showcase',
    prompt: 'Architectural furniture studio product photography, smooth three-quarter hero perspective, clean natural daylight with crisp joinery reveals and tactile wood/lacquer grain.'
  },
  interior: {
    label: 'Interior & storage reveal',
    prompt: 'Custom joinery interior reveal showing open doors, illuminated shelving compartments, internal drawers, and precision hardware finishes in soft gallery lighting.'
  },
  dayToEvening: {
    label: 'Day to evening lighting',
    prompt: 'Transition from bright sunlit architectural room to warm evening ambiance with recessed warm 3000K cabinet LED strips glowing softly across wood and metal finishes.'
  },
  turntable: {
    label: '360° studio turntable',
    prompt: 'Continuous clean 360-degree studio turntable presentation on seamless neutral cyclorama floor, uniform softbox reflections highlighting cabinet proportions.'
  },
  doorCascade: {
    label: 'Doors opening one by one',
    prompt: 'Sequential choreographed cabinet animation with doors swinging open one by one smoothly along hinges to reveal interior compartments and brass hardware.'
  },
  nearMacro: {
    label: 'Near-furniture detail glides',
    prompt: 'Macro close-up camera glide along beveled door edges, brushed brass handles, stone grain, and fluted wood stile joinery with shallow architectural depth of field.'
  },
  personTour: {
    label: 'Person eye-level POV tour',
    prompt: 'Human eye-level spatial walkthrough facing bespoke joinery at natural room scale, authentic eye-height perspective highlighting reach zones and ergonomic proportions.'
  }
};

export const DEFAULT_VIDEO_MODEL_ID = 'kling-4.0-edit';

export const DEFAULT_VIDEO_EDIT_PROMPT = [
  'CRITICAL: Preserve the original camera path, camera speed, perspective, room dimensions, walls, ceiling heights, doors, windows, furniture positions, cabinetry, cabinet door divisions, decorative moldings, and architectural details throughout every frame. Do not redesign, relocate, remove or add any object.',
  '',
  'Change ONLY visual realism: realistic physically based materials, detailed wood grain, authentic natural stone, accurate glass transparency and reflections, realistic metal finishes, soft indirect daylight, physically accurate global illumination, ambient occlusion, contact shadows and natural camera exposure.'
].join('\n');

export const STYLE_IMAGE_VARIATIONS = [
  {
    id: 'var_1',
    label: 'Warm Daylight Architecture',
    direction: 'soft warm afternoon sunlight, crisp wood grain highlights, natural linen and brass accents'
  },
  {
    id: 'var_2',
    label: 'Soft Nordic Diffused',
    direction: 'cool-neutral overcast Scandinavian daylight, matte tactile surfaces, subtle soft shadows'
  },
  {
    id: 'var_3',
    label: 'Editorial Golden Hour',
    direction: 'low-angle golden hour key light, rich tonal depth, subtle warm reflections on hardware and glass'
  },
  {
    id: 'var_4',
    label: 'Boutique Evening Ambience',
    direction: 'balanced architectural cove lighting paired with cool dusk window fill and crisp contact shadows'
  }
];

export const DEFAULT_ELEVENLABS_CONFIG = {
  configKey: 'elevenlabs',
  baseUrl: 'https://api.elevenlabs.io',
  apiKey: '',
  imageModelId: 'gpt-image-2',
  videoModelId: DEFAULT_VIDEO_MODEL_ID,
  videoEditPrompt: DEFAULT_VIDEO_EDIT_PROMPT,
  defaultAspectRatio: '16:9',
  defaultDurationSec: 5,
  stylePrompts: HTML_MOVIE_STYLE_PROMPTS
};

export function maskApiKey(rawKey) {
  const s = String(rawKey || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 5)}••••••••${s.slice(-4)}`;
}

export function sanitizeElevenLabsConfig(raw = {}) {
  const merged = {
    ...DEFAULT_ELEVENLABS_CONFIG,
    ...raw,
    stylePrompts: { ...HTML_MOVIE_STYLE_PROMPTS, ...(raw.stylePrompts || {}) }
  };
  return {
    configKey: 'elevenlabs',
    baseUrl: String(merged.baseUrl || DEFAULT_ELEVENLABS_CONFIG.baseUrl).replace(/\/+$/, ''),
    imageModelId: String(merged.imageModelId || DEFAULT_ELEVENLABS_CONFIG.imageModelId).trim(),
    videoModelId: String(merged.videoModelId || DEFAULT_VIDEO_MODEL_ID).trim(),
    videoEditPrompt: String(merged.videoEditPrompt || DEFAULT_VIDEO_EDIT_PROMPT).trim(),
    defaultAspectRatio: String(merged.defaultAspectRatio || '16:9').trim(),
    defaultDurationSec: Math.max(2, Math.min(15, Number(merged.defaultDurationSec) || 5)),
    stylePrompts: merged.stylePrompts,
    hasApiKey: Boolean(String(merged.apiKey || '').trim()),
    apiKeyMasked: maskApiKey(merged.apiKey),
    updatedAt: raw.updatedAt || null,
    updatedBy: raw.updatedBy || null
  };
}

export function buildStyledPrompt({ style = 'showcase', projectName = '', userPrompt = '', kind = 'image', durationSec = 5, stylePrompts = HTML_MOVIE_STYLE_PROMPTS }) {
  const entry = stylePrompts?.[style] || HTML_MOVIE_STYLE_PROMPTS[style] || HTML_MOVIE_STYLE_PROMPTS.showcase;
  const parts = [];
  if (projectName) parts.push(`Furniture subject: ${projectName}.`);
  parts.push(entry.prompt);
  if (kind === 'video') {
    parts.push(`Smooth continuous camera motion tailored for a ${durationSec}-second teaser clip, faithful to the provided reference frame geometry, proportions, doors, and finishes.`);
  } else {
    parts.push('Preserve the exact proportions, panel divisions, handles, and materials shown in the reference images.');
  }
  if (userPrompt && String(userPrompt).trim()) {
    parts.push(String(userPrompt).trim());
  }
  return parts.join(' ');
}

export function buildStyleImagePrompts({ userPrompt = '', projectName = '', style = 'showcase', count = 4, stylePrompts = HTML_MOVIE_STYLE_PROMPTS } = {}) {
  const n = Math.max(1, Math.min(4, Number(count) || 4));
  const entry = stylePrompts?.[style] || HTML_MOVIE_STYLE_PROMPTS[style] || HTML_MOVIE_STYLE_PROMPTS.showcase;
  const trimmedUserPrompt = String(userPrompt || '').trim();
  return STYLE_IMAGE_VARIATIONS.slice(0, n).map((variation, idx) => {
    const parts = [];
    if (projectName) parts.push(`Furniture subject: ${projectName}.`);
    parts.push(entry.prompt);
    parts.push('Preserve the exact proportions, panel divisions, handles, and room geometry from any reference frame.');
    if (trimmedUserPrompt) parts.push(trimmedUserPrompt);
    parts.push(`Style variation ${idx + 1} (${variation.label}): ${variation.direction}.`);
    return {
      variantIndex: idx + 1,
      variantId: variation.id,
      variantLabel: variation.label,
      prompt: parts.join(' ')
    };
  });
}

export function buildVideoEditPrompt({ config = {}, userPrompt = '' } = {}) {
  const base = String(config.videoEditPrompt || DEFAULT_VIDEO_EDIT_PROMPT).trim();
  const extra = String(userPrompt || '').trim();
  if (!extra) return base;
  return `${base}\n\nAdditional style note: ${extra}`;
}

export function sanitizeLogPayload(value, depth = 0) {
  if (value === null || value === undefined) return value;
  const kind = typeof value;
  if (kind === 'boolean' || kind === 'number') return value;
  if (kind === 'string') {
    if (value === '[REDACTED]' || /^\[base64 \d+ chars\]$/.test(value)) {
      return value;
    }
    if (/^data:[^;]+;base64,/i.test(value) || (value.length > 512 && /^[A-Za-z0-9+/=]+$/.test(value))) {
      return `[base64 ${value.length} chars]`;
    }
    if (value.length > 2000) {
      return `${value.slice(0, 2000)}…[truncated ${value.length} chars]`;
    }
    return value;
  }
  if (depth >= 6) return '[truncated]';
  if (Array.isArray(value)) {
    return value.map(item => sanitizeLogPayload(item, depth + 1));
  }
  if (kind === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/api[-_]?key|authorization|token|secret/i.test(k)) {
        out[k] = '[REDACTED]';
      } else if (k === 'content_base64' && typeof v === 'string' && !/^\[base64 \d+ chars\]$/.test(v)) {
        out[k] = `[base64 ${v.length} chars]`;
      } else {
        out[k] = sanitizeLogPayload(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export function logElevenLabsError(logger, entry = {}) {
  try {
    logger?.error?.('[elevenlabs]', JSON.stringify({
      ts: new Date().toISOString(),
      ...sanitizeLogPayload(entry)
    }));
  } catch {
    // Logging must never crash request handling.
  }
}

async function callElevenLabsFlow({
  config,
  endpoint,
  method = 'POST',
  body,
  operation,
  modelId = null,
  externalGenerationId = null,
  fetchFn = fetch,
  logger = console
}) {
  const base = String(config.baseUrl || DEFAULT_ELEVENLABS_CONFIG.baseUrl).replace(/\/+$/, '');
  const headers = { 'xi-api-key': config.apiKey };
  if (body !== undefined) headers['content-type'] = 'application/json';

  let resp;
  try {
    resp = await fetchFn(`${base}${endpoint}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
  } catch (err) {
    logElevenLabsError(logger, {
      operation,
      endpoint,
      modelId,
      externalGenerationId,
      error: err?.message || String(err)
    });
    if (err && typeof err === 'object') err.provider = 'elevenlabs';
    throw err;
  }

  const rawText = typeof resp.text === 'function'
    ? await resp.text().catch(() => '')
    : '';
  let data = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = { rawText };
    }
  } else if (typeof resp.json === 'function') {
    data = await resp.json().catch(() => ({}));
  }

  if (!resp.ok) {
    const detailPayload = sanitizeLogPayload(data.detail ?? data.message ?? (rawText || null));
    const safeMsgSource = sanitizeLogPayload(data.detail?.message ?? data.detail ?? data.message)
      || (rawText ? rawText.slice(0, 500) : '')
      || `ElevenLabs HTTP ${resp.status}`;
    logElevenLabsError(logger, {
      operation,
      endpoint,
      httpStatus: resp.status,
      modelId,
      externalGenerationId,
      detail: detailPayload
    });
    const err = new Error(typeof safeMsgSource === 'string' ? safeMsgSource : JSON.stringify(safeMsgSource));
    err.provider = 'elevenlabs';
    err.upstreamStatus = resp.status;
    err.upstreamDetail = detailPayload;
    throw err;
  }

  return data;
}

export function normalizeElevenLabsStatus(rawStatus) {
  const s = String(rawStatus || 'pending').trim().toLowerCase();
  if (s === 'completed' || s === 'complete' || s === 'succeeded' || s === 'done') return 'completed';
  if (s === 'failed' || s === 'error' || s === 'cancelled' || s === 'canceled') return 'failed';
  return s || 'pending';
}

function extractElevenLabsOutputUrl(data, preferredKeys = []) {
  if (!data || typeof data !== 'object') return null;
  for (const key of [...preferredKeys, 'content_url', 'url', 'output_url']) {
    if (typeof data[key] === 'string' && data[key].trim()) return data[key].trim();
  }
  if (Array.isArray(data.outputs) && data.outputs[0]) {
    const first = data.outputs[0];
    if (typeof first.content_url === 'string' && first.content_url.trim()) return first.content_url.trim();
    if (typeof first.url === 'string' && first.url.trim()) return first.url.trim();
  }
  return null;
}

export function toElevenLabsRef(ref) {
  if (!ref || typeof ref !== 'object') return null;
  if (ref.type === 'generation' && ref.generation_id) {
    return { type: 'generation', generation_id: String(ref.generation_id) };
  }
  if (ref.type === 'asset' && ref.asset_id) {
    return { type: 'asset', asset_id: String(ref.asset_id) };
  }
  if (typeof ref.dataUri === 'string') {
    const m = /^data:((?:image|video)\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(ref.dataUri.trim());
    if (m) {
      return { type: 'inline_base64', content_base64: m[2], mime_type: m[1].toLowerCase() };
    }
  }
  if (ref.type === 'inline_base64' && ref.content_base64) {
    return {
      type: 'inline_base64',
      content_base64: String(ref.content_base64),
      mime_type: String(ref.mime_type || 'image/png')
    };
  }
  return null;
}

export async function submitElevenLabsImage({ config, prompt, aspectRatio, referenceImages = [], fetchFn = fetch, logger = console }) {
  if (!config?.apiKey) {
    throw new Error('ElevenLabs API key is not configured by superadmin.');
  }
  const refs = referenceImages.map(toElevenLabsRef).filter(Boolean);
  const modelId = config.imageModelId || DEFAULT_ELEVENLABS_CONFIG.imageModelId;
  const body = {
    model_id: modelId,
    prompt,
    aspect_ratio: aspectRatio || config.defaultAspectRatio || '16:9'
  };
  if (refs.length) body.images = refs;

  const data = await callElevenLabsFlow({
    config,
    endpoint: '/v1/flows/image',
    method: 'POST',
    body,
    operation: 'submit_image',
    modelId,
    fetchFn,
    logger
  });
  return {
    externalGenerationId: data.id || data.generation_id,
    status: normalizeElevenLabsStatus(data.status),
    outputUrl: extractElevenLabsOutputUrl(data, ['image_url']),
    raw: data
  };
}

export async function submitElevenLabsVideo({
  config,
  prompt,
  aspectRatio,
  durationSec,
  referenceVideo = null,
  referenceImages = [],
  sourceGenerationId = null,
  fetchFn = fetch,
  logger = console
}) {
  if (!config?.apiKey) {
    throw new Error('ElevenLabs API key is not configured by superadmin.');
  }
  const videoRef = toElevenLabsRef(referenceVideo);
  if (!videoRef) {
    const err = new Error('A reference teaser video (source_video) is required for Kling 4.0 Edit.');
    err.statusCode = 400;
    throw err;
  }
  const imageRefs = referenceImages.map(toElevenLabsRef).filter(Boolean);
  if (sourceGenerationId) {
    imageRefs.unshift({ type: 'generation', generation_id: String(sourceGenerationId) });
  }
  if (!imageRefs.length) {
    const err = new Error('At least one chosen style reference image is required for Kling 4.0 Edit.');
    err.statusCode = 400;
    throw err;
  }

  const modelId = config.videoModelId || DEFAULT_VIDEO_MODEL_ID;
  const body = {
    model_id: modelId,
    prompt: String(prompt || config.videoEditPrompt || DEFAULT_VIDEO_EDIT_PROMPT).trim(),
    source_video: videoRef,
    image_references: imageRefs,
    aspect_ratio: aspectRatio || config.defaultAspectRatio || '16:9',
    duration_seconds: Math.max(2, Math.min(15, Number(durationSec) || config.defaultDurationSec || 5))
  };

  const data = await callElevenLabsFlow({
    config,
    endpoint: '/v1/flows/video',
    method: 'POST',
    body,
    operation: 'submit_video',
    modelId,
    fetchFn,
    logger
  });
  return {
    externalGenerationId: data.id || data.generation_id,
    status: normalizeElevenLabsStatus(data.status),
    outputUrl: extractElevenLabsOutputUrl(data, ['video_url']),
    raw: data
  };
}

export async function fetchElevenLabsJobStatus({ config, kind = 'image', externalGenerationId, fetchFn = fetch, logger = console }) {
  if (!config?.apiKey) {
    throw new Error('ElevenLabs API key is not configured by superadmin.');
  }
  const endpointKind = kind === 'video' ? 'video' : 'image';
  const endpoint = `/v1/flows/${endpointKind}/${encodeURIComponent(externalGenerationId)}`;
  const data = await callElevenLabsFlow({
    config,
    endpoint,
    method: 'GET',
    operation: 'poll_status',
    externalGenerationId,
    fetchFn,
    logger
  });
  const status = normalizeElevenLabsStatus(data.status);
  const errorMessage = data.error || data.error_message || null;
  if (status === 'failed') {
    logElevenLabsError(logger, {
      operation: 'poll_status',
      endpoint,
      kind: endpointKind,
      externalGenerationId,
      status: 'failed',
      errorMessage,
      detail: data
    });
  }
  return {
    status,
    outputUrl: extractElevenLabsOutputUrl(data, ['video_url', 'image_url']),
    errorMessage,
    raw: data
  };
}
