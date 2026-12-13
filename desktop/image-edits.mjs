import path from 'node:path';

export const model = 'gpt-image-2.5-sunburst';
const imageApi = 'https://api.openai.com/v1/images/';
const hex = /^#[0-9a-f]{6}$/i;
const mime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const materialGuidance = 'Match the visible construction. For latex or rubber, render a smooth surface and glued or bonded seams only where the reference shows joins. Never invent stitches, thread, needle holes, topstitching, or fabric texture on latex or rubber.';

export function buildPrompt(request) {
  if (request?.kind === 'extract') {
    return 'From the input product photo, isolate only the target wardrobe item (' +
      request.name + ', category ' + request.category + '). Remove the person or mannequin completely, including visible skin, hair, hands, and any limbs inside openings. Remove the scene, background, and all unrelated clothes and accessories. Keep the item in the photographed view and preserve its silhouette, proportions, construction, surface finish, markings, and colors. Reconstruct only the garment where necessary to remove occlusions. Straighten and center the garment, and align features that are symmetrical in the reference. Return one fully visible garment with transparent space around it and through its open areas. No text, display stand, or shadow. ' + materialGuidance;
  }

  if (request?.kind !== 'edit' || typeof request.notes !== 'string' || request.notes.length > 8000 ||
      (request.main !== null && !hex.test(request.main)) ||
      (request.trim !== null && !hex.test(request.trim))) {
    throw new Error('Use valid hex colors and up to 8,000 characters of edit notes.');
  }
  if (!request.main && !request.trim && !request.notes.trim() && !request.markup) {
    return buildPrompt({ ...request, kind: 'extract' });
  }
  const changes = [];
  if (request.main) changes.push('Main color: ' + request.main.toUpperCase() +
    '. Apply this as the base color of the main garment panels. Retain natural highlights and shadows.');
  if (request.trim) changes.push('Trim color: ' + request.trim.toUpperCase() +
    '. Recolor the existing trim, edge bands, piping, and binding to this color. Keep the trim distinct from the main panels and leave unrelated hardware unchanged.');
  if (request.trim && !request.main) changes.push('This is a trim-only recolor. Keep the original main panel color. The new trim color must be visible in the result.');
  if (request.notes.trim()) changes.push('Additional design instructions (Markdown):\n' + request.notes.trim());
  if (request.markup) changes.push('Use the colored pen marks to locate the areas referred to in the notes. Match each named pen color to its marks. Remove all annotations from the final image.');
  return [
    'Edit the target wardrobe item (' + request.name + ', category ' + request.category + ') for a 2D outfit design.',
    ...changes,
    'Return the edited item alone as a centered transparent PNG. Remove any wearer, mannequin, scene, shadows, and unrelated garments.',
    'Keep the reference view, proportions, materials, seams, closures, and construction, except where the requested edits change them.',
    'Straighten and center the garment, and align features that are symmetrical in the reference. Use color changes that retain the original gloss and reflections.',
    materialGuidance
  ].join('\n\n');
}

export function buildFittingPrompt({ notes, hasBackground, mannequin, items, faceCoverings = [], itemSheets = [] }) {
  if (typeof notes !== 'string' || notes.length > 8000) throw new Error('Use up to 8,000 characters for fitting instructions.');
  return [
    'Create one polished, photorealistic full-body fashion fitting preview in portrait orientation.',
    'Reference 1 is the subject. Preserve their face and identity, hair, and recognizable proportions. ' +
      (mannequin ? 'Keep the subject as a featureless fashion mannequin.' : 'Keep the same person throughout.'),
    'Reference 2 is a wardrobe collage, provided as a garment reference only. Transfer the clothes and accessories onto the subject. ' +
      'Preserve their exact main and trim colors, shapes, materials, visible construction, and intended layering. ' +
      'Ignore any people, displays, or background visible in wardrobe photos. Fit the garments naturally to the subject’s anatomy.',
    items ? 'Selected pieces: ' + items + '.' : '',
    'Include every selected face covering shown in the outfit, including masks, gas masks, respirators, veils, and similar pieces. ' +
      'Fit these over the appropriate parts of the face. A covering takes precedence over showing the facial features or makeup beneath it. ' +
      'Preserve its shape, lenses, filters, and straps whenever present. Include face coverings only when supplied by the outfit or explicitly requested.',
    ...faceCoverings.map((name, index) =>
      'Reference ' + ((hasBackground ? 4 : 3) + index) + ' shows the required face covering "' + name +
      '" in detail. Put that piece on the subject’s face using the outfit collage for placement.'),
    itemSheets.length ? 'Use each isolated item reference to recover the complete shape and construction, including details obscured in the outfit collage. For example, preserve a bolero’s puffed shoulders even when hair overlaps them. Use the outfit collage for placement and layering. Include each piece in the final outfit with natural overlap.' : '',
    ...itemSheets.map(({ columns, names }, index) =>
      'Reference ' + ((hasBackground ? 4 : 3) + faceCoverings.length + index) +
      ' is an item detail sheet with ' + columns + ' columns. Cells from left to right, then top to bottom: ' + JSON.stringify(names) + '.'),
    hasBackground ? 'Reference 3 is the selected location. Preserve its recognizable setting and integrate the subject with matching perspective, lighting, and ground contact.' :
      'Use a simple studio background unless the scene direction describes a different location.',
    'Default to an eye-level head-to-toe fashion photograph with both feet visible. No collage, text, labels, or extra people.',
    notes.trim() ? 'Pose and scene direction: ' + notes.trim() : '',
    materialGuidance
  ].filter(Boolean).join('\n\n');
}

