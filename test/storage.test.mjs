import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { addImage, deleteRecord, exportBackup, openLibrary, restoreBackup, savePreferences, saveRecord } from '../desktop/store.mjs';
import { emptySearch, matchesItem, missingItems } from '../src/model.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+c5f0AAAAASUVORK5CYII=', 'base64');

test('reuses one wardrobe item across outfits and preserves both in a restored backup', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'outfit-library-'));
  try {
    await openLibrary(root);
    const original = await addImage(root, png);
    const cutout = await addImage(root, png);
    const edit = { id: randomUUID(), kind: 'edit', file: await addImage(root, png) };
    const editSettings = { main: '#101010', trim: '#aa0022', notes: '- Keep the original seams.' };
    const item = {
      id: randomUUID(), name: 'Black gloves', status: 'Wishlist', category: 'Accessory',
      store: '', url: '', original, cutout, edits: [edit], editSettings, price: '24.95'
    };
    const itemEntry = await saveRecord(root, 'item', item, null);
    for (const price of ['-1', '2.345', 'abc']) {
      await assert.rejects(saveRecord(root, 'item', { ...item, price }, itemEntry.revision), /nonnegative price/);
    }
    const makeOutfit = (name, x) => ({
      name, id: randomUUID(),
      layers: [{ id: randomUUID(), itemId: item.id, x, y: 50, scale: 100, rotation: 0,
        variant: x === 33 ? 'cutout' : 'edit:' + edit.id, hidden: false }]
    });
    const outfits = [makeOutfit('Gothic', 33), makeOutfit('Industrial', 69)];
    for (const outfit of outfits) await saveRecord(root, 'outfit', outfit, null);
    assert.deepEqual(missingItems([item], outfits), [{ item, outfits: 2 }]);

    const restored = await restoreBackup(root, await exportBackup(root));
    const library = await openLibrary(restored);
    assert.equal(library.item.length, 1);
    assert.deepEqual(library.item[0].record.editSettings, editSettings);
    assert.equal(library.item[0].record.price, '24.95');
    assert.deepEqual(library.outfit.map(entry => entry.record.layers[0].x), [33, 69]);
    assert.deepEqual(library.outfit.map(entry => entry.record.layers[0].variant), ['cutout', 'edit:' + edit.id]);
    assert.deepEqual(await readFile(path.join(restored, 'Wardrobes', 'Images', original)), png);
    assert.deepEqual(await readFile(path.join(restored, 'Wardrobes', 'Images', cutout)), png);
    assert.deepEqual(await readFile(path.join(restored, 'Wardrobes', 'Images', edit.file)), png);

    const owned = { ...item, status: 'Purchased' };
    await saveRecord(root, 'item', owned, itemEntry.revision);
    assert.deepEqual(missingItems([owned], outfits), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('preserves a changed synced record and separately saves the stale edits', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'outfit-conflict-'));
  try {
    await openLibrary(root);
    const outfit = { id: randomUUID(), name: 'Original', layers: [] };
    const first = await saveRecord(root, 'outfit', outfit, null);
    const current = path.join(root, 'Outfits', outfit.id + '.json');
    await writeFile(current, JSON.stringify({ ...outfit, name: 'Synced' }));
    const stale = await saveRecord(root, 'outfit', { ...outfit, name: 'Local' }, first.revision);
    assert.match(stale.conflict, /^outfit-/);
    assert.equal(JSON.parse(await readFile(current, 'utf8')).name, 'Synced');
    assert.equal(JSON.parse(await readFile(path.join(root, 'Conflicts', stale.conflict), 'utf8')).name, 'Local');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('stores physical variants and keeps library settings in portable backups', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'outfit-variants-'));
  try {
    await openLibrary(root);
    const original = await addImage(root, png);
    const originalItem = { id: randomUUID(), name: 'Gloves', status: 'Purchased', category: 'Arms', categories: ['Arms', 'Gloves'], original };
    const red = { ...originalItem, id: randomUUID(), name: 'Gloves — red', variantOf: originalItem.id, status: 'Wishlist' };
    const blue = { ...red, id: randomUUID(), name: 'Gloves — blue' };
    for (const item of [originalItem, red, blue]) await saveRecord(root, 'item', item, null);
    const outfit = {
      id: randomUUID(), name: 'Both colors', notes: 'Bring the red pair.', silhouette: { shape: 'male', color: '#777777' },
      layers: [red, blue].map(item => ({
        id: randomUUID(), itemId: item.id, variant: 'original', x: 50, y: 50, scale: 100, rotation: 0, hidden: false,
        locked: item.id === blue.id, mirrored: item.id === red.id,
        ...(item.id === red.id ? { scaleY: 68 } : {})
      }))
    };
    await saveRecord(root, 'outfit', outfit, null);
    const settings = {
      categories: ['Arms', 'Gloves'],
      stores: ['Latex Shop'],
      palettes: [{ id: randomUUID(), name: 'Black and red', main: '#101010', trim: '#a52020' }],
      measurements: [{ id: randomUUID(), name: 'Arms', notes: 'Wrist — 16 cm' }],
      shopping: [red.id, blue.id]
    };
    await savePreferences(root, settings, null);
    assert.deepEqual(new Set(missingItems([originalItem, red, blue], [outfit]).map(({ item }) => item.id)), new Set([red.id, blue.id]));
    await assert.rejects(savePreferences(root, { ...settings, shopping: [] }, null), /settings changed on disk/);
    const restored = await openLibrary(await restoreBackup(root, await exportBackup(root)));
    const { palettes, ...expectedSettings } = settings;
    assert.deepEqual(restored.preferences, { ...expectedSettings, swatches: [palettes[0].main, palettes[0].trim] });
    assert.deepEqual(restored.outfit[0].record.silhouette, outfit.silhouette);
    assert.equal(restored.outfit[0].record.notes, 'Bring the red pair.');
    assert.deepEqual(restored.outfit[0].record.layers, outfit.layers);
    assert.equal(restored.item.find(entry => entry.record.id === red.id).record.variantOf, originalItem.id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('migrates an older Owned record and archives records without breaking outfit links', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'outfit-delete-'));
  try {
    await openLibrary(root);
    const original = await addImage(root, png);
    const item = { id: randomUUID(), name: 'Gloves', category: 'Arms', store: 'Retailer', colors: 'Red', status: 'Owned', original };
    const file = path.join(root, 'Wardrobes', item.id + '.json');
    await writeFile(file, JSON.stringify(item));
    const before = (await openLibrary(root)).item[0];
    assert.equal(before.record.status, 'Purchased');
    const ordered = { ...item, id: randomUUID(), name: 'Previously ordered', status: 'Ordered' };
    const orderedFile = path.join(root, 'Wardrobes', ordered.id + '.json');
    await writeFile(orderedFile, JSON.stringify(ordered));
    const migrated = (await openLibrary(root)).item.find(entry => entry.record.id === ordered.id);
    assert.equal(migrated.record.status, 'Purchased');
    await deleteRecord(root, 'item', ordered.id, migrated.revision);
    assert.ok(matchesItem(before.record, { ...emptySearch, query: 'purchased red retailer' }));
    assert.ok(matchesItem(before.record, { ...emptySearch, field: 'category', query: 'arms' }));
    assert.equal(matchesItem(before.record, { ...emptySearch, field: 'store', query: 'red' }), false);
    const outfit = await saveRecord(root, 'outfit', {
      id: randomUUID(), name: 'Pair',
      layers: [{ id: randomUUID(), itemId: item.id, x: 50, y: 50, scale: 100, rotation: 0, hidden: false, variant: 'original' }]
    }, null);
    await assert.rejects(deleteRecord(root, 'item', item.id, before.revision), /Pair/);
    await assert.rejects(deleteRecord(root, 'outfit', outfit.record.id, 'stale'), /changed on disk/);
    await deleteRecord(root, 'outfit', outfit.record.id, outfit.revision);
    await deleteRecord(root, 'item', item.id, before.revision);
    assert.equal((await openLibrary(root)).item.length, 0);
    assert.equal((await openLibrary(root)).outfit.length, 0);
    assert.deepEqual(await readFile(path.join(root, 'Wardrobes', 'Images', original)), png);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('portable backups restore fitting previews and custom references', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'outfit-fitting-'));
  try {
    await openLibrary(root);
    const file = await addImage(root, png);
    const modelFile = await addImage(root, png);
    const backgroundFile = await addImage(root, png);
    const fitting = {
      id: randomUUID(), file, model: 'custom', background: 'custom', modelFile, backgroundFile,
      notes: 'Side pose at dusk', createdAt: new Date().toISOString()
    };
    const outfit = { id: randomUUID(), name: 'Fitting history', layers: [], fittings: [fitting] };
    await saveRecord(root, 'outfit', outfit, null);
    const scene = { id: randomUUID(), name: 'Rainy rooftop', file: await addImage(root, png) };
    await savePreferences(root, { categories: [], measurements: [], shopping: [], backgrounds: [scene] }, null);
    const restored = await restoreBackup(root, await exportBackup(root));
    const library = await openLibrary(restored);
    assert.deepEqual(library.outfit[0].record.fittings, [fitting]);
    assert.deepEqual(library.preferences.backgrounds, [scene]);
    for (const name of [file, modelFile, backgroundFile, scene.file]) {
      assert.deepEqual(await readFile(path.join(restored, 'Wardrobes', 'Images', name)), png);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('keeps front and back hair with one purchasable item and restores both outfit layers', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'outfit-hair-'));
  try {
    await openLibrary(root);
    const original = await addImage(root, png);
    const back = { id: randomUUID(), kind: 'hair', file: await addImage(root, png) };
    const item = { id: randomUUID(), name: 'Black wig', status: 'Wishlist', category: 'Hair', original,
      edits: [back], hair: { front: 'original', back: 'edit:' + back.id } };
    await saveRecord(root, 'item', item, null);
    const outfit = { id: randomUUID(), name: 'Goth outfit', layers: ['back', 'front'].map(hairPart => ({
      id: randomUUID(), itemId: item.id, variant: item.hair[hairPart], hairPart,
      behindSilhouette: hairPart === 'back', x: 50, y: 22, scale: 55, rotation: 0, hidden: false
    })) };
    await saveRecord(root, 'outfit', outfit, null);
    assert.deepEqual(missingItems([item], [outfit]), [{ item, outfits: 1 }]);
    const restored = await openLibrary(await restoreBackup(root, await exportBackup(root)));
    assert.deepEqual(restored.item[0].record.hair, item.hair);
    assert.deepEqual(restored.outfit[0].record.layers, outfit.layers);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
