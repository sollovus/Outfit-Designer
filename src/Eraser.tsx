import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { desktop } from './model';

export function Eraser({ file, save, close, busy }: {
  file: string; save(bytes: Uint8Array<ArrayBuffer>): void; close(): void; busy: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState(24);
  const [changed, setChanged] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [reset, setReset] = useState(0);
  const [encoding, setEncoding] = useState(false);

  useEffect(() => {
    let active = true;
    setReady(false);
    setChanged(false);
    desktop.readImage(file).then(bytes => createImageBitmap(new Blob([bytes]))).then(image => {
      if (active && canvas.current) {
        const surface = canvas.current;
        surface.width = image.width;
        surface.height = image.height;
        surface.getContext('2d')!.drawImage(image, 0, 0);
        setReady(true);
      }
      image.close();
    }).catch(() => { if (active) setError('The source image could not be opened.'); });
    return () => { active = false; };
  }, [file, reset]);

  function erase(event: PointerEvent<HTMLCanvasElement>, start = false) {
    const surface = event.currentTarget;
    const rect = surface.getBoundingClientRect();
    const factor = surface.width / rect.width;
    const point = { x: (event.clientX - rect.x) * factor, y: (event.clientY - rect.y) * surface.height / rect.height };
    if (start) {
      if (event.button !== 0 || !ready) return;
      surface.setPointerCapture(event.pointerId);
      last.current = point;
    }
    if (!last.current) return;
    const context = surface.getContext('2d')!;
    context.save();
    context.globalCompositeOperation = 'destination-out';
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.lineWidth = size * factor;
    context.beginPath();
    if (start) {
      context.arc(point.x, point.y, context.lineWidth / 2, 0, 2 * Math.PI);
      context.fill();
    } else {
      context.moveTo(last.current.x, last.current.y);
      context.lineTo(point.x, point.y);
      context.stroke();
    }
    context.restore();
    last.current = point;
    setChanged(true);
  }

  async function saveImage() {
    const surface = canvas.current;
    if (!surface) return;
    setEncoding(true);
    setError('');
    try {
      const blob = await new Promise<Blob>((resolve, reject) => surface.toBlob(value =>
        value ? resolve(value) : reject(new Error('Could not encode the edited image.')), 'image/png'));
      if (blob.size > 25 * 1024 * 1024) throw new Error('The erased PNG exceeds the 25 MB image limit.');
      save(new Uint8Array(await blob.arrayBuffer()));
    } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setEncoding(false); }
  }

  return <section className="eraser">
    <label>Brush size · {size}px<input type="range" min="4" max="128" value={size}
      onChange={event => setSize(Number(event.target.value))} /></label>
    <canvas ref={canvas} aria-label="Eraser drawing area" hidden={!ready}
      onPointerDown={event => erase(event,true)} onPointerMove={event => erase(event)}
      onPointerUp={() => { last.current = null; }} onPointerCancel={() => { last.current = null; }}
      onLostPointerCapture={() => { last.current = null; }} />
    {error && <p role="status">{error}</p>}
    <div className="actions">
      <button type="button" disabled={!changed || busy || encoding} onClick={() => void saveImage()}>Save erased copy</button>
      <button type="button" disabled={!changed || busy || encoding} onClick={() => setReset(reset + 1)}>Reset erasing</button>
      <button type="button" disabled={busy || encoding} onClick={close}>Close eraser</button>
    </div>
  </section>;
}
