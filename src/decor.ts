import type { PixiStream } from '@pixi-stream/asset-loader';
import type { Sprite } from 'pixi.js';
import { decor, textureIds } from './gameAssets';
import type { GameFlow } from './gameFlow';

const labels: Record<string, string> = {
  box_coin: 'coin box',
  box_exclamation: 'exclamation box',
  crate_explosive: 'explosive crate',
  dirt_detail: 'detailed dirt',
  dirt_top: 'dirt top',
  stone_detail: 'detailed stone',
  stone_top: 'stone top',
};

export function setupDecor(manager: PixiStream, prop: Sprite | undefined, create: (id: string) => Sprite,
  message: HTMLElement, load: GameFlow['load']) {
  const select = document.querySelector<HTMLSelectElement>('#decor')!;
  const next = document.querySelector<HTMLButtonElement>('#next-decor')!;
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const id of textureIds) {
    const folder = id.slice(0, id.lastIndexOf('/') + 1).replace(/^Default\//, '').replace(/\/$/, '') || 'Other';
    let group = groups.get(folder);
    if (!group) {
      group = document.createElement('optgroup');
      group.label = folder === 'Special' ? 'Items' : folder;
      groups.set(folder, group);
      select.append(group);
    }
    const name = id.split('/').pop()!.replace(/^(brick|extra)_/, '');
    group.append(new Option(group.label + ' · ' + (labels[name] ?? name.replaceAll('_', ' ')), id));
  }
  let active = prop ? decor.crate : '';
  select.value = active;
  select.disabled = next.disabled = false;
  const following = () => select.options[(select.selectedIndex + 1) % select.length].value;
  next.onclick = () => { select.value = following(); void change(); };
  select.onchange = change;
  async function change() {
    const id = select.value;
    if (id === active) return;
    select.disabled = next.disabled = true;
    const cached = !!manager.getResource(id);
    try {
      await load('Loading decoration…', async () => {
        await manager.acquire(id);
        // Rebuild Pixi's batch before LRU can destroy the previous source. A texture
        // swap alone can leave it in the batch when the new source is already there.
        const previous = prop;
        prop = create(id);
        previous?.destroy();
        if (active) manager.release(active);
        active = id;
      });
      message.textContent = cached ? 'Used a cached decoration texture.' : 'Decoration texture loaded.';
    } catch (error) {
      select.value = active;
      message.textContent = 'Could not load the decoration. Try selecting it again.';
      console.warn(id, error);
    } finally {
      select.disabled = next.disabled = false;
    }
  }
}
