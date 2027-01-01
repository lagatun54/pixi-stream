import { BufferImageSource, CompressedSource } from 'pixi.js';
import type { Decoded } from './uastc';

export function ktx2Source({ width, height, format, pixels }: Decoded, resolution = 1) {
  const options = { width, height, format, alphaMode: 'no-premultiply-alpha' } as const;
  // Canvas 2D reads flat RGBA bytes. Only GPU block formats use a mip-level array.
  const source = format === 'rgba8unorm'
    ? new BufferImageSource({ ...options, resource: pixels })
    : new CompressedSource({ ...options, resource: [pixels] });
  // Set density after construction so Pixi keeps the encoded pixel dimensions.
  source.resolution = resolution;
  return source;
}
