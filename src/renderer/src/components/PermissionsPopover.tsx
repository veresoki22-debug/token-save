import { useCallback, useEffect, useRef, useState } from 'react';
import type { PermissionView } from '../../../preload/index';

interface PermissionsPopoverProps {
  conversationId: string | null;
  workingDirectory: string | null;
}

const SOURCE_LABEL: Record<PermissionView['source'], string> = {
  default: 'по умолчанию',
  global: 'глобально',
  project: 'проект',
  conversation: 'диалог'
};

// Поповер прав (ST-305): эффективные решения по действиям, установка
// глобально / для проекта / для диалога. Минимальные дефолты: только чтение разрешено.
export function PermissionsPopover({ conversationId, workingDirectory }: PermissionsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PermissionView[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    setItems(await window.uac.permissionsResolve(conversationId, workingDirectory));
  }, [conversationId, workingDirectory]);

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

  const denied = items.filter((i) => i.effective === 'deny').length;

  const set = async (
    action: string,
    scope: 'global' | 'project' | 'conversation',
    decision: 'allow' | 'deny'
  ) => {
    const ref =
      scope === 'conversation' ? conversationId : scope === 'project' ? workingDirectory : null;
    await window.uac.permissionsSet(scope, ref, action, decision);
    await refresh();
  };

  return (
    <div className="mcp-menu" ref={rootRef}>
      <button
        className="toolbar-button"
        onClick={() => setOpen((v) => !v)}
        title={`Права агента: запрещено действий ${denied} из ${items.length || 5}`}
      >
        🛡 {denied > 0 ? denied : ''}
      </button>
      {open && (
        <div className="mcp-popover permissions-popover" role="menu" aria-label="Права агента">
          <div className="mcp-popover-header">
            <span>Права агента</span>
          </div>
          <div className="permissions-hint">
            По умолчанию — минимальные права (только чтение). Решения применяются к агенту перед
            каждым запросом; журнал хранится локально.
          </div>
          {items.map((p) => (
            <div key={p.action} className="permissions-row">
              <div className="permissions-label">
                {p.label}
                <span className={`permissions-source ${p.effective}`}>
                  {p.effective === 'allow' ? 'разрешено' : 'запрещено'} · {SOURCE_LABEL[p.source]}
                </span>
              </div>
              <div className="permissions-buttons">
                {(['global', 'project', 'conversation'] as const).map((scope) => (
                  <span key={scope} className="permissions-scope">
                    <span className="permissions-scope-name">
                      {scope === 'global' ? 'глоб.' : scope === 'project' ? 'проект' : 'диалог'}
                    </span>
                    <button
                      className="mcp-link"
                      disabled={scope === 'project' && !workingDirectory}
                      title={
                        scope === 'project' && !workingDirectory ? 'Сначала выберите папку' : ''
                      }
                      onClick={() => void set(p.action, scope, 'allow')}
                    >
                      ✓
                    </button>
                    <button
                      className="mcp-link danger"
                      disabled={scope === 'conversation' && !conversationId}
                      title={
                        scope === 'conversation' && !conversationId ? 'Нет активного диалога' : ''
                      }
                      onClick={() => void set(p.action, scope, 'deny')}
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
