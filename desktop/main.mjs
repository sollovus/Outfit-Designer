import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.mjs';
import { buildFittingPrompt, buildHairSplitPrompt, buildPrompt, requestBackgroundImage, requestImageEdit, requestModelImage } from './image-edits.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
let window;
let root;
let operations = Promise.resolve();
let sessionApiKey = process.env.OPENAI_API_KEY?.trim() ?? '';

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      { id: 'save-all', label: 'Save', accelerator: 'CommandOrControl+S',
        click: () => { if (window && !window.isDestroyed()) window.webContents.send('outfit:save-all'); } },
      { type: 'separator' },
      { id: 'exit', label: 'Exit', click: () => app.quit() }
    ] },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' }
  ]));
}

function createWindow() {
  window = new BrowserWindow({
    width: 1320, height: 880, minWidth: 850, minHeight: 580,
    backgroundColor: '#171716',
    webPreferences: { preload: path.join(directory, 'preload.cjs'), sandbox: true, contextIsolation: true }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning',
      title: 'Exit Outfit Designer',
      message: 'You have unsaved changes or work in progress.',
      detail: 'Keep editing to return and save your changes.',
      buttons: ['Keep editing', 'Exit without saving'],
      defaultId: 0,
      cancelId: 0
    });
    if (choice === 1) event.preventDefault();
  });
  window.loadFile(path.join(directory, '../dist/index.html'));
}

const settings = () => path.join(app.getPath('userData'), 'library.json');
async function connect(folder) {
  const library = await store.openLibrary(folder);
  await store.atomicWrite(settings(), JSON.stringify({ folder }));
  root = folder;
  return { root, ...library };
}

function handle(name, action, requiresLibrary = true) {
  ipcMain.handle('outfit:' + name, (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Invalid application window.');
    }
    const result = operations.then(() => {
      if (requiresLibrary && !root) throw new Error('Choose a library folder first.');
      return action(...args);
    });
    operations = result.catch(() => {});
    return result;
  });
}

handle('chooseFolder', async () => {
  const result = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : connect(result.filePaths[0]);
}, false);

handle('load', async () => {
  if (!root) return null;
  return { root, ...await store.openLibrary(root) };
}, false);

handle('pickImages', async () => {
  const result = await dialog.showOpenDialog(window, {
    properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
  });
  const images = [];
  for (const file of result.filePaths) {
    if ((await stat(file)).size > 25 * 1024 * 1024) throw new Error('Images must be 25 MB or smaller.');
    images.push({ name: path.basename(file), bytes: await readFile(file) });
  }
  return images;
});

handle('addImage', bytes => store.addImage(root, bytes));
handle('readImage', name => store.readImage(root, name));
async function saveMarkups(record, drafts) {
  if (!drafts || !Object.keys(drafts).length) return record;
  const markups = { ...record.markups };
  const allowed = [record.original, record.cutout, ...(record.edits ?? []).map(edit => edit.file)];
  for (const [source, bytes] of Object.entries(drafts)) {
    if (!allowed.includes(source) ||
      (bytes !== null && (!(bytes instanceof Uint8Array) || bytes.byteLength > 20 * 1024 * 1024))) {
      throw new Error('Invalid pen marks for this image.');
    }
    if (bytes === null) delete markups[source];
    else markups[source] = await store.addImage(root, bytes);
  }
  return { ...record, markups };
}

handle('save', async (kind, record, revision, drafts) =>
  store.saveRecord(root, kind, kind === 'item' ? await saveMarkups(record, drafts) : record, revision));
