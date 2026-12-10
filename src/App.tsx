import { useEffect, useRef, useState } from 'react';
import type { DragEvent, PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { categories, desktop, emptySearch, itemCategories, matchesItem, missingItems, statuses } from './model';
import type { Entry, Fitting, FittingRequest, ImageEdit, Item, Layer, Library, MarkupDraft, Outfit, Preferences, Silhouette, Variant } from './model';
import { imageOptions } from './cutout';
import { Markup } from './Markup';
import { Measurements } from './Measurements';
import { composePng, layerSizePercent, outfitArtboard, silhouetteInset, silhouetteUrl } from './canvas-export';
import { ColorPicker } from './ColorPicker';
import { ItemSearch, WardrobeTree } from './ItemSearch';
import { FittingRoom } from './FittingRoom';
import './styles.css';

type ItemDraft = { record: Item; markups: MarkupDraft; revision: string };
const layerDragType = 'application/x-outfit-designer-layer';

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
  const [outfit, setOutfit] = useState<Outfit | null>(null);
  const [revision, setRevision] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [layerId, setLayerId] = useState('');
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
  const artboard = outfit && outfitArtboard(outfit);
  const artboardRatio = artboard ? artboard.width / artboard.height : 1;
  const hasUnsavedWork = dirty || Object.keys(drafts).length > 0 || busy;
  const items = library?.item.map(entry => entry.record) ?? [];
  const saved = library?.outfit ?? [];
  const selected = library?.item.find(entry => entry.record.id === itemId);
  const draftKey = library?.root + '\u0000' + itemId;
  const selectedDraft = drafts[draftKey];
  const layer = outfit?.layers.find(entry => entry.id === layerId);
  const layerItem = items.find(item => item.id === layer?.itemId);
  const availableItems = items.filter(item => (!purchasedOnly || item.status === 'Purchased') &&
    matchesItem(item, itemSearch, items.find(base => base.id === item.variantOf)?.name));
  const categoryOptions = [...new Set([...categories, ...(library?.preferences.categories ?? []), ...items.flatMap(itemCategories)])].sort();
  const shoppingIds = library?.preferences.shopping ?? [];
  const shoppingItems = items.filter(item => shoppingIds.includes(item.id));
  const shoppingMatches = items.filter(item => !shoppingIds.includes(item.id) &&
    [item.name, item.store, ...itemCategories(item)].join(' ').toLowerCase().includes(shoppingSearch.trim().toLowerCase()));
  const usedIn = selected ? saved.filter(entry => entry.record.layers.some(layer => layer.itemId === selected.record.id)) : [];
  const activeOutfit = saved.find(entry => entry.record.id === outfit?.id);
  const swatches = library?.preferences.swatches ?? [];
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

  function openOutfit(entry?: Entry<Outfit>) {
    if (dirty && !window.confirm('Discard the current unsaved outfit changes?')) return false;
    setOutfit(entry?.record ?? { id: crypto.randomUUID(), name: 'Untitled outfit', layers: [] });
    setRevision(entry?.revision ?? null);
    setDirty(false);
    setLayerId('');
    setUndo([]);
    return true;
  }

  async function switchLibrary(action: () => Promise<Library | null>) {
    if (dirty && !window.confirm('Discard the current unsaved outfit changes?')) return;
    await perform(async () => {
      const next = await action();
      if (!next) return;
      setLibrary(next);
      setOutfit(null);
      setItemId('');
      setLayerId('');
      setUndo([]);
      setDirty(false);
      setSelectedPlans(null);
      setFitOutfitId('');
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

  async function saveItem(record: Item, expected: string, markups?: MarkupDraft) {
    const result = await desktop.save('item', record, expected, markups);
    if ('conflict' in result) {
      throw new Error('This item changed on disk. Your edits were preserved in Conflicts/' + result.conflict + '. Refresh before editing again.');
    }
    setLibrary(current => current && { ...current, item: current.item.map(entry => entry.record.id === record.id ? result : entry) });
    discardItemDraft();
    setStatus('Item saved.');
  }

  function discardItemDraft() {
    setDrafts(previous => {
      const next = { ...previous };
      delete next[draftKey];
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
    const result = await desktop.save('item', {
      id, name, variantOf: parentId, category: item.category, categories: itemCategories(item),
      original, store: item.store, url: '', status: 'Wishlist', colors: variation.trim()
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

  async function generateFitting(entry: Entry<Outfit>, prepare: () => Promise<FittingRequest>) {
    let fitting: Fitting | undefined;
    await perform(async () => {
      setStatus('Preparing outfit and references…');
      const request = await prepare();
      setStatus('OpenAI is generating the fitting preview…');
      const result = await desktop.generateFitting(entry.record.id, entry.revision, request);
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

  function addLayer() {
    const item = availableItems.find(entry => entry.id === picker);
    if (!outfit || !item) return;
    const next: Layer = {
      id: crypto.randomUUID(), itemId: item.id,
      variant: imageOptions(item).at(-1)!.value,
      hidden: false, x: 50, y: 50, scale: 100, rotation: 0
    };
    editOutfit({ ...outfit, layers: [...outfit.layers, next] });
    setLayerId(next.id);
  }

  function reorder(direction: number) {
    if (!outfit || !layer) return;
    const layers = [...outfit.layers];
    const index = layers.indexOf(layer);
    const target = index + direction;
    if (target < 0 || target >= layers.length) return;
    [layers[target], layers[index]] = [layers[index], layers[target]];
    editOutfit({ ...outfit, layers });
  }

  function dropLayer(event: DragEvent<HTMLElement>, target?: string) {
    if (!outfit || !stage.current) return;
    const id = event.dataTransfer.getData(layerDragType);
    const source = outfit.layers.find(entry => entry.id === id);
    if (!source) return;
    event.preventDefault();
    setLayerId(id);
    if (target) {
      if (target === id) return;
      const display = [...outfit.layers].reverse().filter(entry => entry.id !== id);
      const index = display.findIndex(entry => entry.id === target);
      const box = event.currentTarget.getBoundingClientRect();
      display.splice(index + (event.clientY > box.top + box.height / 2 ? 1 : 0), 0, source);
      editOutfit({ ...outfit, layers: display.reverse() });
      return;
    }
    const box = stage.current.getBoundingClientRect();
    const clamp = (value: number) => Math.max(0, Math.min(100, value));
    editOutfit({ ...outfit, layers: outfit.layers.map(entry => entry.id === id ? {
      ...entry, x: clamp((event.clientX - box.left) / box.width * 100), y: clamp((event.clientY - box.top) / box.height * 100)
    } : entry) });
  }

  function allowLayerDrop(event: DragEvent<HTMLElement>) {
    if (event.dataTransfer.types.includes(layerDragType)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }
  }

  function beginDrag(event: PointerEvent<HTMLButtonElement>, moving: Layer) {
    if (!outfit || !stage.current || event.button !== 0) return;
    const bounds = stage.current.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const element = event.currentTarget;
    const mode = (event.target as HTMLElement).dataset.handle;
    const centerX = bounds.left + moving.x * bounds.width / 100;
    const centerY = bounds.top + moving.y * bounds.height / 100;
    const startingDistance = Math.max(1, Math.hypot(startX - centerX, startY - centerY));
    const angle = (x: number, y: number) => Math.atan2(y - centerY, x - centerX) * 180 / Math.PI;
    const startingAngle = angle(startX, startY);
    setLayerId(moving.id);
    element.setPointerCapture(event.pointerId);
    let x = moving.x;
    let y = moving.y;
    let scale = moving.scale;
    let rotation = moving.rotation;
    element.onpointermove = move => {
      if (mode === 'scale') {
        scale = Math.round(Math.max(10, Math.min(300, moving.scale *
          Math.hypot(move.clientX - centerX, move.clientY - centerY) / startingDistance)));
      } else if (mode === 'rotate') {
        rotation = Math.round(((moving.rotation + angle(move.clientX, move.clientY) - startingAngle + 540) % 360) - 180);
      } else {
        x = Math.max(0, Math.min(100, moving.x + (move.clientX - startX) * 100 / bounds.width));
        y = Math.max(0, Math.min(100, moving.y + (move.clientY - startY) * 100 / bounds.height));
      }
      element.style.left = x + '%';
      element.style.top = y + '%';
      element.style.width = element.style.height = layerSizePercent(scale) + '%';
      element.style.transform = 'translate(-50%, -50%) rotate(' + rotation + 'deg)';
    };
    function finish(commit: boolean) {
      element.onpointermove = null;
      element.onpointerup = null;
      element.onpointercancel = null;
      if (commit && (x !== moving.x || y !== moving.y || scale !== moving.scale || rotation !== moving.rotation)) {
        editOutfit({ ...outfit!, layers: outfit!.layers.map(entry => entry.id === moving.id ? { ...moving, x, y, scale, rotation } : entry) });
      } else {
        element.style.left = moving.x + '%';
        element.style.top = moving.y + '%';
        element.style.width = element.style.height = layerSizePercent(moving.scale) + '%';
        element.style.transform = 'translate(-50%, -50%) rotate(' + moving.rotation + 'deg)';
      }
    }
    element.onpointerup = () => finish(true);
    element.onpointercancel = () => finish(false);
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
          <WardrobeTree items={items} selected={itemId} search={wardrobeSearch} card={item => <button className={itemId === item.id ? 'card active' : 'card'} onClick={() => setItemId(item.id)}>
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
          edit={(record, request, markups) => void applyImageEdit(record, selectedDraft?.revision ?? selected.revision, request, markups)}
          aiConnected={aiConnected} categoryOptions={categoryOptions} swatches={swatches} saveSwatch={saveSwatch}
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
            {[...outfit.layers].reverse().map(entry => <button className={'layer-row row' + (entry.id === layerId ? ' active' : '')}
              key={entry.id} onClick={() => setLayerId(entry.id)} draggable
              onDragStart={event => { event.dataTransfer.setData(layerDragType, entry.id); event.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={allowLayerDrop} onDrop={event => dropLayer(event, entry.id)}>
              <span aria-hidden="true">⠿ </span>{items.find(item => item.id === entry.itemId)?.name ?? 'Missing wardrobe item'}{entry.hidden ? ' (hidden)' : ''}
            </button>)}
          </>}
        </aside>
        {outfit ? <>
          <div className="composition">
            <div className="outfit-bar">
              <input aria-label="Outfit name" value={outfit.name} onChange={event => editOutfit({ ...outfit, name: event.target.value })} />
              <button disabled={!undo.length} onClick={() => {
                setOutfit({ ...undo.at(-1)!, fittings: outfit.fittings });
                setUndo(undo.slice(0, -1)); setDirty(true);
              }}>Undo</button>
              <button className="primary" disabled={busy || !outfit.name.trim()} onClick={() => void perform(saveOutfit)}>
                {dirty ? 'Save changes' : 'Save outfit'}
              </button>
            </div>
            <div className="stage" ref={stage} style={{
              aspectRatio: artboardRatio,
              width: 'min(100%, calc(clamp(370px, 100vh - 215px, 950px) * ' + artboardRatio + '))'
            }} onDragOver={allowLayerDrop} onDrop={event => dropLayer(event)}
              onClick={event => { if (event.target === stage.current) setLayerId(''); }}>
              {outfit.silhouette && <div className="silhouette" aria-hidden="true" style={{
                maskImage: 'url("' + silhouetteUrl(outfit.silhouette.shape) + '")',
                backgroundColor: outfit.silhouette.color,
                inset: silhouetteInset.y + '% ' + silhouetteInset.x + '%'
              }} />}
              {outfit.layers.filter(entry => !entry.hidden).map(entry => {
                const item = items.find(asset => asset.id === entry.itemId);
                return <button key={entry.id} className={'garment' + (entry.id === layerId ? ' selected' : '')} aria-label={item?.name ?? 'Missing wardrobe item'}
                  style={{ left: entry.x + '%', top: entry.y + '%', width: layerSizePercent(entry.scale) + '%', height: layerSizePercent(entry.scale) + '%', transform: 'translate(-50%, -50%) rotate(' + entry.rotation + 'deg)' }}
                  onPointerDown={event => beginDrag(event, entry)} onClick={() => setLayerId(entry.id)}>
                  <Photo name={item && (imageOptions(item).find(option => option.value === entry.variant)?.file ?? item.original)} libraryRoot={library.root} />
                  {entry.id === layerId && <>
                    <span className="transform-handle scale-handle" data-handle="scale" title="Drag to resize" />
                    <span className="transform-handle rotate-handle" data-handle="rotate" title="Drag to rotate">↻</span>
                  </>}
                </button>;
              })}
              {!outfit.layers.length && <p className="stage-empty">Add an item from your wardrobe.</p>}
            </div>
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
              editOutfit({ ...outfit, silhouette: shape ? { shape, color: outfit.silhouette?.color ?? '#77706a' } : undefined });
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
            <button className="full" disabled={!availableItems.some(item => item.id === picker)} onClick={addLayer}>Add layer</button>
            {layer && <div className="properties">
              <h2>Layer settings</h2>
              {layerItem && <button className="full" onClick={() => { setItemId(layerItem.id); setTab('Wardrobe'); }}>Edit garment with AI</button>}
              <label>Image<select value={layer.variant} onChange={event => editLayer({ variant: event.target.value as Variant })}>
                {layerItem && imageOptions(layerItem).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select></label>
              <label>Scale · {layer.scale}%<input type="range" min="10" max="300" value={layer.scale} onChange={event => editLayer({ scale: Number(event.target.value) })} /></label>
              <label>Rotation · {layer.rotation}°<input type="range" min="-180" max="180" value={layer.rotation} onChange={event => editLayer({ rotation: Number(event.target.value) })} /></label>
              <div className="actions"><button onClick={() => reorder(1)}>Forward</button><button onClick={() => reorder(-1)}>Back</button></div>
              <button className="full" onClick={() => editLayer({ hidden: !layer.hidden })}>{layer.hidden ? 'Show layer' : 'Hide layer'}</button>
              <button className="full" onClick={() => {
                const copy = { ...layer, id: crypto.randomUUID(), x: Math.min(100, layer.x + 4), y: Math.min(100, layer.y + 4) };
                editOutfit({ ...outfit, layers: [...outfit.layers, copy] }); setLayerId(copy.id);
              }}>Duplicate layer</button>
              <button className="full" onClick={() => {
                editOutfit({ ...outfit, layers: outfit.layers.filter(entry => entry.id !== layer.id) }); setLayerId('');
              }}>Remove layer</button>
            </div>}
          </aside>
        </> : <div className="panel"><p className="muted">Create or open an outfit.</p></div>}
      </section>}
      <div hidden={tab !== 'Fitting room'}>
        <FittingRoom key={library.root} outfits={saved} items={items} preferredId={fitOutfitId}
          active={tab === 'Fitting room'} busy={busy} aiConnected={aiConnected}
          connect={() => setAiSettings(true)} generate={generateFitting} run={perform} />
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
        <section className="panel"><h2>Missing pieces</h2>
          {!plans.length ? <p className="muted">No missing items in the selected outfits.</p> : <table>
            <thead><tr><th>Item</th><th>Store</th><th>Status</th><th>Outfits</th><th>Product link</th><th>Shopping list</th></tr></thead>
            <tbody>{plans.map(({ item, outfits }) => <tr key={item.id}><td>{item.name}</td><td>{item.store || '—'}</td><td>{item.status}</td><td>{outfits}</td>
              <td><ProductLink item={item} open={url => void perform(() => desktop.openProductLink(url))} /></td>
              <td><button disabled={shoppingIds.includes(item.id)} onClick={() => void perform(() =>
                savePreferences({ shopping: [...shoppingIds, item.id] }))}>{shoppingIds.includes(item.id) ? 'Added' : 'Add'}</button></td>
            </tr>)}</tbody>
          </table>}
          <h2>Shopping list</h2>
          <label>Search items and variants<input type="search" value={shoppingSearch} onChange={event => setShoppingSearch(event.target.value)} /></label>
          {shoppingSearch.trim() && <ul className="shopping-results">{shoppingMatches.map(item =>
            <li key={item.id}><span>{item.name} · {item.status}</span><button onClick={() => void perform(() =>
              savePreferences({ shopping: [...shoppingIds, item.id] }))}>Add</button></li>
          )}{!shoppingMatches.length && <li>No matching items.</li>}</ul>}
          {!!shoppingItems.length && <table>
            <thead><tr><th>Item</th><th>Status</th><th>Product link</th><th /></tr></thead>
            <tbody>{shoppingItems.map(item => <tr key={item.id}>
              <td>{item.name}</td><td>{item.status}</td>
              <td><ProductLink item={item} open={url => void perform(() => desktop.openProductLink(url))} /></td>
              <td><button onClick={() => void perform(() =>
                savePreferences({ shopping: shoppingIds.filter(id => id !== item.id) }))}>Remove</button></td>
            </tr>)}</tbody>
          </table>}
          <button className="primary" disabled={!shoppingItems.some(item => item.status !== 'Purchased')}
            onClick={() => void perform(markPurchased)}>Mark as purchased</button>
        </section>
      </section>}
      <div hidden={tab !== 'Measurements'}>
        <Measurements key={library.root + JSON.stringify(library.preferences.measurements)} groups={library.preferences.measurements}
          busy={busy} save={measurements => void perform(async () => {
            await savePreferences({ measurements }); setStatus('Measurements saved.');
          })} />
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

function ItemEditor({ entry, draft: working, change, root, busy, save, edit, aiConnected, categoryOptions, swatches, addCategory, saveSwatch, createVariant, remove }: {
  entry: Entry<Item>; root: string; busy: boolean; save(record: Item, markups: MarkupDraft): void;
  draft: ItemDraft; change(transform: (draft: ItemDraft) => ItemDraft): void;
  edit(record: Item, request: ImageEdit, markups: MarkupDraft): void; aiConnected: boolean;
  categoryOptions: string[]; swatches: string[]; addCategory(category: string): void; saveSwatch(color: string): void;
  createVariant(record: Item, name: string, original: string): void; remove(): void;
}) {
  const { record: draft, markups } = working;
  const options = imageOptions(draft);
  const [version, setVersion] = useState<Variant>(() => imageOptions(entry.record).at(-1)!.value);
  const source = options.find(option => option.value === version) ?? options[0];
  const settings = draft.editSettings ?? { main: null, trim: null, notes: '' };
  const [annotating, setAnnotating] = useState(false);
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
    setAnnotating(false);
  }, [entry.revision]);
  return <div className="item-details">
    <div><div className="item-photo"><Photo name={source.file} libraryRoot={root} /></div>
      <label>Image version<select value={version} onChange={event => {
        setVersion(event.target.value as Variant);
      }}>
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select></label>
      <button type="button" onClick={() => setAnnotating(!annotating)}>{annotating ? 'Close pen notes' : 'Draw pen notes'}</button>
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
      <p className="muted">Creates a separate Wishlist entry under the base item using the selected photo.</p>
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
      <label>Store<input value={draft.store} onChange={event => update('store', event.target.value)} /></label>
      <label>Colors<input value={draft.colors ?? ''} maxLength={240} placeholder="Black, red trim"
        onChange={event => update('colors', event.target.value)} /></label>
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
