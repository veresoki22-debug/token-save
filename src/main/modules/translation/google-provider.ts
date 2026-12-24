// Google Translate без API-ключа (@vitalets/google-translate-api), выбор подтверждён spike ST-006.
import { translate } from '@vitalets/google-translate-api';
import {
  TranslationError,
  type TranslateOptions,
  type TranslateResult,
  type TranslationProvider
} from './provider';

const REQUEST_TIMEOUT_MS = 20_000;

export class GoogleTranslateProvider implements TranslationProvider {
  readonly id = 'google';
  readonly name = 'Google Translate';

  async translate(text: string, options: TranslateOptions): Promise<TranslateResult> {
    try {
      const result = await withTimeout(
        translate(text, { from: options.from, to: options.to }),
        REQUEST_TIMEOUT_MS
      );
      return { text: result.text, detectedLanguage: extractDetectedLanguage(result.raw) };
    } catch (e) {
      throw normalizeError(e);
    }
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))
  ]);
}

function extractDetectedLanguage(raw: unknown): string | null {
  // формат ответа зависит от провайдера; известные варианты: { src } либо массив с кодом на [2]
  if (raw && typeof raw === 'object') {
    const src = (raw as { src?: unknown }).src;
    if (typeof src === 'string' && src) return src;
    if (Array.isArray(raw) && typeof raw[2] === 'string') return raw[2];
  }
  return null;
}

function normalizeError(e: unknown): TranslationError {
  const message = (e as Error)?.message ?? String(e);
  const lower = message.toLowerCase();
  if (lower === 'timeout') {
    return new TranslationError('timeout', 'Сервис перевода не ответил вовремя', true);
  }
  if (/429|too many requests|rate/.test(lower)) {
    return new TranslationError(
      'provider_limit',
      'Сервис перевода временно ограничил запросы',
      true
    );
  }
  if (/econn|enotfound|etimedout|network|fetch failed|socket/.test(lower)) {
    return new TranslationError('network', 'Нет соединения с сервисом перевода', true);
  }
  return new TranslationError('provider_error', 'Сервис перевода вернул ошибку', false);
}
