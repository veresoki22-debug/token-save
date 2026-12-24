// Рендер Markdown в сообщениях (T206-04): marked → sanitize (DOMPurify).
// Блоки кода получают кнопку копирования (T206-05).
import { useMemo, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';

marked.setOptions({ gfm: true, breaks: true });

function renderCodeBlocks(html: string): string {
  // Оборачиваем <pre> в контейнер с кнопкой копирования
  return html.replace(
    /<pre><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g,
    (_m, attrs: string, code: string) =>
      `<div class="code-block"><button class="code-copy" type="button">Копировать</button><pre><code${attrs}>${code}</code></pre></div>`
  );
}

export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(text, { async: false }) as string;
    return renderCodeBlocks(DOMPurify.sanitize(raw));
  }, [text]);

  return (
    <div
      className="markdown"
      onClick={(e) => {
        const btn = (e.target as HTMLElement).closest('.code-copy');
        if (!btn) return;
        const code = btn.parentElement?.querySelector('code')?.textContent ?? '';
        void navigator.clipboard.writeText(code).then(() => {
          btn.textContent = '✓';
          setTimeout(() => {
            btn.textContent = 'Копировать';
          }, 1500);
        });
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// Копирование произвольного текста с индикацией (T206-01).
export function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="message-action"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        })
      }
    >
      {copied ? '✓ Скопировано' : (label ?? '⧉ Копировать')}
    </button>
  );
}