handle('deleteRecord', (kind, id, revision) => store.deleteRecord(root, kind, id, revision));
handle('deleteImageVersion', async (record, revision, version, drafts) => {
  const library = await store.openLibrary(root);
  const saved = library.item.find(entry => entry.record.id === record.id);
  if (!saved || saved.revision !== revision) throw new Error('This item changed on disk. Refresh before deleting a version.');
  if (library.warnings.length) throw new Error('Resolve unreadable library records before deleting a version.');
  const item = saved.record;
  const file = version === 'cutout' ? item.cutout : item.edits?.find(edit => 'edit:' + edit.id === version)?.file;
  if (!file) throw new Error('Choose a removable image version.');
  const usedBy = library.outfit.filter(({ record }) =>
    record.layers.some(layer => layer.itemId === item.id && layer.variant === version));
  if (usedBy.length) throw new Error('Change or remove this image version in these saved outfits first: ' +
    usedBy.map(({ record }) => record.name).join(', '));

  const next = { ...record };
  if (version === 'cutout') delete next.cutout;
  else next.edits = item.edits.filter(edit => 'edit:' + edit.id !== version);
  if (record.hair) {
    next.hair = { ...record.hair };
    for (const part of ['front', 'back']) {
      if (next.hair[part] === version) delete next.hair[part];
    }
    if (!Object.keys(next.hair).length) delete next.hair;
  }
  const markupDrafts = { ...drafts };
  if (![next.original, next.cutout, ...(next.edits ?? []).map(edit => edit.file)].includes(file)) {
    const markups = { ...next.markups };
    delete markups[file];
    delete markupDrafts[file];
    next.markups = markups;
    if (next.hairSplitMarkup?.source === file) delete next.hairSplitMarkup;
  }
  return store.saveRecord(root, 'item', await saveMarkups(next, markupDrafts), revision);
});
handle('openProductLink', async value => {
  const url = URL.parse(value);
  if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Enter a valid http or https product link on the wardrobe item.');
  }
  await shell.openExternal(url.href);
});
handle('savePreferences', (record, revision) => store.savePreferences(root, record, revision));
handle('pasteImage', async () => {
  const items = await clipboard.read();
  for (const item of items) {
    const type = ['image/png', 'image/jpeg', 'image/webp'].find(value => item.types.includes(value));
    if (!type) continue;
    const blob = await item.getType(type);
    if (blob.size > 25 * 1024 * 1024) throw new Error('Clipboard photos must be 25 MB or smaller.');
    const image = nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer()));
    if (!image.isEmpty()) return image.toPNG();
  }
  return null;
});
handle('exportFitting', (outfitId, fittingId) => store.exportFitting(root, outfitId, fittingId));
handle('exportPng', async (name, bytes) => {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > 30 * 1024 * 1024) throw new Error('Invalid PNG export.');
  const safeName = String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().slice(0, 100) || 'Outfit';
  const result = await dialog.showSaveDialog(window, {
    defaultPath: safeName + '.png', filters: [{ name: 'PNG image', extensions: ['png'] }]
  });
  if (result.canceled) return false;
  await store.atomicWrite(result.filePath, bytes);
  return true;
});

handle('aiStatus', () => Boolean(sessionApiKey), false);
handle('setApiKey', key => {
  if (typeof key !== 'string' || key.length > 512 || /\s/.test(key.trim())) {
    throw new Error('Enter one OpenAI API key.');
  }
  sessionApiKey = key.trim();
  return Boolean(sessionApiKey);
}, false);

