import type { Item, Search } from './model';
import { itemCategories, matchesItem } from './model';
import type { ReactNode } from 'react';
import { useState } from 'react';

export function ItemSearch({ search, onChange, categories, label }: {
  search: Search; onChange(search: Search): void; categories: string[]; label: string;
}) {
  return <div className="item-search">
    <label>{label}<input type="search" value={search.query} onChange={event => onChange({ ...search, query: event.target.value })} /></label>
    <label>Search by<select value={search.field} onChange={event => onChange({ ...search, field: event.target.value as Search['field'] })}>
      <option value="all">All fields</option><option value="name">Name</option><option value="category">Category</option>
      <option value="status">Status</option><option value="store">Store</option><option value="color">Color</option>
    </select></label>
    <label>Filter by category<select value={search.category} onChange={event => onChange({ ...search, category: event.target.value })}>
      <option value="">All categories</option>{categories.map(category => <option key={category}>{category}</option>)}
      <option>Uncategorized</option>
    </select></label>
  </div>;
}

export function WardrobeTree({ items, search, selected, card, collapsed, toggleCategory }: {
  items: Item[]; search: Search; selected: string; card(item: Item): ReactNode;
  collapsed: ReadonlySet<string>; toggleCategory(category: string): void;
}) {
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const byId = new Map(items.map(item => [item.id, item]));
  const families = new Map<string, { base: Item; children: Item[] }>();
  for (const item of items) {
    const base = (item.variantOf && byId.get(item.variantOf)) || item;
    let group = families.get(base.id);
    if (!group) {
      group = { base, children: [] };
      families.set(base.id, group);
    }
    if (item.id !== base.id) group.children.push(item);
  }
  const sections = new Map<string, { base: Item; children: Item[]; matches: boolean }[]>();
  for (const { base, children } of families.values()) {
    const matches = matchesItem(base, search);
    const visible = children.filter(item => matchesItem(item, search, base.name));
    if (!matches && !visible.length) continue;
    const group = search.category || itemCategories(base)[0] || 'Uncategorized';
    const section = sections.get(group) ?? [];
    section.push({ base, children: visible, matches });
    sections.set(group, section);
  }
  return <div className="wardrobe-tree">
    {!sections.size && <p className="muted">{items.length ? 'No items match this search.' : 'No wardrobe items yet.'}</p>}
    {[...sections].sort(([a], [b]) => a.localeCompare(b)).map(([category, groups]) => <section key={category}>
      <h2><button type="button" className="category-toggle" aria-expanded={!collapsed.has(category)}
        onClick={() => toggleCategory(category)}>
        <span aria-hidden="true">{collapsed.has(category) ? '▸' : '▾'}</span>
        {category}
      </button></h2>
      {!collapsed.has(category) && groups.sort((a, b) => a.base.name.localeCompare(b.base.name)).map(({ base, children, matches }) => {
        const expanded = opened[base.id] ?? (!matches || Boolean(search.query.trim()) || children.some(child => child.id === selected));
        return <div className="item-family" key={base.id}>
          <div className="family-root">
            {children.length > 0 && <button type="button" className="family-toggle" aria-expanded={expanded}
              aria-label={(expanded ? 'Collapse ' : 'Expand ') + base.name + ' variants'}
              onClick={() => setOpened(previous => ({ ...previous, [base.id]: !expanded }))}>{expanded ? '▾' : '▸'}</button>}
            {card(base)}
          </div>
          {expanded && children.length > 0 && <div className="family-children">
            {children.map(child => <div key={child.id}>{card(child)}</div>)}
          </div>}
        </div>;
      })}
    </section>)}
  </div>;
}
