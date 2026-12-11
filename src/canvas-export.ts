import { imageOptions } from './cutout';
import { desktop } from './model';
import type { Item, Outfit, Silhouette } from './model';
import { verticalScale } from './layer-transforms';

const silhouettes = {
  male: new URL('./assets/male.png', import.meta.url).href,
  female: new URL('./assets/female.png', import.meta.url).href
};
export const silhouetteInset = { x: 6, y: 4 };
export const layerSizePercent = (scale: number) => scale * 0.43;
export function outfitArtboard(outfit: Outfit) {
  return outfit.artboard ?? { width: 760, height: 920 };
}

export function silhouetteUrl(shape: Silhouette['shape']) {
  return silhouettes[shape];
}

function fit(context: CanvasRenderingContext2D, image: ImageBitmap | HTMLCanvasElement, width: number, height: number) {
  const ratio = Math.min(width / image.width, height / image.height);
  const w = image.width * ratio;
  const h = image.height * ratio;
  context.drawImage(image, -w / 2, -h / 2, w, h);
}

export async function composePng(outfit: Outfit, items: Item[], width: number, height: number) {
  const ratio = 1600 / Math.max(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d')!;
  context.scale(canvas.width / width, canvas.height / height);
  const w = width;
  const h = height;
  async function drawLayer(layer: Outfit['layers'][number]) {
    if (layer.hidden) return;
    const item = items.find(entry => entry.id === layer.itemId);
    if (!item) throw new Error('Refresh the data folder to load all wardrobe items before exporting.');
    const file = (imageOptions(item).find(option => option.value === layer.variant)?.file ?? item.original);
    const bitmap = await createImageBitmap(new Blob([await desktop.readImage(file)]));
    context.save();
    context.translate(w * layer.x / 100, h * layer.y / 100);
    context.rotate(layer.rotation * Math.PI / 180);
    context.scale(layer.scale / 100 * (layer.mirrored ? -1 : 1), verticalScale(layer) / 100);
    const fraction = layerSizePercent(100) / 100;
    fit(context, bitmap, w * fraction, h * fraction);
    context.restore();
    bitmap.close();
  }
  if (outfit.silhouette) {
    for (const layer of outfit.layers.filter(layer => layer.behindSilhouette)) await drawLayer(layer);
    const image = new Image();
    image.src = silhouetteUrl(outfit.silhouette.shape);
    await image.decode();
    const mask = document.createElement('canvas');
    mask.width = image.naturalWidth;
    mask.height = image.naturalHeight;
    const maskContext = mask.getContext('2d')!;
    maskContext.drawImage(image, 0, 0);
    maskContext.globalCompositeOperation = 'source-in';
    maskContext.fillStyle = outfit.silhouette.color;
    maskContext.fillRect(0, 0, mask.width, mask.height);
    context.save();
    context.translate(w / 2, h / 2);
    fit(context, mask, w * (1 - 2 * silhouetteInset.x / 100), h * (1 - 2 * silhouetteInset.y / 100));
    context.restore();
  }
  for (const layer of outfit.layers.filter(layer => !outfit.silhouette || !layer.behindSilhouette)) await drawLayer(layer);
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Could not export the canvas.'));
  }, 'image/png'));
  return new Uint8Array(await png.arrayBuffer());
}
