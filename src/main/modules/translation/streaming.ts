// Потоковый перевод ответа (T108-04/T108-05): переводим завершённые
// смысловые фрагменты (абзацы) по мере стрима, не разрывая блоки кода.
// Финальная сверка — finish() дожидается хвоста и возвращает цельный текст.
import type { TranslationService } from './service';

export interface StreamingTranslatorOptions {
  targetLanguage: string;
  translateCodeComments: boolean;
  /** Вызывается с накопленным переведённым текстом после каждого фрагмента. */
  onPartial: (text: string) => void;
  /** Вызывается один раз при сбое (дальше перевод не продолжается). */
  onFailed: (reason: string) => void;
}

// Минимальный размер фрагмента — не дёргаем провайдера на каждую строку
const MIN_CHUNK_CHARS = 150;

export class StreamingResponseTranslator {
  private buffer = '';
  private translated = '';
  private queue: Promise<void> = Promise.resolve();
  private failed = false;

  constructor(
    private readonly service: TranslationService,
    private readonly options: StreamingTranslatorOptions
  ) {}

  push(delta: string): void {
    if (this.failed) return;
    this.buffer += delta;
    this.flushCompleted(false);
  }

  /** Молча прекратить перевод (ответ уже на целевом языке) — без onFailed. */
  skip(): void {
    this.failed = true;
  }

  /** Довести перевод до конца и вернуть финальный текст (null при сбое). */
  async finish(): Promise<string | null> {
    if (!this.failed) {
      this.flushCompleted(true);
    }
    await this.queue;
    return this.failed ? null : this.translated;
  }

  /** Отрезать и поставить в очередь завершённую часть буфера. */
  private flushCompleted(final: boolean): void {
    const cut = final ? this.buffer.length : findSafeCut(this.buffer);
    if (cut < (final ? 1 : MIN_CHUNK_CHARS)) return;
    const chunk = this.buffer.slice(0, cut);
    this.buffer = this.buffer.slice(cut);

    this.queue = this.queue.then(async () => {
      if (this.failed) return;
      try {
        const result = await this.service.translateResponse(
          chunk,
          this.options.targetLanguage,
          this.options.translateCodeComments
        );
        this.translated += result.text;
        this.options.onPartial(this.translated);
      } catch (e) {
        this.failed = true;
        this.options.onFailed((e as Error).message);
      }
    });
  }
}

/**
 * Безопасная точка отреза: конец абзаца (\n\n) вне блока кода.
 * Возвращает индекс конца фрагмента или 0, если резать негде.
 */
export function findSafeCut(text: string): number {
  let idx = -1;
  let pos = 0;
  while ((pos = text.indexOf('\n\n', pos + 1)) !== -1) {
    idx = pos;
  }
  if (idx === -1) return 0;
  const prefix = text.slice(0, idx + 2);
  // нечётное число ограждений ``` — мы внутри блока кода, резать нельзя
  const fences = (prefix.match(/```/g) ?? []).length;
  if (fences % 2 !== 0) return 0;
  return idx + 2;
}
