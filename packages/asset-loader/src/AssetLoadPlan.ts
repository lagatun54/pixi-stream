import type { PixiStream } from './PixiStream.js';

export type StartupStage =
  | { assets: readonly string[]; required?: boolean; message?: string }
  | { prepare: () => Promise<void>; message?: string };

export interface AssetLoadPlan {
  startup: readonly StartupStage[];
  background: readonly string[];
}

export interface StartupProgress {
  message: string;
  ready: number;
  total: number;
}

/** Acquire each ID once per run. A failed required stage rolls back this run's references. */
export async function loadStartupAssets(
  manager: Pick<PixiStream, 'acquire' | 'release'>,
  stages: readonly StartupStage[],
  onProgress?: (progress: StartupProgress) => void,
) {
  const total = new Set(stages.flatMap(stage => 'assets' in stage ? stage.assets : [])).size;
  const acquired = new Set<string>();
  const failures = new Map<string, unknown>();

  try {
    for (const stage of stages) {
      const report = () => onProgress?.({ message: stage.message ?? '', ready: acquired.size, total });
      report();
      if ('prepare' in stage) {
        await stage.prepare();
        continue;
      }

      const ids = [...new Set(stage.assets)].filter(id => !acquired.has(id));
      // Wait for every sibling before rolling back, including late successes.
      const results = await Promise.allSettled(ids.map(async id => {
        try {
          await manager.acquire(id);
        } catch (error) {
          if (stage.required !== false) throw error;
          failures.set(id, error);
          return;
        }
        acquired.add(id);
        failures.delete(id);
        report();
      }));
      const failure = results.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
  } catch (error) {
    for (const id of acquired) manager.release(id);
    throw error;
  }
  return { acquired, failures };
}

/** Warm the cache one ID at a time without retaining references. */
export async function preloadBackgroundAssets(manager: Pick<PixiStream, 'load'>, ids: readonly string[]) {
  const failures = new Map<string, unknown>();
  for (const id of new Set(ids)) {
    try {
      await manager.load(id);
    } catch (error) {
      failures.set(id, error);
    }
  }
  return failures;
}
