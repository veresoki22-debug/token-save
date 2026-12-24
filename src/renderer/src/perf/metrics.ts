// Локальные метрики производительности (T005-07).
// Содержимое сообщений сюда не попадает — только числа.

export interface PerfSnapshot {
  longTasksOver50ms: number;
  worstLongTaskMs: number;
  inputDelaysMs: number[];
  avgFps: number;
  renderCount: number;
  windowOpenMs: number | null;
}

class PerfMetrics {
  private longTasks: number[] = [];
  private inputDelays: number[] = [];
  private frameTimes: number[] = [];
  private renders = 0;
  private readonly startedAt = performance.now();
  private windowOpenMs: number | null = null;
  private fpsLoopRunning = false;

  start(): void {
    if ('PerformanceObserver' in window) {
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry.duration > 50) {
              this.longTasks.push(entry.duration);
            }
          }
        }).observe({ entryTypes: ['longtask'] });
      } catch {
        // longtask может не поддерживаться — метрика просто не собирается
      }
    }

    window.addEventListener(
      'keydown',
      (event) => {
        const start = performance.now();
        requestAnimationFrame(() => {
          this.inputDelays.push(performance.now() - start);
        });
        void event;
      },
      { passive: true }
    );

    this.windowOpenMs = this.startedAt;
    this.startFpsLoop();
  }

  private startFpsLoop(): void {
    if (this.fpsLoopRunning) return;
    this.fpsLoopRunning = true;
    let last = performance.now();
    const tick = (now: number) => {
      this.frameTimes.push(now - last);
      last = now;
      if (this.frameTimes.length > 600) {
        this.frameTimes.splice(0, this.frameTimes.length - 600);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Вызывается из корневого компонента в эффекте после render. */
  countRender(): void {
    this.renders += 1;
  }

  snapshot(): PerfSnapshot {
    const avgFrame =
      this.frameTimes.length > 0
        ? this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length
        : 16.7;
    return {
      longTasksOver50ms: this.longTasks.length,
      worstLongTaskMs: this.longTasks.length ? Math.max(...this.longTasks) : 0,
      inputDelaysMs: [...this.inputDelays],
      avgFps: Math.round(1000 / avgFrame),
      renderCount: this.renders,
      windowOpenMs: this.windowOpenMs === null ? null : Math.round(this.windowOpenMs)
    };
  }

  reset(): void {
    this.longTasks = [];
    this.inputDelays = [];
    this.renders = 0;
  }
}

export const perfMetrics = new PerfMetrics();
