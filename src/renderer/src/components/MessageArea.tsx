import { useEffect, useRef, useState } from 'react';
import type { ChatMessage, ToolActivity } from '../hooks/useChat';
import type { MessageVersion } from '../../../shared/entities';
import { Markdown, CopyButton } from './Markdown';

interface Props {
  messages: ChatMessage[];
  stageLabel: string | null;
  onRegenerate?: (assistantId: string) => void;
  running?: boolean;
}

// Иконки по нижнему регистру имени инструмента (Kimi: Bash/Read/…, OpenCode: bash/read/…)
const TOOL_ICONS: Record<string, string> = {
  bash: '$',
  read: '📄',
  write: '✎',
  edit: '✎',
  glob: '🔍',
  grep: '🔍',
  websearch: '🌐',
  fetchurl: '🌐',
  list: '📂'
};

function toolIcon(name: string): string {
  return TOOL_ICONS[name.toLowerCase()] ?? '⚙';
}

function toolSummary(activities: ToolActivity[]): string {
  const running = activities.filter((a) => a.status === 'running').length;
  const done = activities.length - running;
  const parts: string[] = [];
  const byTool = new Map<string, number>();
  for (const a of activities) byTool.set(a.toolName, (byTool.get(a.toolName) ?? 0) + 1);
  for (const [name, count] of byTool) parts.push(`${name} ×${count}`);
  if (running > 0) return `Выполняется: ${parts.join(', ')}`;
  return `Выполнено ${done}: ${parts.join(', ')}`;
}

