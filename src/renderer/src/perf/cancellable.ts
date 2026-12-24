// Отменяемые задачи с защитой от устаревших результатов (T005-06).
// Сценарий: пользователь сменил диалог — результаты поиска/перевода/streaming
// старого диалога отменяются или игнорируются.

export class CancellableTask<T> {
  private readonly controller = new AbortController();
  private settled = false;

  constructor(private readonly run: (signal: AbortSignal) => Promise<T>) {}

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  cancel(): void {
    this.controller.abort();
  }

  async execute(): Promise<T | null> {
    if (this.settled) return null;
    try {
      const result = await this.run(this.controller.signal);
      this.settled = true;
      return this.controller.signal.aborted ? null : result;
    } catch (error) {
      this.settled = true;
      if (this.controller.signal.aborted) return null;
      throw error;
    }
  }
}

/**
 * Диспетчер задач по ключу: новая задача с тем же ключом отменяет предыдущую,
 * результат отменённой задачи не применяется.
 */
export class TaskDispatcher {
  private readonly active = new Map<string, CancellableTask<unknown>>();

  dispatch<T>(key: string, run: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
    this.active.get(key)?.cancel();
    const task = new CancellableTask(run);
    this.active.set(key, task as CancellableTask<unknown>);
    return task.execute().finally(() => {
      if (this.active.get(key) === task) {
        this.active.delete(key);
      }
    });
  }

  cancel(key: string): void {
    this.active.get(key)?.cancel();
    this.active.delete(key);
  }

  cancelAll(): void {
    for (const task of this.active.values()) {
      task.cancel();
    }
    this.active.clear();
  }
}
