import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, DragEvent, PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { categories, desktop, emptySearch, hairPartName, itemCategories, matchesItem, missingItems, statuses } from './model';
import type { Entry, Fitting, FittingRequest, HairPart, ImageEdit, Item, Layer, Library, MarkupDraft, MeasurementGroup, Outfit, Preferences, Silhouette, Variant } from './model';
import { imageOptions } from './cutout';
import { Markup } from './Markup';
import { Measurements } from './Measurements';
import { composePng, layerDimensions, layerStack, outfitArtboard, silhouetteLayerId, silhouetteTransform, silhouetteUrl } from './canvas-export';
import { ColorPicker } from './ColorPicker';
import { ItemSearch, WardrobeTree } from './ItemSearch';
import { FittingRoom } from './FittingRoom';
import { Eraser } from './Eraser';
import { HueSaturation } from './HueSaturation';
import { layerCenter, minScale, maxScale, transformLayers, verticalScale, wrapDegrees } from './layer-transforms';
import './styles.css';

type ItemDraft = { record: Item; markups: MarkupDraft; revision: string };
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
function itemPrice(item: Item) {
  return item.price === undefined ? '—' : dollars.format(Number(item.price));
}

type SelectionBox = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };
type LockStroke = { pointer: number; original: Outfit; locked: boolean; last: Point; visited: Set<string> };
const layerDragType = 'application/x-outfit-designer-layer';
function layerFrame(layer: Layer) {
  const { width, height } = layerDimensions(layer);
  return {
    left: layer.x + '%', top: layer.y + '%', width: width + '%', height: height + '%',
    transform: 'translate(-50%, -50%) rotate(' + layer.rotation + 'deg)'
  };
}

function transformableLayers(outfit: Outfit) {
  return outfit.silhouette ? [...outfit.layers, silhouetteTransform(outfit.silhouette)] : outfit.layers;
}

function withLayerTransforms(outfit: Outfit, layers: Layer[]): Outfit {
  const silhouette = layers.find(layer => layer.id === silhouetteLayerId);
  if (!silhouette || !outfit.silhouette) return { ...outfit, layers };
  const { x, y, scale, scaleY, rotation, locked, mirrored } = silhouette;
  return {
    ...outfit, layers: layers.filter(layer => layer.id !== silhouetteLayerId),
    silhouette: { ...outfit.silhouette, x, y, scale, scaleY, rotation, locked, mirrored }
  };
}

function crossesBox(from: Point, to: Point, box: DOMRect) {
  let first = 0;
  let last = 1;
  for (const [start, end, min, max] of [[from.x, to.x, box.left, box.right], [from.y, to.y, box.top, box.bottom]]) {
    const delta = end - start;
    if (delta === 0) {
      if (start < min || start > max) return false;
      continue;
    }
    const near = (min - start) / delta;
    const far = (max - start) / delta;
    first = Math.max(first, Math.min(near, far));
    last = Math.min(last, Math.max(near, far));
    if (first > last) return false;
  }
  return true;
}

