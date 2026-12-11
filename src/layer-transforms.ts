import type { Layer } from './model';

export const minScale = 10;
export const maxScale = 300;
export const verticalScale = (layer: Layer) => layer.scaleY ?? layer.scale;
const inBounds = (value: number) => Math.max(0, Math.min(100, value));
const rounded = (value: number) => Math.round(value * 100) / 100;
export const wrapDegrees = (value: number) => ((value + 180) % 360 + 360) % 360 - 180;

export function layerCenter(layers: Layer[]) {
  return {
    x: layers.reduce((sum, layer) => sum + layer.x, 0) / layers.length,
    y: layers.reduce((sum, layer) => sum + layer.y, 0) / layers.length
  };
}

export function transformLayers(layers: Layer[], ids: string[], change: {
  dx?: number; dy?: number; scale?: number; scaleX?: number; scaleY?: number; degrees?: number;
}, bounds: { width: number; height: number }) {
  const selected = layers.filter(layer => ids.includes(layer.id) && !layer.locked);
  if (!selected.length) return layers;
  const center = layerCenter(selected);
  const widths = selected.map(layer => layer.scale);
  const heights = selected.map(verticalScale);
  const limit = (requested: number, sizes: number[]) =>
    Math.max(minScale / Math.min(...sizes), Math.min(maxScale / Math.max(...sizes), requested));
  const uniform = change.scale === undefined ? undefined : limit(change.scale, [...widths, ...heights]);
  const factorX = uniform ?? limit(change.scaleX ?? 1, widths);
  const factorY = uniform ?? limit(change.scaleY ?? 1, heights);
  const degrees = change.degrees ?? 0;
  const radians = degrees * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const aspect = bounds.width / bounds.height;
  const positions = selected.map(layer => {
    const dx = (layer.x - center.x) * aspect * factorX;
    const dy = (layer.y - center.y) * factorY;
    return { layer, x: center.x + (dx * cos - dy * sin) / aspect,
      y: center.y + dx * sin + dy * cos };
  });
  const translate = (values: number[], delta = 0) =>
    Math.min(100 - Math.max(...values), Math.max(-Math.min(...values), delta));
  const dx = change.dx === undefined ? 0 : translate(positions.map(entry => entry.x), change.dx);
  const dy = change.dy === undefined ? 0 : translate(positions.map(entry => entry.y), change.dy);
  const updated = new Map(positions.map(({ layer, x, y }) => {
    const scale = rounded(layer.scale * factorX);
    const scaleY = rounded(verticalScale(layer) * factorY);
    return [layer.id, {
      ...layer,
      x: rounded(selected.length === 1 ? inBounds(x + dx) : x + dx),
      y: rounded(selected.length === 1 ? inBounds(y + dy) : y + dy),
      scale,
      ...(scaleY !== scale || layer.scaleY !== undefined ? { scaleY } : {}),
      rotation: degrees ? rounded(wrapDegrees(layer.rotation + degrees)) : layer.rotation
    }];
  }));
  return layers.map(layer => updated.get(layer.id) ?? layer);
}
