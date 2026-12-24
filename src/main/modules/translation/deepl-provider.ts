// DeepL API Free: 500 000 символов/мес, ключ с https://www.deepl.com/pro-api (без карты).
import {
  TranslationError,
  type TranslateOptions,
  type TranslateResult,
  type TranslationProvider
} from './provider';

const REQUEST_TIMEOUT_MS = 20_000;

export class DeepLProvider implements TranslationProvider {
  readonly id = 'deepl';
  readonly name = 'DeepL';

  constructor(private readonly apiKey: string | (() => string | null)) {}

  async translate(text: string, options: TranslateOptions): Promise<TranslateResult> {
    const key = typeof this.apiKey === 'function' ? this.apiKey() : this.apiKey;
    if (!key) {
      throw new TranslationError('provider_error', 'DeepL: API-ключ не задан', true);
    }
    const body = new URLSearchParams({
      text,
      target_lang: toDeepLLang(options.to, true)
    });
    if (options.from !== 'auto') {
      body.set('source_lang', toDeepLLang(options.from, false));
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      const res = await fetch('https://api-free.deepl.com/v2/translate', {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${key}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: body.toString(),
        signal: controller.signal
      }).finally(() => clearTimeout(timer));
      if (!res.ok) throw new Error(`http ${res.status}`);
      const data = (await res.json()) as {
        translations?: { text: string; detected_source_language?: string }[];
      };
      const t = data.translations?.[0];
      if (!t?.text) throw new Error('empty translation');
      return {
        text: t.text,
        detectedLanguage: t.detected_source_language?.toLowerCase() ?? null
      };
    } catch (e) {
      throw normalizeError(e);
    }
  }
}

function toDeepLLang(code: string, isTarget: boolean): string {
  const upper = code.toUpperCase();
  if (upper === 'EN') return isTarget ? 'EN-US' : 'EN';
  if (upper === 'PT') return isTarget ? 'PT-PT' : 'PT';
  return upper;
}

function normalizeError(e: unknown): TranslationError {
  const message = (e as Error)?.message ?? String(e);
  const lower = message.toLowerCase();
  if (/abort|timeout/.test(lower)) {
    return new TranslationError('timeout', 'DeepL не ответил вовремя', true);
  }
  if (/403|authorization|auth/.test(lower)) {
    return new TranslationError('provider_error', 'DeepL: неверный API-ключ', false);
  }
  if (/456|quota|limit|429/.test(lower)) {
    return new TranslationError('provider_limit', 'DeepL: исчерпан месячный лимит', true);
  }
  if (/econn|enotfound|fetch failed|socket|http 5/.test(lower)) {
    return new TranslationError('network', 'Нет соединения с DeepL', true);
  }
  return new TranslationError('provider_error', 'DeepL вернул ошибку', true);
}
