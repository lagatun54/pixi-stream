import { colors, createManager, decor, initial, loadGroups, sounds, textureIds } from './gameAssets';
import { setupDecor } from './decor';
import { preloadSounds, setupSounds } from './sounds';
import { GameFlow, type LoadCount } from './gameFlow';
import { loadLevelAssets, preloadBackgroundAssets } from './levelLoader';
import 'pixi.js/events';
import { Application, Container, RendererType, Sprite, Texture } from 'pixi.js';
import { MemoryChart } from './memoryChart';
import { forceCanvas } from './renderer';
import './style.css';

const WORLD_WIDTH = 1024;
const WORLD_HEIGHT = 640;
const KIB = 1024;
// PixiJS default sprite batch: 4 vertices × 6 float32 slots + 6 uint16 indices.
// This is useful drawing data per quad, not the Sprite's total JS/GPU allocation.
const SPRITE_QUAD_BYTES = 4 * 6 * 4 + 6 * 2;
let limitBytes = 128 * KIB;
const manager = createManager(limitBytes);
const sceneSprites = new Set<Sprite>();
const chart = new MemoryChart(element<HTMLCanvasElement>('memory-chart'));
const message = element('game-message');
const assetStatus = element('asset-loading');
const loader = element('game-loader');
const loaderTitle = element('loader-title');
const loading = element('game-loading');
const activity = element<HTMLProgressElement>('loader-activity');
const progress = element('loader-progress');
const textureProgress = element<HTMLProgressElement>('loader-textures');
const soundProgress = element<HTMLProgressElement>('loader-sounds');
const textureCount = element('loader-texture-count');
const soundCount = element('loader-sound-count');
const texturePieces = loader.querySelectorAll('[data-loader-piece="textures"]');
const soundPieces = loader.querySelectorAll('[data-loader-piece="sounds"]');
const retry = element<HTMLButtonElement>('retry-level');
const controls = ['game-actions', 'decor-control', 'crystal-controls', 'touch-controls'].map(id => element(id));
const app = new Application();
const held = new Set<string>();
let jumpQueued = false;
const flow = new GameFlow(state => {
  const playing = state.phase === 'playing';
  const assetLoading = state.phase === 'loading' && state.scope === 'asset';
  for (const control of controls) control.inert = !playing;
  if (app.renderer) app.canvas.inert = !playing;
  message.hidden = !playing;
  assetStatus.hidden = !assetLoading;
  if (assetLoading) assetStatus.textContent = state.message;
  if (playing) {
    loader.dataset.phase = 'ready';
    loader.inert = true;
    app.start();
    return;
  }
  app.stop?.();
  held.clear();
  jumpQueued = false;
  if (state.phase === 'loading' && state.scope === 'level') {
    if (loading.textContent !== state.message) loading.textContent = state.message;
    activity.hidden = Boolean(state.progress);
    progress.hidden = !state.progress;
    if (state.progress) {
      showProgress(textureProgress, textureCount, texturePieces, state.progress.textures);
      showProgress(soundProgress, soundCount, soundPieces, state.progress.sounds);
    }
  }
  if (state.phase === 'failed') {
    loader.dataset.phase = 'failed';
    loaderTitle.textContent = 'Could not start the game';
    loading.textContent = state.error instanceof Error ? state.error.message : String(state.error);
    activity.hidden = progress.hidden = true;
    retry.hidden = false;
  }
});
retry.onclick = () => location.reload();

function showProgress(bar: HTMLProgressElement, label: HTMLElement, pieces: NodeListOf<Element>, { ready, total }: LoadCount) {
  bar.max = total || 1;
  bar.value = ready;
  bar.hidden = !total;
  label.textContent = `${ready} / ${total}`;
  const assembled = total ? Math.floor(ready * pieces.length / total) : 0;
  pieces.forEach((piece, index) => piece.classList.toggle('is-assembled', index < assembled));
}

const loadWhilePaused: GameFlow['load'] = (label, prepare) => flow.load(label, async () => {
  await prepare();
  app.render();
});

