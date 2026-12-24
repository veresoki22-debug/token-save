import { useCallback, useEffect, useRef, useState } from 'react';
import type { UsageSnapshotView, UsageView } from '../../../preload/index';

interface StatusBarProps {
  agentId: string | null;
  modelId: string | null;
  conversationId: string | null;
  stageLabel: string | null;
  /** Счётчик завершённых ответов — триггер обновления лимитов (T405-03). */
  completedCount: number;
}

const SOURCE_LABEL: Record<UsageView['source'], string> = {
  provider_exact: 'провайдер',
  local_estimate: 'оценка приложения',
  unavailable: 'недоступно'
};

function fmt(n: number | null): string {
  return n === null ? '—' : n.toLocaleString('ru-RU');
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

// Статусная строка (ST-405/406): агент, модель, соединение, лимиты с типом данных,
// время последнего обновления и подробная панель по клику.
export function StatusBar({
  agentId,
  modelId,
  conversationId,
  stageLabel,
  completedCount
}: StatusBarProps) {
  const [usage, setUsage] = useState<UsageView | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [history, setHistory] = useState<UsageSnapshotView[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setUsage(await window.uac.usageGet(agentId, conversationId));
  }, [agentId, conversationId]);

  // Обновление после ответа и при смене подключения/диалога (T405-03)
  useEffect(() => {
    void refresh();
  }, [refresh, completedCount]);

  useEffect(() => {
    if (!panelOpen) return;
    void window.uac.usageHistory(10).then(setHistory);
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setPanelOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [panelOpen]);

  const limitsLabel = !usage
    ? 'Лимиты: …'
    : usage.source === 'unavailable'
      ? 'Лимиты: данные недоступны'
      : usage.source === 'provider_exact'
        ? `Лимиты: осталось ${fmt(usage.provider?.tokensRemaining ?? null)} ток.`
        : `Расход диалога: ~${fmt((usage.conversation?.input ?? 0) + (usage.conversation?.output ?? 0))} ток.`;

  return (
    <footer className="status-bar">
      <span>Агент: {agentId ?? 'не выбран'}</span>
      <span>Модель: {modelId ?? 'не выбрана'}</span>
      <span>{stageLabel ?? 'Подключение: не настроено'}</span>
      <div className="status-limits" ref={rootRef}>
        <button
          className="status-limits-button"
          onClick={() => setPanelOpen((v) => !v)}
          title="Подробнее о лимитах и расходе"
        >
          {limitsLabel}
          {usage && (
            <span className="status-limits-meta">
              {' '}
              · {SOURCE_LABEL[usage.source]} · {fmtTime(usage.capturedAt)}
            </span>
          )}
        </button>
        {panelOpen && usage && (
          <div className="mcp-popover usage-panel" role="dialog" aria-label="Лимиты и расход">
            <div className="mcp-popover-header">
              <span>Лимиты и расход</span>
              <button className="mcp-link" onClick={() => void refresh()}>
                ⟳ Обновить
              </button>
            </div>
            <div className="usage-section">
              <div className="usage-title">
                Провайдер{' '}
                <span className="usage-src">
                  {usage.provider?.source === 'provider_exact' ? 'точные данные' : 'нет данных'}
                </span>
              </div>
              {usage.provider && usage.provider.source === 'provider_exact' ? (
                <div className="usage-grid">
                  <span>Использовано токенов</span>
                  <b>{fmt(usage.provider.tokensUsed)}</b>
                  <span>Осталось токенов</span>
                  <b>{fmt(usage.provider.tokensRemaining)}</b>
                  <span>Лимит запросов</span>
                  <b>{fmt(usage.provider.requestsLimit)}</b>
                  <span>Осталось запросов</span>
                  <b>{fmt(usage.provider.requestsRemaining)}</b>
                  <span>Сброс</span>
                  <b>{usage.provider.resetsAt ?? '—'}</b>
                </div>
              ) : (
                <div className="usage-none">Данные о лимитах недоступны от этого агента</div>
              )}
            </div>
            <div className="usage-section">
              <div className="usage-title">
                Диалог <span className="usage-src">оценка приложения</span>
              </div>
              {usage.conversation ? (
                <div className="usage-grid">
                  <span>Входные токены</span>
                  <b>{fmt(usage.conversation.input)}</b>
                  <span>Выходные токены</span>
                  <b>{fmt(usage.conversation.output)}</b>
                </div>
              ) : (
                <div className="usage-none">Нет активного диалога</div>
              )}
            </div>
            <div className="usage-section">
              <div className="usage-title">Последние снимки</div>
              {history.length === 0 ? (
                <div className="usage-none">История пуста</div>
              ) : (
                <ul className="usage-history">
                  {history.map((h) => (
                    <li key={h.id}>
                      {fmtTime(h.capturedAt)} · {h.connectionId} ·{' '}
                      {SOURCE_LABEL[h.source as UsageView['source']] ?? h.source} · ток.{' '}
                      {fmt(h.tokensUsed)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mcp-form-hint">
              Обновлено: {new Date(usage.capturedAt).toLocaleString('ru-RU')}
            </div>
          </div>
        )}
      </div>
      <span style={{ marginLeft: 'auto' }}>{stageLabel ? 'Занят' : 'Готов'}</span>
    </footer>
  );
}
