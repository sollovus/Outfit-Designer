import { useEffect, useRef, useState } from 'react';
import { desktop } from './model';

const defaults = { hue: 0, saturation: 0, lightness: 0, colorize: false };
const clamp = (value: number) => Math.min(1, Math.max(0, value));

function adjust(pixels: Uint8ClampedArray, settings: typeof defaults) {
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    const r = pixels[i] / 255;
    const g = pixels[i + 1] / 255;
    const b = pixels[i + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const range = max - min;
    const luminance = (max + min) / 2;
    let hue = 0;
    let saturation = 0;
    if (range) {
      hue = (max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range) * 60;
      saturation = range / (1 - Math.abs(2 * luminance - 1));
    }
    hue = ((settings.colorize ? settings.hue : hue + settings.hue) + 720) % 360;
    const delta = settings.saturation / 100;
    if (settings.colorize) saturation = clamp(0.5 + delta);
    else if (range) saturation += delta * (delta > 0 ? 1 - saturation : saturation);
    const lightness = settings.lightness / 100;
    const light = luminance + lightness * (lightness > 0 ? 1 - luminance : luminance);
    const amplitude = saturation * Math.min(light, 1 - light);
    const channel = (offset: number) => {
      const phase = (offset + hue / 30) % 12;
      return 255 * (light - amplitude * Math.max(-1, Math.min(phase - 3, 9 - phase, 1)));
    };
    pixels[i] = channel(0);
    pixels[i + 1] = channel(8);
    pixels[i + 2] = channel(4);
  }
}

function render(canvas: HTMLCanvasElement, image: ImageBitmap, settings: typeof defaults, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  adjust(pixels.data, settings);
  context.putImageData(pixels, 0, 0);
}

export function HueSaturation({ file, busy, save }: {
  file: string; busy: boolean; save(bytes: Uint8Array<ArrayBuffer>): void;
}) {
  const preview = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<ImageBitmap>();
  const [settings, setSettings] = useState(defaults);
  const [error, setError] = useState('');
  const [encoding, setEncoding] = useState(false);
  const changed = settings.colorize || Boolean(settings.hue || settings.saturation || settings.lightness);

  useEffect(() => {
    let active = true;
    let bitmap: ImageBitmap | undefined;
    desktop.readImage(file).then(bytes => createImageBitmap(new Blob([bytes]))).then(decoded => {
      if (!active) { decoded.close(); return; }
      bitmap = decoded;
      setImage(decoded);
    }).catch(() => { if (active) setError('The source image could not be opened.'); });
    return () => { active = false; bitmap?.close(); };
  }, [file]);

  useEffect(() => {
    if (image && preview.current) render(preview.current, image, settings, 560);
  }, [image, settings]);

  async function saveRecolor() {
    if (!image || encoding) return;
    setEncoding(true);
    setError('');
    try {
      const output = document.createElement('canvas');
      render(output, image, settings, Infinity);
      const png = await new Promise<Blob | null>(resolve => output.toBlob(resolve, 'image/png'));
      if (!png) throw new Error('The recolored PNG could not be created.');
      save(new Uint8Array(await png.arrayBuffer()));
    } catch {
      setError('The recolored image could not be prepared.');
    } finally {
      setEncoding(false);
    }
  }

  return <section className="eraser">
    {error && <p role="status">{error}</p>}
    <canvas ref={preview} hidden={!image} aria-label="Hue and saturation preview" />
    <fieldset disabled={!image || encoding || busy}>
      <legend>Hue / Saturation</legend>
      {(['hue', 'saturation', 'lightness'] as const).map(name => <label key={name}>
        {name[0].toUpperCase() + name.slice(1)} · {settings[name]}
        <input type="range" aria-label={name} min={name === 'hue' ? -180 : -100}
          max={name === 'hue' ? 180 : 100} value={settings[name]}
          onChange={event => setSettings({ ...settings, [name]: Number(event.target.value) })} />
      </label>)}
      <label className="check"><input type="checkbox" checked={settings.colorize}
        onChange={event => setSettings({ ...settings, colorize: event.target.checked })} />Colorize</label>
      <div className="actions">
        <button type="button" disabled={!changed} onClick={() => setSettings(defaults)}>Reset</button>
        <button type="button" className="primary" disabled={!changed} onClick={() => void saveRecolor()}>Save recolor as version</button>
      </div>
    </fieldset>
  </section>;
}