function updateSpriteBudget() {
  manager.setMemoryLimit(Math.max(0, limitBytes - sceneSprites.size * SPRITE_QUAD_BYTES));
  renderBudget();
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element: ${id}`);
  return found as T;
}

function renderBudget(): void {
  const statistics = { ...manager.getMemoryStats(), limitBytes };
  const spriteBytes = sceneSprites.size * SPRITE_QUAD_BYTES;
  const sceneBytes = statistics.usedBytes + spriteBytes;
  const percent = sceneBytes / statistics.limitBytes * 100;
  const exceeded = sceneBytes > statistics.limitBytes;
  element('used').textContent = `${(sceneBytes / KIB).toFixed(2)} KiB`;
  element('used').title = `${sceneBytes} estimated bytes`;
  element('texture-used').textContent = `${(statistics.usedBytes / KIB).toFixed(2)} KiB`;
  element('sprites-used').textContent = `${(spriteBytes / KIB).toFixed(2)} KiB`;
  element('limit').textContent = `${(statistics.limitBytes / KIB).toFixed(0)} KiB`;
  element('limit').title = `${statistics.limitBytes} bytes`;
  element('source-count').textContent = String(statistics.sourceCount);
  element('catalog-size').textContent = String(textureIds.length);
  element('object-count').textContent = String(sceneSprites.size);
  element('percent').textContent = `${percent.toFixed(1)}%`;
  const status = element('budget-status');
  status.textContent = exceeded ? 'Over limit' : 'Within limit';
  status.classList.toggle('exceeded', exceeded);
  chart.record(statistics, sceneSprites.size, sceneBytes);
}

interface Platform { x: number; y: number; width: number; sprites: Sprite[] }
interface Coin { sprite: Sprite; taken: boolean }

let crystal: typeof import('./crystal') | undefined;

void flow.start(async report => {
  const { audio, missingOptionalTextures } = await loadLevelAssets(manager, {
    loadCatalogs: () => loadGroups(manager),
    getSoundCount: () => sounds.size,
    preloadSounds,
    async initRenderer() {
      if (!forceCanvas) {
        crystal = await import('./crystal').catch(error => {
          console.warn('3D unavailable', error);
          return undefined;
        });
      }
      await app.init({
        autoStart: false, skipExtensionImports: true,
        preference: forceCanvas ? ['canvas'] : undefined,
        resizeTo: window, background: '#9bd5ed', antialias: false,
        resolution: Math.min(devicePixelRatio || 1, 2), autoDensity: true,
      });
      app.canvas.inert = true;
    },
  }, report);
  mountLevel(audio, missingOptionalTextures);
  document.body.appendChild(app.canvas);
  app.render();
}).then(() => {
  if (flow.isPlaying) void preloadBackgroundAssets(manager);
});

function mountLevel(audio: Awaited<ReturnType<typeof loadLevelAssets>>['audio'], missingOptionalTextures: boolean): void {
  const world = new Container();
  app.stage.addChild(world);
  // The sky already uses the renderer's background color.
  const grass = world.addChild(new Sprite(Texture.WHITE));
  grass.tint = 0x72b98d;
  grass.position.set(0, 555);
  grass.setSize(WORLD_WIDTH, WORLD_HEIGHT - 555);
  renderBudget();

  const background = world.addChild(new Container());
  const platforms: Platform[] = [];

  function sprite(key: string, x: number, y: number, parent = world): Sprite {
    const result = new Sprite(manager.getResource<Texture>(key)!);
    result.position.set(x, y);
    parent.addChild(result);
    sceneSprites.add(result);
    result.once('destroyed', () => {
      sceneSprites.delete(result);
      updateSpriteBudget();
    });
    updateSpriteBudget();
    return result;
  }

  function addPlatform(key: string, x: number, y: number, blocks: number): Platform {
    const sprites: Sprite[] = [];
    for (let i = 0; i < blocks; i++) sprites.push(sprite(key, x + i * 128, y));
    const platform = { x, y: y + 5, width: blocks * 128, sprites };
    platforms.push(platform);
    return platform;
  }

  addPlatform(initial.brick, 0, 548, 8);
  addPlatform(initial.brick, 135, 418, 2);
  addPlatform(initial.brick, 460, 335, 2);
  addPlatform(initial.brick, 815, 420, 1);
  const hero = sprite(initial.hero, 80, 548);
  hero.anchor.set(.5, 1);
  hero.eventMode = 'static';
  hero.cursor = 'pointer';
  const playSound = setupSounds(element('game-actions'), message, audio);
  if (crystal && app.renderer.type === RendererType.WEBGL) {
    crystal.setupCrystals(manager, background, app.ticker, message, loadWhilePaused, hero, () => playSound('sounds/coin'));
  }
  const coins: Coin[] = [];
  let score = 0;
  function collect(coin: Coin): void {
    if (coin.taken) return;
    coin.taken = true;
    coin.sprite.visible = false;
    score++;
    playSound(score === coins.length ? 'sounds/win' : 'sounds/coin');
    element('score').textContent = `${score} / ${coins.length}`;
    if (score === coins.length) {
      message.textContent = 'Level complete! You collected all the coin boxes.';
      for (const collected of coins) collected.sprite.destroy();
      manager.release(initial.coin);
      void manager.unload(initial.coin).then(renderBudget).catch((error) => {
        element('game-message').textContent = `Could not unload the coin texture: ${String(error)}`;
      });
    } else {
      element('game-message').textContent = 'Coin collected. The remaining boxes still use this texture.';
    }
  }
  for (const [x, y] of [[255, 328], [580, 244], [883, 330]]) {
    const box = sprite(initial.coin, x, y);
    box.anchor.set(.5);
    box.eventMode = 'static';
    box.cursor = 'pointer';
    const coin: Coin = { sprite: box, taken: false };
    box.on('pointertap', () => collect(coin));
    coins.push(coin);
  }

  const tip = element('level-tip');
  const addressables = element('addressables');

  function positionWorld(): void {
    const hudHeight = Math.max(194 + addressables.offsetHeight,
      window.innerWidth < 1100 ? document.querySelector('.hud')!.getBoundingClientRect().bottom - 40 : 0);
    const availableHeight = Math.max(230, window.innerHeight - hudHeight);
    const scale = Math.min(window.innerWidth / WORLD_WIDTH, availableHeight / WORLD_HEIGHT, 1.3);
    world.scale.set(scale);
    world.position.set((window.innerWidth - WORLD_WIDTH * scale) / 2, hudHeight + (availableHeight - WORLD_HEIGHT * scale) / 2);
    tip.style.transform = `translate(${world.x + 24 * scale}px, ${world.y + 270 * scale}px) scale(${scale})`;
  }
  window.addEventListener('resize', positionWorld);
  new ResizeObserver(positionWorld).observe(document.querySelector('.hud')!);
  positionWorld();

  let verticalSpeed = 0;
  let grounded = true;
  window.addEventListener('keydown', (event) => {
    if (!flow.isPlaying) return;
    if (event.target instanceof Element && event.target.closest('#addressables')) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement
      || (event.target instanceof HTMLButtonElement && event.key === ' ')) return;
    const key = event.key.toLowerCase();
    if (['arrowleft', 'arrowright', 'arrowup', ' ', 'a', 'd', 'w'].includes(key)) event.preventDefault();
    held.add(key);
    if (key === ' ' || key === 'arrowup' || key === 'w') jumpQueued = true;
  });
  window.addEventListener('keyup', (event) => held.delete(event.key.toLowerCase()));
  window.addEventListener('blur', () => held.clear());
  hero.on('pointertap', () => { jumpQueued = true; });

  for (const [id, key] of [['move-left', 'arrowleft'], ['move-right', 'arrowright']] as const) {
    const button = element<HTMLButtonElement>(id);
    button.addEventListener('pointerdown', (event) => { event.preventDefault(); held.add(key); button.setPointerCapture(event.pointerId); });
    button.addEventListener('pointerup', () => held.delete(key));
    button.addEventListener('pointercancel', () => held.delete(key));
  }
  element('jump').addEventListener('pointerdown', (event) => { event.preventDefault(); jumpQueued = true; });

  let budgetRefreshMs = 0;
  app.ticker.add(({ deltaMS }) => {
    budgetRefreshMs += deltaMS;
    if (budgetRefreshMs >= 100) {
      budgetRefreshMs = 0;
      renderBudget();
    }
    const seconds = Math.min(deltaMS / 1000, .033);
    const direction = Number(held.has('arrowright') || held.has('d')) - Number(held.has('arrowleft') || held.has('a'));
    hero.x = Math.max(32, Math.min(WORLD_WIDTH - 32, hero.x + direction * 270 * seconds));
    if (direction) hero.scale.x = direction;
    if (jumpQueued && grounded) {
      verticalSpeed = -610;
      grounded = false;
      playSound('sounds/jump');
    }
    jumpQueued = false;
    const previousFeet = hero.y;
    verticalSpeed += 1350 * seconds;
    hero.y += verticalSpeed * seconds;
    grounded = false;
    if (verticalSpeed >= 0) {
      for (const platform of platforms) {
        if (previousFeet <= platform.y + 7 && hero.y >= platform.y && hero.x + 24 > platform.x && hero.x - 24 < platform.x + platform.width) {
          hero.y = platform.y;
          verticalSpeed = 0;
          grounded = true;
          break;
        }
      }
    }
    if (hero.y > WORLD_HEIGHT + 60) { hero.position.set(80, 548); verticalSpeed = 0; grounded = true; }
    for (const coin of coins) {
      if (!coin.taken && Math.abs(hero.x - coin.sprite.x) < 48 && Math.abs(hero.y - 32 - coin.sprite.y) < 52) collect(coin);
    }
  });

  element<HTMLButtonElement>('add-brick').disabled = false;
  let placedBricks = 0;
  element<HTMLButtonElement>('add-brick').addEventListener('click', () => {
    if (placedBricks >= 8) return;
    const x = 80 + (placedBricks % 4) * 132;
    const y = 480 - Math.floor(placedBricks / 4) * 42;
    addPlatform(initial.brick, x, y, 1);
    placedBricks++;
    element('game-message').textContent = `Brick added with ${SPRITE_QUAD_BYTES} extra bytes of sprite data. It shares an existing texture.`;
    if (placedBricks === 8) element<HTMLButtonElement>('add-brick').disabled = true;
    renderBudget();
  });

  const colorLayers: Array<{ key: string; platform: Platform }> = [];
  const availableColors = colors.filter(key => manager.registry.has(key));
  const addColorButton = element<HTMLButtonElement>('add-color');
  const removeColorButton = element<HTMLButtonElement>('remove-color');
  let colorBusy = false;
  function updateColorButtons(): void {
    addColorButton.disabled = colorBusy || colorLayers.length >= availableColors.length;
    removeColorButton.disabled = colorBusy || colorLayers.length === 0;
  }
  updateColorButtons();
  addColorButton.addEventListener('click', async () => {
    if (colorBusy || colorLayers.length >= availableColors.length) return;
    colorBusy = true;
    updateColorButtons();
    try {
      const key = availableColors[colorLayers.length];
      const index = colors.indexOf(key);
      const cached = !!manager.getResource(key);
      await loadWhilePaused('Loading brick color…', async () => {
        await manager.acquire(key);
        const platform = addPlatform(key, [95, 385, 725][index], [360, 255, 355][index], 1);
        colorLayers.push({ key, platform });
      });
      message.textContent = cached ? 'Brick added using a cached texture.' : 'New brick color loaded.';
    } catch (error) {
      element('game-message').textContent = `Could not load the texture: ${String(error)}`;
    } finally {
      colorBusy = false;
      updateColorButtons();
    }
  });
  removeColorButton.addEventListener('click', async () => {
    if (colorBusy || colorLayers.length === 0) return;
    colorBusy = true;
    updateColorButtons();
    const layer = colorLayers.pop()!;
    for (const tile of layer.platform.sprites) tile.destroy();
    platforms.splice(platforms.indexOf(layer.platform), 1);
    try {
      manager.release(layer.key);
      const removed = await manager.unload(layer.key);
      renderBudget();
      message.textContent = removed ? 'Brick color unloaded.' : 'Brick removed. Other bricks still use this texture.';
    } catch (error) {
      element('game-message').textContent = `Could not unload the brick color: ${String(error)}`;
    } finally {
      colorBusy = false;
      updateColorButtons();
    }
  });

  const budgetInput = element<HTMLInputElement>('budget-limit');
  const budgetError = element('budget-limit-error');
  function applyBudgetLimit() {
    const value = budgetInput.value.trim();
    const bytes = Number(value) * KIB;
    if (!/^[0-9]+$/.test(value) || bytes <= 0 || !Number.isSafeInteger(bytes)) {
      budgetInput.setAttribute('aria-invalid', 'true');
      budgetError.textContent = 'Enter a valid positive whole number.';
      return;
    }

    budgetInput.removeAttribute('aria-invalid');
    budgetError.textContent = '';
    budgetInput.value = String(bytes / KIB);
    if (bytes === limitBytes) return;
    limitBytes = bytes;
    updateSpriteBudget();
  }
  budgetInput.addEventListener('change', applyBudgetLimit);
  element<HTMLFormElement>('budget-control').addEventListener('submit', (event) => {
    event.preventDefault();
    applyBudgetLimit();
  });
  renderBudget();

  const createProp = (id: string) => {
    const prop = sprite(id, 756, 548, background);
    prop.anchor.set(.5, 1);
    return prop;
  };
  if (manager.getResource(decor.dirt)) {
    for (const x of [60, 450, 850]) sprite(decor.dirt, x, 574, background);
  }
  if (manager.getResource(decor.stone)) sprite(decor.stone, 380, 484, background);
  const prop = manager.getResource(decor.crate) ? createProp(decor.crate) : undefined;
  setupDecor(manager, prop, createProp, message, loadWhilePaused);
  message.textContent = missingOptionalTextures
    ? 'Some decorations are unavailable. You can keep playing.'
    : 'Choose a decoration to replace the crate on the right.';
}
