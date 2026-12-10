import { useState } from 'react';
import type { PointerEvent } from 'react';

const validHex = /^#[0-9a-f]{6}$/i;
function fromHex(hex: string) {
  const [r, g, b] = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  let hue = 0;
  if (range) hue = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  return { h: (hue * 60 + 360) % 360, s: max ? range / max : 0, v: max };
}
function toHex(h: number, s: number, v: number) {
  const channel = (offset: number) => {
    const phase = (offset + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(phase, 4 - phase, 1))))
      .toString(16).padStart(2, '0');
  };
  return '#' + channel(5) + channel(3) + channel(1);
}

export function ColorPicker({ label, value, swatches, onChange, onSave }: {
  label: string; value: string; swatches: string[]; onChange(value: string): void; onSave(value: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value);
  const [hsv, setHsv] = useState(() => fromHex(value));

  function pick(value: string) {
    setHex(value);
    setHsv(fromHex(value));
    onChange(value);
  }

  function update(next: typeof hsv) {
    const color = toHex(next.h, next.s, next.v);
    setHsv(next);
    setHex(color);
    onChange(color);
  }

  function position(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const clamp = (amount: number) => Math.min(1, Math.max(0, amount));
    update({ ...hsv, s: clamp((event.clientX - rect.left) / rect.width), v: 1 - clamp((event.clientY - rect.top) / rect.height) });
  }

  return <div className="color-picker" onKeyDown={event => { if (event.key === 'Escape') setOpen(false); }}>
    <button type="button" className="color-button" aria-expanded={open} onClick={() => {
      if (!open) { setHex(value); setHsv(fromHex(value)); }
      setOpen(!open);
    }}><span style={{ backgroundColor: value }} />{label}</button>
    {open && <div className="color-popup">
      <div className="color-plane" style={{ backgroundColor: 'hsl(' + hsv.h + ' 100% 50%)' }}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); position(event); }}
        onPointerMove={event => { if (event.buttons === 1) position(event); }}>
        <span style={{ left: hsv.s * 100 + '%', top: (1 - hsv.v) * 100 + '%' }} />
      </div>
      <label>Hue<input type="range" className="hue" min="0" max="359" value={hsv.h}
        onChange={event => update({ ...hsv, h: Number(event.target.value) })} /></label>
      <label>Hex<input value={hex} maxLength={7} aria-invalid={!validHex.test(hex)} onChange={event => {
        const text = event.target.value;
        if (validHex.test(text)) pick(text.toLowerCase());
        else setHex(text);
      }} /></label>
      <div className="swatch-grid" aria-label="Saved swatches">
        {swatches.map(swatch => <button type="button" key={swatch} title={swatch} aria-label={'Use swatch ' + swatch}
          style={{ backgroundColor: swatch }} onClick={() => pick(swatch)} />)}
      </div>
      <div className="actions">
        <button type="button" disabled={!validHex.test(hex) || swatches.includes(hex.toLowerCase())}
          onClick={() => onSave(hex.toLowerCase())}>Save swatch</button>
        <button type="button" onClick={() => setOpen(false)}>Done</button>
      </div>
    </div>}
  </div>;
}
