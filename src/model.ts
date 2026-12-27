export const statuses = ['Wishlist', 'Purchased', 'To Make'] as const;
export const categories = ['Top', 'Bottom', 'Dress', 'Outerwear', 'Shoes', 'Accessory', 'Hair', 'Makeup', 'Other'];

export type Item = {
  id: string; name: string; category: string; store: string; url: string;
  status: typeof statuses[number]; original: string; cutout?: string;
  categories?: string[];
  variantOf?: string;
  colors?: string;
  price?: string;
  markups?: Record<string, string>;
  hair?: Partial<Record<HairPart, Variant>>;
  hairSplitMarkup?: { source: string; file: string };
  edits?: { id: string; kind: 'extract' | 'edit' | 'erase' | 'hair' | 'recolor'; file: string }[];
  editSettings?: { main: string | null; trim: string | null; notes: string };
};
export type Variant = 'original' | 'cutout' | `edit:${string}`;
export type HairPart = 'front' | 'back';
export const hairPartName = { front: 'Front hair', back: 'Back hair' } as const;
export type ImageEdit = {
  kind: 'edit'; source: string; main: string | null; trim: string | null; notes: string;
  markup?: Uint8Array<ArrayBuffer> | null;
};
export type MarkupDraft = Record<string, Uint8Array<ArrayBuffer> | null>;
export type Layer = {
  id: string; itemId: string; variant: Variant; hidden: boolean;
  x: number; y: number; scale: number; rotation: number;
  scaleY?: number;
  locked?: boolean; mirrored?: boolean;
  hairPart?: HairPart;
  behindSilhouette?: boolean;
};
export type Silhouette = { shape: 'male' | 'female'; color: string } &
  Partial<Pick<Layer, 'x' | 'y' | 'scale' | 'scaleY' | 'rotation' | 'locked' | 'mirrored'>>;
export type FittingModel = 'mannequin' | 'goth' | 'custom';
export type FittingBackground = 'studio' | 'snow' | 'forest' | 'factory' | 'balcony' | 'beach' | 'custom';
export type Fitting = {
  id: string; file: string; model: FittingModel; background: FittingBackground;
  notes: string; createdAt: string; modelFile?: string; backgroundFile?: string; editNotes?: string;
};
export type FittingRequest = {
  model: FittingModel; background: FittingBackground; notes: string;
  outfitImage: Uint8Array<ArrayBuffer>; modelImage: Uint8Array<ArrayBuffer>; backgroundImage?: Uint8Array<ArrayBuffer>;
};
export type Outfit = {
  id: string; name: string; layers: Layer[]; silhouette?: Silhouette;
  artboard?: { width: number; height: number }; fittings?: Fitting[]; notes?: string;
};
export type Entry<T> = { record: T; revision: string };
export type MeasurementGroup = { id: string; name: string; notes: string };
export type SavedBackground = { id: string; name: string; file: string };
export type Preferences = { categories: string[]; swatches?: string[]; stores?: string[]; measurements: MeasurementGroup[]; shopping: string[]; backgrounds?: SavedBackground[] };
export type Library = {
  root: string; item: Entry<Item>[]; outfit: Entry<Outfit>[]; warnings: string[];
  preferences: Preferences; preferencesRevision: string | null;
};

type Desktop = {
  chooseFolder(): Promise<Library | null>;
  load(): Promise<Library | null>;
  pickImages(): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }[]>;
  pasteImage(): Promise<Uint8Array<ArrayBuffer> | null>;
  exportPng(name: string, bytes: Uint8Array<ArrayBuffer>): Promise<boolean>;
  exportFitting(outfitId: string, fittingId: string): Promise<string>;
  openProductLink(url: string): Promise<void>;
  savePreferences(record: Preferences, revision: string | null): Promise<{ revision: string }>;
  addImage(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
  readImage(name: string): Promise<Uint8Array<ArrayBuffer>>;
  save(kind: 'item', record: Item, revision: string | null, markups?: MarkupDraft): Promise<Entry<Item> | { conflict: string }>;
  save(kind: 'outfit', record: Outfit, revision: string | null): Promise<Entry<Outfit> | { conflict: string }>;
  deleteRecord(kind: 'item' | 'outfit', id: string, revision: string): Promise<void>;
  deleteImageVersion(record: Item, revision: string, version: Variant, drafts: MarkupDraft): Promise<Entry<Item> | { conflict: string }>;
  onSaveAll(callback: () => void): () => void;
  exportBackup(): Promise<boolean>;
  restoreBackup(): Promise<Library | null>;
  aiStatus(): Promise<boolean>;
  setApiKey(key: string): Promise<boolean>;
  editImage(record: Item, revision: string, request: ImageEdit, drafts?: MarkupDraft): Promise<Entry<Item> | { conflict: string }>;
  splitHair(record: Item, revision: string, source: string, markup: Uint8Array<ArrayBuffer> | undefined,
    drafts?: MarkupDraft): Promise<Entry<Item> | { conflict: string }>;
  generateFitting(outfitId: string, revision: string, request: FittingRequest): Promise<Entry<Outfit> | { conflict: string }>;
  createFittingModel(notes: string, image?: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>>;
  createFittingBackground(notes: string, source?: string): Promise<string>;
  reviseFitting(outfitId: string, revision: string, fittingId: string, notes: string, markup?: Uint8Array<ArrayBuffer>): Promise<Entry<Outfit> | { conflict: string }>;
};

export const desktop = (globalThis as typeof globalThis & { outfitDesigner?: Desktop }).outfitDesigner!;

export function itemCategories(item: Item) {
  return item.categories ?? [item.category];
}

export type Search = { query: string; field: 'all' | 'name' | 'category' | 'status' | 'store' | 'color'; category: string };
export const emptySearch: Search = { query: '', field: 'all', category: '' };

export function matchesItem(item: Item, search: Search, family = '') {
  const categories = itemCategories(item);
  if (search.category && !(categories.length ? categories : ['Uncategorized']).includes(search.category)) return false;
  const values = {
    name: item.name + ' ' + family,
    category: categories.join(' '),
    status: item.status,
    store: item.store,
    color: [item.colors, item.variantOf ? item.name.split(' — ').at(-1) : null,
      item.editSettings?.main, item.editSettings?.trim].filter(Boolean).join(' ')
  };
  const haystack = (search.field === 'all' ? Object.values(values).join(' ') : values[search.field]).toLowerCase();
  return search.query.toLowerCase().trim().split(/\s+/).every(word => haystack.includes(word));
}

export function missingItems(items: Item[], outfits: Outfit[]) {
  const usage = new Map<string, number>();
  for (const outfit of outfits) {
    for (const id of new Set(outfit.layers.map(layer => layer.itemId))) {
      usage.set(id, (usage.get(id) ?? 0) + 1);
    }
  }
  return items.filter(item => item.status !== 'Purchased' && usage.has(item.id))
    .map(item => ({ item, outfits: usage.get(item.id)! }))
    .sort((left, right) => right.outfits - left.outfits || left.item.name.localeCompare(right.item.name));
}
