// Сервис перевода запросов (ST-106) и ответов (ST-107), с защитой
// технических сегментов при переводе (ST-108).
import { TranslationError, type TranslationProvider } from './provider';
import { protectSegments, restoreSegments } from './segmenter';

export interface TranslationSettings {
  /** T106-06: отключение автоматического перевода. */
  enabled: boolean;
  /** 'auto' или ISO-код исходного языка (T106-02). */
  sourceLanguage: string;
  /** T108-03: переводить комментарии в блоках кода. */
  translateCodeComments: boolean;
}

export interface TranslatedRequest {
  /** Текст, который фактически уйдёт агенту. */
  englishText: string;
  /** Язык оригинала (определённый или выбранный вручную). */
  sourceLanguage: string;
  /** Выполнялся ли реальный перевод (false — текст уже английский или перевод выключен). */
  wasTranslated: boolean;
  /** id провайдера, если перевод выполнялся. */
  providerId: string | null;
}

const LATIN_ONLY = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]+$/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;

export function detectSourceLanguage(text: string): string {
  if (CYRILLIC.test(text)) return 'ru';
  if (LATIN_ONLY.test(text)) return 'en';
  return 'auto';
}

export class TranslationService {
  constructor(private readonly provider: TranslationProvider) {}

  get providerId(): string {
    return this.provider.id;
  }

  /**
   * Перевод с защитой технических сегментов (T108-02).
   * Если провайдер повредил плейсхолдеры — одна повторная попытка,
   * дальше ошибка (вызывающий код покажет оригинал с предупреждением).
   */
  private async translateProtected(
    text: string,
    from: string,
    to: string,
    translateCodeComments: boolean
  ): Promise<string> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { prepared, segments } = protectSegments(text, { translateCodeComments });
      if (segments.length === 0) {
        return (await this.provider.translate(text, { from, to })).text;
      }
      const result = await this.provider.translate(prepared, { from, to });
      const restored = restoreSegments(result.text, segments);
      if (restored.ok) {
        return restored.text;
      }
      // последняя попытка исчерпана — перевод технически повреждён
      if (attempt === 1) {
        throw new TranslationError(
          'provider_error',
          `Перевод повредил технические сегменты (${restored.missing.length} шт.)`,
          true
        );
      }
    }
    return text; // недостижимо
  }

  /** Перевод запроса пользователя на английский с учётом настроек. */
  async translateRequest(text: string, settings: TranslationSettings): Promise<TranslatedRequest> {
    if (!settings.enabled) {
      return {
        englishText: text,
        sourceLanguage:
          settings.sourceLanguage === 'auto' ? detectSourceLanguage(text) : settings.sourceLanguage,
        wasTranslated: false,
        providerId: null
      };
    }

    const source =
      settings.sourceLanguage === 'auto' ? detectSourceLanguage(text) : settings.sourceLanguage;

    if (source === 'en') {
      return { englishText: text, sourceLanguage: 'en', wasTranslated: false, providerId: null };
    }

    const englishText = await this.translateProtected(
      text,
      source,
      'en',
      settings.translateCodeComments
    );
    return {
      englishText,
      sourceLanguage: source,
      wasTranslated: true,
      providerId: this.provider.id
    };
  }

  /** Обратный перевод ответа агента на язык интерфейса (ST-107) с защитой сегментов. */
  async translateResponse(
    englishText: string,
    targetLanguage: string,
    translateCodeComments = false
  ): Promise<{ text: string; providerId: string }> {
    const text = await this.translateProtected(
      englishText,
      'en',
      targetLanguage,
      translateCodeComments
    );
    return { text, providerId: this.provider.id };
  }
}
