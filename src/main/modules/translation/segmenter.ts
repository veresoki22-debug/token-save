// Сегментатор технических блоков (ST-108, T108-01/T108-02).
// Технические сегменты заменяются плейсхолдерами ZXQW<n> до перевода и
// восстанавливаются побайтово после (подход подтверждён spike ST-006).

export interface ProtectedSegment {
  placeholder: string;
  original: string;
}

export interface ProtectResult {
  /** Текст для переводчика: технические сегменты заменены плейсхолдерами. */
  prepared: string;
  segments: ProtectedSegment[];
}

export interface RestoreResult {
  text: string;
  /** true — все плейсхолдеры найдены и заменены на оригиналы побайтово. */
  ok: boolean;
  missing: string[];
}

export interface ProtectOptions {
  /** T108-03: переводить комментарии внутри блоков кода (по умолчанию false). */
  translateCodeComments?: boolean;
}

// Порядок важен: сначала крупные конструкции, потом мелкие.
const FENCED_CODE = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`\n]+`/g;
const URL = /https?:\/\/[^\s)"']+/g;
// Пути: Windows (C:\...), unix (/a/b или a/b/c), с расширением или 2+ разделителя
const WIN_PATH = /\b[A-Za-z]:\\(?:[\w.~-]+\\)*[\w.~-]+/g;
const UNIX_PATH = /(?<![\w/])(?:\.\.?\/|~\/|\/)[\w.-]+(?:\/[\w.-]+)+\/?/g;
const REL_PATH_WITH_EXT =
  /(?<![\w/])[\w.-]+(?:\/[\w.-]+)+\.(?:py|ts|tsx|js|jsx|json|md|exe|cmd|bat|yml|yaml|toml|css|html|sql|log|txt|csv|xml|sh|mjs|cjs)\b/g;
// Идентификаторы вида routes/cameras.py покрыты путями; dotted-идентификаторы кода:
const DOTTED_IDENTIFIER = /\b[a-z_][\w]*(?:\.[a-z_][\w]*){1,3}\b(?=\s*(?:\(|:|,|\)|\]|$))/gim;
// diff-заголовки вне блоков кода
const DIFF_HEADER = /^@@ -\d+,\d+ \+\d+,\d+ @@.*$/gm;

const PLACEHOLDER_PREFIX = 'ZXQW';
const PLACEHOLDER_RE = /ZXQW\s*(\d+)/g;

export function protectSegments(text: string, options: ProtectOptions = {}): ProtectResult {
  const segments: ProtectedSegment[] = [];
  let prepared = text;

  const stash = (original: string): string => {
    const placeholder = `${PLACEHOLDER_PREFIX}${segments.length}`;
    segments.push({ placeholder, original });
    return placeholder;
  };

  // 1. Блоки кода: целиком, либо с вырезанными комментариями (T108-03)
  prepared = prepared.replace(FENCED_CODE, (block) => {
    if (!options.translateCodeComments) {
      return stash(block);
    }
    // Комментарии (// и #) вырезаем в транслируемый поток, код защищаем кусками
    const parts: string[] = [];
    let buffer: string[] = [];
    const flush = () => {
      if (buffer.length > 0) {
        parts.push(stash(buffer.join('\n')));
        buffer = [];
      }
    };
    for (const line of block.split('\n')) {
      const comment = line.match(/^(\s*(?:\/\/|#)\s*)(.+)$/);
      if (comment) {
        flush();
        // маркер комментария остаётся в потоке перевода, тело переведётся
        parts.push(`${comment[1]}⟦c⟧${comment[2]}⟦/c⟧`);
      } else {
        buffer.push(line);
      }
    }
    flush();
    return parts.join('\n');
  });

  // 2. Inline-код
  prepared = prepared.replace(INLINE_CODE, (m) => stash(m));
  // 3. URL
  prepared = prepared.replace(URL, (m) => stash(m));
  // 4. Пути
  prepared = prepared.replace(WIN_PATH, (m) => stash(m));
  prepared = prepared.replace(UNIX_PATH, (m) => stash(m));
  prepared = prepared.replace(REL_PATH_WITH_EXT, (m) => stash(m));
  // 5. diff-заголовки
  prepared = prepared.replace(DIFF_HEADER, (m) => stash(m));
  // 6. Dotted-идентификаторы кода
  prepared = prepared.replace(DOTTED_IDENTIFIER, (m) => stash(m));

  return { prepared, segments };
}

export function restoreSegments(translated: string, segments: ProtectedSegment[]): RestoreResult {
  const missing: string[] = [];
  let text = translated;

  const found = new Set<number>();
  text = text.replace(PLACEHOLDER_RE, (_m, idx: string) => {
    const i = Number(idx);
    const segment = segments[i];
    if (!segment) return _m;
    found.add(i);
    return segment.original;
  });

  for (let i = 0; i < segments.length; i++) {
    if (!found.has(i)) missing.push(segments[i].placeholder);
  }

  // Маркеры комментариев могут вернуться с пробелами — нормализуем
  text = text.replace(/⟦\s*c\s*⟧/g, '').replace(/⟦\s*\/c\s*⟧/g, '');

  return { text, ok: missing.length === 0, missing };
}
