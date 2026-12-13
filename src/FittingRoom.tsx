import { useEffect, useState } from 'react';
import { composePng } from './canvas-export';
import { desktop } from './model';
import { Markup } from './Markup';
import type { Entry, Fitting, FittingBackground, FittingModel, FittingRequest, Item, Outfit, SavedBackground } from './model';

const modelPictures = {
  mannequin: new URL('./assets/fitting/mannequin.jpg', import.meta.url).href,
  goth: new URL('./assets/fitting/goth-hair-over-ears.jpg', import.meta.url).href
};
const scenes = {
  snow: { name: 'Snowy forest', url: new URL('./assets/fitting/snow.jpg', import.meta.url).href },
  forest: { name: 'Forest', url: new URL('./assets/fitting/forest.jpg', import.meta.url).href },
  factory: { name: 'Abandoned factory', url: new URL('./assets/fitting/factory.jpg', import.meta.url).href },
  balcony: { name: 'City skyline balcony', url: new URL('./assets/fitting/balcony.jpg', import.meta.url).href },
  beach: { name: 'Beach', url: new URL('./assets/fitting/beach.jpg', import.meta.url).href }
};
const modelNames = { mannequin: 'Female mannequin', goth: 'Goth model', custom: 'Your own photo' };

function usePicture(file?: File, saved?: string) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let active = true;
    let temporary = '';
    setUrl('');
    const load = file ? Promise.resolve<Blob>(file) : saved ?
      desktop.readImage(saved).then(bytes => new Blob([bytes])) : null;
    load?.then(blob => {
      if (!active) return;
      temporary = URL.createObjectURL(blob);
      setUrl(temporary);
    }).catch(() => {});
    return () => { active = false; if (temporary) URL.revokeObjectURL(temporary); };
  }, [file, saved]);
  return url;
}

async function toJpeg(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const scale = Math.min(1, 1536 / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fafafa';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => {
    if (value) resolve(value);
    else reject(new Error('A reference photo could not be prepared.'));
  }, 'image/jpeg', 0.92));
  return new Uint8Array(await blob.arrayBuffer());
}

type Props = {
  outfits: Entry<Outfit>[]; items: Item[]; preferredId: string; active: boolean; busy: boolean; aiConnected: boolean;
  backgrounds: SavedBackground[]; saveBackgrounds(backgrounds: SavedBackground[]): Promise<void>;
  connect(): void; generate(entry: Entry<Outfit>, prepare: () => Promise<FittingRequest>): Promise<Fitting | undefined>;
  revise(entry: Entry<Outfit>, preview: Fitting, notes: string, markup?: Uint8Array<ArrayBuffer>): Promise<Fitting | undefined>;
  run(action: () => Promise<void>): Promise<void>;
};

