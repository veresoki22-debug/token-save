// Кэш переводов: одинаковые тексты не расходуют лимит провайдеров.
// In-memory LRU на 1000 записей — живёт в течение сессии приложения.
import type { TranslateOptions, TranslateResult, TranslationProvider } from './provider';

const MAX_ENTRIES = 1000;

export class CachedTranslationProvider implements TranslationProvider {
  readonly id: string;
  readonly name: string;
  private readonly cache = new Map<string, TranslateResult>();

  constructor(private readonly inner: TranslationProvider) {
    this.id = inner.id;
    this.name = inner.name;
  }

  async translate(text: string, options: TranslateOptions): Promise<TranslateResult> {
    const key = `${options.from}|${options.to}|${text}`;
    const hit = this.cache.get(key);
    if (hit) {
      // LRU: поднимаем запись в конец
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }
    const result = await this.inner.translate(text, options);
    this.cache.set(key, result);
    if (this.cache.size > MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return result;
  }
}