handle('editImage', async (record, revision, request, drafts) => {
  if (!sessionApiKey) throw new Error('Connect an OpenAI API key first.');
  const library = await store.openLibrary(root);
  const current = library.item.find(item => item.record.id === record.id);
  if (!current || current.revision !== revision) {
    throw new Error('This item changed on disk. Your edit notes are still open. Refresh the wardrobe before trying again.');
  }
  const saved = current.record;
  const source = request.source ?? saved.original;
  const allowed = [saved.original, saved.cutout, ...(saved.edits ?? []).map(edit => edit.file)];
  if (!source || !allowed.includes(source)) throw new Error('Choose an image from this wardrobe item.');
  const markup = request.markup === undefined && saved.markups?.[source] ?
    await store.readImage(root, saved.markups[source]) : request.markup;
  if (markup && (!(markup instanceof Uint8Array) || markup.byteLength > 20 * 1024 * 1024)) {
    throw new Error('The red-pen markup is too large.');
  }
  const isCutout = !request.main && !request.trim && typeof request.notes === 'string' && !request.notes.trim() && !markup;
  const prompt = buildPrompt({ ...request, kind: 'edit', markup,
    name: record.name, category: (record.categories ?? [record.category]).join(', ') });
  const image = await store.readImage(root, source);
  const png = await requestImageEdit({ apiKey: sessionApiKey, image, filename: source, prompt, markup });
  const decoded = nativeImage.createFromBuffer(png);
  if (decoded.isEmpty()) throw new Error('OpenAI returned an unreadable image.');
  const bitmap = decoded.toBitmap();
  let visible = false;
  let transparent = false;
  for (let offset = 3; offset < bitmap.length && !(visible && transparent); offset += 4) {
    visible ||= bitmap[offset] > 0;
    transparent ||= bitmap[offset] === 0;
  }
  if (!visible || !transparent) throw new Error('The result did not contain both a garment and a transparent background.');
  const edit = { id: randomUUID(), kind: isCutout ? 'extract' : 'edit', file: await store.addImage(root, png) };
  const updated = await saveMarkups(record, {
    ...drafts, ...(request.markup === undefined ? {} : { [source]: request.markup })
  });
  return store.saveRecord(root, 'item', { ...updated, edits: [...(saved.edits ?? []), edit] }, revision);
});

handle('splitHair', async (record, revision, source, markup, drafts) => {
  if (!sessionApiKey) throw new Error('Connect an OpenAI API key first.');
  const library = await store.openLibrary(root);
  const current = library.item.find(entry => entry.record.id === record.id);
  if (!current || current.revision !== revision) throw new Error('This item changed on disk. Refresh before splitting its hair.');
  const saved = current.record;
  if (![saved.original, saved.cutout, ...(saved.edits ?? []).map(edit => edit.file)].includes(source)) {
    throw new Error('Choose an image from this wardrobe item.');
  }
  const original = await store.readImage(root, source);
  const existing = saved.hairSplitMarkup?.source === source ? saved.hairSplitMarkup.file : undefined;
  const marks = markup ?? (existing ? await store.readImage(root, existing) : undefined);
  if (!(marks instanceof Uint8Array) || marks.byteLength > 20 * 1024 * 1024) {
    throw new Error('Mark front hair in red and back hair in blue before generating.');
  }
  const overlay = nativeImage.createFromBuffer(Buffer.from(marks));
  const { width, height } = nativeImage.createFromBuffer(original).getSize();
  const overlaySize = overlay.getSize();
  if (overlay.isEmpty() || width !== overlaySize.width || height !== overlaySize.height) {
    throw new Error('Hair highlights must match the source image dimensions.');
  }
  const colors = overlay.toBitmap();
  let red = false;
  let blue = false;
  for (let i = 0; i < colors.length && !(red && blue); i += 4) {
    if (colors[i + 3] < 200) continue;
    red ||= colors[i + 2] > 200 && colors[i] < 110 && colors[i + 1] < 110;
    blue ||= colors[i] > 200 && colors[i + 2] < 110;
  }
  if (!red || !blue) throw new Error('Draw both red front-hair marks and blue back-hair marks. No request was sent.');

  const png = await requestImageEdit({
    apiKey: sessionApiKey, image: original, filename: source, markup: marks,
    prompt: buildHairSplitPrompt(record.name, record.editSettings?.notes ?? ''), size: '1536x1024'
  });
  const sheet = nativeImage.createFromBuffer(png);
  const dimensions = sheet.getSize();
  if (dimensions.width !== 1536 || dimensions.height !== 1024) throw new Error('OpenAI did not return the expected hair sheet size.');
  const parts = [0, 768].map(x => sheet.crop({ x, y: 0, width: 768, height: 1024 }));
  const hasCutout = image => {
    const pixels = image.toBitmap();
    let visible = 0;
    let clear = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] >= 160) visible++;
      if (pixels[i] === 0) clear++;
    }
    return visible >= 64 && clear >= 64;
  };
  if (!parts.every(hasCutout)) throw new Error('The result did not contain two separate transparent hair layers. No images were added.');
  const sheetPixels = sheet.toBitmap();
  for (let y = 0; y < 1024; y++) {
    if (sheetPixels[(y * 1536 + 767) * 4 + 3] > 0 || sheetPixels[(y * 1536 + 768) * 4 + 3] > 0) {
      throw new Error('The generated front and back hair overlap the middle divider. No images were added.');
    }
  }
  const edits = [];
  for (const part of parts) edits.push({ id: randomUUID(), kind: 'hair', file: await store.addImage(root, part.toPNG()) });
  const annotation = markup ? await store.addImage(root, markup) : existing;
  const updated = await saveMarkups(record, drafts);
  return store.saveRecord(root, 'item', {
    ...updated,
    edits: [...(saved.edits ?? []), ...edits],
    hair: { front: 'edit:' + edits[0].id, back: 'edit:' + edits[1].id },
    hairSplitMarkup: { source, file: annotation }
  }, revision);
});

