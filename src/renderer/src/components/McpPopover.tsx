import { useCallback, useEffect, useRef, useState } from 'react';
import type { McpServerView } from '../../../shared/mcp';

interface McpPopoverProps {
  conversationId: string | null;
}

const STATUS_LABEL: Record<string, string> = {
  connected: 'подключён',
  error: 'ошибка',
  disabled: 'выключен',
  unknown: 'не проверен'
};

// Поповер MCP в composer (ST-301/302): список серверов, включение, выбор для диалога,
// проверка подключения с инструментами, добавление/редактирование/удаление.
export function McpPopover({ conversationId }: McpPopoverProps) {
  const [open, setOpen] = useState(false);
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [checking, setChecking] = useState<string | null>(null);
  const [editing, setEditing] = useState<McpServerView | null>(null);
  const [adding, setAdding] = useState(false);
  const [expandedTools, setExpandedTools] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setServers(await window.uac.mcpList());
    if (conversationId) {
      const raw = await window.uac.getSetting(`mcp.selected.${conversationId}`);
      setSelected(raw ? (JSON.parse(raw) as string[]) : []);
    }
  }, [conversationId]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const activeCount = servers.filter(
    (s) => s.enabled && (selected.length === 0 || selected.includes(s.id))
  ).length;
  const errorCount = servers.filter((s) => s.enabled && s.status === 'error').length;

  const toggleEnabled = async (s: McpServerView) => {
    await window.uac.mcpSetEnabled(s.id, !s.enabled);
    await refresh();
  };

  const toggleForConversation = async (s: McpServerView) => {
    if (!conversationId) return;
    const next = selected.includes(s.id)
      ? selected.filter((id) => id !== s.id)
      : [...selected, s.id];
    setSelected(next);
    await window.uac.setSetting(`mcp.selected.${conversationId}`, JSON.stringify(next));
    // Если диалог уже материализован — сохраняем выбор в нём, иначе подхватит настройка.
    await window.uac.setConversationMcpServers(conversationId, next);
  };

  const check = async (s: McpServerView) => {
    setChecking(s.id);
    await window.uac.mcpCheck(s.id);
    setChecking(null);
    await refresh();
  };

  const remove = async (s: McpServerView) => {
    await window.uac.mcpDelete(s.id);
    await refresh();
  };

  return (
    <div className="mcp-menu" ref={rootRef}>
      <button
        className={`toolbar-button${errorCount > 0 ? ' mcp-error' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title={`MCP-серверы: активно ${activeCount}${errorCount > 0 ? `, ошибок ${errorCount}` : ''}`}
      >
        MCP {activeCount > 0 ? activeCount : ''}
        {errorCount > 0 ? ' ⚠' : ''}
      </button>
      {open && (
        <div className="mcp-popover" role="menu" aria-label="MCP-серверы">
          <div className="mcp-popover-header">
            <span>MCP-серверы</span>
            <button
              className="mcp-link"
              onClick={() => {
                setAdding(true);
                setEditing(null);
              }}
            >
              + Добавить
            </button>
          </div>
          {servers.length === 0 && !adding && (
            <div className="mcp-empty">
              Серверы не настроены. Добавьте первый — например, filesystem или fetch.
            </div>
          )}
          {servers.map((s) => (
            <div key={s.id} className="mcp-server">
              <div className="mcp-server-row">
                <span className={`mcp-dot ${s.status}`} title={STATUS_LABEL[s.status]} />
                <div className="mcp-server-info">
                  <div className="mcp-server-name">{s.name}</div>
                  <div className="mcp-server-cmd">
                    {s.command} {s.args.join(' ')}
                  </div>
                  {s.lastError && <div className="mcp-server-error">{s.lastError}</div>}
                </div>
                <label className="mcp-toggle" title="Включён глобально">
                  <input
                    type="checkbox"
                    checked={s.enabled}
                    onChange={() => void toggleEnabled(s)}
                  />
                </label>
              </div>
              <div className="mcp-server-actions">
                <button
                  className="mcp-link"
                  disabled={checking === s.id}
                  onClick={() => void check(s)}
                >
                  {checking === s.id ? 'Проверка…' : 'Проверить'}
                </button>
                {s.tools.length > 0 && (
                  <button
                    className="mcp-link"
                    onClick={() => setExpandedTools(expandedTools === s.id ? null : s.id)}
                  >
                    Инструменты ({s.tools.length}) {expandedTools === s.id ? '▾' : '▸'}
                  </button>
                )}
                {conversationId && s.enabled && (
                  <label
                    className="mcp-link mcp-scope"
                    title="Применять в этом диалоге (пустой выбор = все включённые)"
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(s.id)}
                      onChange={() => void toggleForConversation(s)}
                    />
                    в диалоге
                  </label>
                )}
                <button
                  className="mcp-link"
                  onClick={() => {
                    setEditing(s);
                    setAdding(false);
                  }}
                >
                  Изменить
                </button>
                <button className="mcp-link danger" onClick={() => void remove(s)}>
                  Удалить
                </button>
              </div>
              {expandedTools === s.id && s.tools.length > 0 && (
                <ul className="mcp-tools">
                  {s.tools.map((t) => (
                    <li key={t.name} title={t.description ?? ''}>
                      <b>{t.name}</b>
                      {t.description ? ` — ${t.description.slice(0, 120)}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {(adding || editing) && (
            <McpServerForm
              initial={editing}
              onDone={() => {
                setAdding(false);
                setEditing(null);
                void refresh();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function McpServerForm({ initial, onDone }: { initial: McpServerView | null; onDone: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [command, setCommand] = useState(initial?.command ?? '');
  const [args, setArgs] = useState((initial?.args ?? []).join(' '));
  const [envText, setEnvText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setError(null);
    const env: Record<string, string> = {};
    for (const line of envText.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) {
        setError(`Строка env без «=»: ${trimmed}`);
        setSaving(false);
        return;
      }
      env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
    const result = await window.uac.mcpUpsert({
      id: initial?.id,
      name,
      command,
      args: args.split(/\s+/).filter(Boolean),
      env
    });
    setSaving(false);
    if (!result.ok) {
      setError(result.message ?? 'Ошибка сохранения');
      return;
    }
    onDone();
  };

  return (
    <div className="mcp-form">
      <div className="mcp-form-title">{initial ? 'Изменить сервер' : 'Новый MCP-сервер'}</div>
      <label>
        Имя
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="filesystem" />
      </label>
      <label>
        Команда
        <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx" />
      </label>
      <label>
        Аргументы (через пробел)
        <input
          value={args}
          onChange={(e) => setArgs(e.target.value)}
          placeholder="-y @modelcontextprotocol/server-filesystem C:/path"
        />
      </label>
      <label>
        Env (KEY=VALUE, по строке; оставьте пустым — без изменений)
        <textarea
          value={envText}
          onChange={(e) => setEnvText(e.target.value)}
          rows={3}
          placeholder={
            initial && initial.envKeys.length > 0
              ? initial.envKeys.join(', ') + ' — уже сохранены'
              : 'API_KEY=…'
          }
        />
      </label>
      {initial && initial.envKeys.length > 0 && (
        <div className="mcp-form-hint">
          Сохранённые env: {initial.envKeys.join(', ')} (значения скрыты)
        </div>
      )}
      {error && <div className="mcp-server-error">{error}</div>}
      <div className="mcp-form-actions">
        <button className="toolbar-button primary" disabled={saving} onClick={() => void save()}>
          {saving ? 'Сохранение…' : 'Сохранить'}
        </button>
        <button className="toolbar-button" onClick={onDone}>
          Отмена
        </button>
      </div>
    </div>
  );
}
