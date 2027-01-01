// Brick Quest disables Pixi's automatic renderer extensions.
import '@pixi/3d/webgl';
import { DirectionalLight, Model3D, View3D, type Scene3DSource } from '@pixi/3d';
import type { PixiStream } from '@pixi-stream/asset-loader';
import type { GameFlow } from './gameFlow';
import { Container, Rectangle, type Ticker } from 'pixi.js';

const id = 'Models/crystal.glb';

export async function loadCrystal(manager: PixiStream, attach: (source: Scene3DSource) => void) {
  if (!manager.registry.has(id)) return;
  const source = await manager.acquire<Scene3DSource>(id);
  try {
    attach(source);
  } catch (error) {
    manager.release(id);
    throw error;
  }
}

const positions = [[580, 144], [390, 207], [735, 212]] as const;

// Hero coordinates are measured at the feet in the same world as the 3D views.
export function crystalContact(slot: number) {
  const [x, y] = positions[slot];
  let touching = false;
  return (heroX: number, feetY: number) => {
    const inside = Math.abs(heroX - x) < 48 && Math.abs(feetY - 32 - y) < 72;
    const entered = inside && !touching;
    touching = inside;
    return entered;
  };
}

export function createCrystals(manager: PixiStream, attach: (source: Scene3DSource, slot: number) => () => void) {
  const instances = new Map<number, () => void>();
  let selected = -1;

  function remove() {
    const destroy = instances.get(selected);
    if (!destroy) return;
    destroy();
    instances.delete(selected);
    manager.release(id);
    selected = instances.keys().next().value ?? -1;
  }

  return {
    get selected() { return selected; },
    get count() { return instances.size; },
    select(slot: number) {
      if (instances.has(slot)) selected = slot;
    },
    async add() {
      if (instances.size >= positions.length) return;
      await loadCrystal(manager, source => {
        const slot = positions.findIndex((_, index) => !instances.has(index));
        if (slot < 0) throw new Error('No free crystal slot');
        instances.set(slot, attach(source, slot));
        selected = slot;
      });
    },
    remove,
    async unload() {
      while (instances.size) remove();
      if (!await manager.unload(id)) throw new Error('The model is still in use.');
    },
  };
}

export function setupCrystals(manager: PixiStream, parent: Container, ticker: Ticker, message: HTMLElement,
  load: GameFlow['load'], hero: Container, chime: () => void) {
  if (!manager.registry.has(id)) return;
  const panel = document.getElementById('crystal-controls')!;
  const count = document.getElementById('crystal-count')!;
  const add = document.querySelector<HTMLButtonElement>('#add-crystal')!;
  const remove = document.querySelector<HTMLButtonElement>('#remove-crystal')!;
  const unload = document.querySelector<HTMLButtonElement>('#unload-crystals')!;
  const crystals = createCrystals(manager, attach);
  let busy = false;
  let touches = 0;
  const hits = document.getElementById('crystal-hits')!;

  function update() {
    const cached = !!manager.getResource(id);
    count.textContent = 'Crystals ' + crystals.count + ' / ' + positions.length;
    add.textContent = cached ? '+ Crystal' : 'Load';
    add.disabled = busy || crystals.count === positions.length;
    remove.disabled = busy || !crystals.count;
    unload.disabled = busy || !cached;
  }

  function attach(source: Scene3DSource, slot: number): () => void {
    const model = new Model3D({ source });
    const view = new View3D({
      width: 144, height: 144, anchor: 0.5,
      environment: { skyColor: 0xe7f4ff, groundColor: 0x918597 },
    });
    view.eventMode = 'none';
    view.camera.position.set(0, 0, 3.2);
    const sun = new DirectionalLight({ intensity: 3 });
    sun.rotation.set(-0.7, -0.6, 0);
    view.root.addChild(model, sun);

    const target = new Container();
    const [x, y] = positions[slot];
    target.position.set(x, y);
    target.addChild(view);
    target.eventMode = 'static';
    target.cursor = 'pointer';
    target.hitArea = new Rectangle(-42, -55, 84, 110);
    let pulse = 0;
    const entered = crystalContact(slot);
    function select() {
      crystals.select(slot);
      pulse = 1;
    }
    target.on('pointertap', () => {
      select();
      message.textContent = 'Crystal ' + (slot + 1) + ' selected. Jump into it to score a touch.';
    });
    parent.addChild(target);
    const spin = (time: Ticker) => {
      if (entered(hero.x, hero.y)) {
        select();
        hits.textContent = 'Touches ' + ++touches;
        chime();
      }
      pulse = Math.max(0, pulse - time.deltaMS / 420);
      model.rotation.y += time.deltaMS * (0.001 + pulse * 0.012);
      target.scale.set((crystals.selected === slot ? 1 : 0.76) + pulse * 0.2);
    };
    ticker.add(spin);
    return () => {
      ticker.remove(spin);
      target.destroy({ children: true });
    };
  }

  async function run(action: 'add' | 'unload', initial = false) {
    if (busy) return;
    busy = true;
    update();
    try {
      if (initial) await crystals.add();
      else await load(action === 'add' ? 'Loading crystal…' : 'Unloading crystals…', crystals[action]);
      message.textContent = action === 'add'
        ? 'Jump into a crystal to score a touch. Tap to select it.'
        : 'Model unloaded. Load it again to create a crystal.';
    } catch (error) {
      message.textContent = 'Crystal operation failed. ' + String(error);
    } finally {
      busy = false;
      update();
    }
  }

  add.onclick = () => void run('add');
  unload.onclick = () => void run('unload');
  remove.onclick = () => {
    crystals.remove();
    message.textContent = crystals.count ? 'Selected crystal removed.' : 'Model cached. Add a crystal or unload the model.';
    update();
  };
  panel.hidden = false;
  void run('add', true);
}