// Блок «что делал агент»: сводная строка + раскрывающийся список действий.
function ActivityBlock({ activities }: { activities: ToolActivity[] }) {
  const [expanded, setExpanded] = useState(false);
  const [openOutput, setOpenOutput] = useState<string | null>(null);

  return (
    <div className="activity-block">
      <button className="activity-summary" onClick={() => setExpanded((v) => !v)}>
        <span className="activity-caret">{expanded ? '▾' : '▸'}</span>
        {toolSummary(activities)}
      </button>
      {expanded && (
        <div className="activity-list">
          {activities.map((a) => (
            <div key={a.toolCallId} className={`activity-item ${a.status}`}>
              <button
                className="activity-item-head"
                onClick={() => setOpenOutput(openOutput === a.toolCallId ? null : a.toolCallId)}
              >
                <span className="activity-icon">{toolIcon(a.toolName)}</span>
                <span className="activity-name">{a.toolName}</span>
                <span className="activity-desc">{a.summary}</span>
                <span className="activity-meta">
                  {a.status === 'running'
                    ? '…'
                    : `${a.durationMs !== null ? (a.durationMs / 1000).toFixed(1) + 'с' : ''}${a.status === 'error' ? ' ⚠' : ''}`}
                </span>
              </button>
              {openOutput === a.toolCallId && a.outputPreview && (
                <pre className="activity-output">{a.outputPreview}</pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Расход токенов + оценка «сколько съело бы то же самое на русском».
// Эвристика: кириллица в BPE-токенайзерах моделей стоит примерно в 2 раза дороже
// английского на единицу смысла — поэтому перевод запросов на EN экономит токены.
function TokenUsage({
  input,
  output,
  estimated
}: {
  input: number | null;
  output: number | null;
  estimated?: boolean;
}) {
  if (input === null && output === null) return null;
  const fmt = (n: number) => n.toLocaleString('ru-RU');
  return (
    <div
      className="token-usage"
      title={
        estimated ? 'Оценка по символам (EN ≈ 4 симв/токен): агент расход не сообщает' : undefined
      }
    >
      Токены: {estimated ? '≈ ' : ''}
      {input !== null ? `${fmt(input)} вх` : ''}
      {input !== null && output !== null ? ' · ' : ''}
      {output !== null ? `${fmt(output)} исх` : ''}
      {estimated ? ' (оценка)' : ''}
    </div>
  );
}

// Экономия от перевода запроса на английский: считаем по реальным текстам.
// Эвристика токенизации: EN ≈ 4 символа/токен, RU (кириллица в BPE) ≈ 1.8.
function RequestSavings({ ruText, enText }: { ruText: string; enText: string }) {
  const enTokens = Math.max(1, Math.ceil(enText.length / 4));
  const ruTokens = Math.max(1, Math.ceil(ruText.length / 1.8));
  if (ruTokens <= enTokens) return null;
  const fmt = (n: number) => n.toLocaleString('ru-RU');
  return (
    <div
      className="token-usage"
      title="Оценка: EN ≈ 4 символа/токен, RU ≈ 1.8 символа/токен (кириллица дороже в токенайзерах)"
    >
      Ваш запрос: ~{fmt(enTokens)} токенов EN · на русском ≈ {fmt(ruTokens)}{' '}
      <span className="token-usage-estimate">(экономия ~{fmt(ruTokens - enTokens)})</span>
    </div>
  );
}

// Сворачиваемая подпись перевода: первая строка + раскрытие по клику.
function TranslationSub({ label, text }: { label: string; text: string }) {
  const [expanded, setExpanded] = useState(false);
  const firstLine = text.split('\n', 1)[0];
  const hasMore = text.length > firstLine.length || firstLine.length > 90;

  return (
    <div className={`translation-sub${expanded ? ' expanded' : ''}`}>
      <button
        className="translation-sub-toggle"
        onClick={() => setExpanded((v) => !v)}
        title={expanded ? 'Скрыть' : 'Показать полностью'}
      >
        {label} {expanded ? '▾' : '▸'}
      </button>
      <span className="translation-sub-text">{expanded ? text : firstLine.slice(0, 90)}</span>
      {!expanded && hasMore && <span className="translation-sub-more">…</span>}
    </div>
  );
}

// Панель языковых версий сообщения (ST-109): оригинал / отправленный EN / ответ / перевод,
// технические сведения (язык, провайдер, статус) и копирование каждой версии.
function versionLabel(kind: MessageVersion['kind'], role: 'user' | 'assistant' | 'system'): string {
  if (kind === 'original') {
    if (role === 'user') return 'Оригинал запроса';
    if (role === 'system') return 'Системная запись';
    return 'Ответ агента (оригинал)';
  }
  if (kind === 'english') return 'Отправленный английский текст';
  return 'Перевод';
}

const TRANSLATION_STATUS_LABELS: Record<string, string> = {
  done: 'готов',
  failed: 'ошибка',
  edited_manually: 'изменён вручную',
  pending: 'в процессе'
};

function VersionsPanel({ message }: { message: ChatMessage }) {
  const [versions, setVersions] = useState<MessageVersion[] | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!message.dbId) return;
    window.uac.listMessageVersions(message.dbId).then(setVersions);
  }, [message.dbId, message.text, message.translationText]);

  if (!versions || versions.length === 0) {
    return <div className="versions-panel empty">Нет сохранённых версий</div>;
  }

  const copy = (v: MessageVersion) => {
    void navigator.clipboard.writeText(v.text).then(() => {
      setCopiedId(v.id);
      setTimeout(() => setCopiedId(null), 1500);
    });
  };

  return (
    <div className="versions-panel">
      {versions.map((v) => (
        <div
          key={v.id}
          className={`version-item${v.translationStatus === 'failed' ? ' failed' : ''}`}
        >
          <div className="version-head">
            <span className="version-label">{versionLabel(v.kind, message.role)}</span>
            <span className="version-meta">
              {v.language ?? '—'} · {v.translationProvider ?? '—'} ·{' '}
              {TRANSLATION_STATUS_LABELS[v.translationStatus] ?? v.translationStatus}
            </span>
            <button className="version-copy" onClick={() => copy(v)}>
              {copiedId === v.id ? '✓ Скопировано' : 'Копировать'}
            </button>
          </div>
          <pre className="version-text">{v.text}</pre>
        </div>
      ))}
    </div>
  );
}

// Боковая шкала: маркер на каждое сообщение пользователя (ST-207).
// Наведение — карточка с текстом, клик — переход с подсветкой.
function MessageRail({ messages }: { messages: ChatMessage[] }) {
  const userMessages = messages.filter((m) => m.role === 'user');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  if (userMessages.length < 2) return null;

  return (
    <div className="message-rail">
      {userMessages.map((m, i) => (
        <div
          key={m.id}
          className="rail-marker-wrap"
          style={{ top: `${(i / Math.max(1, userMessages.length - 1)) * 100}%` }}
        >
          <button
            className="rail-marker"
            onMouseEnter={() => setHoveredId(m.id)}
            onMouseLeave={() => setHoveredId(null)}
            onClick={() => {
              const el = document.getElementById(`msg-${m.id}`);
              el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              el?.classList.add('flash');
              setTimeout(() => el?.classList.remove('flash'), 1600);
            }}
          />
          {hoveredId === m.id && (
            <div className="rail-card">
              <div className="rail-card-text">{m.text}</div>
              <div className="rail-card-meta">{m.timeLabel ?? ''}</div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

// Центральная область сообщений: пользователь справа, агент слева, статусы выполнения.
export function MessageArea({ messages, stageLabel, onRegenerate, running }: Props) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [farFromEnd, setFarFromEnd] = useState(false);
  const [openVersionsId, setOpenVersionsId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, stageLabel]);

  const retryTranslation = (m: ChatMessage) => {
    if (!m.dbId) return;
    setRetryingId(m.id);
    void window.uac.retryTranslation(m.dbId).finally(() => setRetryingId(null));
  };

  if (messages.length === 0) {
    return (
      <div className="messages">
        <div className="empty-state">
          <h2>Universal Agent Client</h2>
          <p>Выберите агента и модель внизу, затем напишите сообщение</p>
        </div>
      </div>
    );
  }

  return (
    <div className="messages-wrap">
      <MessageRail messages={messages} />
      <div
        className="messages"
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          setFarFromEnd(el.scrollHeight - el.scrollTop - el.clientHeight > 400);
        }}
      >
        {messages.map((m) => (
          <div key={m.id} id={`msg-${m.id}`} className={`message message-${m.role}`}>
            <div className="message-bubble">
              <Markdown
                text={
                  m.role === 'assistant' && m.translationText
                    ? m.translationText
                    : m.text || (m.streaming ? '…' : '')
                }
              />
              {m.streaming && <span className="message-cursor">▍</span>}
            </div>
            {m.role === 'assistant' && m.activities && m.activities.length > 0 && (
              <ActivityBlock activities={m.activities} />
            )}
            {m.role === 'user' && m.viaVoice && (
              <div
                className="voice-badge"
                title="Сообщение продиктовано голосом (аудио не сохраняется)"
              >
                🎤 голосовой ввод
              </div>
            )}
            {m.role === 'user' && m.attachments && m.attachments.length > 0 && (
              <div className="attachment-list in-message">
                {m.attachments.map((p) => (
                  <span key={p} className="attachment-chip" title={p}>
                    📎 {p.split(/[\\/]/).pop()}
                  </span>
                ))}
              </div>
            )}
            {m.role === 'user' && m.enText && m.enText !== m.text && (
              <>
                <TranslationSub label="EN ↗" text={m.enText} />
                <RequestSavings ruText={m.text} enText={m.enText} />
              </>
            )}
            {m.role === 'assistant' && m.translationText && (
              <TranslationSub label="EN ↙" text={m.text} />
            )}
            {m.role === 'assistant' && !m.streaming && (
              <TokenUsage
                input={m.tokensInput ?? null}
                output={m.tokensOutput ?? null}
                estimated={m.tokensEstimated}
              />
            )}
            {m.translationFailed && (
              <div className="translation-failed">
                ⚠ {m.translationFailed} — показан оригинал
                {m.role === 'user' ? ' (агенту ушёл текст без перевода)' : ''}
                {m.dbId && (
                  <button
                    className="version-retry"
                    disabled={retryingId === m.id}
                    onClick={() => retryTranslation(m)}
                  >
                    {retryingId === m.id ? 'Переводим…' : 'Повторить перевод'}
                  </button>
                )}
              </div>
            )}
            {(m.agentLabel || m.timeLabel) && (
              <div className="message-meta">
                {m.agentLabel && <span>{m.agentLabel}</span>}
                {m.timeLabel && <span>{m.timeLabel}</span>}
              </div>
            )}
            {m.error && <div className="message-error">{m.error}</div>}
            {m.status === 'cancelled' && <div className="message-status">Отменено</div>}
            {!m.streaming && (
              <div className="message-actions">
                <CopyButton text={(m.role === 'assistant' && m.translationText) || m.text} />
                {m.dbId && (
                  <button
                    className={`message-action${openVersionsId === m.id ? ' active' : ''}`}
                    onClick={() => setOpenVersionsId(openVersionsId === m.id ? null : m.id)}
                    title="Языковые версии сообщения"
                  >
                    ⧉ Версии
                  </button>
                )}
                {m.role === 'assistant' && onRegenerate && (
                  <button
                    className="message-action"
                    disabled={running}
                    onClick={() => onRegenerate(m.id)}
                    title="Повторная генерация ответа (прежний не изменится)"
                  >
                    ↻ Ещё раз
                  </button>
                )}
              </div>
            )}
            {openVersionsId === m.id && <VersionsPanel message={m} />}
          </div>
        ))}
        {stageLabel && <div className="stage-indicator">{stageLabel}</div>}
        <div ref={bottomRef} />
      </div>
      {farFromEnd && (
        <button
          className="to-bottom"
          onClick={() => bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })}
        >
          ↓ К последнему сообщению
        </button>
      )}
    </div>
  );
}
