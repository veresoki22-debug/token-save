import { useCallback, useEffect, useRef, useState } from 'react';
import type { McpServerView } from '../../../shared/mcp';
import type { PermissionView } from '../../../preload/index';
import type { TranslationUiSettings } from './Composer';

type Section = 'general' | 'agents' | 'translation' | 'voice' | 'mcp' | 'permissions' | 'privacy';

const SECTIONS: { id: Section; label: string; icon: string }[] = [
  { id: 'general', label: 'Основные', icon: '⚙' },
  { id: 'agents', label: 'Агенты и модели', icon: '🤖' },
  { id: 'translation', label: 'Перевод', icon: '🌐' },
  { id: 'voice', label: 'Голос', icon: '🎤' },
  { id: 'mcp', label: 'MCP', icon: '🔌' },
  { id: 'permissions', label: 'Права', icon: '🛡' },
  { id: 'privacy', label: 'Приватность', icon: '🔒' }
];

interface SettingsModalProps {
  translation: TranslationUiSettings;
  onTranslationChange: (next: TranslationUiSettings) => void;
  agentId: string | null;
  modelId: string | null;
  conversationId: string | null;
  workingDirectory: string | null;
  onClose: () => void;
}

function useSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    window.uac.getSetting(key).then((raw) => {
      if (raw !== null) setValue(JSON.parse(raw) as T);
    });
  }, [key]);
  const set = (v: T) => {
    setValue(v);
    void window.uac.setSetting(key, JSON.stringify(v));
  };
  return [value, set];
}

