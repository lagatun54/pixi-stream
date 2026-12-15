import { colors, decor, initial } from './textureGroups.ts';

// The first matching rule owns the address and all its format variants.
// A trailing slash selects an entire folder. Keep the catch-all last.
export const groups: Record<string, string[]> = {
  core: Object.values(initial),
  decor: Object.values(decor),
  colors,
  sounds: ['sounds/'],
  extras: [''],
};

export function groupFor(id: string): string {
  for (const [group, rules] of Object.entries(groups)) {
    if (rules.some(rule => rule === '' || (rule.endsWith('/') ? id.startsWith(rule) : id === rule))) return group;
  }
  throw new Error('No group found for ' + id);
}
