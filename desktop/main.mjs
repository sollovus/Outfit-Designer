import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.mjs';
import { buildFittingPrompt, buildPrompt, requestImageEdit } from './image-edits.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
let window;
let root;
let operations = Promise.resolve();
let sessionApiKey = process.env.OPENAI_API_KEY?.trim() ?? '';

function installMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [{ id: 'exit', label: 'Exit', click: () => app.quit() }] },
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
  const isCutout = !request.main && !request.trim && !request.notes?.trim() && !markup;
  const prompt = buildPrompt({ ...request, kind: isCutout ? 'extract' : 'edit',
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
  const byId = new Map(library.item.map(entry => [entry.record.id, entry.record.name]));
  const items = [...new Set(visible.map(layer => byId.get(layer.itemId)).filter(Boolean))].join(', ').slice(0, 3000);
  const prompt = buildFittingPrompt({ notes, hasBackground: Boolean(backgroundImage), mannequin: model === 'mannequin', items });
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
