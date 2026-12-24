// Резервные провайдеры перевода: лимит одного сервиса не должен ронять перевод.
// Цепочка: Google → MyMemory → Lingva (все без API-ключа).
import {
  TranslationError,
  type TranslateOptions,
  type TranslateResult,
  type TranslationProvider
} from './provider';
import { detectSourceLanguage } from './service';

const REQUEST_TIMEOUT_MS = 20_000;

/** MyMemory (https://mymemory.translated.net): бесплатно, без ключа. */
export class MyMemoryProvider implements TranslationProvider {
  readonly id = 'mymemory';
  readonly name = 'MyMemory';

  async translate(text: string, options: TranslateOptions): Promise<TranslateResult> {
    const from = options.from === 'auto' ? detectSourceLanguage(text) : options.from;
    if (from === 'auto') {
      throw new TranslationError('provider_error', 'MyMemory не определил язык', true);
    }
    const url =
      'https://api.mymemory.translated.net/get?q=' +
      encodeURIComponent(text) +
      `&langpair=${encodeURIComponent(from)}|${encodeURIComponent(options.to)}`;
    try {
      const res = await fetchWithTimeout(url);
      if (!res.ok) throw new Error(`http ${res.status}`);
      const data = (await res.json()) as {
        responseStatus?: number | string;
        responseData?: { translatedText?: string };
      };
      const translated = data.responseData?.translatedText;
      const statusOk = data.responseStatus === 200 || data.responseStatus === '200';
      if (!statusOk || !translated) {
        throw new Error(`bad response: ${String(data.responseStatus)}`);
      }
      return { text: translated, detectedLanguage: from };
    } catch (e) {
      throw normalizeHttpError(e);
    }
  }
}

/** Lingva Translate — открытые инстансы, поддерживают from=auto. */
export class LingvaProvider implements TranslationProvider {
  readonly id = 'lingva';
  readonly name = 'Lingva Translate';

  private static readonly INSTANCES = [
    'https://lingva.ml',
    'https://translate.plausibility.cloud',
    'https://lingva.lunar.icu'
  ];

  async translate(text: string, options: TranslateOptions): Promise<TranslateResult> {
    let lastError: TranslationError | null = null;
    for (const base of LingvaProvider.INSTANCES) {
      try {
        const url = `${base}/api/v1/${options.from}/${options.to}/${encodeURIComponent(text)}`;
        const res = await fetchWithTimeout(url);
        if (!res.ok) throw new Error(`http ${res.status}`);
        const data = (await res.json()) as { translation?: string };
        if (!data.translation) throw new Error('empty translation');
        return { text: data.translation, detectedLanguage: null };
      } catch (e) {
        lastError = normalizeHttpError(e);
      }
    }
    throw lastError ?? new TranslationError('provider_error', 'Lingva недоступен', true);
  }
}

/**
 * Цепочка провайдеров: при сбое одного (лимит, сеть, таймаут) уходит к следующему.
 * Наружу выглядит как один провайдер.
 */
export class FallbackTranslationProvider implements TranslationProvider {
  readonly id = 'fallback';
  readonly name = 'Google Translate + резерв';

  constructor(private readonly chain: TranslationProvider[]) {}

  async translate(text: string, options: TranslateOptions): Promise<TranslateResult> {
    let lastError: unknown = null;
    for (const provider of this.chain) {
      try {
        return await provider.translate(text, options);
      } catch (e) {
        lastError = e;
        console.warn(`[translation] провайдер ${provider.id} не сработал:`, (e as Error).message);
      }
    }
    if (lastError instanceof TranslationError) throw lastError;
    throw new TranslationError('provider_error', 'Все сервисы перевода недоступны', true);
  }
}

async function fetchWithTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normalizeHttpError(e: unknown): TranslationError {
  const message = (e as Error)?.message ?? String(e);
  const lower = message.toLowerCase();
  if (/abort|timeout/.test(lower)) {
    return new TranslationError('timeout', 'Сервис перевода не ответил вовремя', true);
  }
  if (/429|too many|quota|limit/.test(lower)) {
    return new TranslationError(
      'provider_limit',
      'Сервис перевода временно ограничил запросы',
      true
    );
  }
  if (/econn|enotfound|fetch failed|socket|network|http 5/.test(lower)) {
    return new TranslationError('network', 'Нет соединения с сервисом перевода', true);
  }
  return new TranslationError('provider_error', 'Сервис перевода вернул ошибку', true);
}
