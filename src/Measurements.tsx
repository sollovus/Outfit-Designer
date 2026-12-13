import { useState } from 'react';
import type { MeasurementGroup } from './model';

export function Measurements({ groups, draft, change, busy, save }: {
  groups: MeasurementGroup[]; busy: boolean; save(groups: MeasurementGroup[]): void;
  draft: MeasurementGroup[]; change(groups: MeasurementGroup[] | null): void;
}) {
  const [selected, setSelected] = useState(groups[0]?.id ?? '');
  const group = draft.find(entry => entry.id === selected);
  const dirty = JSON.stringify(groups) !== JSON.stringify(draft);

  function setDraft(entries: MeasurementGroup[]) {
    change(JSON.stringify(entries) === JSON.stringify(groups) ? null : entries);
  }

  function update(change: Partial<MeasurementGroup>) {
    setDraft(draft.map(entry => entry.id === selected ? { ...entry, ...change } : entry));
  }

  return <section className="workspace wardrobe" inert={busy}>
    <aside className="panel">
      <button className="primary full" onClick={() => {
        const next = { id: crypto.randomUUID(), name: 'New group', notes: '' };
        setDraft([...draft, next]); setSelected(next.id);
      }}>Add group</button>
      <h2>Measurement groups</h2>
      {draft.map(entry => <button key={entry.id} className={'row' + (entry.id === selected ? ' active' : '')}
        onClick={() => setSelected(entry.id)}>{entry.name || 'Untitled group'}</button>)}
    </aside>
    <section className="panel">
      {group ? <>
        <label>Group name<input value={group.name} onChange={event => update({ name: event.target.value })} /></label>
        <label>Measurements<textarea rows={13} maxLength={100000} value={group.notes} placeholder="Underbust — 76 cm"
          onChange={event => update({ notes: event.target.value })} /></label>
      </> : <p className="muted">Add a group to record measurements.</p>}
      <button className="primary" disabled={!dirty || draft.some(entry => !entry.name.trim())} onClick={() => save(draft)}>Save measurements</button>
      {group && <button className="danger" onClick={() => {
        if (!window.confirm('Delete the ' + (group.name || 'untitled') + ' measurement group?')) return;
        const next = draft.filter(entry => entry.id !== group.id);
        setDraft(next);
        setSelected(next[0]?.id ?? '');
        save(next);
      }}>Delete group</button>}
    </section>
  </section>;
}
