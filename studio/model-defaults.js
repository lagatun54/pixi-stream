export const modelDefaults = { level: 0 };

// The level controls encoder settings, not the percentage of bytes saved.
export function modelPreset(level) {
  const simplification = Math.max(0, level - 50);
  return {
    compression: level === 0 ? 'none' : level <= 25 ? 'meshopt' : 'high',
    quality: Math.round(96 - 0.56 * level),
    precision: Math.round(16 - 6 * level / 100),
    triangles: 100 - Math.round(simplification * 1.8),
    error: (1 + simplification * 0.02) / 100,
  };
}