function Photo({ name, libraryRoot }: { name?: string; libraryRoot: string }) {
  const [source, setSource] = useState('');
  useEffect(() => {
    setSource('');
    if (!name) return;
    let active = true;
    let url = '';
    desktop.readImage(name).then(bytes => {
      if (!active) return;
      url = URL.createObjectURL(new Blob([bytes]));
      setSource(url);
    }).catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [name, libraryRoot]);
  return source ? <img src={source} alt="" draggable={false} /> : <span className="photo-empty">No preview</span>;
}

function App() {
  const [library, setLibrary] = useState<Library | null>(null);
  const [tab, setTab] = useState('Wardrobe');
  const [itemId, setItemId] = useState('');
  const [drafts, setDrafts] = useState<Record<string, ItemDraft>>({});
  const [measurementDraft, setMeasurementDraft] = useState<MeasurementGroup[] | null>(null);
  const [collapsedCategories, setCollapsedCategories] = useState(() => new Set<string>());
  const [outfit, setOutfit] = useState<Outfit | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
  const [zoom, setZoom] = useState(100);
  const [picker, setPicker] = useState('');
  const [purchasedOnly, setPurchasedOnly] = useState(false);
  const [itemSearch, setItemSearch] = useState(emptySearch);
  const [wardrobeSearch, setWardrobeSearch] = useState(emptySearch);
  const [shoppingSearch, setShoppingSearch] = useState('');
  const [selectedPlans, setSelectedPlans] = useState<string[] | null>(null);
  const [undo, setUndo] = useState<Outfit[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [aiConnected, setAiConnected] = useState(false);
  const [aiSettings, setAiSettings] = useState(false);
  const [fitOutfitId, setFitOutfitId] = useState('');
  const running = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const boxDrag = useRef<{ pointer: number; x: number; y: number; extend: boolean } | null>(null);
  const lockStroke = useRef<LockStroke | null>(null);
  const artboard = outfit && outfitArtboard(outfit);
  const artboardRatio = artboard ? artboard.width / artboard.height : 1;
  const hasUnsavedWork = dirty || measurementDraft !== null || Object.keys(drafts).length > 0 || busy;
  const items = library?.item.map(entry => entry.record) ?? [];
  const saved = library?.outfit ?? [];
  const selected = library?.item.find(entry => entry.record.id === itemId);
  const draftKey = library?.root + '\u0000' + itemId;
  const selectedDraft = drafts[draftKey];
  const selectedLayers = outfit ? transformableLayers(outfit).filter(entry => !entry.locked && selection.includes(entry.id)) : [];
  const layer = selectedLayers.find(entry => entry.id === selection.at(-1)) ?? selectedLayers.at(-1);
  const layerItem = items.find(item => item.id === layer?.itemId);
  const availableItems = items.filter(item => (!purchasedOnly || item.status === 'Purchased') &&
    matchesItem(item, itemSearch, items.find(base => base.id === item.variantOf)?.name));
  const pickedItem = availableItems.find(item => item.id === picker);
  const hasHairParts = Boolean(pickedItem?.hair?.front || pickedItem?.hair?.back);
  const categoryOptions = [...new Set([...categories, ...(library?.preferences.categories ?? []), ...items.flatMap(itemCategories)])].sort();
  const shoppingIds = library?.preferences.shopping ?? [];
  const shoppingItems = items.filter(item => shoppingIds.includes(item.id));
  const subtotalCents = shoppingItems.reduce((sum, item) => sum + Math.round(Number(item.price ?? 0) * 100), 0);
  const unpriced = shoppingItems.filter(item => item.price === undefined).length;
  const shoppingMatches = items.filter(item => !shoppingIds.includes(item.id) &&
    [item.name, item.store, ...itemCategories(item)].join(' ').toLowerCase().includes(shoppingSearch.trim().toLowerCase()));
  const usedIn = selected ? saved.filter(entry => entry.record.layers.some(layer => layer.itemId === selected.record.id)) : [];
  const activeOutfit = saved.find(entry => entry.record.id === outfit?.id);
  const swatches = library?.preferences.swatches ?? [];
  const stores = [...new Set([...(library?.preferences.stores ?? []), ...items.map(item => item.store).filter(Boolean)])]
    .sort((a, b) => a.localeCompare(b));
  const plans = missingItems(items, saved.filter(entry =>
    selectedPlans === null || selectedPlans.includes(entry.record.id)
  ).map(entry => entry.record));

  async function perform(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setStatus('');
    try { await action(); }
    catch (error) { setStatus(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error)); }
    finally { running.current = false; setBusy(false); }
  }

  useEffect(() => {
    void perform(async () => {
      setLibrary(await desktop.load());
      setAiConnected(await desktop.aiStatus());
    });
  }, []);
  useEffect(() => {
    function beforeClose(event: BeforeUnloadEvent) {
      if (hasUnsavedWork) {
        event.preventDefault();
        event.returnValue = false;
      }
    }
    window.addEventListener('beforeunload', beforeClose);
    return () => window.removeEventListener('beforeunload', beforeClose);
  }, [hasUnsavedWork]);
  useEffect(() => desktop.onSaveAll(() => { void perform(saveAll); }));
  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      if (!library || tab !== 'Wardrobe' || !event.clipboardData) return;
      const image = Array.from(event.clipboardData.items).find(item => item.type.startsWith('image/'))?.getAsFile();
      if (!image) return;
      event.preventDefault();
      void perform(async () => {
        if (image.size > 25 * 1024 * 1024) throw new Error('Clipboard photos must be 25 MB or smaller.');
        await importImages([{ name: 'Clipboard photo.png', bytes: new Uint8Array(await image.arrayBuffer()) }]);
      });
    }
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  });

  useEffect(() => {
    function onUndo(event: KeyboardEvent) {
      if (tab !== 'Outfits' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey ||
          event.key.toLowerCase() !== 'z' || event.repeat || !undo.length ||
          (event.target instanceof HTMLElement && (event.target.isContentEditable ||
           event.target.matches('input:not([type="range"]), textarea')))) return;
      event.preventDefault();
      undoOutfit();
    }
    document.addEventListener('keydown', onUndo);
    return () => document.removeEventListener('keydown', onUndo);
  });

  function setLayerId(id: string) {
    setSelection(id ? [id] : []);
  }

  function selectLayer(layer: Layer, extend: boolean) {
    if (layer.locked) return;
    if (!extend) setLayerId(layer.id);
    else setSelection(current => current.includes(layer.id) ? current.filter(id => id !== layer.id) : [...current, layer.id]);
  }

  function undoOutfit() {
    if (busy || !outfit || !undo.length) return;
    const previous = undo.at(-1)!;
    setOutfit({ ...previous, fittings: outfit.fittings });
    setUndo(undo.slice(0, -1));
    setDirty(true);
  }

  function openOutfit(entry?: Entry<Outfit>) {
    if (dirty && !window.confirm('Discard the current unsaved outfit changes?')) return false;
    setOutfit(entry?.record ?? { id: crypto.randomUUID(), name: 'Untitled outfit', layers: [] });
    setRevision(entry?.revision ?? null);
    setDirty(false);
    setLayerId('');
    setUndo([]);
    setZoom(100);
    return true;
  }

  async function switchLibrary(action: () => Promise<Library | null>) {
    if (dirty && !window.confirm('Discard the current unsaved outfit changes?')) return;
    if (measurementDraft && !window.confirm('Discard unsaved measurement changes?')) return;
    await perform(async () => {
      const next = await action();
      if (!next) return;
      setLibrary(next);
      setOutfit(null);
      setItemId('');
      setLayerId('');
      setUndo([]);
      setZoom(100);
      setDirty(false);
      setSelectedPlans(null);
      setFitOutfitId('');
      setMeasurementDraft(null);
      setCollapsedCategories(new Set());
    });
  }

  function editOutfit(next: Outfit) {
    if (!outfit) return;
    setUndo(history => [...history.slice(-39), outfit]);
    setOutfit(next);
    setDirty(true);
  }

  function editLayer(change: Partial<Layer>) {
    if (!outfit || !layer) return;
    editOutfit({ ...outfit, layers: outfit.layers.map(entry => entry.id === layer.id ? { ...entry, ...change } : entry) });
  }

  function changeSelectionTransform(change: { scale?: number; degrees?: number }) {
    if (!outfit || !artboard) return;
    editOutfit(withLayerTransforms(outfit, transformLayers(transformableLayers(outfit), selection, change, artboard)));
  }

  function toggleLock(target: Layer) {
    if (!outfit) return;
    editOutfit(withLayerTransforms(outfit, transformableLayers(outfit).map(entry => entry.id === target.id ?
      { ...entry, locked: !target.locked } : entry)));
    if (!target.locked) setSelection(current => current.filter(id => id !== target.id));
  }

  function paintLocks(stroke: LockStroke, ids: string[]) {
    const fresh = ids.filter(id => !stroke.visited.has(id));
    if (!fresh.length) return;
    fresh.forEach(id => stroke.visited.add(id));
    setOutfit(current => current && withLayerTransforms(current, transformableLayers(current).map(layer =>
      fresh.includes(layer.id) ? { ...layer, locked: stroke.locked } : layer)));
  }

  function beginLockStroke(event: PointerEvent<HTMLDivElement>) {
    if (!outfit || event.button !== 0) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-lock-id]');
    const layer = transformableLayers(outfit).find(entry => entry.id === button?.dataset.lockId);
    if (!layer) return;
    const stroke: LockStroke = {
      pointer: event.pointerId, original: outfit, locked: !layer.locked,
      last: { x: event.clientX, y: event.clientY }, visited: new Set()
    };
    lockStroke.current = stroke;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    paintLocks(stroke, [layer.id]);
  }

  function extendLockStroke(event: PointerEvent<HTMLDivElement>) {
    const stroke = lockStroke.current;
    if (!stroke || stroke.pointer !== event.pointerId) return;
    const next = { x: event.clientX, y: event.clientY };
    const ids = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-lock-id]')]
      .filter(button => crossesBox(stroke.last, next, button.getBoundingClientRect()))
      .map(button => button.dataset.lockId!);
    stroke.last = next;
    paintLocks(stroke, ids);
  }

  function endLockStroke(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const stroke = lockStroke.current;
    if (!stroke || stroke.pointer !== event.pointerId) return;
    if (commit) extendLockStroke(event);
    lockStroke.current = null;
    if (!commit) {
      setOutfit(stroke.original);
      return;
    }
    setUndo(history => [...history.slice(-39), stroke.original]);
    if (stroke.locked) setSelection(current => current.filter(id => !stroke.visited.has(id)));
    setDirty(true);
  }

  async function importImages(images: { name: string; bytes: Uint8Array<ArrayBuffer> }[]) {
    const failures: string[] = [];
    let imported = 0;
    for (const image of images) {
      try {
        const original = await desktop.addImage(image.bytes);
        const record: Item = {
          id: crypto.randomUUID(), name: image.name.replace(/\.[^.]+$/, '').trim() || 'Untitled item',
          category: 'Other', store: '', url: '', status: 'Wishlist', original
        };
        const result = await desktop.save('item', record, null);
        if ('conflict' in result) throw new Error('A conflict copy was saved.');
        setItemId(record.id);
        imported++;
      } catch (error) {
        failures.push(image.name + ' · ' + (error instanceof Error ? error.message : String(error)));
      }
    }
    setLibrary(await desktop.load());
    setStatus([imported ? imported + ' imported.' : '', ...failures].filter(Boolean).join(' '));
  }

  async function drop(event: DragEvent) {
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files);
    await perform(async () => {
      const images = [];
      for (const file of files) {
        if (file.size > 25 * 1024 * 1024) throw new Error(file.name + ' exceeds the 25 MB image limit.');
        images.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      }
      await importImages(images);
    });
  }

  async function saveItem(record: Item, expected: string, markups?: MarkupDraft, key = draftKey) {
    const result = await desktop.save('item', record, expected, markups);
    if ('conflict' in result) {
      throw new Error('This item changed on disk. Your edits were preserved in Conflicts/' + result.conflict + '. Refresh before editing again.');
    }
    setLibrary(current => current && { ...current, item: current.item.map(entry => entry.record.id === record.id ? result : entry) });
    discardItemDraft(key);
    setStatus('Item saved.');
  }

  async function deleteImageVersion(record: Item, expected: string, version: Variant, markups: MarkupDraft) {
    if (outfit?.layers.some(layer => layer.itemId === record.id && layer.variant === version)) {
      throw new Error('Change or remove this image version from the open outfit first.');
    }
    const result = await desktop.deleteImageVersion(record, expected, version, markups);
    if ('conflict' in result) throw new Error('This item changed on disk. Refresh before deleting the version.');
    setLibrary(current => current && { ...current, item: current.item.map(entry => entry.record.id === record.id ? result : entry) });
    discardItemDraft();
    setStatus('Image version deleted.');
  }

  async function saveLocalEdit(record: Item, expected: string, bytes: Uint8Array<ArrayBuffer>, markups: MarkupDraft, kind: 'erase' | 'recolor') {
    const file = await desktop.addImage(bytes);
    await saveItem({ ...record, edits: [...(record.edits ?? []), { id: crypto.randomUUID(), kind, file }] }, expected, markups);
    setStatus(kind === 'recolor' ? 'Recolor saved as a new image version.' : 'Erased copy saved as a new image version.');
  }

  async function uploadHairPart(record: Item, expected: string, part: HairPart, photo: File, markups: MarkupDraft) {
    if (photo.size > 25 * 1024 * 1024) throw new Error('Hair images must be 25 MB or smaller.');
    const file = await desktop.addImage(new Uint8Array(await photo.arrayBuffer()));
    const id = crypto.randomUUID();
    await saveItem({
      ...record,
      edits: [...(record.edits ?? []), { id, kind: 'hair', file }],
      hair: { ...record.hair, [part]: 'edit:' + id }
    }, expected, markups);
    setStatus(hairPartName[part] + ' image saved to this wardrobe item.');
  }

  function discardItemDraft(key = draftKey) {
    setDrafts(previous => {
      const next = { ...previous };
      delete next[key];
      return next;
    });
  }

  async function savePreferences(change: Partial<Preferences>) {
    if (!library) return;
    const preferences = { ...library.preferences, ...change };
    const result = await desktop.savePreferences(preferences, library.preferencesRevision);
    setLibrary(current => current && { ...current, preferences, preferencesRevision: result.revision });
  }

  function saveSwatch(color: string) {
    if (!swatches.includes(color)) void perform(async () => {
      await savePreferences({ swatches: [...swatches, color] });
      setStatus('Color swatch saved.');
    });
  }

  async function removeItem(entry: Entry<Item>) {
    if (outfit?.layers.some(layer => layer.itemId === entry.record.id)) {
      throw new Error('Remove this item from the open outfit before deleting it.');
    }
    await desktop.deleteRecord('item', entry.record.id, entry.revision);
    discardItemDraft();
    setItemId('');
    setLibrary(await desktop.load());
    setStatus('Item moved to Deleted.');
  }

  async function removeOutfit(entry: Entry<Outfit>) {
    if (!revision) return;
    await desktop.deleteRecord('outfit', entry.record.id, revision);
    setOutfit(null);
    setRevision(null);
    setUndo([]);
    setLayerId('');
    setDirty(false);
    setLibrary(await desktop.load());
    setStatus('Outfit moved to Deleted.');
  }

  async function pastePhoto() {
    const bytes = await desktop.pasteImage();
    if (!bytes) throw new Error('Copy an image to the clipboard first.');
    await importImages([{ name: 'Clipboard photo.png', bytes }]);
  }

  async function createVariant(item: Item, variation: string, original: string) {
    const parentId = item.variantOf ?? item.id;
    const parent = items.find(entry => entry.id === parentId) ?? item;
    const name = parent.name + ' — ' + variation.trim();
    if (items.some(entry => entry.variantOf === parentId && entry.name.toLowerCase() === name.toLowerCase())) {
      throw new Error('This item already has a variant with that name.');
    }
    const id = crypto.randomUUID();
    const hair: NonNullable<Item['hair']> = {};
    const edits: NonNullable<Item['edits']> = [];
    const copied = new Map<Variant, Variant>();
    const sources = imageOptions(item);
    for (const part of ['front', 'back'] as const) {
      const assignment = item.hair?.[part];
      if (!assignment) continue;
      const source = sources.find(option => option.value === assignment);
      if (!source) throw new Error('Choose a valid image for ' + hairPartName[part].toLowerCase() + ' before creating the variant.');
      let version = copied.get(assignment);
      if (!version) {
        const editId = crypto.randomUUID();
        edits.push({ id: editId, kind: 'hair', file: source.file });
        version = `edit:${editId}`;
        copied.set(assignment, version);
      }
      hair[part] = version;
    }
    const result = await desktop.save('item', {
      id, name, variantOf: parentId, category: item.category, categories: itemCategories(item),
      original, store: item.store || parent.store, url: item.url || parent.url, status: 'Wishlist', colors: variation.trim(),
      price: item.price,
      ...(edits.length ? { hair, edits } : {})
    }, null);
    if ('conflict' in result) throw new Error('The variant was preserved in Conflicts.');
    setLibrary(await desktop.load());
    setItemId(id);
    setStatus('Variant created with its own purchase status.');
  }

  async function markPurchased() {
    const failures: string[] = [];
    let changed = 0;
    for (const { record, revision } of library?.item ?? []) {
      if (!shoppingIds.includes(record.id) || record.status === 'Purchased') continue;
      try {
        const result = await desktop.save('item', { ...record, status: 'Purchased' }, revision);
        if ('conflict' in result) throw new Error('changed on disk (copy saved in Conflicts)');
        changed++;
      } catch (error) { failures.push(record.name + ': ' + (error instanceof Error ? error.message : String(error))); }
    }
    setLibrary(await desktop.load());
    setStatus([changed + ' marked as purchased.', ...failures].join(' '));
  }

  async function saveOutfit() {
    if (!outfit) return;
    const result = await desktop.save('outfit', { ...outfit, artboard: outfitArtboard(outfit) }, revision);
    if ('conflict' in result) {
      throw new Error('This outfit changed on disk. Your edits were preserved in Conflicts/' + result.conflict + '.');
    }
    setRevision(result.revision);
    setOutfit(result.record);
    setDirty(false);
    setLibrary(await desktop.load());
    setStatus('Outfit saved.');
  }

  async function saveMeasurements(measurements: MeasurementGroup[]) {
    await savePreferences({ measurements });
    setMeasurementDraft(null);
    setStatus('Measurements saved.');
  }

  async function saveAll() {
    if (!library) {
      setStatus('Choose a data folder before saving.');
      return;
    }
    const tasks = Object.entries(drafts).filter(([key]) => key.startsWith(library.root + '\u0000'))
      .map(([key, draft]) => ({
        name: draft.record.name || 'Wardrobe item',
        save: () => saveItem(draft.record, draft.revision, draft.markups, key)
      }));
    if (outfit && (dirty || revision === null)) tasks.push({ name: 'Outfit', save: saveOutfit });
    if (measurementDraft) tasks.push({ name: 'Measurements', save: () => saveMeasurements(measurementDraft) });
    const errors = [];
    for (const task of tasks) {
      try { await task.save(); }
      catch (error) {
        const message = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : String(error);
        errors.push(task.name + ' — ' + message);
      }
    }
    if (errors.length) throw new Error('Could not save ' + errors.join(' | '));
    setStatus(tasks.length ? 'All changes saved.' : 'No changes to save.');
  }

  async function saveFittingPreview(entry: Entry<Outfit>, request: () => ReturnType<typeof desktop.generateFitting>) {
    let fitting: Fitting | undefined;
    await perform(async () => {
      const result = await request();
      if ('conflict' in result) throw new Error('The outfit changed on disk. The fitting was preserved in Conflicts/' + result.conflict + '.');
      setLibrary(current => current && { ...current, outfit: current.outfit.map(entry =>
        entry.record.id === result.record.id ? result : entry) });
      if (outfit?.id === result.record.id && revision === entry.revision) {
        setRevision(result.revision);
        setOutfit(current => current && { ...current, fittings: result.record.fittings });
      }
      fitting = result.record.fittings?.at(-1);
      setStatus('Fitting preview saved.');
    });
    return fitting;
  }

  function generateFitting(entry: Entry<Outfit>, prepare: () => Promise<FittingRequest>) {
    return saveFittingPreview(entry, async () => {
      setStatus('Preparing outfit and references…');
      const request = await prepare();
      setStatus('OpenAI is generating the fitting preview…');
      return desktop.generateFitting(entry.record.id, entry.revision, request);
    });
  }

  function reviseFitting(entry: Entry<Outfit>, preview: Fitting, notes: string, markup?: Uint8Array<ArrayBuffer>) {
    return saveFittingPreview(entry, () => {
      setStatus('OpenAI is editing the selected fitting preview…');
      return desktop.reviseFitting(entry.record.id, entry.revision, preview.id, notes, markup);
    });
  }

  async function applyImageEdit(record: Item, expected: string, request: ImageEdit, markups: MarkupDraft) {
    if (!aiConnected) { setAiSettings(true); return; }
    await perform(async () => {
      const colors = [request.main && 'Main ' + request.main.toUpperCase(), request.trim && 'Trim ' + request.trim.toUpperCase()].filter(Boolean);
      setStatus(colors.length ? 'Sending to OpenAI · ' + colors.join(' · ') : 'OpenAI is preparing your garment image…');
      const result = await desktop.editImage(record, expected, request, markups);
      if ('conflict' in result) throw new Error('The item changed during the edit. The generated version was preserved in Conflicts/' + result.conflict + '.');
      setLibrary(current => current && { ...current, item: current.item.map(entry => entry.record.id === record.id ? result : entry) });
      discardItemDraft();
      setStatus('AI result saved as a new image version.' + (colors.length ? ' Requested colors · ' + colors.join(' · ') : ''));
    });
  }

  async function splitHair(record: Item, expected: string, source: string, marks: Uint8Array<ArrayBuffer> | undefined, markups: MarkupDraft) {
    if (!aiConnected) { setAiSettings(true); return; }
    await perform(async () => {
      setStatus('OpenAI is separating front and back hair…');
      const result = await desktop.splitHair(record, expected, source, marks, markups);
      if ('conflict' in result) throw new Error('The item changed during generation. The result was saved in Conflicts/' + result.conflict + '.');
      setLibrary(current => current && { ...current, item: current.item.map(entry => entry.record.id === record.id ? result : entry) });
      discardItemDraft();
      setStatus('Front hair and back hair saved under this wardrobe item.');
    });
  }

  function addLayer() {
    const item = pickedItem;
    if (!outfit || !item) return;
    if (hasHairParts) {
      const parts = (['back', 'front'] as const).flatMap(part => {
        const variant = item.hair?.[part];
        return variant ? [{
          id: crypto.randomUUID(), itemId: item.id, variant, hairPart: part, behindSilhouette: part === 'back',
          hidden: false, x: 50, y: 22, scale: 55, rotation: 0
        }] satisfies Layer[] : [];
      });
      editOutfit({ ...outfit, layers: [
        ...parts.filter(part => part.behindSilhouette), ...outfit.layers, ...parts.filter(part => !part.behindSilhouette)
      ] });
      setSelection(parts.map(part => part.id));
      return;
    }
    const next: Layer = {
      id: crypto.randomUUID(), itemId: item.id,
      variant: imageOptions(item).at(-1)!.value,
      hidden: false, x: 50, y: 50, scale: 100, rotation: 0
    };
    editOutfit({ ...outfit, layers: [...outfit.layers, next] });
    setLayerId(next.id);
  }

  function applyLayerStack(stack: (Layer | null)[]) {
    if (!outfit) return;
    const silhouetteIndex = stack.indexOf(null);
    const layers = stack.flatMap((entry, index) => {
      if (!entry) return [];
      const behindSilhouette = index < silhouetteIndex;
      return silhouetteIndex === -1 || Boolean(entry.behindSilhouette) === behindSilhouette
        ? [entry] : [{ ...entry, behindSilhouette }];
    });
    editOutfit({ ...outfit, layers });
  }

  function reorder(direction: number, id = layer?.id) {
    if (!outfit || !id) return;
    const layers = layerStack(outfit);
    const index = layers.findIndex(entry => (entry?.id ?? silhouetteLayerId) === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= layers.length) return;
    [layers[target], layers[index]] = [layers[index], layers[target]];
    applyLayerStack(layers);
  }

  function layerDropIndex(list: HTMLElement, y: number) {
    const rows = Array.from(list.children);
    const next = rows.findIndex(row => {
      const bounds = row.getBoundingClientRect();
      return y < bounds.top + bounds.height / 2;
    });
    return next === -1 ? rows.length : next;
  }

  function dropLayer(event: DragEvent<HTMLElement>, reorderList = false) {
    if (!outfit || !stage.current) return;
    const id = event.dataTransfer.getData(layerDragType);
    const source = transformableLayers(outfit).find(entry => entry.id === id);
    if (reorderList) {
      if (!source || source.locked) return;
      event.preventDefault();
      const display = layerStack(outfit).reverse();
      const from = display.findIndex(entry => (entry?.id ?? silhouetteLayerId) === id);
      const boundary = layerDropIndex(event.currentTarget, event.clientY);
      const index = boundary > from ? boundary - 1 : boundary;
      if (index === from) return;
      const [moving] = display.splice(from, 1);
      display.splice(index, 0, moving);
      if (source) setLayerId(source.id);
      applyLayerStack(display.reverse());
      return;
    }
    if (!source || source.locked) return;
    event.preventDefault();
    setLayerId(id);
    const box = stage.current.getBoundingClientRect();
    const clamp = (value: number) => Math.max(0, Math.min(100, value));
    editOutfit(withLayerTransforms(outfit, transformableLayers(outfit).map(entry => entry.id === id ? {
      ...entry, x: clamp((event.clientX - box.left) / box.width * 100), y: clamp((event.clientY - box.top) / box.height * 100)
    } : entry)));
  }

  function allowLayerDrop(event: DragEvent<HTMLElement>) {
    if (event.dataTransfer.types.includes(layerDragType)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }
  }

  function showLayerDrop(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes(layerDragType)) return;
    allowLayerDrop(event);
    const list = event.currentTarget;
    const index = layerDropIndex(list, event.clientY);
    const bounds = list.getBoundingClientRect();
    const y = list.children[index]?.getBoundingClientRect().top ?? list.lastElementChild?.getBoundingClientRect().bottom ?? bounds.top;
    list.style.setProperty('--layer-drop-y', (y - bounds.top) + 'px');
    list.classList.add('layer-drop-active');
  }

  function beginBoxSelection(event: PointerEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || event.button !== 0 || event.pointerType === 'touch') return;
    const bounds = event.currentTarget.getBoundingClientRect();
    boxDrag.current = {
      pointer: event.pointerId, x: event.clientX - bounds.left, y: event.clientY - bounds.top,
      extend: event.shiftKey || event.ctrlKey || event.metaKey
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function boxAt(event: PointerEvent<HTMLDivElement>, start: NonNullable<typeof boxDrag.current>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(bounds.width, event.clientX - bounds.left));
    const y = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
    return {
      x: Math.min(start.x, x), y: Math.min(start.y, y), width: Math.abs(start.x - x), height: Math.abs(start.y - y)
    };
  }

  function previewBoxSelection(event: PointerEvent<HTMLDivElement>) {
    const start = boxDrag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const box = boxAt(event, start);
    setSelectionBox(box.width >= 4 || box.height >= 4 ? box : null);
  }

  function finishBoxSelection(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const start = boxDrag.current;
    if (!start || start.pointer !== event.pointerId) return;
    boxDrag.current = null;
    setSelectionBox(null);
    if (!commit) return;
    const box = boxAt(event, start);
    if (box.width < 4 && box.height < 4) {
      if (!start.extend) setSelection([]);
      return;
    }
    const surface = event.currentTarget.getBoundingClientRect();
    const left = surface.left + box.x;
    const top = surface.top + box.y;
    const ids = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-layer-id]:not(:disabled):not(.silhouette)')]
      .filter(node => {
        const layer = node.getBoundingClientRect();
        return layer.left < left + box.width && layer.right > left &&
          layer.top < top + box.height && layer.bottom > top;
      }).map(node => node.dataset.layerId!);
    setSelection(current => start.extend ? [...new Set([...current, ...ids])] : ids);
  }

  function beginDrag(event: PointerEvent<HTMLElement>, moving: Layer) {
    const surface = stage.current;
    if (!outfit || !surface || event.button !== 0 || moving.locked) return;
    const mode = (event.target as HTMLElement).dataset.handle;
    if (!mode && (event.shiftKey || event.ctrlKey || event.metaKey)) {
      selectLayer(moving, true);
      event.preventDefault();
      return;
    }
    const ids = selection.includes(moving.id) ? selection : [moving.id];
    if (ids !== selection) setSelection(ids);
    const originalLayers = transformableLayers(outfit);
    const selected = originalLayers.filter(entry => ids.includes(entry.id) && !entry.locked);
    const center = layerCenter(selected);
    const bounds = surface.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const element = event.currentTarget;
    const centerX = bounds.left + center.x * bounds.width / 100;
    const centerY = bounds.top + center.y * bounds.height / 100;
    const startingDistance = Math.max(1, Math.hypot(startX - centerX, startY - centerY));
    const angle = (x: number, y: number) => Math.atan2(y - centerY, x - centerX) * 180 / Math.PI;
    const startingAngle = angle(startX, startY);
    const axes = selected.length === 1 ? moving.rotation * Math.PI / 180 : 0;
    function local(clientX: number, clientY: number) {
      const x = clientX - centerX;
      const y = clientY - centerY;
      return { x: x * Math.cos(axes) + y * Math.sin(axes), y: y * Math.cos(axes) - x * Math.sin(axes) };
    }
    const start = local(startX, startY);
    const original = outfit;
    const drawn = new Map([...surface.querySelectorAll<HTMLButtonElement>('[data-layer-id]')].map(node => [node.dataset.layerId, node]));
    const frame = surface.querySelector<HTMLElement>('[data-transform-layer]');
    let layers = originalLayers;
    element.setPointerCapture(event.pointerId);

    function preview(layers: Layer[]) {
      for (const layer of layers) {
        if (!ids.includes(layer.id)) continue;
        const node = drawn.get(layer.id);
        if (!node) continue;
        const geometry = layerFrame(layer);
        Object.assign(node.style, geometry);
        if (frame?.dataset.transformLayer === layer.id) Object.assign(frame.style, geometry);
        node.style.setProperty('--garment-scale-x', String(layer.scale / 100));
        node.style.setProperty('--garment-scale-y', String(verticalScale(layer) / 100));
      }
    }

    element.onpointermove = move => {
      if (move.pointerId !== event.pointerId) return;
      const point = local(move.clientX, move.clientY);
      const radial = Math.hypot(point.x, point.y) / startingDistance;
      const change = mode === 'scale' ? (move.shiftKey ? { scale: radial } : {
        scaleX: Math.abs(start.x) > 2 ? point.x / start.x : radial,
        scaleY: Math.abs(start.y) > 2 ? point.y / start.y : radial
      }) :
        mode === 'rotate' ? { degrees: angle(move.clientX, move.clientY) - startingAngle } :
        { dx: (move.clientX - startX) * 100 / bounds.width, dy: (move.clientY - startY) * 100 / bounds.height };
      layers = transformLayers(originalLayers, ids, change, bounds);
      preview(layers);
    };

    function finish(commit: boolean) {
      element.onpointermove = null;
      element.onpointerup = null;
      element.onpointercancel = null;
      element.onlostpointercapture = null;
      if (commit && layers !== originalLayers) editOutfit(withLayerTransforms(original, layers));
      else preview(originalLayers);
    }
    element.onpointerup = () => finish(true);
    element.onpointercancel = () => finish(false);
    element.onlostpointercapture = () => finish(false);
  }

  return <main>
    <header className="masthead">
      <div><h1>Outfit Designer</h1>{library && <div className="location" title={library.root}>{library.root}</div>}</div>
      <div className="actions">
        <button disabled={busy} onClick={() => setAiSettings(!aiSettings)}>OpenAI setup</button>
        <button disabled={busy} onClick={() => void switchLibrary(desktop.chooseFolder)}>Choose data folder</button>
        <button disabled={!library || busy} onClick={() => void perform(async () => {
          if (await desktop.exportBackup()) setStatus('Backup exported.');
        })}>Export backup</button>
        <button disabled={busy} onClick={() => void switchLibrary(desktop.restoreBackup)}>Restore backup</button>
      </div>
    </header>
    {aiSettings && <KeySettings connected={aiConnected} busy={busy} save={key => void perform(async () => {
      setAiConnected(await desktop.setApiKey(key));
      setAiSettings(false);
      setStatus(key ? 'API key set for this session. OpenAI verifies it on the first request.' : 'API key cleared for this session.');
    })} close={() => setAiSettings(false)} />}
    {library ? <>
      <nav aria-label="Workspaces">
        {['Wardrobe', 'Outfits', 'Fitting room', 'Purchase planner', 'Measurements'].map(label =>
          <button key={label} className={tab === label ? 'active' : ''} onClick={() => setTab(label)}>{label}</button>
        )}
        <button className="refresh" disabled={busy} onClick={() => void perform(async () => {
          setLibrary(await desktop.load()); setStatus('Data folder refreshed.');
        })}>Refresh from disk</button>
      </nav>
      {(status || library.warnings.length > 0 || busy) && <p className="status" role="status">
        {busy ? status || 'Working…' : [status, ...library.warnings].filter(Boolean).join(' ')}
      </p>}
      {tab === 'Wardrobe' && <section className="workspace wardrobe" inert={busy}>
        <aside className="panel" onDragOver={event => event.preventDefault()} onDrop={event => void drop(event)}>
          <button className="primary full" disabled={busy} onClick={() => void perform(async () => importImages(await desktop.pickImages()))}>Import photos</button>
          <button className="full" disabled={busy} onClick={() => void perform(pastePhoto)}>Paste photo</button>
          <p className="muted">Drop photos here or paste from the clipboard.</p>
          <ItemSearch label="Search wardrobe" search={wardrobeSearch} onChange={setWardrobeSearch} categories={categoryOptions} />
          <WardrobeTree items={items} selected={itemId} search={wardrobeSearch} collapsed={collapsedCategories}
            toggleCategory={category => setCollapsedCategories(previous => {
              const next = new Set(previous);
              if (!next.delete(category)) next.add(category);
              return next;
            })}
            card={item => <button className={itemId === item.id ? 'card active' : 'card'} onClick={() => setItemId(item.id)}>
            <div className="thumbnail"><Photo name={imageOptions(item).at(-1)?.file} libraryRoot={library.root} /></div>
            <span>{item.name}<small>{itemCategories(item).join(', ')} · {item.status}</small></span>
          </button>} />
        </aside>
        <div className="panel">{selected ? <><ItemEditor key={draftKey} entry={selected}
          draft={selectedDraft ?? { record: selected.record, revision: selected.revision, markups: {} }}
          change={transform => setDrafts(previous => ({
            ...previous, [draftKey]: transform(previous[draftKey] ?? { record: selected.record, revision: selected.revision, markups: {} })
          }))}
          root={library.root} busy={busy}
          save={(record, markups) => void perform(() => saveItem(record, selectedDraft?.revision ?? selected.revision, markups))}
          deleteVersion={(record, version, markups) => void perform(() =>
            deleteImageVersion(record, selectedDraft?.revision ?? selected.revision, version, markups))}
          saveLocal={(record, bytes, markups, kind) => void perform(() =>
            saveLocalEdit(record, selectedDraft?.revision ?? selected.revision, bytes, markups, kind))}
          uploadHair={(record, part, photo, markups) => void perform(() =>
            uploadHairPart(record, selectedDraft?.revision ?? selected.revision, part, photo, markups))}
          edit={(record, request, markups) => void applyImageEdit(record, selectedDraft?.revision ?? selected.revision, request, markups)}
          split={(record, source, marks, markups) =>
            void splitHair(record, selectedDraft?.revision ?? selected.revision, source, marks, markups)}
          aiConnected={aiConnected} categoryOptions={categoryOptions} swatches={swatches} saveSwatch={saveSwatch}
          stores={stores} addStore={store => void perform(async () => {
            if (!stores.some(name => name.toLowerCase() === store.toLowerCase())) {
              await savePreferences({ stores: [...(library.preferences.stores ?? []), store] });
              setStatus('Store added.');
            }
          })}
          remove={() => {
            if (window.confirm('Move ' + selected.record.name + ' to Deleted?')) void perform(() => removeItem(selected));
          }}
          addCategory={category => void perform(async () => {
            if (!categoryOptions.some(name => name.toLowerCase() === category.toLowerCase())) {
              await savePreferences({ categories: [...library.preferences.categories, category] });
            }
          })}
          createVariant={(record, name, file) => void perform(() => createVariant(record, name, file))} />
          <h2>Used in outfits</h2>
          {usedIn.length ? usedIn.map(entry => <button key={entry.record.id} className="row" onClick={() => {
            if (openOutfit(entry)) setTab('Outfits');
          }}>{entry.record.name}</button>) : <p className="muted">No saved outfits use this item yet.</p>}
        </> : <p className="muted">Import or select a wardrobe item.</p>}</div>
      </section>}
      {tab === 'Outfits' && <section className="workspace editor" inert={busy}>
        <aside className="panel">
          <button className="primary full" disabled={busy} onClick={() => openOutfit()}>New outfit</button>
          <h2>Saved outfits</h2>
          {saved.map(entry => <button className={outfit?.id === entry.record.id ? 'row active' : 'row'} key={entry.record.id} onClick={() => openOutfit(entry)}>{entry.record.name}</button>)}
          {outfit && <>
            <h2>Layers</h2>
            <p className="muted layer-help">Drag a box or Shift-click to select. Drag over locks to change several.</p>
            <div className="layer-list" onDragOver={showLayerDrop}
              onDragLeave={event => {
                if (!event.currentTarget.contains(event.relatedTarget as Node)) event.currentTarget.classList.remove('layer-drop-active');
              }}
              onDrop={event => { event.currentTarget.classList.remove('layer-drop-active'); dropLayer(event, true); }}
              onDragEnd={event => event.currentTarget.classList.remove('layer-drop-active')}
              onPointerDown={beginLockStroke} onPointerMove={extendLockStroke}
              onPointerUp={event => endLockStroke(event, true)} onPointerCancel={event => endLockStroke(event, false)}
              onLostPointerCapture={event => endLockStroke(event, false)}>
            {layerStack(outfit).reverse().map(stackEntry => {
              const entry = stackEntry ?? silhouetteTransform(outfit.silhouette!);
              const itemName = items.find(item => item.id === entry.itemId)?.name ?? 'Missing wardrobe item';
              const name = !stackEntry ? 'Silhouette' : itemName + (entry.hairPart ? ' · ' + hairPartName[entry.hairPart] : '');
              return <div className="layer-list-entry" key={entry.id}>
                <button className={'layer-row row' + (!entry.locked && selection.includes(entry.id) ? ' active' : '')}
                  title={entry.locked ? name + ' (locked)' : name} aria-pressed={!entry.locked && selection.includes(entry.id)}
                  onClick={event => selectLayer(entry, event.shiftKey || event.ctrlKey || event.metaKey)}
                  disabled={entry.locked} draggable={!entry.locked}
                  onKeyDown={!stackEntry ? event => {
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                    event.preventDefault();
                    reorder(event.key === 'ArrowUp' ? 1 : -1, entry.id);
                  } : undefined}
                  onDragStart={event => { event.dataTransfer.setData(layerDragType, entry.id); event.dataTransfer.effectAllowed = 'move'; }}>
                  <span aria-hidden="true">⠿ </span>{name}{entry.hidden ? ' (hidden)' : ''}
                </button>
                <button type="button" className="layer-lock" data-lock-id={entry.id} aria-label={(entry.locked ? 'Unlock ' : 'Lock ') + name}
                  title={entry.locked ? 'Unlock layer' : 'Lock layer'}
                  onClick={event => { if (event.detail === 0) toggleLock(entry); }}>{entry.locked ? '🔒' : '🔓'}</button>
              </div>;
            })}
            </div>
          </>}
        </aside>
        {outfit ? <>
          <div className="composition">
            <div className="outfit-bar">
              <input aria-label="Outfit name" value={outfit.name} onChange={event => editOutfit({ ...outfit, name: event.target.value })} />
              <button disabled={!undo.length} onClick={undoOutfit}>Undo</button>
              <button className="primary" disabled={busy || !outfit.name.trim()} onClick={() => void perform(saveOutfit)}>
                {dirty ? 'Save changes' : 'Save outfit'}
              </button>
            </div>
            <div className="zoom-controls" aria-label="Canvas zoom">
              <button aria-label="Zoom out" disabled={zoom <= 25} onClick={() => setZoom(Math.max(25, zoom - 25))}>−</button>
              <button title="Reset zoom" aria-label={'Reset zoom, currently ' + zoom + '%'} onClick={() => setZoom(100)}>{zoom}%</button>
              <button aria-label="Zoom in" disabled={zoom >= 300} onClick={() => setZoom(Math.min(300, zoom + 25))}>+</button>
            </div>
            <div className="stage-viewport"><div className="stage" ref={stage} style={{
              aspectRatio: artboardRatio,
              width: 'calc(min(100%, clamp(370px, 100vh - 215px, 950px) * ' + artboardRatio + ') * ' + zoom / 100 + ')'
            }} onDragOver={allowLayerDrop} onDrop={event => dropLayer(event)}
              onPointerDown={beginBoxSelection} onPointerMove={previewBoxSelection}
              onPointerUp={event => finishBoxSelection(event, true)}
              onPointerCancel={event => finishBoxSelection(event, false)}
              onLostPointerCapture={event => finishBoxSelection(event, false)}>
              {transformableLayers(outfit).filter(entry => !entry.hidden).map(entry => {
                const silhouette = entry.id === silhouetteLayerId ? outfit.silhouette : undefined;
                const item = items.find(asset => asset.id === entry.itemId);
                const name = silhouette ? 'Silhouette' : item?.name ?? 'Missing wardrobe item';
                return <button key={entry.id} className={'garment' + (!entry.locked && selection.includes(entry.id) ? ' selected' : '') +
                  (entry.mirrored ? ' mirrored' : '') + (outfit.silhouette && entry.behindSilhouette ? ' behind-silhouette' : '') +
                  (silhouette ? ' silhouette' : '')}
                  aria-label={name + (entry.hairPart ? ' · ' + hairPartName[entry.hairPart] : '')}
                  data-layer-id={entry.id} disabled={entry.locked}
                  style={{
                    ...layerFrame(entry),
                    '--garment-scale-x': entry.scale / 100, '--garment-scale-y': verticalScale(entry) / 100
                  } as CSSProperties}
                  onPointerDown={event => beginDrag(event, entry)} onClick={event => {
                    if (event.detail === 0) selectLayer(entry, event.shiftKey || event.ctrlKey || event.metaKey);
                  }}>
                  <span className="garment-art">{silhouette ? <span className="silhouette-art" style={{
                    maskImage: 'url("' + silhouetteUrl(silhouette.shape) + '")', backgroundColor: silhouette.color
                  }} /> : <Photo name={item && (imageOptions(item).find(option => option.value === entry.variant)?.file ?? item.original)} libraryRoot={library.root} />}</span>
                </button>;
              })}
              {layer && !layer.hidden && <div className="transform-frame" data-transform-layer={layer.id}
                style={layerFrame(layer)} onPointerDown={event => beginDrag(event, layer)}>
                <span className="transform-handle scale-handle" data-handle="scale" title="Drag to stretch. Hold Shift to keep proportions." />
                <span className="transform-handle rotate-handle" data-handle="rotate" title="Drag to rotate">↻</span>
              </div>}
              {!outfit.layers.length && <p className="stage-empty">Add an item from your wardrobe.</p>}
              {selectionBox && <div className="selection-box" aria-hidden="true" style={{
                left: selectionBox.x, top: selectionBox.y, width: selectionBox.width, height: selectionBox.height
              }} />}
            </div></div>
            <label className="outfit-notes">Outfit notes<textarea rows={4} maxLength={50000} value={outfit.notes ?? ''}
              onChange={event => editOutfit({ ...outfit, notes: event.target.value })} /></label>
            <div className="canvas-footer"><button disabled={busy} onClick={() => void perform(async () => {
              const size = outfitArtboard(outfit);
              const bytes = await composePng(outfit, items, size.width, size.height);
              if (await desktop.exportPng(outfit.name, bytes)) setStatus('Canvas exported as PNG.');
            })}>Export canvas as PNG</button>
            <button disabled={busy || dirty || !activeOutfit} onClick={() => {
              setFitOutfitId(outfit.id); setTab('Fitting room');
            }}>Open in fitting room</button>
            {activeOutfit && <button className="danger" disabled={busy} onClick={() => {
              const warning = dirty ? ' Unsaved changes to this outfit will be discarded.' : '';
              if (window.confirm('Move ' + activeOutfit.record.name + ' to Deleted?' + warning)) {
                void perform(() => removeOutfit(activeOutfit));
              }
            }}>Delete outfit</button>}</div>
          </div>
          <aside className="panel">
            <label>Silhouette<select value={outfit.silhouette?.shape ?? ''} onChange={event => {
              const shape = event.target.value as Silhouette['shape'] | '';
              editOutfit({ ...outfit, silhouette: shape ? { color: '#77706a', ...outfit.silhouette, shape } : undefined });
              if (!shape) setSelection(current => current.filter(id => id !== silhouetteLayerId));
            }}>
              <option value="">None</option><option value="male">Male A-pose</option><option value="female">Female A-pose</option>
            </select></label>
            {outfit.silhouette && <ColorPicker label="Silhouette color" value={outfit.silhouette.color} swatches={swatches}
              onChange={color => editOutfit({ ...outfit, silhouette: { ...outfit.silhouette!, color } })} onSave={saveSwatch} />}
            <h2>Add wardrobe item</h2>
            <ItemSearch label="Search outfit items" search={itemSearch} onChange={setItemSearch} categories={categoryOptions} />
            <label className="check"><input type="checkbox" checked={purchasedOnly} onChange={event => {
              setPurchasedOnly(event.target.checked); setPicker('');
            }} />Purchased items only</label>
            <label>Wardrobe item<select value={availableItems.some(item => item.id === picker) ? picker : ''} onChange={event => setPicker(event.target.value)}>
              <option value="">Choose item</option>{availableItems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select></label>
            <button className="full" disabled={!pickedItem} onClick={addLayer}>{hasHairParts ? 'Add hair layers' : 'Add layer'}</button>
            {layer && <div className="properties">
              <h2>{selectedLayers.length > 1 ? selectedLayers.length + ' layers selected' : layer.id === silhouetteLayerId ? 'Silhouette settings' : layer.hairPart ? hairPartName[layer.hairPart] : 'Layer settings'}</h2>
              {selectedLayers.length === 1 && layerItem && <><button className="full" onClick={() => { setItemId(layerItem.id); setTab('Wardrobe'); }}>Edit garment with AI</button>
              <label>Image<select value={layer.variant} onChange={event => editLayer({ variant: event.target.value as Variant })}>
                {layerItem && imageOptions(layerItem).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select></label></>}
              <label>{selectedLayers.length > 1 ? 'Group scale' : 'Scale'} · {Math.round(layer.scale)}%
                {verticalScale(layer) !== layer.scale && ' × ' + Math.round(verticalScale(layer)) + '%'}<input type="range" min={minScale} max={maxScale} value={layer.scale}
                onChange={event => changeSelectionTransform({ scale: Number(event.target.value) / layer.scale })} /></label>
              <label>{selectedLayers.length > 1 ? 'Group rotation' : 'Rotation'} · {Math.round(layer.rotation)}°<input type="range" min="-180" max="180" value={layer.rotation}
                onChange={event => changeSelectionTransform({ degrees: wrapDegrees(Number(event.target.value) - layer.rotation) })} /></label>
              <button className="full" onClick={() => {
                const mirrored = !selectedLayers.every(entry => entry.mirrored);
                editOutfit(withLayerTransforms(outfit, transformableLayers(outfit).map(entry =>
                  !entry.locked && selection.includes(entry.id) ? { ...entry, mirrored } : entry)));
              }}>{selectedLayers.every(entry => entry.mirrored) ? 'Unmirror horizontally' : 'Mirror horizontally'}</button>
              {selectedLayers.length === 1 && <>
              {layer.hairPart && <label>Silhouette placement<select value={layer.behindSilhouette ? 'behind' : 'in-front'}
                onChange={event => editLayer({ behindSilhouette: event.target.value === 'behind' })}>
                <option value="behind">Behind silhouette</option><option value="in-front">In front of silhouette</option>
              </select></label>}
              <div className="actions"><button onClick={() => reorder(1)}>Forward</button><button onClick={() => reorder(-1)}>Back</button></div>
              {layer.id !== silhouetteLayerId && <>
              <button className="full" onClick={() => editLayer({ hidden: !layer.hidden })}>{layer.hidden ? 'Show layer' : 'Hide layer'}</button>
              <button className="full" onClick={() => {
                const copy = { ...layer, id: crypto.randomUUID(), x: Math.min(100, layer.x + 4), y: Math.min(100, layer.y + 4) };
                editOutfit({ ...outfit, layers: [...outfit.layers, copy] }); setLayerId(copy.id);
              }}>Duplicate layer</button>
              <button className="full" onClick={() => {
                editOutfit({ ...outfit, layers: outfit.layers.filter(entry => entry.id !== layer.id) }); setLayerId('');
              }}>Remove layer</button>
              </>}
              </>}
            </div>}
          </aside>
        </> : <div className="panel"><p className="muted">Create or open an outfit.</p></div>}
      </section>}
      <div hidden={tab !== 'Fitting room'}>
        <FittingRoom key={library.root} outfits={saved} items={items} preferredId={fitOutfitId}
          active={tab === 'Fitting room'} busy={busy} aiConnected={aiConnected}
          backgrounds={library.preferences.backgrounds ?? []} saveBackgrounds={backgrounds => savePreferences({ backgrounds })}
          connect={() => setAiSettings(true)} generate={generateFitting} revise={reviseFitting} run={perform} />
      </div>
      {tab === 'Purchase planner' && <section className="workspace wardrobe" inert={busy}>
        <aside className="panel"><h2>Include saved outfits</h2>
          <button onClick={() => setSelectedPlans(null)}>Select all</button>
          <button onClick={() => setSelectedPlans([])}>Clear</button>
          {saved.map(({ record }) => <label className="check" key={record.id}><input type="checkbox"
            checked={selectedPlans === null || selectedPlans.includes(record.id)}
            onChange={event => {
              const selection = selectedPlans ?? saved.map(entry => entry.record.id);
              setSelectedPlans(event.target.checked ? [...selection, record.id] : selection.filter(id => id !== record.id));
            }} />{record.name}</label>)}
        </aside>
        <section className="panel purchase-planner"><h2>Missing pieces</h2>
          {!plans.length ? <p className="muted">No missing items in the selected outfits.</p> : <table>
            <thead><tr><th>Item</th><th>Colors</th><th>Store</th><th>Status</th><th>Outfits</th><th className="price">Price</th><th>Product link</th><th>Shopping list</th></tr></thead>
            <tbody>{plans.map(({ item, outfits }) => <tr key={item.id}><td>{item.name}</td><td>{item.colors?.trim() || '—'}</td><td>{item.store || '—'}</td><td>{item.status}</td><td>{outfits}</td>
              <td className="price">{itemPrice(item)}</td>
              <td><ProductLink item={item} open={url => void perform(() => desktop.openProductLink(url))} /></td>
              <td><button disabled={shoppingIds.includes(item.id)} onClick={() => void perform(() =>
                savePreferences({ shopping: [...shoppingIds, item.id] }))}>{shoppingIds.includes(item.id) ? 'Added' : 'Add'}</button></td>
            </tr>)}</tbody>
          </table>}
          <h2>Shopping list</h2>
          <label>Search items and variants<input type="search" value={shoppingSearch} onChange={event => setShoppingSearch(event.target.value)} /></label>
          {shoppingSearch.trim() && <ul className="shopping-results">{shoppingMatches.map(item =>
            <li key={item.id}><span>{item.name} · {item.status} · {itemPrice(item)}</span><button onClick={() => void perform(() =>
              savePreferences({ shopping: [...shoppingIds, item.id] }))}>Add</button></li>
          )}{!shoppingMatches.length && <li>No matching items.</li>}</ul>}
          {!!shoppingItems.length && <table>
            <thead><tr><th>Item</th><th>Colors</th><th>Status</th><th className="price">Price</th><th>Product link</th><th /></tr></thead>
            <tbody>{shoppingItems.map(item => <tr key={item.id}>
              <td>{item.name}</td><td>{item.colors?.trim() || '—'}</td><td>{item.status}</td>
              <td className="price">{itemPrice(item)}</td>
              <td><ProductLink item={item} open={url => void perform(() => desktop.openProductLink(url))} /></td>
              <td><button onClick={() => void perform(() =>
                savePreferences({ shopping: shoppingIds.filter(id => id !== item.id) }))}>Remove</button></td>
            </tr>)}</tbody>
          </table>}
          <div className="shopping-subtotal" role="status">
            <span>Subtotal{unpriced > 0 && <small className="muted"> · {unpriced} {unpriced === 1 ? 'item has' : 'items have'} no price</small>}</span>
            <strong>{dollars.format(subtotalCents / 100)}</strong>
          </div>
          <button className="primary" disabled={!shoppingItems.some(item => item.status !== 'Purchased')}
            onClick={() => void perform(markPurchased)}>Mark as purchased</button>
        </section>
      </section>}
      <div hidden={tab !== 'Measurements'}>
        <Measurements key={library.root + JSON.stringify(library.preferences.measurements)} groups={library.preferences.measurements}
          draft={measurementDraft ?? library.preferences.measurements} change={setMeasurementDraft}
          busy={busy} save={measurements => void perform(() => saveMeasurements(measurements))} />
      </div>
    </> : <section className="empty"><h2>Choose your data folder</h2><p>Outfit Designer creates Wardrobes and Outfits inside the location you choose.</p>
      <button className="primary" disabled={busy} onClick={() => void switchLibrary(desktop.chooseFolder)}>Choose a folder</button>
      {status && <p role="status">{status}</p>}</section>}
  </main>;
}

function ProductLink({ item, open }: { item: Item; open(url: string): void }) {
  const url = URL.parse(item.url ?? '');
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return <>—</>;
  return <a className="product-link" href={url.href} title={url.href} onClick={event => {
    event.preventDefault();
    open(url.href);
  }}>Open product</a>;
}

function ItemEditor({ entry, draft: working, change, root, busy, save, deleteVersion, saveLocal, uploadHair, edit, split, aiConnected, categoryOptions, swatches, addCategory, saveSwatch, stores, addStore, createVariant, remove }: {
  entry: Entry<Item>; root: string; busy: boolean; save(record: Item, markups: MarkupDraft): void;
  saveLocal(record: Item, bytes: Uint8Array<ArrayBuffer>, markups: MarkupDraft, kind: 'erase' | 'recolor'): void;
  deleteVersion(record: Item, version: Variant, markups: MarkupDraft): void;
  uploadHair(record: Item, part: HairPart, photo: File, markups: MarkupDraft): void;
  draft: ItemDraft; change(transform: (draft: ItemDraft) => ItemDraft): void;
  edit(record: Item, request: ImageEdit, markups: MarkupDraft): void; aiConnected: boolean;
  split(record: Item, source: string, marks: Uint8Array<ArrayBuffer> | undefined, markups: MarkupDraft): void;
  categoryOptions: string[]; swatches: string[]; addCategory(category: string): void; saveSwatch(color: string): void;
  stores: string[]; addStore(store: string): void;
  createVariant(record: Item, name: string, original: string): void; remove(): void;
}) {
  const { record: draft, markups } = working;
  const options = imageOptions(draft);
  const [version, setVersion] = useState<Variant>(() => imageOptions(entry.record).at(-1)!.value);
  const source = options.find(option => option.value === version) ?? options[0];
  const settings = draft.editSettings ?? { main: null, trim: null, notes: '' };
  const [tool, setTool] = useState<'pen' | 'eraser' | 'split' | 'recolor'>();
  const annotating = tool === 'pen';
  const erasing = tool === 'eraser';
  const splitting = tool === 'split';
  const recoloring = tool === 'recolor';
  const [hairDrafts, setHairDrafts] = useState<MarkupDraft>({});
  const hairMarks = hairDrafts[source.file];
  const savedHairMarks = draft.hairSplitMarkup?.source === source.file ? draft.hairSplitMarkup.file : undefined;
  const hasHairMarks = hairMarks === undefined ? Boolean(savedHairMarks) : Boolean(hairMarks);
  const [storeName, setStoreName] = useState('');
  const [category, setCategory] = useState('');
  const [variantName, setVariantName] = useState('');
  const request: ImageEdit = { kind: 'edit', source: source.file, ...settings, markup: markups[source.file] };
  function update<K extends keyof Item>(key: K, value: Item[K]) {
    change(previous => ({ ...previous, record: { ...previous.record, [key]: value } }));
  }
  function updateColor(part: 'main' | 'trim', color: string | null) {
    change(previous => ({
      ...previous,
      record: { ...previous.record, editSettings: {
        ...(previous.record.editSettings ?? { main: null, trim: null, notes: '' }), [part]: color
      } }
    }));
  }
  useEffect(() => {
    setVersion(imageOptions(entry.record).at(-1)!.value);
    setTool(undefined);
    setHairDrafts({});
  }, [entry.revision]);
  return <div className="item-details">
    <div><div className="item-photo"><Photo name={source.file} libraryRoot={root} /></div>
      <label>Image version<select value={version} onChange={event => {
        setVersion(event.target.value as Variant);
      }}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select></label>
      <div className="actions">
        {source.value !== 'original' && <button type="button" disabled={busy} onClick={() => {
          const assigned = Object.values(draft.hair ?? {}).includes(source.value);
          if (window.confirm('Delete image version “' + source.label + '”?' + (assigned ? ' This also clears its hair layer assignment.' : ''))) {
            deleteVersion(draft, source.value, markups);
          }
        }}>Delete version</button>}
        <button type="button" onClick={() => setTool(annotating ? undefined : 'pen')}>{annotating ? 'Close pen notes' : 'Draw pen notes'}</button>
        <button type="button" onClick={() => setTool(erasing ? undefined : 'eraser')} aria-expanded={erasing}>Eraser brush</button>
        <button type="button" onClick={() => setTool(recoloring ? undefined : 'recolor')} aria-expanded={recoloring}>Hue / Saturation</button>
        {(itemCategories(draft).includes('Hair') || draft.hair) && <button type="button"
          aria-expanded={splitting} onClick={() => setTool(splitting ? undefined : 'split')}>
          Split hair with AI
        </button>}
      </div>
      {splitting && <section>
        <p>Draw over the front hair in red and the back hair in blue. Mark both sections on the same photo.</p>
        <Markup key={'hair:' + source.file} file={source.file} saved={savedHairMarks} hair
          draft={hairMarks} onChange={marks => setHairDrafts(previous => ({ ...previous, [source.file]: marks }))} />
        <button type="button" disabled={busy || !hasHairMarks || !draft.name.trim()}
          onClick={() => split(draft, source.file, hairMarks ?? undefined, markups)}>Generate front and back</button>
      </section>}
      {erasing && <Eraser key={source.file} file={source.file} busy={busy} close={() => setTool(undefined)}
        save={bytes => saveLocal(draft, bytes, markups, 'erase')} />}
      {recoloring && <HueSaturation key={source.file} file={source.file} busy={busy || !draft.name.trim()}
        save={bytes => saveLocal(draft, bytes, markups, 'recolor')} />}
      {annotating && <Markup key={source.file} file={source.file} saved={draft.markups?.[source.file]}
        draft={markups[source.file]} onChange={markup => change(previous => ({
          ...previous, markups: { ...previous.markups, [source.file]: markup }
        }))} />}
    </div>
    <form onSubmit={event => { event.preventDefault(); save(draft, markups); }}>
      <h2>Add an Item Variant</h2>
      <div className="inline-field"><input aria-label="Variant name" placeholder="Variant name, e.g. Red" maxLength={80}
        value={variantName} onChange={event => setVariantName(event.target.value)} />
        <button type="button" disabled={!variantName.trim()} onClick={() => createVariant(draft, variantName, source.file)}>
          Create variant</button></div>
      <p className="muted">Creates a separate Wishlist entry using the selected photo and any assigned front and back hair.</p>
      <h2>Item details</h2>
      <label>Name<input required value={draft.name} onChange={event => update('name', event.target.value)} /></label>
      <fieldset className="category-list"><legend>Categories</legend>
        {categoryOptions.map(value => <label className="check" key={value}><input type="checkbox"
          checked={itemCategories(draft).includes(value)} onChange={event => {
            const current = itemCategories(draft);
            const next = event.target.checked ? [...current, value] : current.filter(name => name !== value);
            change(previous => ({ ...previous, record: { ...previous.record, category: next[0] ?? 'Other', categories: next } }));
          }} />{value}</label>)}
      </fieldset>
      <div className="inline-field"><input aria-label="New category name" placeholder="New category" maxLength={60}
        value={category} onChange={event => setCategory(event.target.value)} />
        <button type="button" disabled={!category.trim()} onClick={() => {
          const name = categoryOptions.find(value => value.toLowerCase() === category.trim().toLowerCase()) ?? category.trim();
          const next = [...new Set([...itemCategories(draft), name])];
          change(previous => ({ ...previous, record: { ...previous.record, category: next[0], categories: next } }));
          addCategory(name); setCategory('');
        }}>Add category</button></div>
      <label>Status<select value={draft.status} onChange={event => update('status', event.target.value as Item['status'])}>
        {statuses.map(value => <option key={value}>{value}</option>)}</select></label>
      {(itemCategories(draft).some(category => category.toLowerCase() === 'hair') || draft.hair) && <fieldset className="hair-parts">
        <legend>Hair layers</legend>
        <p className="muted">Choose a saved image version for each part, or upload the parts separately. Use the Eraser brush to make two copies from one source image.</p>
        {(['front', 'back'] as const).map(part => <div key={part}>
          <label>{hairPartName[part]}<select value={draft.hair?.[part] ?? ''} onChange={event => {
            const value = event.target.value;
            change(previous => {
              const hair = { ...previous.record.hair };
              if (value) hair[part] = value as Variant;
              else delete hair[part];
              return { ...previous, record: { ...previous.record, hair: Object.keys(hair).length ? hair : undefined } };
            });
          }}><option value="">Choose image version</option>{options.map(option =>
            <option value={option.value} key={option.value}>{option.label}</option>
          )}</select></label>
          <label>Upload {hairPartName[part].toLowerCase()}<input type="file" accept="image/png,image/jpeg,image/webp"
            onChange={event => {
              const photo = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (photo) uploadHair(draft, part, photo, markups);
            }} /></label>
        </div>)}
      </fieldset>}
      <label>Store<select value={draft.store} onChange={event => update('store', event.target.value)}>
        <option value="">No store</option>{[...new Set([...stores, ...(draft.store ? [draft.store] : [])])].map(name => <option key={name}>{name}</option>)}
      </select></label>
      <div className="inline-field"><input aria-label="New store name" placeholder="New store name" maxLength={120}
        value={storeName} onChange={event => setStoreName(event.target.value)} />
        <button type="button" disabled={!storeName.trim()} onClick={() => {
          const name = stores.find(name => name.toLowerCase() === storeName.trim().toLowerCase()) ?? storeName.trim();
          update('store',name); addStore(name); setStoreName('');
        }}>Add store</button>
      </div>
      <label>Colors<input value={draft.colors ?? ''} maxLength={240} placeholder="Black, red trim"
        onChange={event => update('colors', event.target.value)} /></label>
      <label>Price (USD)<input type="text" inputMode="decimal" placeholder="49.99" value={draft.price ?? ''}
        pattern="[0-9]{1,9}([.][0-9]{0,2})?|[.][0-9]{1,2}" title="Enter a price like 49.99 or leave it blank."
        onChange={event => update('price', event.target.value.trim().replace(',', '.') || undefined)} /></label>
      <label>Product link<input type="url" value={draft.url} onChange={event => update('url', event.target.value)} /></label>
      <div className="actions">
        <button className="primary" type="submit" disabled={busy || !draft.name.trim()}>Save item</button>
        <button className="danger" type="button" disabled={busy} onClick={remove}>Delete item</button>
      </div>
      {(JSON.stringify(draft) !== JSON.stringify(entry.record) || Object.keys(markups).length > 0) &&
        <p className="muted">Unsaved item changes</p>}
      <h2>AI image editor</h2>
      <div className="actions color-options">
        {(['main', 'trim'] as const).map(part => <div key={part}>
          <ColorPicker label={part === 'main' ? 'Main color' : 'Trim color'} value={settings[part] ?? (part === 'main' ? '#171717' : '#a12a35')}
            swatches={swatches} onSave={saveSwatch} onChange={color => updateColor(part, color)} />
          <label className="check"><input type="checkbox" checked={settings[part] !== null}
            onChange={event => updateColor(part, event.target.checked ? (part === 'main' ? '#171717' : '#a12a35') : null)} />
            {settings[part] ? 'Apply ' + settings[part].toUpperCase() : 'Apply color'}</label>
        </div>)}
      </div>
      <label>Edit instructions (Markdown)
        <textarea rows={5} maxLength={8000} placeholder={'- Red circle: recolor the trim.\n- Blue circle: keep the glossy finish.'}
          value={settings.notes} onChange={event => update('editSettings', { ...settings, notes: event.target.value })} />
      </label>
      <button type="button" className="primary" disabled={busy || !draft.name.trim()}
        onClick={() => edit(draft, request, markups)}>Isolate and apply edits</button>
      <p className="muted">One request removes the wearer and background and applies any colors, notes, or pen guidance.</p>
      <p className="muted">{aiConnected ? 'AI actions send the selected photo and edit instructions to OpenAI. API charges apply.' :
        'Connect your OpenAI API key to use these controls. API charges apply.'}</p>
    </form>
  </div>;
}

function KeySettings({ connected, busy, save, close }: {
  connected: boolean; busy: boolean; save(key: string): void; close(): void;
}) {
  const [key, setKey] = useState('');
  return <form className="panel api-settings" onSubmit={event => { event.preventDefault(); save(key.trim()); }}>
    <h2>OpenAI connection</h2>
    <label>OpenAI API key<input type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} /></label>
    <p className="muted">The key is kept in memory until you close the app. Only an AI action sends an image to OpenAI.</p>
    <div className="actions">
      <button type="submit" className="primary" disabled={busy || !key.trim()}>Use key for this session</button>
      {connected && <button type="button" disabled={busy} onClick={() => save('')}>Disconnect</button>}
      <button type="button" onClick={close}>Close</button>
    </div>
  </form>;
}

createRoot(document.getElementById('root')!).render(<App />);