handle('createFittingModel', async (notes, image) => {
  if (image !== undefined && (!(image instanceof Uint8Array) || !image.byteLength || image.byteLength > 25 * 1024 * 1024 ||
      nativeImage.createFromBuffer(Buffer.from(image)).isEmpty())) {
    throw new Error('Choose a readable model image smaller than 25 MB.');
  }
  const png = await requestModelImage({ apiKey: sessionApiKey, notes, image });
  if (nativeImage.createFromBuffer(png).isEmpty()) throw new Error('OpenAI returned an unreadable model image.');
  return new Uint8Array(png);
});

handle('createFittingBackground', async (notes, file) => {
  const source = file === undefined ? undefined : { image: await store.readImage(root, file), filename: file };
  const png = await requestBackgroundImage({ apiKey: sessionApiKey, notes, source });
  if (nativeImage.createFromBuffer(png).isEmpty()) throw new Error('OpenAI returned an unreadable background image.');
  return store.addImage(root, png);
});

async function collectFittingDetails(visible, byId) {
  const details = new Map();
  for (const layer of visible) {
    const item = byId.get(layer.itemId);
    if (!item) continue;
    const edited = item.edits?.find(edit => 'edit:' + edit.id === layer.variant)?.file;
    const file = (layer.variant === 'cutout' ? item.cutout : edited) ?? item.original;
    const name = item.name + (layer.hairPart ? ' (' + layer.hairPart + ' hair)' : '');
    const labels = [item.name, ...(item.categories ?? [item.category])].join(' ');
    const face = /\b(?:masks?|gasmasks?|respirators?|balaclavas?|veils?|face[ -]coverings?|face[ -]shields?)\b/i.test(labels);
    details.set(JSON.stringify([file, name]), { file, name, face });
  }
  const photos = [];
  for (const { file, name, face } of details.values()) {
    const image = nativeImage.createFromBuffer(await store.readImage(root, file));
    if (image.isEmpty()) throw new Error('The fitting reference for “' + name + '” could not be opened.');
    const { width, height } = image.getSize();
    const maxEdge = Math.max(width, height);
    const thumbnail = maxEdge > 464 ? image.resize(width >= height ? { width: 464 } : { height: 464 }) : image;
    photos.push({ name, face, thumbnail });
  }
  return photos;
}

