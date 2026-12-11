import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { desktop } from './model';

const penColors = [
  ['Red', '#ff2626'], ['Orange', '#ff8c00'], ['Yellow', '#ffe000'], ['Green', '#20b74c'],
  ['Blue', '#1685ff'], ['Indigo', '#4240be'], ['Violet', '#c43dff']
] as const;

const hairColors = [['Front hair', '#ff2626'], ['Back hair', '#1685ff']] as const;

export function Markup({ file, saved, draft, onChange, hair = false }: {
  file: string; saved?: string; draft?: Uint8Array<ArrayBuffer> | null;
  hair?: boolean;
  onChange(markup: Uint8Array<ArrayBuffer> | null): void;
}) {
  const overlay = useRef<HTMLCanvasElement>(null);
  const [preview, setPreview] = useState('');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [marked, setMarked] = useState(false);
  const [error, setError] = useState('');
  const [pen, setPen] = useState<string>(penColors[0][1]);
  const initial = useRef({ saved, draft });
  const stroke = useRef<{ x: number; y: number } | null>(null);
  const drawing = useRef(false);
  const encoding = useRef<symbol | null>(null);

  useEffect(() => {
    let active = true;
    let url = '';
    desktop.readImage(file).then(async bytes => {
      const blob = new Blob([bytes]);
      const bitmap = await createImageBitmap(blob);
      const { width, height } = bitmap;
      bitmap.close();
      if (!active) return;
      if (width * height > 16_777_216) {
        setError('Use a smaller source image to draw red-pen markup.');
        return;
      }
      url = URL.createObjectURL(blob);
      setSize({ width, height });
      setPreview(url);
    }).catch(() => { if (active) setError('The source image could not be opened for markup.'); });
    return () => { active = false; encoding.current = null; if (url) URL.revokeObjectURL(url); };
  }, [file]);

  useEffect(() => {
    if (!preview) return;
    let active = true;
    const { draft, saved } = initial.current;
    const data = draft === undefined && saved ? desktop.readImage(saved) : Promise.resolve(draft);
    data.then(async bytes => {
      if (!bytes) return;
      const image = await createImageBitmap(new Blob([bytes]));
      if (active && !drawing.current && !encoding.current) {
        overlay.current?.getContext('2d')?.drawImage(image, 0, 0);
        setMarked(true);
      }
      image.close();
    }).catch(() => { if (active) setError('The saved pen marks could not be loaded.'); });
    return () => { active = false; };
  }, [preview]);

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * size.width / bounds.width,
      y: (event.clientY - bounds.top) * size.height / bounds.height
    };
  }

  function draw(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current || !stroke.current) return;
    const next = point(event);
    const context = event.currentTarget.getContext('2d')!;
    context.lineWidth = Math.max(3, size.width * 0.008);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = pen;
    context.beginPath();
    context.moveTo(stroke.current.x, stroke.current.y);
    context.lineTo(next.x, next.y);
    context.stroke();
    stroke.current = next;
  }

  function finish(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    draw(event);
    drawing.current = false;
    stroke.current = null;
    const token = Symbol();
    encoding.current = token;
    event.currentTarget.toBlob(async blob => {
      if (!blob) return;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (encoding.current !== token) return;
      onChange(bytes);
      setMarked(true);
    }, 'image/png');
  }

  return <section className="markup">
    {error ? <p role="status">{error}</p> : !preview ? <p>Loading source image…</p> : <>
      <div className="swatch-grid pen-colors" aria-label="Pen colors">
        {(hair ? hairColors : penColors).map(([name, value]) => <button type="button" key={name} title={name}
          aria-label={name + ' pen'} aria-pressed={pen === value}
          style={{ backgroundColor: value }} onClick={() => setPen(value)} />)}
      </div>
      <div className="markup-photo" style={{ aspectRatio: size.width + '/' + size.height }}>
        <img src={preview} alt="Photo to annotate" draggable={false} />
        <canvas ref={overlay} width={size.width} height={size.height} aria-label="Pen drawing area"
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drawing.current = true;
            stroke.current = point(event);
          }} onPointerMove={draw} onPointerUp={finish} onPointerCancel={finish} />
      </div>
      <button type="button" disabled={!marked} onClick={() => {
        encoding.current = null;
        overlay.current?.getContext('2d')?.clearRect(0, 0, size.width, size.height);
        onChange(null);
        setMarked(false);
      }}>Clear pen marks</button>
    </>}
  </section>;
}
