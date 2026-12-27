import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const folders = { item: 'Wardrobes', outfit: 'Outfits' };
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const assetPattern = /^[a-f0-9-]{36}\.(png|jpg|webp)$/;
const statuses = ['Purchased', 'Owned', 'Ordered', 'Wishlist', 'To Make'];
const purchaseStatus = status => status === 'Owned' || status === 'Ordered' ? 'Purchased' : status;
const maxImage = 25 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const preferencesFile = 'Outfit Designer.json';
const defaults = { categories: [], swatches: [], measurements: [], shopping: [] };
const color = /^#[0-9a-f]{6}$/i;
export const fittingModels = ['mannequin', 'goth', 'custom'];
export const fittingBackgrounds = ['studio', 'snow', 'forest', 'factory', 'balcony', 'beach', 'custom'];

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

function validVariant(value) {
  return ['original', 'cutout'].includes(value) ||
    (typeof value === 'string' && value.startsWith('edit:') && idPattern.test(value.slice(5)));
}

export async function atomicWrite(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, data, { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

function recordPath(root, kind, id) {
  ensure(Object.hasOwn(folders, kind) && idPattern.test(id), 'Invalid record identifier.');
  return path.join(root, folders[kind], id + '.json');
}

function validate(kind, record) {
  ensure(record?.name?.trim?.() && idPattern.test(record.id), 'Each record needs an ID and a name.');
  if (kind === 'item') {
    ensure(statuses.includes(record.status) && assetPattern.test(record.original), 'Invalid wardrobe item.');
    ensure(!record.cutout || assetPattern.test(record.cutout), 'Invalid cutout.');
    ensure(record.hair === undefined || (record.hair && typeof record.hair === 'object' && !Array.isArray(record.hair) &&
      Object.entries(record.hair).every(([part, value]) => ['front', 'back'].includes(part) && validVariant(value) &&
        (value === 'original' || (value === 'cutout' ? Boolean(record.cutout) :
          record.edits?.some(edit => edit?.id === value.slice(5)))))), 'Invalid front or back hair image.');
    ensure(record.colors === undefined || (typeof record.colors === 'string' && record.colors.length <= 240), 'Invalid item colors.');
    ensure(record.price === undefined || (typeof record.price === 'string' &&
      /^(?:[0-9]{1,9}(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(record.price)),
      'Enter a nonnegative price with up to two decimal places, or leave the price blank.');
    ensure(record.hairSplitMarkup === undefined || (assetPattern.test(record.hairSplitMarkup?.source) &&
      assetPattern.test(record.hairSplitMarkup?.file)), 'Invalid hair split annotation.');
    ensure(record.markups === undefined || (record.markups && typeof record.markups === 'object' &&
      !Array.isArray(record.markups) && Object.entries(record.markups).every(([source, file]) =>
        assetPattern.test(source) && assetPattern.test(file))), 'Invalid annotations.');
    ensure(record.variantOf === undefined || (idPattern.test(record.variantOf) && record.variantOf !== record.id), 'Invalid item variant.');
    ensure(record.categories === undefined || (Array.isArray(record.categories) &&
      record.categories.every(category => typeof category === 'string' && category.trim() && category.length <= 60)), 'Invalid item categories.');
    ensure(record.edits === undefined || (Array.isArray(record.edits) &&
      new Set(record.edits.map(edit => edit?.id)).size === record.edits.length &&
      record.edits.every(edit => edit && idPattern.test(edit.id) && assetPattern.test(edit.file) &&
        ['extract', 'edit', 'erase', 'hair', 'recolor'].includes(edit.kind))), 'Invalid image versions.');
    return;
  }
  ensure(record.silhouette === undefined || (['male', 'female'].includes(record.silhouette?.shape) &&
    color.test(record.silhouette?.color) &&
    [record.silhouette.x, record.silhouette.y, record.silhouette.rotation].every(value => value === undefined || Number.isFinite(value)) &&
    [record.silhouette.scale, record.silhouette.scaleY].every(value => value === undefined || (Number.isFinite(value) && value >= 10 && value <= 300)) &&
    [record.silhouette.locked, record.silhouette.mirrored].every(value => value === undefined || typeof value === 'boolean')), 'Invalid silhouette.');
  ensure(record.artboard === undefined || [record.artboard?.width, record.artboard?.height].every(value =>
    Number.isFinite(value) && value > 0 && value <= 10000), 'Invalid artboard dimensions.');
  ensure(record.notes === undefined || (typeof record.notes === 'string' && record.notes.length <= 50_000), 'Invalid outfit notes.');
  ensure(record.fittings === undefined || (Array.isArray(record.fittings) && record.fittings.every(fitting =>
    fitting && idPattern.test(fitting.id) && assetPattern.test(fitting.file) &&
    fittingModels.includes(fitting.model) && fittingBackgrounds.includes(fitting.background) &&
    typeof fitting.notes === 'string' && fitting.notes.length <= 8000 &&
    (fitting.editNotes === undefined || (typeof fitting.editNotes === 'string' && fitting.editNotes.length <= 8000)) &&
    (fitting.model === 'custom' ? assetPattern.test(fitting.modelFile) : fitting.modelFile === undefined) &&
    (fitting.background === 'custom' ? assetPattern.test(fitting.backgroundFile) : fitting.backgroundFile === undefined)
  )), 'Invalid fitting room history.');
  ensure(Array.isArray(record.layers) && record.layers.every(layer =>
    idPattern.test(layer.id) && idPattern.test(layer.itemId) &&
    [layer.x, layer.y, layer.scale, layer.rotation].every(Number.isFinite) &&
    layer.scale >= 10 && layer.scale <= 300 &&
    (layer.scaleY === undefined || (Number.isFinite(layer.scaleY) && layer.scaleY >= 10 && layer.scaleY <= 300)) &&
    validVariant(layer.variant) && (layer.hairPart === undefined || ['front', 'back'].includes(layer.hairPart)) &&
    typeof layer.hidden === 'boolean' && [layer.locked, layer.mirrored, layer.behindSilhouette].every(value =>
      value === undefined || typeof value === 'boolean')
  ), 'Invalid outfit layers.');
}

async function readRecord(file, kind) {
  const bytes = await readFile(file);
  const record = JSON.parse(bytes);
  validate(kind, record);
  if (kind === 'item') record.status = purchaseStatus(record.status);
  ensure(path.basename(file) === record.id + '.json', 'Record ID does not match its file.');
  return { record, revision: hash(bytes) };
}

export async function openLibrary(root) {
  await mkdir(path.join(root, 'Wardrobes', 'Images'), { recursive: true });
  await mkdir(path.join(root, 'Outfits'), { recursive: true });
  await mkdir(path.join(root, 'Conflicts'), { recursive: true });
  const result = { item: [], outfit: [], warnings: [] };
  const preferences = await readPreferences(root);
  for (const [kind, folder] of Object.entries(folders)) {
    const entries = await readdir(path.join(root, folder), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        result[kind].push(await readRecord(path.join(root, folder, entry.name), kind));
      } catch (error) {
        result.warnings.push(folder + '/' + entry.name + ': ' + error.message);
      }
    }
    result[kind].sort((a, b) => a.record.name.localeCompare(b.record.name));
  }
  return { ...result, preferences: preferences.record, preferencesRevision: preferences.revision };
}

function validatePreferences(record) {
  ensure(record && Array.isArray(record.categories) &&
    Array.isArray(record.measurements) && Array.isArray(record.shopping), 'Invalid library settings.');
  ensure(record.categories.every(value => typeof value === 'string' && value.trim() && value.length <= 60) &&
    (record.stores === undefined || (Array.isArray(record.stores) && record.stores.every(value =>
      typeof value === 'string' && value.trim() && value.length <= 120))) &&
    (record.swatches === undefined || (Array.isArray(record.swatches) && record.swatches.every(value => typeof value === 'string' && color.test(value)))) &&
    (record.backgrounds === undefined || (Array.isArray(record.backgrounds) &&
      new Set(record.backgrounds.map(value => value?.id)).size === record.backgrounds.length &&
      record.backgrounds.every(value => value && idPattern.test(value.id) && assetPattern.test(value.file) &&
        typeof value.name === 'string' && value.name.trim() && value.name.length <= 80))) &&
    (record.palettes === undefined || (Array.isArray(record.palettes) &&
      record.palettes.every(value => value && idPattern.test(value.id) && typeof value.name === 'string' && value.name.trim() &&
        (value.main === null || color.test(value.main)) && (value.trim === null || color.test(value.trim))))) &&
    record.measurements.every(value => value && idPattern.test(value.id) && typeof value.name === 'string' &&
      typeof value.notes === 'string' && value.notes.length <= 100000) &&
    record.shopping.every(id => idPattern.test(id)), 'Invalid library settings.');
}

async function readPreferences(root) {
  const bytes = await readFile(path.join(root, preferencesFile)).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!bytes) return { record: defaults, revision: null };
  const record = JSON.parse(bytes);
  validatePreferences(record);
  const { palettes = [], ...settings } = record;
  return {
    record: { ...settings, swatches: settings.swatches ?? [...new Set(palettes.flatMap(palette =>
      [palette.main, palette.trim]).filter(Boolean))] },
    revision: hash(bytes)
  };
}

export async function savePreferences(root, record, revision) {
  validatePreferences(record);
  const bytes = JSON.stringify(record, null, 2) + '\n';
  if ((await readPreferences(root)).revision !== revision) {
    const file = 'settings-' + randomUUID() + '.json';
    await atomicWrite(path.join(root, 'Conflicts', file), bytes);
    throw new Error('Library settings changed on disk. Your changes are in Conflicts/' + file + '. Refresh before retrying.');
  }
  await atomicWrite(path.join(root, preferencesFile), bytes);
  return { revision: hash(bytes) };
}

export async function saveRecord(root, kind, record, expected) {
  const destination = recordPath(root, kind, record.id);
  validate(kind, record);
  const next = { ...record, schemaVersion: 1 };
  if (kind === 'item') next.status = purchaseStatus(next.status);
  const bytes = JSON.stringify(next, null, 2) + '\n';
  const current = await readFile(destination).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if ((current ? hash(current) : null) !== expected) {
    const name = kind + '-' + record.id + '-' + randomUUID() + '.json';
    await atomicWrite(path.join(root, 'Conflicts', name), bytes);
    return { conflict: name };
  }
  await atomicWrite(destination, bytes);
  return { record: next, revision: hash(bytes) };
}

export async function deleteRecord(root, kind, id, expected) {
  const source = recordPath(root, kind, id);
  const current = await readRecord(source, kind);
  ensure(current.revision === expected, 'This record changed on disk. Refresh before deleting it.');
  if (kind === 'item') {
    const library = await openLibrary(root);
    ensure(!library.warnings.length, 'Resolve unreadable library records before deleting an item.');
    const usedBy = library.outfit.filter(entry => entry.record.layers.some(layer => layer.itemId === id));
    ensure(!usedBy.length, 'Remove this item from these saved outfits first: ' + usedBy.map(entry => entry.record.name).join(', '));
    ensure(!library.item.some(entry => entry.record.variantOf === id), 'Delete this item’s variants before deleting the base item.');
  }
  const folder = path.join(root, 'Deleted', folders[kind], randomUUID());
  await mkdir(folder, { recursive: true });
  await rename(source, path.join(folder, path.basename(source)));
}

export async function exportFitting(root, outfitId, fittingId) {
  const { record } = await readRecord(recordPath(root, 'outfit', outfitId), 'outfit');
  const fitting = record.fittings?.find(entry => entry.id === fittingId);
  ensure(fitting, 'Choose a saved fitting preview to export.');
  const bytes = await readImage(root, fitting.file);
  ensure(imageExtension(bytes) === 'png', 'The saved fitting preview is not a PNG.');
  const name = record.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 90) || 'Outfit';
  const folder = path.join(root, 'Renders');
  await mkdir(folder, { recursive: true });
  const destination = path.join(folder, name + ' - fitting - ' + randomUUID() + '.png');
  await atomicWrite(destination, bytes);
  return destination;
}

function imageExtension(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  throw new Error('Choose a PNG, JPEG, or WebP image.');
}

export async function addImage(root, data) {
  ensure(data.byteLength > 0 && data.byteLength <= maxImage, 'Images must be 25 MB or smaller.');
  const bytes = Buffer.from(data);
  const name = randomUUID() + '.' + imageExtension(bytes);
  await atomicWrite(path.join(root, 'Wardrobes', 'Images', name), bytes);
  return name;
}

export async function readImage(root, name) {
  ensure(assetPattern.test(name), 'Invalid image name.');
  return readFile(path.join(root, 'Wardrobes', 'Images', name));
}

function itemImages(item) {
  return [item.original, item.cutout, ...(item.edits ?? []).map(edit => edit.file), item.hairSplitMarkup?.file,
    ...Object.values(item.markups ?? {})].filter(Boolean);
}

function fittingImages(outfit) {
  return (outfit.fittings ?? []).flatMap(fitting =>
    [fitting.file, fitting.modelFile, fitting.backgroundFile].filter(Boolean));
}

export async function exportBackup(root) {
  const library = await openLibrary(root);
  ensure(library.warnings.length === 0, 'Review unreadable records before exporting.');
  const items = library.item.map(entry => entry.record);
  const outfits = library.outfit.map(entry => entry.record);
  const images = {};
  const backgrounds = (library.preferences.backgrounds ?? []).map(scene => scene.file);
  for (const name of new Set([...items.flatMap(itemImages), ...outfits.flatMap(fittingImages), ...backgrounds])) {
    images[name] = (await readImage(root, name)).toString('base64');
  }
  return JSON.stringify({ format: 'outfit-designer-backup', version: 1, items, outfits, images, preferences: library.preferences });
}

export async function restoreBackup(root, json) {
  const backup = JSON.parse(json);
  ensure(backup.format === 'outfit-designer-backup' && backup.version === 1, 'Unsupported backup format.');
  ensure(Array.isArray(backup.items) && Array.isArray(backup.outfits) && backup.images &&
    typeof backup.images === 'object' && !Array.isArray(backup.images), 'Incomplete backup.');
  if (backup.preferences !== undefined) validatePreferences(backup.preferences);
  const imageEntries = Object.entries(backup.images).map(([name, data]) => {
    ensure(assetPattern.test(name) && typeof data === 'string' && data.length <= Math.ceil(maxImage / 3) * 4, 'Invalid backup image.');
    const bytes = Buffer.from(data, 'base64');
    ensure(name.endsWith('.' + imageExtension(bytes)), 'Backup image format mismatch.');
    return [name, bytes];
  });
  const names = new Set(imageEntries.map(([name]) => name));
  ensure((backup.preferences?.backgrounds ?? []).every(scene => names.has(scene.file)), 'Missing saved background image in backup.');
  const ids = new Set();
  for (const item of backup.items) {
    validate('item', item);
    ensure(!ids.has(item.id) && itemImages(item).every(name => names.has(name)), 'Invalid item in backup.');
    ids.add(item.id);
  }
  const outfitIds = new Set();
  for (const outfit of backup.outfits) {
    validate('outfit', outfit);
    ensure(!outfitIds.has(outfit.id) && outfit.layers.every(layer => ids.has(layer.itemId)) &&
      fittingImages(outfit).every(name => names.has(name)), 'Invalid outfit in backup.');
    outfitIds.add(outfit.id);
  }

  // Reserve a fresh folder so restoring never overwrites a synced library.
  const destination = path.join(root, 'Outfit Designer Restored ' + randomUUID().slice(0, 8));
  await mkdir(destination);
  try {
    await openLibrary(destination);
    if (backup.preferences !== undefined) await savePreferences(destination, backup.preferences, null);
    for (const [name, bytes] of imageEntries) {
      await atomicWrite(path.join(destination, 'Wardrobes', 'Images', name), bytes);
    }
    for (const [kind, records] of [['item', backup.items], ['outfit', backup.outfits]]) {
      for (const record of records) await saveRecord(destination, kind, record, null);
    }
    return destination;
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}