function fittingDetailSheet(photos) {
  const tile = 480;
  const columns = Math.min(3, photos.length);
  const width = tile * columns;
  const height = tile * Math.ceil(photos.length / columns);
  const pixels = Buffer.alloc(width * height * 4);
  photos.forEach(({ thumbnail }, index) => {
    const { width: w, height: h } = thumbnail.getSize();
    const source = thumbnail.toBitmap();
    const x = (index % columns) * tile + Math.floor((tile - w) / 2);
    const y = Math.floor(index / columns) * tile + Math.floor((tile - h) / 2);
    for (let row = 0; row < h; row++) {
      source.copy(pixels, ((y + row) * width + x) * 4, row * w * 4, (row + 1) * w * 4);
    }
  });
  return { image: nativeImage.createFromBitmap(pixels, { width, height }).toPNG(), columns };
}

handle('generateFitting', async (id, revision, request) => {
  if (!sessionApiKey) throw new Error('Connect an OpenAI API key first.');
  const { model, background, notes, outfitImage, modelImage, backgroundImage } = request;
  if (!store.fittingModels.includes(model) || !store.fittingBackgrounds.includes(background) ||
      Boolean(backgroundImage) !== (background !== 'studio')) {
    throw new Error('Choose a model and a valid background.');
  }
  const references = [{ image: outfitImage, filename: 'outfit.png' }];
  if (backgroundImage) references.push({ image: backgroundImage, filename: 'background.jpg' });
  for (const image of [modelImage, ...references.map(reference => reference.image)]) {
    if (!(image instanceof Uint8Array) || !image.byteLength || image.byteLength > 25 * 1024 * 1024) {
      throw new Error('Choose photos and an outfit preview smaller than 25 MB each.');
    }
  }
  const library = await store.openLibrary(root);
  const entry = library.outfit.find(entry => entry.record.id === id);
  if (!entry) throw new Error('Save an outfit before using the fitting room.');
  if (entry.revision !== revision) throw new Error('This outfit changed on disk. Refresh before generating a fitting preview.');
  const visible = entry.record.layers.filter(layer => !layer.hidden);
  if (!visible.length) throw new Error('Add a visible garment to this outfit first.');
  const byId = new Map(library.item.map(entry => [entry.record.id, entry.record]));
  const items = [...new Set(visible.map(layer => byId.get(layer.itemId)?.name).filter(Boolean))].join(', ').slice(0, 3000);
  const details = await collectFittingDetails(visible, byId);
  const detailNames = [];
  const masks = details.filter(detail => detail.face).slice(0, 8);
  for (const { name, thumbnail } of masks) {
    references.push({ image: thumbnail.toPNG(), filename: 'face-covering-' + (detailNames.length + 1) + '.png' });
    detailNames.push(name);
  }
  const sheetItems = details.filter(detail => !masks.includes(detail));
  const itemSheets = [];
  for (let offset = 0; offset < sheetItems.length; offset += 9) {
    const photos = sheetItems.slice(offset, offset + 9);
    const { image, columns } = fittingDetailSheet(photos);
    references.push({ image, filename: 'item-details-' + (itemSheets.length + 1) + '.png' });
    itemSheets.push({ columns, names: photos.map(({ name }) => name) });
  }
  const prompt = buildFittingPrompt({
    notes, hasBackground: Boolean(backgroundImage), mannequin: model === 'mannequin', items, faceCoverings: detailNames, itemSheets
  });
  const png = await requestImageEdit({
    apiKey: sessionApiKey, image: modelImage, filename: 'model.jpg', references, prompt,
    background: 'opaque', size: '1024x1536'
  });
  if (nativeImage.createFromBuffer(png).isEmpty()) throw new Error('OpenAI returned an unreadable fitting image.');
  const fitting = {
    id: randomUUID(), file: await store.addImage(root, png), model, background,
    notes, createdAt: new Date().toISOString(),
    ...(model === 'custom' ? { modelFile: await store.addImage(root, modelImage) } : {}),
    ...(background === 'custom' ? { backgroundFile: await store.addImage(root, backgroundImage) } : {})
  };
  return store.saveRecord(root, 'outfit', {
    ...entry.record, fittings: [...(entry.record.fittings ?? []), fitting]
  }, entry.revision);
});

