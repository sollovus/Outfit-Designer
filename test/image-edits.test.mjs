import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFittingPrompt, buildHairSplitPrompt, buildPrompt, model, requestImageEdit, requestModelImage } from '../desktop/image-edits.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+c5f0AAAAASUVORK5CYII=', 'base64');

test('generates models from text and edits models using an image reference', async () => {
  const response = () => Response.json({ data: [{ b64_json: png.toString('base64') }] });
  const created = await requestModelImage({ apiKey: 'test', notes: 'A goth model' }, async (url, request) => {
    assert.match(url, /\/images\/generations$/);
    assert.equal(request.headers['Content-Type'], 'application/json');
    const { prompt, size, n } = JSON.parse(request.body);
    assert.match(prompt, /A goth model/);
    assert.equal(size, '1024x1536');
    assert.equal(n, 1);
    return response();
  });
  assert.deepEqual(created, png);
  const edited = await requestModelImage({ apiKey: 'test', notes: 'Longer hair', image: png }, async (url, request) => {
    assert.match(url, /\/images\/edits$/);
    assert.equal(request.body.get('image').name, 'model.jpg');
    assert.match(request.body.get('prompt'), /Longer hair/);
    assert.equal(request.body.get('n'), '1');
    return response();
  });
  assert.deepEqual(edited, png);
});

test('requests an aligned front and back hair sheet from red and blue markup', async () => {
  const prompt = buildHairSplitPrompt('Black wig', 'Keep the side part.');
  assert.match(prompt, /RED markup indicates FRONT HAIR/);
  assert.match(prompt, /BLUE markup indicates BACK HAIR/);
  assert.match(prompt, /same coordinate frame/);
  assert.match(prompt, /Keep the side part/);
  await requestImageEdit({
    apiKey: 'test', image: png, filename: 'wig.png', markup: png, prompt, size: '1536x1024'
  }, async (_url, { body }) => {
    assert.equal(body.get('n'), '1');
    assert.equal(body.get('size'), '1536x1024');
    assert.equal(body.get('background'), 'transparent');
    assert.equal(body.get('markup').type, 'image/png');
    assert.equal(body.get('prompt'), prompt);
    return Response.json({ data: [{ b64_json: png.toString('base64') }] });
  });
});