// Центр настроек (ST-501/502): все разделы в одном месте, изменения применяются сразу.
export function SettingsModal({
  translation,
  onTranslationChange,
  agentId,
  modelId,
  conversationId,
  workingDirectory,
  onClose
}: SettingsModalProps) {
  const [section, setSection] = useState<Section>('general');
  const dialogRef = useRef<HTMLDivElement>(null);

  // Основные
  const [theme, setTheme] = useSetting<'dark' | 'light' | 'system'>('ui.theme', 'dark');
  const [fontSize, setFontSize] = useSetting<number>('ui.fontSize', 14);
  const [compact, setCompact] = useSetting<boolean>('ui.compact', false);
  const [enterSends, setEnterSends] = useSetting<boolean>('ui.enterSends', true);
  // Голос
  const [voiceLang, setVoiceLang] = useSetting<'ru' | 'en'>('voice.language', 'ru');
  const [voiceSilence, setVoiceSilence] = useSetting<number>('voice.silenceMs', 4000);
  // Приватность
  const [diagnostics, setDiagnostics] = useSetting<boolean>('privacy.diagnosticsConsent', false);
  const [deeplKey, setDeeplKey] = useSetting<string>('translation.deeplApiKey', '');

  const [mcpServers, setMcpServers] = useState<McpServerView[]>([]);
  const [perms, setPerms] = useState<PermissionView[]>([]);

  // Применение темы/шрифта/компактности без перезапуска (T501-06)
  useEffect(() => {
    document.body.dataset.theme = theme;
    document.body.style.setProperty('--app-font-size', `${fontSize}px`);
    document.body.classList.toggle('compact', compact);
  }, [theme, fontSize, compact]);

  useEffect(() => {
    if (section === 'mcp') void window.uac.mcpList().then(setMcpServers);
    if (section === 'permissions') {
      void window.uac.permissionsResolve(conversationId, workingDirectory).then(setPerms);
    }
  }, [section, conversationId, workingDirectory]);

  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onClose]);

  const clearConversations = useCallback(async () => {
    if (!window.confirm('Удалить ВСЕ диалоги и сообщения? Действие необратимо.')) return;
    await window.uac.privacyClearConversations();
    window.alert('История диалогов удалена. Новые диалоги начнутся с чистого листа.');
  }, []);

  const clearSecrets = useCallback(async () => {
    if (!window.confirm('Удалить сохранённые ключи (env MCP-серверов, DeepL-ключ)?')) return;
    await window.uac.privacyClearSecrets();
    setDeeplKey('');
    window.alert('Ключи удалены.');
  }, [setDeeplKey]);

  return (
    <div className="settings-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="settings-dialog" role="dialog" aria-label="Настройки" ref={dialogRef}>
        <nav className="settings-nav" aria-label="Разделы настроек">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              className={`settings-nav-item${section === s.id ? ' active' : ''}`}
              onClick={() => setSection(s.id)}
            >
              {s.icon} {s.label}
            </button>
          ))}
          <button className="settings-nav-item settings-close" onClick={onClose}>
            ✕ Закрыть
          </button>
        </nav>
        <div className="settings-content">
          {section === 'general' && (
            <>
              <h3>Основные</h3>
              <label className="settings-field">
                Тема
                <select value={theme} onChange={(e) => setTheme(e.target.value as typeof theme)}>
                  <option value="dark">Тёмная (по умолчанию)</option>
                  <option value="light">Светлая</option>
                  <option value="system">Системная</option>
                </select>
              </label>
              <label className="settings-field">
                Размер шрифта
                <select value={fontSize} onChange={(e) => setFontSize(Number(e.target.value))}>
                  <option value={13}>13</option>
                  <option value={14}>14</option>
                  <option value={15}>15</option>
                  <option value={16}>16</option>
                </select>
              </label>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={compact}
                  onChange={(e) => setCompact(e.target.checked)}
                />
                Компактный режим (меньше отступы)
              </label>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={enterSends}
                  onChange={(e) => setEnterSends(e.target.checked)}
                />
                Enter отправляет сообщение (иначе Enter — новая строка, отправка Ctrl+Enter)
              </label>
              <label className="settings-field">
                Язык интерфейса
                <select disabled>
                  <option>Русский</option>
                </select>
              </label>
            </>
          )}
          {section === 'agents' && (
            <>
              <h3>Агенты и модели</h3>
              <div className="settings-note">
                Текущий агент: <b>{agentId ?? 'не выбран'}</b>, модель: <b>{modelId ?? '—'}</b>.
                Выбор агента и модели — в пикере рядом с полем ввода; рабочая папка — кнопкой 📁.
              </div>
              <div className="settings-note">
                Параметры запросов и тайм-ауты задаются адаптерами CLI (Kimi — 10 мин на запрос,
                OpenCode — управляется CLI). Отдельные настройки адаптеров не смешиваются с общими.
              </div>
            </>
          )}
          {section === 'translation' && (
            <>
              <h3>Перевод</h3>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={translation.enabled}
                  onChange={(e) =>
                    onTranslationChange({ ...translation, enabled: e.target.checked })
                  }
                />
                Переводить запросы на английский
              </label>
              <label className="settings-field">
                Язык запросов
                <select
                  value={translation.sourceLanguage}
                  onChange={(e) =>
                    onTranslationChange({ ...translation, sourceLanguage: e.target.value })
                  }
                >
                  <option value="auto">Авто</option>
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                  <option value="de">Deutsch</option>
                  <option value="es">Español</option>
                  <option value="zh-CN">中文</option>
                </select>
              </label>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={translation.codeComments}
                  onChange={(e) =>
                    onTranslationChange({ ...translation, codeComments: e.target.checked })
                  }
                />
                Переводить комментарии в коде
              </label>
              <label className="settings-field">
                Ключ DeepL API (необязательно, повышает качество)
                <input
                  type="password"
                  value={deeplKey}
                  onChange={(e) => setDeeplKey(e.target.value)}
                  placeholder="Вводится и хранится локально, маскируется"
                />
              </label>
              <div className="settings-note">
                Язык ответов интерфейса — русский. Сервисы перевода облачные (Google, MyMemory,
                Lingva, DeepL): текст запроса/ответа уходит в выбранный сервис — см. раздел
                «Приватность».
              </div>
            </>
          )}
          {section === 'voice' && (
            <>
              <h3>Голос</h3>
              <label className="settings-field">
                Язык распознавания
                <select
                  value={voiceLang}
                  onChange={(e) => setVoiceLang(e.target.value as 'ru' | 'en')}
                >
                  <option value="ru">Русский</option>
                  <option value="en">English</option>
                </select>
              </label>
              <label className="settings-field">
                Автостоп после тишины
                <select
                  value={voiceSilence}
                  onChange={(e) => setVoiceSilence(Number(e.target.value))}
                >
                  <option value={0}>выключен</option>
                  <option value={3000}>3 с</option>
                  <option value={4000}>4 с</option>
                  <option value={6000}>6 с</option>
                  <option value={10000}>10 с</option>
                </select>
              </label>
              <div className="settings-note">
                Сервис распознавания: Vosk (офлайн, внутри приложения). Устройство ввода выбирается
                в настройках 🎤 рядом с кнопкой отправки. Горячая клавиша диктовки: Ctrl+M.
                Пунктуация small-моделями не возвращается.
              </div>
            </>
          )}
          {section === 'mcp' && (
            <>
              <h3>MCP-серверы</h3>
              {mcpServers.length === 0 && (
                <div className="settings-note">
                  Серверы не настроены — добавьте через кнопку MCP в поле ввода.
                </div>
              )}
              {mcpServers.map((s) => (
                <div key={s.id} className="settings-row">
                  <span className={`mcp-dot ${s.status}`} />
                  <b>{s.name}</b>
                  <span className="settings-dim">
                    {s.command} {s.args.join(' ')}
                  </span>
                  <span className="settings-dim">{s.enabled ? 'включён' : 'выключен'}</span>
                </div>
              ))}
              <div className="settings-note">
                Добавление, проверка и переключение — в поповере MCP у поля ввода.
              </div>
            </>
          )}
          {section === 'permissions' && (
            <>
              <h3>Права агента</h3>
              {perms.map((p) => (
                <div key={p.action} className="settings-row">
                  <b>{p.label}</b>
                  <span className={p.effective === 'allow' ? 'settings-ok' : 'settings-deny'}>
                    {p.effective === 'allow' ? 'разрешено' : 'запрещено'}
                  </span>
                  <span className="settings-dim">({p.source})</span>
                </div>
              ))}
              <div className="settings-note">Изменение решений — в поповере 🛡 у поля ввода.</div>
            </>
          )}
          {section === 'privacy' && (
            <>
              <h3>Приватность</h3>
              <div className="settings-note">
                <b>Облачные сервисы:</b> перевод текста — Google / MyMemory / Lingva / DeepL (текст
                сообщений уходит наружу при включённом переводе). Распознавание речи — локальный
                Vosk, аудио не сохраняется и никуда не отправляется. Секреты (env MCP, ключи)
                зашифрованы системным хранилищем и не попадают в историю, экспорт и журналы.
              </div>
              <label className="settings-check">
                <input
                  type="checkbox"
                  checked={diagnostics}
                  onChange={(e) => setDiagnostics(e.target.checked)}
                />
                Отправлять диагностические данные (по умолчанию выключено; можно отозвать здесь же)
              </label>
              <div className="settings-actions">
                <button className="toolbar-button" onClick={() => void clearSecrets()}>
                  Удалить сохранённые ключи
                </button>
                <button
                  className="toolbar-button"
                  style={{ color: '#f87171' }}
                  onClick={() => void clearConversations()}
                >
                  Очистить историю диалогов
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
