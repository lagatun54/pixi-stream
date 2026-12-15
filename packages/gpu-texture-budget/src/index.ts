/** Supported ordinary, uncompressed, single-level 2D texture formats. */
export type TextureFormat = 'rgba8' | 'rgba8unorm' | 'rgba8unorm-srgb' | 'bgra8unorm' | 'bgra8unorm-srgb';

export interface TextureDescription {
  /** Physical texel dimensions, not dimensions divided by PixiJS resolution. */
  width: number;
  height: number;
  format: TextureFormat;
  mipLevelCount?: number;
  autoGenerateMipmaps?: boolean;
  sampleCount?: number;
  depth?: number;
  arrayLayerCount?: number;
  viewDimension?: string;
}

/** The subset of a PixiJS TextureSource used by this package. */
export interface TextureSourceLike extends Omit<TextureDescription, 'width' | 'height' | 'format'> {
  pixelWidth: number;
  pixelHeight: number;
  format: string;
  /** PixiJS uses "unknown" for sources without an ordinary image upload method. */
  uploadMethodId?: string | null;
  resource?: unknown;
  destroyed?: boolean;
}

export interface TextureLike {
  readonly source: TextureSourceLike;
}

export interface MemoryStatistics {
  usedBytes: number;
  limitBytes: number;
  /** 0 when the limit is zero and no memory is used; Infinity when it is exceeded. */
  usagePercent: number;
  exceeded: boolean;
  sourceCount: number;
}

function positiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
}

/** Estimates only one uncompressed RGBA8/BGRA8 2D level; unsupported layouts fail explicitly. */
export function estimateTextureMemory(description: TextureDescription): number {
  const { width, height, format } = description;
  positiveInteger(width, 'width');
  positiveInteger(height, 'height');

  if (format !== 'rgba8' && format !== 'rgba8unorm' && format !== 'rgba8unorm-srgb'
    && format !== 'bgra8unorm' && format !== 'bgra8unorm-srgb') {
    throw new RangeError(`Unsupported texture format: ${String(format)}`);
  }
  if (description.autoGenerateMipmaps || (description.mipLevelCount ?? 1) !== 1) {
    throw new RangeError('Mipmaps are not supported');
  }
  if ((description.sampleCount ?? 1) !== 1 || (description.depth ?? 1) !== 1 ||
      (description.arrayLayerCount ?? 1) !== 1 ||
      (description.viewDimension !== undefined && description.viewDimension !== '2d')) {
    throw new RangeError('Only single-sample 2D textures are supported');
  }

  const bytes = width * height * 4;
  if (!Number.isSafeInteger(bytes)) {
    throw new RangeError('Estimated size exceeds the safe integer range');
  }
  return bytes;
}

// Pixi clears both resource and uploadMethodId before asynchronous unload settles.
const compressedSizes = new WeakMap<TextureSourceLike, number>();

export function estimateSource(source: TextureSourceLike, allowDestroyed = false): number {
  if (source.destroyed && !allowDestroyed) throw new RangeError('Destroyed texture sources cannot be registered');
  if (source.destroyed && compressedSizes.has(source)) return compressedSizes.get(source)!;
  if (source.uploadMethodId === 'compressed') {
    const levels = source.resource;
    if (!Array.isArray(levels) || !levels.length || levels.length !== source.mipLevelCount) {
      throw new RangeError('Missing compressed texture levels');
    }
    let bytes = 0;
    for (const level of levels) {
      if (!ArrayBuffer.isView(level) || !level.byteLength) throw new RangeError('Invalid compressed texture level');
      bytes += level.byteLength;
    }
    compressedSizes.set(source, bytes);
    return bytes;
  }
  // An async adapter may destroy the source before its unload Promise settles.
  // Retain its estimate until the owner confirms unloading and unregisters it.
  if ((source.uploadMethodId === 'unknown' || source.uploadMethodId === null)
    && !(allowDestroyed && source.destroyed)) {
    throw new RangeError('Render textures and sources without an image upload method are not supported');
  }
  return estimateTextureMemory({
    width: source.pixelWidth,
    height: source.pixelHeight,
    format: source.format as TextureFormat,
    mipLevelCount: source.mipLevelCount,
    autoGenerateMipmaps: source.autoGenerateMipmaps,
    sampleCount: source.sampleCount,
    depth: source.depth,
    arrayLayerCount: source.arrayLayerCount,
    viewDimension: source.viewDimension,
  });
}

export class TextureBudget {
  private readonly directSources = new Set<TextureSourceLike>();
  private readonly textures = new Map<TextureLike, TextureSourceLike>();
  private readonly textureCounts = new Map<TextureSourceLike, number>();
  private budgetBytes: number;

  constructor(limitBytes = Number.MAX_SAFE_INTEGER) {
    this.budgetBytes = 0;
    this.setLimit(limitBytes);
  }

  setLimit(limitBytes: number): void {
    if (!Number.isSafeInteger(limitBytes) || limitBytes < 0) {
      throw new RangeError('limitBytes must be a nonnegative safe integer');
    }
    this.budgetBytes = limitBytes;
  }

  /** Returns false if this exact source was already registered directly. */
  registerSource(source: TextureSourceLike): boolean {
    estimateSource(source);
    if (this.directSources.has(source)) return false;
    this.directSources.add(source);
    return true;
  }

  unregisterSource(source: TextureSourceLike): boolean {
    return this.directSources.delete(source);
  }

  /** Tracks a texture by its source. Distinct textures may share one source. */
  registerTexture(texture: TextureLike): boolean {
    if (this.textures.has(texture)) return false;
    const source = texture.source;
    estimateSource(source);
    this.textures.set(texture, source);
    this.textureCounts.set(source, (this.textureCounts.get(source) ?? 0) + 1);
    return true;
  }

  unregisterTexture(texture: TextureLike): boolean {
    const source = this.textures.get(texture);
    if (!source) return false;
    this.textures.delete(texture);
    const count = this.textureCounts.get(source)!;
    if (count === 1) this.textureCounts.delete(source);
    else this.textureCounts.set(source, count - 1);
    return true;
  }

  getStatistics(): MemoryStatistics {
    const sources = new Set([...this.directSources, ...this.textureCounts.keys()]);
    let usedBytes = 0;
    for (const source of sources) {
      usedBytes += estimateSource(source, true);
      if (!Number.isSafeInteger(usedBytes)) {
        throw new RangeError('Total estimated size exceeds the safe integer range');
      }
    }
    return {
      usedBytes,
      limitBytes: this.budgetBytes,
      usagePercent: this.budgetBytes === 0 ? (usedBytes === 0 ? 0 : Infinity) :
        usedBytes / this.budgetBytes * 100,
      exceeded: usedBytes > this.budgetBytes,
      sourceCount: sources.size,
    };
  }
}