test('builds garment extraction and two-color prompts with Markdown notes', () => {
  const subject = { name: 'Corset', category: 'Top' };
  const cutout = buildPrompt({ ...subject, kind: 'extract' });
  assert.match(cutout, /remove the person or mannequin/i);
  assert.match(cutout, /Corset/);
  assert.match(cutout, /Never invent stitches/);
  const notes = '- Add silver eyelets.\n- Preserve the zipper.';
  const edit = buildPrompt({ ...subject, kind: 'edit', main: '#101010', trim: '#aa0022', notes });
  assert.match(edit, /Main color: #101010/);
  assert.match(edit, /Trim color: #AA0022/);
  const trimOnly = buildPrompt({ ...subject, kind: 'edit', main: null, trim: '#22bb66', notes: '' });
  assert.match(trimOnly, /Trim color: #22BB66/);
  assert.match(trimOnly, /Keep the original main panel color/);
  assert.doesNotMatch(trimOnly, /Main color:/);
  assert.ok(edit.includes(notes));
  assert.match(edit, /align features that are symmetrical/);
  assert.match(edit, /Never invent stitches/);
  assert.equal(buildPrompt({ ...subject, kind: 'edit', main: null, trim: null, notes: '  ' }), cutout);
  const markupOnly = buildPrompt({ ...subject, kind: 'edit', main: null, trim: null, notes: '', markup: png });
  assert.match(markupOnly, /Use the colored pen marks/);
});

test('uses one fitting request with the model, outfit, scene and mask detail in order', async () => {
  const prompt = buildFittingPrompt({ notes: 'Side pose at dusk', hasBackground: true, mannequin: true,
    items: 'Bolero, hair, Black gasmask', faceCoverings: ['Black gasmask'],
    itemSheets: [{ columns: 2, names: ['Puffed Bolero', 'Long hair'] }] });
  assert.match(prompt, /Reference 1 is the subject/);
  assert.match(prompt, /Reference 2 is a wardrobe collage/);
  assert.match(prompt, /Reference 3 is the selected location/);
  assert.match(prompt, /Reference 4 shows the required face covering "Black gasmask"/);
  assert.match(prompt, /takes precedence over showing the facial features/);
  assert.match(prompt, /Reference 5 is an item detail sheet with 2 columns.*Puffed Bolero.*Long hair/);
  assert.match(prompt, /preserve a bolero’s puffed shoulders even when hair overlaps them/);
  assert.match(buildFittingPrompt({ notes: '', hasBackground: false, faceCoverings: ['Veil'] }),
    /Reference 3 shows the required face covering "Veil"/);
  assert.match(prompt, /featureless fashion mannequin/);
  assert.match(prompt, /Side pose at dusk/);
  let calls = 0;
  const result = await requestImageEdit({
    apiKey: 'test-only', image: png, filename: 'model.jpg',
    references: [{ image: png, filename: 'outfit.png' }, { image: png, filename: 'background.jpg' },
      { image: png, filename: 'face-covering-1.png' }, { image: png, filename: 'item-details-1.png' }],
    background: 'opaque', size: '1024x1536', prompt
  }, async (_url, request) => {
    calls++;
    assert.deepEqual(request.body.getAll('image[]').map(file => file.name),
      ['model.jpg', 'outfit.png', 'background.jpg', 'face-covering-1.png', 'item-details-1.png']);
    assert.equal(request.body.get('background'), 'opaque');
    assert.equal(request.body.get('size'), '1024x1536');
    assert.equal(request.body.get('n'), '1');
    return Response.json({ data: [{ b64_json: png.toString('base64') }] });
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, png);
});

test('sends the image as a multipart edit with transparent PNG output', async () => {
  const result = await requestImageEdit({ apiKey: 'test-only', image: png, filename: 'item.png', prompt: 'Isolate garment', markup: png },
    async (url, request) => {
      assert.equal(url, 'https://api.openai.com/v1/images/edits');
      assert.equal(request.headers.Authorization, 'Bearer test-only');
      assert.equal(request.body.get('model'), model);
      assert.equal(request.body.get('output_format'), 'png');
      assert.equal(request.body.get('background'), 'transparent');
      assert.equal(request.body.get('image').type, 'image/png');
      assert.equal(request.body.get('markup').type, 'image/png');
      assert.equal(request.body.get('n'), '1');
      return Response.json({ data: [{ b64_json: png.toString('base64') }] });
    });
  assert.deepEqual(result, png);
  await assert.rejects(requestImageEdit(
    { apiKey: 'test-only', image: png, filename: 'item.png', prompt: 'Isolate garment' },
    async () => Response.json({}, { status: 429 })
  ), /rate or quota limit/);
});

test('reports actionable image errors with a request ID and redacts credentials', async () => {
  const request = { apiKey: 'sk-test-secret123', image: png, filename: 'item.png', prompt: 'Isolate garment' };
  const fail = (status, error) => requestImageEdit(request, async () =>
    Response.json({ error }, { status, headers: { 'x-request-id': 'req_test123' } }));
  await assert.rejects(fail(400, { code: 'moderation_blocked', moderation_details: { moderation_stage: 'output' } }),
    /blocked the generated image.*req_test123/);
  await assert.rejects(fail(429, { type: 'insufficient_quota', code: 'project_spend_limit_exceeded' }), /project reached its spending limit/);
  await assert.rejects(fail(429, { code: 'rate_limit_exceeded' }), /Too many requests/);
  await assert.rejects(fail(400, { message: 'Image dimensions are invalid. ' + request.apiKey }), error => {
    assert.match(error.message, /Image dimensions are invalid.*\[redacted\].*req_test123/);
    assert.doesNotMatch(error.message, /secret123/);
    return true;
  });
  await assert.rejects(requestImageEdit(request, async () => Response.json({ data: [] })), /returned no image data/);
});