export function buildHairSplitPrompt(name, notes) {
  if (typeof notes !== 'string' || notes.length > 8000) throw new Error('Use up to 8,000 characters for hair split instructions.');
  return [
    'Separate the selected hairstyle (' + name + ') into two aligned transparent compositing layers. Use the marked input photo as the only hairstyle reference.',
    'RED markup indicates FRONT HAIR: bangs, fringe, and any marked strands that sit in front of the face, ears, or shoulders. BLUE markup indicates BACK HAIR: marked hair behind the head, ears or shoulders, including the rear crown and lengths. Use the marks as guidance; keep entire relevant strands, including unmarked continuations. Keep the person’s facing direction, original hair color, texture and shape.',
    'Return one transparent PNG, 1536 × 1024. The left 768 × 1024 half contains front hair only. The right 768 × 1024 half contains back hair only. Use exactly the same coordinate frame in both halves: same scale, head center, crown height, and viewpoint. When stacked at the same position, the two halves must fit together over the same head. Keep a clear gutter at the middle divider so no hair crosses it.',
    'Remove the model, face, body, backdrop and all annotations. Keep empty areas transparent. No labels, boxes, outlines, or dividing lines.',
    notes.trim() ? 'Additional placement instructions: ' + notes.trim() : ''
  ].filter(Boolean).join('\n\n');
}

export async function requestImageEdit({
  apiKey, image, filename, prompt, markup, references = [], background = 'transparent', size
}, fetchImage = fetch) {
  if (!apiKey) throw new Error('Connect an OpenAI API key first.');
  const type = mime[path.extname(filename).toLowerCase()];
  if (!type) throw new Error('OpenAI image editing needs a PNG, JPEG, or WebP photo.');
  const form = new FormData();
  form.set('model', model);
  form.set(references.length ? 'image[]' : 'image', new Blob([image], { type }), filename);
  for (const reference of references) {
    const referenceType = mime[path.extname(reference.filename).toLowerCase()];
    if (!referenceType) throw new Error('Fitting references must be PNG, JPEG, or WebP photos.');
    form.append('image[]', new Blob([reference.image], { type: referenceType }), reference.filename);
  }
  if (markup) form.set('markup', new Blob([markup], { type: 'image/png' }), 'markup.png');
  form.set('prompt', prompt);
  form.set('background', background);
  if (size) form.set('size', size);
  form.set('output_format', 'png');
  form.set('quality', 'medium');
  form.set('n', '1');
  return requestImage('edits', apiKey, form, fetchImage);
}

export async function requestModelImage({ apiKey, notes, image }, fetchImage = fetch) {
  if (!apiKey) throw new Error('Connect an OpenAI API key first.');
  if (typeof notes !== 'string' || !notes.trim() || notes.length > 8000) {
    throw new Error('Describe the model in 1 to 8,000 characters.');
  }
  const prompt = (image
    ? 'Edit the supplied fitting-room model. Preserve their identity, styling and pose except where the instructions request changes.'
    : 'Create a fictional adult fashion fitting-room model. Default to a front-facing A-pose with arms away from the body, simple fitted clothing and a neutral studio backdrop.') +
    ' Return a single head-to-toe portrait with the whole subject visible.\n\nModel instructions:\n' + notes.trim();
  const size = '1024x1536';
  if (image) return requestImageEdit({ apiKey, image, filename: 'model.jpg', prompt, background: 'opaque', size }, fetchImage);
  return requestPortrait(apiKey, prompt, fetchImage);
}

