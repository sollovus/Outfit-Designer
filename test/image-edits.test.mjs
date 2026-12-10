import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFittingPrompt, buildPrompt, model, requestImageEdit } from '../desktop/image-edits.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+c5f0AAAAASUVORK5CYII=', 'base64');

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
  assert.throws(() => buildPrompt({ ...subject, kind: 'edit', main: null, trim: null, notes: '' }), /Choose a color/);
});

test('uses one fitting request with the model, garments and scene in order', async () => {
  const prompt = buildFittingPrompt({ notes: 'Side pose at dusk', hasBackground: true, mannequin: true, items: 'Corset, boots' });
  assert.match(prompt, /Reference 1 is the subject/);
  assert.match(prompt, /Reference 2 is a wardrobe collage/);
  assert.match(prompt, /Reference 3 is the selected location/);
  assert.match(prompt, /featureless fashion mannequin/);
  assert.match(prompt, /Side pose at dusk/);
  let calls = 0;
  const result = await requestImageEdit({
    apiKey: 'test-only', image: png, filename: 'model.jpg',
    references: [{ image: png, filename: 'outfit.png' }, { image: png, filename: 'background.jpg' }],
    background: 'opaque', size: '1024x1536', prompt
  }, async (_url, request) => {
    calls++;
    assert.deepEqual(request.body.getAll('image[]').map(file => file.name), ['model.jpg', 'outfit.png', 'background.jpg']);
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
