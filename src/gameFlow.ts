export interface LoadCount {
  ready: number;
  total: number;
}

export interface LevelProgress {
  textures: LoadCount;
  sounds: LoadCount;
}

export type ReportLoading = (message: string, progress?: LevelProgress) => void;

export type GameState =
  | { phase: 'idle' }
  | { phase: 'loading'; scope: 'level' | 'asset'; message: string; progress?: LevelProgress }
  | { phase: 'playing' }
  | { phase: 'failed'; error: unknown };

export class GameFlow {
  private state: GameState = { phase: 'idle' };
  private readonly onChange: (state: GameState) => void;

  constructor(onChange: (state: GameState) => void) {
    this.onChange = onChange;
  }

  get isPlaying(): boolean {
    return this.state.phase === 'playing';
  }

  private transition(state: GameState): void {
    this.state = state;
    this.onChange(state);
  }

  async start(prepare: (report: ReportLoading) => Promise<void>): Promise<void> {
    if (this.state.phase !== 'idle') return;
    const report: ReportLoading = (message, progress) => this.transition({ phase: 'loading', scope: 'level', message, progress });
    report('Preparing the game…');
    try {
      await prepare(report);
    } catch (error) {
      this.transition({ phase: 'failed', error });
      return;
    }
    this.transition({ phase: 'playing' });
  }

  async load(message: string, prepare: () => Promise<void>): Promise<void> {
    if (!this.isPlaying) throw new Error('The game is already stopped');
    this.transition({ phase: 'loading', scope: 'asset', message });
    try {
      await prepare();
    } finally {
      this.transition({ phase: 'playing' });
    }
  }
}
