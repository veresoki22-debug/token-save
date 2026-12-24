// Левая панель: список диалогов с группировкой по датам (ST-201),
// поиск по названию и содержимому + фильтр по агенту (ST-202).
import { useEffect, useState } from 'react';
import type { Conversation } from '../../../shared/entities';

interface SidebarProps {
  conversations: Conversation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onOpenOnboarding: () => void;
  onOpenSettings: () => void;
  onChanged: () => void; // список изменился (rename/pin/delete) — перезагрузить
  onDeletedSelected: () => void; // удалили открытый диалог
}

function dateGroup(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(today) - startOf(d)) / 86_400_000);
  if (diffDays <= 0) return 'Сегодня';
  if (diffDays === 1) return 'Вчера';
  if (diffDays < 7) return 'На этой неделе';
  return 'Раньше';
}

const GROUP_ORDER = ['Сегодня', 'Вчера', 'На этой неделе', 'Раньше'];

export function Sidebar({
  conversations,
  selectedId,
  onSelect,
  onNew,
  onOpenOnboarding,
  onOpenSettings,
  onChanged,
  onDeletedSelected
}: SidebarProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [query, setQuery] = useState('');
  const [agentFilter, setAgentFilter] = useState<string | null>(null);
  const [results, setResults] = useState<Conversation[] | null>(null);

  const agentIds = [...new Set(conversations.map((c) => c.agentId).filter(Boolean))] as string[];
  const searching = query.trim().length > 0 || agentFilter !== null;

  // Поиск по названию и всем языковым версиям сообщений (RU и EN) — в БД
  useEffect(() => {
    if (!searching) {
      setResults(null);
      return;
    }
    const timer = setTimeout(() => {
      void window.uac
        .searchConversations(query.trim() || '%', agentFilter)
        .then((rows) => setResults(rows));
    }, 250);
    return () => clearTimeout(timer);
  }, [query, agentFilter, searching, conversations]);

  const displayed = searching ? (results ?? []) : conversations;

  const grouped = new Map<string, Conversation[]>();
  for (const c of displayed) {
    const key = c.pinned ? '📌 Закреплённые' : dateGroup(c.updatedAt);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(c);
  }
  const groups = ['📌 Закреплённые', ...GROUP_ORDER].filter((g) => grouped.has(g));

  const commitRename = async (id: string) => {
    const title = renameText.trim();
    setRenamingId(null);
    if (title) {
      await window.uac.renameConversation(id, title);
      onChanged();
    }
  };

  const remove = async (c: Conversation) => {
    if (!window.confirm(`Удалить диалог «${c.title || 'Диалог'}» вместе со всеми сообщениями?`)) {
      return;
    }
    await window.uac.deleteConversation(c.id);
    if (c.id === selectedId) onDeletedSelected();
    onChanged();
  };

  return (
    <aside className="sidebar" style={{ width: '100%' }}>
      <div className="sidebar-header">
        <strong>Диалоги</strong>
        <button
          className="toolbar-button"
          title="Настройки"
          aria-label="Настройки"
          onClick={onOpenSettings}
        >
          ⚙
        </button>
        <button
          className="toolbar-button"
          title="Мастер первого запуска"
          aria-label="Мастер первого запуска"
          onClick={onOpenOnboarding}
        >
          🧭
        </button>
        <button className="toolbar-button" title="Новый диалог" onClick={onNew}>
          +
        </button>
      </div>
      <div className="sidebar-search">
        <input
          className="sidebar-search-input"
          placeholder="Поиск по диалогам…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {searching && (
          <button
            className="sidebar-search-clear"
            title="Очистить поиск"
            onClick={() => {
              setQuery('');
              setAgentFilter(null);
            }}
          >
            ✕
          </button>
        )}
      </div>
      {agentIds.length > 1 && (
        <div className="sidebar-filters">
          <button
            className={`sidebar-filter${agentFilter === null ? ' active' : ''}`}
            onClick={() => setAgentFilter(null)}
          >
            Все
          </button>
          {agentIds.map((id) => (
            <button
              key={id}
              className={`sidebar-filter${agentFilter === id ? ' active' : ''}`}
              onClick={() => setAgentFilter(agentFilter === id ? null : id)}
            >
              {id}
            </button>
          ))}
        </div>
      )}
      <div className="sidebar-list">
        {conversations.length === 0 ? (
          <div className="empty-state">
            <p>Пока нет диалогов</p>
            <p>Отправьте первое сообщение — диалог появится здесь</p>
          </div>
        ) : searching && displayed.length === 0 ? (
          <div className="empty-state">
            <p>Ничего не найдено</p>
            <p>Попробуйте другой запрос или сбросьте фильтр</p>
          </div>
        ) : (
          groups.map((group) => (
            <div key={group} className="sidebar-group">
              <div className="sidebar-group-title">{group}</div>
              {grouped.get(group)!.map((c) =>
                renamingId === c.id ? (
                  <input
                    key={c.id}
                    className="sidebar-rename"
                    autoFocus
                    defaultValue={c.title}
                    onChange={(e) => setRenameText(e.target.value)}
                    onBlur={() => void commitRename(c.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void commitRename(c.id);
                      if (e.key === 'Escape') setRenamingId(null);
                    }}
                  />
                ) : (
                  <div
                    key={c.id}
                    className={`sidebar-item${c.id === selectedId ? ' active' : ''}`}
                    onClick={() => onSelect(c.id)}
                    title={c.title}
                  >
                    <span className="sidebar-item-title">
                      {c.pinned ? '📌 ' : ''}
                      {c.title || 'Диалог'}
                      {c.agentId && <span className="sidebar-item-agent">{c.agentId}</span>}
                    </span>
                    <span className="sidebar-item-actions">
                      <button
                        title={c.pinned ? 'Открепить' : 'Закрепить'}
                        onClick={async (e) => {
                          e.stopPropagation();
                          await window.uac.pinConversation(c.id, !c.pinned);
                          onChanged();
                        }}
                      >
                        {c.pinned ? '⨯' : '📌'}
                      </button>
                      <button
                        title="Переименовать"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenameText(c.title);
                          setRenamingId(c.id);
                        }}
                      >
                        ✎
                      </button>
                      <button
                        title="Экспорт в Markdown"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const r = await window.uac.exportConversation(c.id);
                          if (r.ok && r.path) window.alert(`Экспортировано: ${r.path}`);
                        }}
                      >
                        ⤓
                      </button>
                      <button
                        title="Удалить"
                        onClick={(e) => {
                          e.stopPropagation();
                          void remove(c);
                        }}
                      >
                        🗑
                      </button>
                    </span>
                  </div>
                )
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
