import { loadStartupAssets, preloadBackgroundAssets as preloadQueue, type PixiStream } from '@pixi-stream/asset-loader';
import { assetLoadPlan } from './assetLoadPlan.ts';
import type { ReportLoading } from './gameFlow.ts';
import type { preloadSounds } from './sounds.ts';

interface LevelAssetServices {
  loadCatalogs(): Promise<void>;
  initRenderer(): Promise<void>;
  getSoundCount(): number;
  preloadSounds: typeof preloadSounds;
}

export async function loadLevelAssets(manager: PixiStream, services: LevelAssetServices, report: ReportLoading) {
  report('Loading catalogs and starting the renderer…');
  await Promise.all([services.loadCatalogs(), services.initRenderer()]);

  const soundTotal = services.getSoundCount();
  let textures = { ready: 0, total: 0 };
  let audio: Awaited<ReturnType<typeof preloadSounds>> | undefined;
  let soundsReady = 0;
  const reportProgress = (message: string) => report(message, {
    textures,
    sounds: { ready: soundsReady, total: soundTotal },
  });
  const stages = assetLoadPlan.startup.map(stage => {
    if (stage.kind === 'textures') return stage;
    return {
      message: stage.message,
      async prepare() {
        audio = await services.preloadSounds(count => {
          soundsReady = count;
          reportProgress(stage.message);
        });
      },
    };
  });

  try {
    const { failures } = await loadStartupAssets(manager, stages, ({ message, ready, total }) => {
      textures = { ready, total };
      reportProgress(message);
    });
    return { audio: audio ?? { context: undefined, ready: new Map() }, missingOptionalTextures: failures.size > 0 };
  } catch (error) {
    void audio?.context?.close().catch(console.warn);
    throw error;
  }
}

export async function preloadBackgroundAssets(manager: PixiStream): Promise<void> {
  const ids = assetLoadPlan.background.filter(id => manager.registry.has(id));
  const failures = await preloadQueue(manager, ids);
  for (const [id, error] of failures) console.warn('Could not preload texture:', id, error);
}
