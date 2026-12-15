import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateTextureMemory, TextureBudget } from '@pixi-stream/gpu-texture-budget';
import { RenderTexture, Texture, TextureSource } from 'pixi.js';

const mib = 1024 * 1024;
const source = (width = 1024, height = 1024) => ({
  pixelWidth: width,
  pixelHeight: height,
  format: 'rgba8unorm',
  mipLevelCount: 1,
  autoGenerateMipmaps: false,
  sampleCount: 1,
  depth: 1,
  arrayLayerCount: 1,
  viewDimension: '2d',
});

test('RGBA8 1024×1024 without mipmaps is 4 MiB', () => {
  assert.equal(estimateTextureMemory({ width: 1024, height: 1024, format: 'rgba8' }), 4 * mib);
});

test('repeated source registration does not increase memory', () => {
  const budget = new TextureBudget();
  const shared = source();
  assert.equal(budget.registerSource(shared), true);
  assert.equal(budget.registerSource(shared), false);
  assert.equal(budget.getStatistics().usedBytes, 4 * mib);
  assert.equal(budget.getStatistics().sourceCount, 1);
});

test('unregistering a source decreases memory', () => {
  const budget = new TextureBudget();
  const shared = source();
  budget.registerSource(shared);
  assert.equal(budget.unregisterSource(shared), true);
  assert.equal(budget.unregisterSource(shared), false);
  assert.equal(budget.getStatistics().usedBytes, 0);
});

test('budget is exceeded only above its limit', () => {
  const budget = new TextureBudget(4 * mib);
  budget.registerSource(source());
  assert.equal(budget.getStatistics().exceeded, false);
  budget.setLimit(4 * mib - 1);
  assert.equal(budget.getStatistics().exceeded, true);
});

test('two textures sharing one source are counted once until both are removed', () => {
  const budget = new TextureBudget();
  const shared = source();
  const first = { source: shared };
  const second = { source: shared };
  budget.registerTexture(first);
  budget.registerTexture(second);
  assert.equal(budget.registerTexture(first), false);
  assert.equal(budget.getStatistics().sourceCount, 1);
  assert.equal(budget.getStatistics().usedBytes, 4 * mib);
  budget.unregisterTexture(first);
  assert.equal(budget.getStatistics().usedBytes, 4 * mib);
  budget.unregisterTexture(second);
  assert.equal(budget.getStatistics().usedBytes, 0);
});

test('statistics reflect current source dimensions and budget', () => {
  const budget = new TextureBudget(8 * mib);
  const tracked = source();
  budget.registerSource(tracked);
  assert.deepEqual(budget.getStatistics(), {
    usedBytes: 4 * mib,
    limitBytes: 8 * mib,
    usagePercent: 50,
    exceeded: false,
    sourceCount: 1,
  });
  tracked.pixelWidth = 2048;
  assert.equal(budget.getStatistics().usedBytes, 8 * mib);
});

test('unsupported layouts and invalid inputs fail explicitly', () => {
  assert.throws(() => estimateTextureMemory({ width: 4, height: 4, format: 'bc7' }), /Unsupported/);
  assert.throws(() => estimateTextureMemory({ width: 4, height: 4, format: 'rgba8', mipLevelCount: 2 }), /Mipmaps/);
  assert.throws(() => estimateTextureMemory({ width: 0, height: 4, format: 'rgba8' }), /width/);
  assert.throws(() => estimateTextureMemory({ width: 4, height: 4, format: 'rgba8', sampleCount: 4 }), /2D/);
  assert.throws(() => new TextureBudget(-1), /limitBytes/);
});

test('PixiJS textures use physical source dimensions and shared source identity', () => {
  const pixiSource = new TextureSource({
    width: 1024,
    height: 1024,
    resolution: 2,
    format: 'rgba8unorm',
  });
  // TextureSource without a resource has no upload method until an image is assigned.
  pixiSource.uploadMethodId = 'image';
  const budget = new TextureBudget();
  const first = new Texture({ source: pixiSource });
  const second = new Texture({ source: pixiSource });
  budget.registerTexture(first);
  budget.registerTexture(second);
  assert.equal(pixiSource.width, 1024);
  assert.equal(pixiSource.pixelWidth, 2048);
  assert.equal(budget.getStatistics().usedBytes, 16 * mib);
});

test('render texture sources are rejected', () => {
  const renderTexture = RenderTexture.create({ width: 128, height: 128, format: 'rgba8unorm' });
  assert.throws(() => new TextureBudget().registerTexture(renderTexture), /Render textures/);
});
