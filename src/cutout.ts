import type { Item, Variant } from './model';

export function imageOptions(item: Item) {
  const options: { value: Variant; label: string; file: string }[] = [
    { value: 'original', label: 'Original', file: item.original }
  ];
  if (item.cutout) options.push({ value: 'cutout', label: 'Existing cutout', file: item.cutout });
  for (const edit of item.edits ?? []) {
    const label = { extract: 'AI cutout', erase: 'Eraser edit', edit: 'AI edit', hair: 'Hair upload', recolor: 'Color adjustment' }[edit.kind];
    options.push({ value: `edit:${edit.id}`, label: label + ' ' + options.length, file: edit.file });
  }
  return options;
}