handle('reviseFitting', async (id, revision, fittingId, notes, markup) => {
  if (!sessionApiKey) throw new Error('Connect an OpenAI API key first.');
  if (typeof notes !== 'string' || !notes.trim() || notes.length > 8000) {
    throw new Error('Describe the changes in 1 to 8,000 characters.');
  }
  const library = await store.openLibrary(root);
  const entry = library.outfit.find(entry => entry.record.id === id);
  if (!entry || entry.revision !== revision) throw new Error('This outfit changed on disk. Refresh before editing its preview.');
  const source = entry.record.fittings?.find(fitting => fitting.id === fittingId);
  if (!source) throw new Error('Choose a saved fitting preview.');
  const image = await store.readImage(root, source.file);
  if (markup !== undefined) {
    if (!(markup instanceof Uint8Array) || !markup.byteLength || markup.byteLength > 20 * 1024 * 1024) {
      throw new Error('Invalid fitting preview pen marks.');
    }
    const marked = nativeImage.createFromBuffer(Buffer.from(markup));
    const size = nativeImage.createFromBuffer(image).getSize();
    const overlaySize = marked.getSize();
    if (marked.isEmpty() || size.width !== overlaySize.width || size.height !== overlaySize.height) {
      throw new Error('Pen marks must match the selected fitting preview.');
    }
  }
  const png = await requestImageEdit({
    apiKey: sessionApiKey, image, filename: source.file, markup, background: 'opaque', size: '1024x1536',
    prompt: 'Edit this exact fitting preview according to the requested changes below. Preserve the model, clothing, composition, lighting, and background wherever the request does not call for changes. Return the revised image.' +
      (markup ? ' Use the colored pen marks to locate the areas described by the instructions. Omit all pen marks from the output.' : '') +
      '\n\nRequested changes:\n' + notes.trim()
  });
  if (nativeImage.createFromBuffer(png).isEmpty()) throw new Error('OpenAI returned an unreadable fitting image.');
  const fitting = {
    ...source, id: randomUUID(), file: await store.addImage(root, png), editNotes: notes.trim(), createdAt: new Date().toISOString()
  };
  return store.saveRecord(root, 'outfit', {
    ...entry.record, fittings: [...entry.record.fittings, fitting]
  }, revision);
});

handle('exportBackup', async () => {
  const result = await dialog.showSaveDialog(window, { defaultPath: 'Wardrobe.outfit-backup' });
  if (result.canceled) return false;
  const destination = path.resolve(result.filePath);
  const relative = path.relative(root, destination);
  if (['Wardrobes', 'Outfits', 'Conflicts'].includes(relative.split(path.sep)[0])) {
    throw new Error('Save the backup outside the managed data folders.');
  }
  await store.atomicWrite(destination, await store.exportBackup(root));
  return true;
});

handle('restoreBackup', async () => {
  const backup = await dialog.showOpenDialog(window, {
    properties: ['openFile'], filters: [{ name: 'Outfit Designer backup', extensions: ['outfit-backup'] }]
  });
  if (backup.canceled) return null;
  const parent = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'] });
  if (parent.canceled) return null;
  const file = backup.filePaths[0];
  if ((await stat(file)).size > 512 * 1024 * 1024) throw new Error('This backup is too large for this version.');
  const destination = await store.restoreBackup(parent.filePaths[0], await readFile(file, 'utf8'));
  return connect(destination);
}, false);

const primary = app.requestSingleInstanceLock();
if (!primary) {
  app.quit();
} else {
  app.on('second-instance', () => { window?.restore(); window?.focus(); });
  app.whenReady().then(async () => {
    installMenu();
    try {
      const { folder } = JSON.parse(await readFile(settings(), 'utf8'));
      await connect(folder);
    } catch (error) {
      if (error.code !== 'ENOENT') dialog.showErrorBox('Library could not be opened', error.message);
    }
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
