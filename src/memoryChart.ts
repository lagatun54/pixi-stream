import type { MemoryStatistics } from '@pixi-stream/gpu-texture-budget';

interface MemorySample {
  time: number;
  usedBytes: number;
  sceneBytes: number;
  limitBytes: number;
  objectCount: number;
}

const WINDOW_MS = 30_000;

/** A real timeline of budget readings. It never invents intermediate memory values. */
export class MemoryChart {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly startedAt = performance.now();
  private samples: MemorySample[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas 2D is unavailable');
    this.canvas = canvas;
    this.context = context;
  }

  record(statistics: MemoryStatistics, objectCount: number, sceneBytes: number): void {
    const now = performance.now();
    this.samples.push({ time: now, usedBytes: statistics.usedBytes, sceneBytes, limitBytes: statistics.limitBytes, objectCount });
    const cutoff = now - WINDOW_MS;
    // Keep one older point so the line enters the visible window at its last known value.
    while (this.samples.length > 2 && this.samples[1].time < cutoff) this.samples.shift();
    this.draw(now);
  }

  private draw(now: number): void {
    const ratio = window.devicePixelRatio || 1;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (!width || !height) return;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
    const ctx = this.context;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const left = 29;
    const right = width - 29;
    const top = 8;
    const bottom = height - 20;
    const plotWidth = right - left;
    const plotHeight = bottom - top;
    const windowStart = Math.max(this.startedAt, now - WINDOW_MS);
    const visible = this.samples.filter((sample, index) => sample.time >= windowStart || index === this.samples.length - 1 || this.samples[index + 1]?.time >= windowStart);
    const maxBytes = Math.max(1, ...visible.flatMap((sample) => [sample.sceneBytes, sample.limitBytes]));
    const ceiling = Math.ceil(maxBytes / (32 * 1024)) * 32 * 1024;
    const maxObjects = Math.max(5, ...visible.map((sample) => sample.objectCount));
    const objectCeiling = Math.ceil(maxObjects / 5) * 5;
    const x = (time: number) => left + Math.max(0, Math.min(1, (time - windowStart) / WINDOW_MS)) * plotWidth;
    const y = (field: 'sceneBytes' | 'limitBytes' | 'objectCount', value: number) =>
      bottom - value / (field === 'objectCount' ? objectCeiling : ceiling) * plotHeight;

    ctx.font = '9px Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7490a3';
    ctx.strokeStyle = '#e1eaf0';
    ctx.lineWidth = 1;
    for (const fraction of [0, .5, 1]) {
      const lineY = bottom - fraction * plotHeight;
      ctx.beginPath();
      ctx.moveTo(left, lineY + .5);
      ctx.lineTo(right, lineY + .5);
      ctx.stroke();
      ctx.fillText(`${Math.round(ceiling * fraction / 1024)}`, left - 4, lineY + 3);
      ctx.textAlign = 'left';
      ctx.fillText(`${Math.round(objectCeiling * fraction)}`, right + 4, lineY + 3);
      ctx.textAlign = 'right';
    }

    ctx.textAlign = 'left';
    ctx.fillText('KiB', 0, 8);
    ctx.textAlign = 'right';
    ctx.fillText('Count', width, 8);
    ctx.textAlign = 'left';
    ctx.fillText(now - this.startedAt < WINDOW_MS ? '0 s' : '−30 s', left, height - 4);
    ctx.textAlign = 'center';
    ctx.fillText(now - this.startedAt < WINDOW_MS ? '15 s' : '−15 s', left + plotWidth / 2, height - 4);
    ctx.textAlign = 'right';
    ctx.fillText(now - this.startedAt < WINDOW_MS ? '30 s' : 'Now', right, height - 4);

    const drawSeries = (field: 'sceneBytes' | 'limitBytes' | 'objectCount', color: string, dashed: boolean): void => {
      if (!visible.length) return;
      ctx.beginPath();
      ctx.moveTo(x(visible[0].time), y(field, visible[0][field]));
      for (let i = 1; i < visible.length; i++) {
        const sample = visible[i];
        ctx.lineTo(x(sample.time), y(field, visible[i - 1][field]));
        ctx.lineTo(x(sample.time), y(field, sample[field]));
      }
      const latest = visible[visible.length - 1];
      ctx.lineTo(x(now), y(field, latest[field]));
      ctx.strokeStyle = color;
      ctx.lineWidth = dashed ? 1.5 : 2.5;
      ctx.setLineDash(dashed ? [4, 3] : []);
      ctx.stroke();
      ctx.setLineDash([]);
      if (!dashed) {
        ctx.fillStyle = color;
        ctx.fillRect(x(now) - 3, y(field, latest[field]) - 3, 6, 6);
      }
    };

    drawSeries('limitBytes', '#dc865b', true);
    drawSeries('sceneBytes', '#277fae', false);
    drawSeries('objectCount', '#529e69', false);
  }
}
