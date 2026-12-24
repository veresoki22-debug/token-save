// Общий интерфейс провайдера перевода (T106-01).
// UI и RequestManager зависят только от него — смена провайдера не трогает остальной код.

export interface TranslateOptions {
  /** ISO-код исходного языка ('ru', 'de', …) или 'auto' для автоопределения провайдером. */
  from: string;
  /** Целевой язык. */
  to: string;
}

export interface TranslateResult {
  text: string;
  /** Определённый провайдером исходный язык, если он его сообщает. */
  detectedLanguage: string | null;
}

export interface TranslationProvider {
  readonly id: string;
  readonly name: string;
  translate(text: string, options: TranslateOptions): Promise<TranslateResult>;
}

/** Нормализованная ошибка перевода: код + понятное сообщение без деталей провайдера. */
export type TranslationErrorCode = 'network' | 'provider_limit' | 'provider_error' | 'timeout';

export class TranslationError extends Error {
  constructor(
    readonly code: TranslationErrorCode,
    message: string,
    readonly retryable: boolean
  ) {
    super(message);
    this.name = 'TranslationError';
  }
}