export async function requestBackgroundImage({ apiKey, notes, source }, fetchImage = fetch) {
  if (!apiKey) throw new Error('Connect an OpenAI API key first.');
  if (typeof notes !== 'string' || !notes.trim() || notes.length > 8000) {
    throw new Error('Describe the background in 1 to 8,000 characters.');
  }
  const prompt = (source
    ? 'Edit the supplied background for a full-body fashion fitting. Preserve its composition and features except where the instructions request changes. '
    : 'Create a single photorealistic portrait-format location for a full-body fashion fitting. ') +
    'Use an eye-level camera and leave clear space in the foreground for a person to stand. Show the environment only, with no people or mannequins.\n\nScene description:\n' +
    notes.trim();
  return source ? requestImageEdit({
    apiKey, image: source.image, filename: source.filename, prompt, background: 'opaque', size: '1024x1536'
  }, fetchImage) : requestPortrait(apiKey, prompt, fetchImage);
}

function requestPortrait(apiKey, prompt, fetchImage) {
  const body = JSON.stringify({ model, prompt, size: '1024x1536', background: 'opaque', output_format: 'png', quality: 'medium', n: 1 });
  return requestImage('generations', apiKey, body, fetchImage);
}

async function requestImage(operation, apiKey, body, fetchImage) {
  let response;
  let payload;
  try {
    response = await fetchImage(imageApi + operation, {
      method: 'POST', headers: {
        Authorization: 'Bearer ' + apiKey,
        ...(typeof body === 'string' ? { 'Content-Type': 'application/json' } : {})
      },
      body, signal: AbortSignal.timeout(300_000)
    });
    payload = await response.json().catch(error => {
      if (error instanceof SyntaxError) return null;
      throw error;
    });
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw new Error('The OpenAI image request timed out. Check the result and API usage before retrying.');
    }
    throw new Error('Could not reach the OpenAI API. Check your internet connection.');
  }
  const id = response.headers.get('x-request-id') ?? '';
  const requestId = /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? ' Request ID: ' + id + '.' : '';
  if (!response.ok || payload?.error) throw new Error(imageFailure(response.status, payload?.error, apiKey) + requestId);
  const encoded = payload?.data?.[0]?.b64_json;
  if (typeof encoded !== 'string' || !encoded.length) throw new Error('OpenAI returned no image data.' + requestId);
  if (encoded.length > 35_000_000) throw new Error('The returned image exceeds the app’s size limit.' + requestId);
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    throw new Error('OpenAI did not return a valid PNG image.' + requestId);
  }
  return bytes;
}

function imageFailure(status, error, apiKey) {
  const code = error?.code;
  if (code === 'moderation_blocked' || code === 'content_policy_violation' || code === 'safety_violations') {
    const stage = error?.moderation_details?.moderation_stage;
    if (stage === 'input') return 'OpenAI blocked one or more inputs during its safety check. Review the prompt and reference images.';
    if (stage === 'output') return 'OpenAI blocked the generated image during its safety check.';
    return 'OpenAI blocked this image request during a safety check. OpenAI did not specify whether the input or output was blocked.';
  }
  if (status === 401) return 'OpenAI rejected the API credentials. Check the key and its project settings.';
  const reasons = {
    credit_balance_exhausted: 'The OpenAI account has no API credits remaining.',
    project_spend_limit_exceeded: 'The OpenAI project reached its spending limit.',
    organization_spend_limit_exceeded: 'The OpenAI organization reached its spending limit.',
    api_key_spend_limit_exceeded: 'The OpenAI API key reached its spending limit.',
    organization_usage_limit_exceeded: 'The OpenAI organization reached its assigned usage limit.',
    rate_limit_exceeded: 'Too many requests are reaching OpenAI in a short period. Wait before trying again.',
    slow_down: 'OpenAI asked the app to slow down. Wait before trying again.',
    server_is_overloaded: 'The OpenAI image model is temporarily overloaded.'
  };
  const access = 'OpenAI denied access to the requested image model or could not find it.';
  const rejected = 'OpenAI rejected the image request.';
  const statusReasons = {
    400: rejected, 403: access, 404: access, 422: rejected,
    429: 'OpenAI reported a rate or quota limit. Check your API usage and billing.'
  };
  let reason = statusReasons[status] ?? 'OpenAI could not complete the image request.';
  if (status >= 500) reason = 'OpenAI reported a temporary service problem.';
  if (code === 'insufficient_quota' || error?.type === 'insufficient_quota') {
    reason = 'OpenAI reported insufficient API quota. Check credits and spending limits.';
  }
  if (Object.hasOwn(reasons, code)) reason = reasons[code];
  const detail = typeof error?.message === 'string'
    ? error.message.replaceAll(apiKey, '[redacted]').replace(/\bsk-[a-zA-Z0-9_*-]{8,}/g, '[redacted]').replace(/\s+/g, ' ').trim().slice(0, 400)
    : '';
  return reason + (detail ? ' OpenAI details: ' + detail : ' (HTTP ' + status + ')');
}