export function FittingRoom({ outfits, items, preferredId, active, busy, aiConnected, backgrounds, saveBackgrounds, connect, generate, revise, run }: Props) {
  const [outfitId, setOutfitId] = useState('');
  const [model, setModel] = useState<FittingModel>('mannequin');
  const [background, setBackground] = useState<FittingBackground>('studio');
  const [notes, setNotes] = useState('');
  const [modelUpload, setModelUpload] = useState<File>();
  const [createdModel, setCreatedModel] = useState<File>();
  const [modelNotes, setModelNotes] = useState('');
  const [backgroundUpload, setBackgroundUpload] = useState<File>();
  const [backgroundNotes, setBackgroundNotes] = useState('');
  const [savedModel, setSavedModel] = useState<string>();
  const [savedBackground, setSavedBackground] = useState<string>();
  const [resultId, setResultId] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [annotating, setAnnotating] = useState(false);
  const [penMarks, setPenMarks] = useState<Uint8Array<ArrayBuffer> | null>(null);
  const [exported, setExported] = useState<{ id: string; path: string }>();
  const entry = outfits.find(entry => entry.record.id === outfitId);
  const history = entry?.record.fittings ?? [];
  const result = history.find(fitting => fitting.id === resultId);
  const modelPreview = usePicture(modelUpload, savedModel);
  const backgroundPreview = usePicture(backgroundUpload, savedBackground);
  const resultPreview = usePicture(undefined, result?.file);
  const modelSource = model === 'custom' ? modelPreview : modelPictures[model];
  const sceneSource = background === 'custom' ? backgroundPreview : background === 'studio' ? '' : scenes[background].url;
  const selectedScene = background === 'custom' && !backgroundUpload
    ? backgrounds.find(scene => scene.file === savedBackground) : undefined;
  const visible = entry?.record.layers.filter(layer => !layer.hidden) ?? [];

  function loadSettings(fitting?: Fitting) {
    setModel(fitting?.model ?? 'mannequin');
    setBackground(fitting?.background ?? 'studio');
    setNotes(fitting?.notes ?? '');
    setSavedModel(fitting?.modelFile);
    setSavedBackground(fitting?.backgroundFile);
    setModelUpload(undefined);
    setBackgroundUpload(undefined);
    setResultId(fitting?.id ?? '');
    setEditNotes('');
    setAnnotating(false);
    setPenMarks(null);
  }

  function selectOutfit(id: string) {
    setOutfitId(id);
    loadSettings(outfits.find(entry => entry.record.id === id)?.record.fittings?.at(-1));
  }

  useEffect(() => {
    if (active && !entry && outfits.length) selectOutfit(outfits[0].record.id);
  }, [active, entry, outfits]);

  useEffect(() => {
    if (preferredId) selectOutfit(preferredId);
  }, [preferredId]);

  async function create() {
    if (!entry || !modelSource || (background !== 'studio' && !sceneSource)) return;
    if (!aiConnected) { connect(); return; }
    const outfit = entry.record;
    const result = await generate(entry, async () => {
      const artboard = outfit.artboard ?? { width: 760, height: 920 };
      const [outfitImage, modelImage, backgroundImage] = await Promise.all([
        composePng({ ...outfit, silhouette: undefined }, items, artboard.width, artboard.height),
        toJpeg(modelSource),
        sceneSource ? toJpeg(sceneSource) : undefined
      ]);
      return { model, background, notes, outfitImage, modelImage, backgroundImage };
    });
    if (result) {
      loadSettings(result);
      if (selectedScene) selectBackground(selectedScene);
    }
  }

  async function editPreview() {
    if (!entry || !result || !editNotes.trim()) return;
    if (!aiConnected) { connect(); return; }
    const edited = await revise(entry, result, editNotes.trim(), penMarks ?? undefined);
    if (edited) {
      setResultId(edited.id);
      setEditNotes('');
      setAnnotating(false);
      setPenMarks(null);
    }
  }

  function useCreatedModel(photo: File) {
    setModel('custom');
    setModelUpload(photo);
    setSavedModel(undefined);
  }

  async function createModel(edit: boolean) {
    if (!modelNotes.trim() || (edit && !modelSource)) return;
    if (!aiConnected) { connect(); return; }
    await run(async () => {
      const reference = edit ? await toJpeg(modelSource) : undefined;
      const png = await desktop.createFittingModel(modelNotes.trim(), reference);
      const photo = new File([png], 'Fitting model.png', { type: 'image/png' });
      setCreatedModel(photo);
      useCreatedModel(photo);
      setModelNotes('');
    });
  }

  function selectBackground(scene: SavedBackground) {
    setBackgroundUpload(undefined);
    setSavedBackground(scene.file);
    setBackground('custom');
  }

  async function createBackground(scene?: SavedBackground) {
    if (!backgroundNotes.trim()) return;
    if (!aiConnected) { connect(); return; }
    await run(async () => {
      const notes = backgroundNotes.trim();
      const file = await desktop.createFittingBackground(notes, scene?.file);
      const next = scene ? { ...scene, file } : { id: crypto.randomUUID(), name: notes.replace(/\s+/g, ' ').slice(0, 80), file };
      await saveBackgrounds(scene ? backgrounds.map(entry => entry.id === scene.id ? next : entry) : [...backgrounds, next]);
      selectBackground(next);
      setBackgroundNotes('');
    });
  }

  return <section className="workspace fitting-room" inert={busy}>
    <div className="panel fitting-controls">
      <label>Saved outfit<select value={outfitId} onChange={event => selectOutfit(event.target.value)}>
        <option value="">Choose an outfit</option>
        {outfits.map(({ record }) => <option value={record.id} key={record.id}>{record.name}</option>)}
      </select></label>
      {entry && <p className="muted">{visible.length ? visible.length + ' visible layers' : 'This outfit has no visible garments.'}</p>}
      {!outfits.length && <p className="muted">Save an outfit in the editor to use it here.</p>}
      <h2>Model</h2>
      <div className="fitting-options" aria-label="Model options">
        {(['mannequin','goth','custom'] as const).map(id =>
          <button key={id} type="button" aria-pressed={model === id} className={model === id ? 'active' : ''}
            onClick={() => setModel(id)}>
            {id !== 'custom' && <img src={modelPictures[id]} alt="" />}<span>{modelNames[id]}</span>
          </button>)}
      </div>
      {model === 'custom' && <label>Your model photo<input type="file" accept="image/png,image/jpeg,image/webp"
        onChange={event => { const photo = event.target.files?.[0]; if (photo) {setModelUpload(photo); setSavedModel(undefined);} }} />
        {modelPreview && <img className="uploaded-reference" src={modelPreview} alt="Selected model reference" />}
      </label>}
      <label>Model prompt<textarea maxLength={8000} rows={3} value={modelNotes}
        placeholder="Describe a new model or changes to the selected model, such as hair, makeup, or proportions."
        onChange={event => setModelNotes(event.target.value)} /></label>
      <div className="actions">
        <button type="button" disabled={!modelNotes.trim()} onClick={() => void createModel(false)}>Generate new model</button>
        <button type="button" disabled={!modelNotes.trim() || !modelSource} onClick={() => void createModel(true)}>Edit selected model</button>
      </div>
      {createdModel && <div className="actions">
        {modelUpload !== createdModel && <button type="button" onClick={() => useCreatedModel(createdModel)}>Use last AI model</button>}
        <button type="button" onClick={() => void run(async () => {
          await desktop.exportPng('Fitting model', new Uint8Array(await createdModel.arrayBuffer()));
        })}>Export AI model as PNG</button>
      </div>}
      <p className="muted">One paid OpenAI request per model generation or edit. The result is selected for the next fitting.</p>

      <h2>Background</h2>
      <div className="fitting-options" aria-label="Background options">
        <button aria-pressed={background === 'studio'} className={background === 'studio' ? 'active' : ''} onClick={() => setBackground('studio')}>Studio / prompt</button>
        {Object.entries(scenes).map(([id, scene]) =>
          <button key={id} aria-pressed={background === id} className={background === id ? 'active' : ''}
            onClick={() => setBackground(id as keyof typeof scenes)}>
            <img src={scene.url} alt="" /><span>{scene.name}</span>
          </button>)}
        {backgrounds.map(scene => <button type="button" key={scene.id} title={scene.name}
          aria-pressed={selectedScene?.id === scene.id} className={selectedScene?.id === scene.id ? 'active' : ''}
          onClick={() => selectBackground(scene)}>{scene.name}</button>)}
        <button aria-pressed={background === 'custom' && !selectedScene} className={background === 'custom' && !selectedScene ? 'active' : ''}
          onClick={() => { setSavedBackground(undefined); setBackground('custom'); }}>Upload a background</button>
      </div>
      <label>Background prompt<textarea maxLength={8000} rows={3} value={backgroundNotes}
        placeholder="An empty rooftop garden at dusk with warm string lights."
        onChange={event => setBackgroundNotes(event.target.value)} /></label>
      <div className="actions">
        <button type="button" disabled={!backgroundNotes.trim()} onClick={() => void createBackground()}>Generate background</button>
        {selectedScene && <>
          <button type="button" disabled={!backgroundNotes.trim()} onClick={() => void createBackground(selectedScene)}>Edit selected background</button>
          <button type="button" onClick={() => {
            if (!window.confirm('Delete the saved background “' + selectedScene.name + '”?')) return;
            void run(async () => {
              await saveBackgrounds(backgrounds.filter(scene => scene.id !== selectedScene.id));
              setSavedBackground(undefined);
              setBackground('studio');
            });
          }}>Delete background</button>
        </>}
      </div>
      <p className="muted">Generating or editing a background uses one paid OpenAI request.</p>
      {background === 'custom' && <>
        {!selectedScene && <label>Your background photo<input type="file" accept="image/png,image/jpeg,image/webp"
          onChange={event => { const photo = event.target.files?.[0]; if (photo) {setBackgroundUpload(photo); setSavedBackground(undefined);} }} />
        </label>}
        {backgroundPreview && <img className="uploaded-reference" src={backgroundPreview} alt="Selected background reference" />}
      </>}

      <label>Pose and scene direction<textarea maxLength={8000} rows={5} value={notes}
        placeholder="Full-body shot, one hand on hip, looking past the camera. Soft overcast light."
        onChange={event => setNotes(event.target.value)} /></label>
      <button className="primary" disabled={!entry || !visible.length || !modelSource || (background !== 'studio' && !sceneSource)}
        onClick={() => void create()}>Generate fitting preview</button>
      <p className="muted">One paid request sends the outfit and selected reference photos to OpenAI. Results and custom references are saved with the outfit.</p>
    </div>
    <div className="panel fitting-result">
      <h2>Fitting preview</h2>
      {!!history.length && <label>Saved previews<select value={resultId} onChange={event =>
        loadSettings(history.find(fitting => fitting.id === event.target.value))}>
        {[...history].reverse().map((fitting,index) => <option key={fitting.id} value={fitting.id}>
          {modelNames[fitting.model]} · {fitting.background === 'studio' ? 'Studio / prompt' : fitting.background === 'custom' ? 'Custom background' : scenes[fitting.background].name} · {history.length-index}{fitting.editNotes ? ' · Edited' : ''}
        </option>)}
      </select></label>}
      {resultPreview && result ? <>
        <button type="button" aria-expanded={annotating} onClick={() => setAnnotating(open => !open)}>
          {annotating ? 'Close pen notes' : 'Draw pen notes'}
        </button>
        {annotating ? <Markup key={result.id} file={result.file} draft={penMarks} onChange={setPenMarks} /> :
          <img src={resultPreview} alt="Generated outfit fitting preview" />}
        {result.editNotes && <p className="muted">Requested edit: {result.editNotes}</p>}
        <label>Changes to this preview<textarea maxLength={8000} rows={4} value={editNotes}
          placeholder="Soften the lighting. Red circle: change the collar."
          onChange={event => setEditNotes(event.target.value)} /></label>
        <button type="button" className="primary" disabled={busy || !editNotes.trim()} onClick={() => void editPreview()}>
          Apply changes to preview
        </button>
        <p className="muted">One paid OpenAI request per edit. Earlier versions stay in Saved previews.</p>
        <button onClick={() => void run(async () => {
          if (!entry) return;
          const path = await desktop.exportFitting(entry.record.id, result.id);
          setExported({ id: result.id, path });
        })}>Export fitting as PNG</button>
        {exported?.id === resultId && <p className="muted" role="status" style={{ overflowWrap: 'anywhere' }}>
          Saved to {exported.path}
        </p>}
      </> : <p className="muted">Your generated preview will appear here.</p>}
    </div>
  </section>;
}
