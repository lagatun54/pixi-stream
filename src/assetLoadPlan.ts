import { colors, decor, initial } from './textureGroups.ts';

type StartupStage =
  | { kind: 'textures'; message: string; assets: readonly string[]; required: boolean }
  | { kind: 'sounds'; message: string };

export const assetLoadPlan: { startup: readonly StartupStage[]; background: readonly string[] } = {
  startup: [
    { kind: 'textures', message: 'Building the first platforms…', assets: Object.values(initial), required: true },
    { kind: 'sounds', message: 'Preparing sound effects…' },
    { kind: 'textures', message: 'Adding scenery…', assets: Object.values(decor), required: false },
  ],
  background: colors,
};

export function requiredStartupAssets(soundIds: readonly string[]): readonly string[] {
  return assetLoadPlan.startup.flatMap(stage => {
    if (stage.kind === 'sounds') return soundIds;
    return stage.required ? stage.assets : [];
  });
}
