export interface LoopCallbacks {
  onSimStep(simDt: number, elapsed: number): void;
  onRenderFrame(realDt: number, elapsed: number): void;
}

/**
 * Fixed-timestep simulation loop with hitstop time-scaling and screenshot pause support.
 * Render and camera feedback always receive realDt so trauma shake and flashes stay crisp.
 */
export class GameLoop {
  private rafId: number | null = null;
  private lastTs = 0;
  private accumulator = 0;
  private elapsed = 0;
  private timeScale = 1;
  private hitstopRemaining = 0;
  private simPaused = false;
  private fpsSmooth = 60;

  private readonly fixedDt = 1 / 60;
  private readonly callbacks: LoopCallbacks;

  constructor(callbacks: LoopCallbacks) {
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.rafId !== null) return;
    this.lastTs = performance.now();
    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      const rawDt = Math.min(0.05, Math.max(0.0001, (now - this.lastTs) / 1000));
      this.lastTs = now;

      const instantFps = 1 / rawDt;
      this.fpsSmooth += (instantFps - this.fpsSmooth) * 0.08;

      if (!this.simPaused) {
        if (this.hitstopRemaining > 0) {
          this.hitstopRemaining -= rawDt;
          if (this.hitstopRemaining <= 0) {
            this.hitstopRemaining = 0;
            this.timeScale = 1;
          }
        }
        const scaledDt = rawDt * this.timeScale;
        this.accumulator = Math.min(this.accumulator + scaledDt, this.fixedDt * 4);
        while (this.accumulator >= this.fixedDt) {
          this.elapsed += this.fixedDt;
          this.callbacks.onSimStep(this.fixedDt, this.elapsed);
          this.accumulator -= this.fixedDt;
        }
      }

      this.callbacks.onRenderFrame(rawDt, this.elapsed);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  hitstop(durationMs: number, scale = 0.04): void {
    this.hitstopRemaining = Math.max(this.hitstopRemaining, durationMs / 1000);
    this.timeScale = Math.min(this.timeScale, scale);
  }

  setSlowMo(scale: number): void {
    this.hitstopRemaining = 0;
    this.timeScale = scale;
  }

  setPaused(paused: boolean): void {
    this.simPaused = paused;
  }

  isPaused(): boolean {
    return this.simPaused;
  }

  getFps(): number {
    return Math.round(this.fpsSmooth);
  }

  getElapsed(): number {
    return this.elapsed;
  }
}
