import { useEffect, useRef, useState } from 'react';
import type { AgentCapabilities, AgentMetadata } from '../../../shared/agent-contract';
import { AgentModelPicker } from './AgentModelPicker';
import { McpPopover } from './McpPopover';
import { PermissionsPopover } from './PermissionsPopover';
import { VoiceButton } from './VoiceButton';
import { filterCommands, type SlashContext } from '../commands';

function shortPath(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length <= 2 ? p : `…/${parts.slice(-2).join('/')}`;
}

export interface TranslationUiSettings {
  enabled: boolean;
  sourceLanguage: string; // 'auto' | ISO-код
  codeComments: boolean; // переводить комментарии в коде (T108-03)
}

const SOURCE_LANGUAGES: { id: string; label: string }[] = [
  { id: 'auto', label: 'Авто' },
  { id: 'ru', label: 'RU' },
  { id: 'en', label: 'EN' },
  { id: 'de', label: 'DE' },
  { id: 'es', label: 'ES' },
  { id: 'zh-CN', label: '中文' }
];

interface ComposerProps {
  /** Текущий диалог — черновик сохраняется отдельно для каждого (T204-01). */
  conversationId: string | null;
  agents: { metadata: AgentMetadata; capabilities: AgentCapabilities }[];
  selectedAgentId: string | null;
  selectedModelId: string | null;
  onSelectAgentModel: (agentId: string, modelId: string) => void;
  workingDirectory: string | null;
  onPickWorkingDirectory: () => void;
  translation: TranslationUiSettings;
  onTranslationChange: (next: TranslationUiSettings) => void;
  running: boolean;
  onSend: (
    text: string,
    englishOverride?: string,
    attachments?: string[],
    viaVoice?: boolean
  ) => void;
  onStop: () => void;
  /** Новый диалог — нужен команде /clear (ST-303). */
  onNewConversation: () => void;
}

export interface Attachment {
  path: string;
  name: string;
  size: number;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

// Нижний composer: поле ввода + рабочая папка, агент/модель, перевод (ST-106), отправка/остановка.
export function Composer({
  conversationId,
  agents,
  selectedAgentId,
  selectedModelId,
  onSelectAgentModel,
  workingDirectory,
  onPickWorkingDirectory,
  translation,
  onTranslationChange,
  running,
  onSend,
  onStop,
  onNewConversation
}: ComposerProps) {
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const draftLoadedFor = useRef<string | null>(null);
  // Поведение Enter (T501-02): Enter отправляет / Enter — новая строка (отправка Ctrl+Enter).
  const enterSendsRef = useRef(true);
  useEffect(() => {
    window.uac.getSetting('ui.enterSends').then((raw) => {
      if (raw !== null) enterSendsRef.current = JSON.parse(raw) === true;
    });
  }, []);
  // Голосовой ввод (ST-401–404): промежуточный текст, вставка в курсор, признак голоса.
  const [voicePartial, setVoicePartial] = useState('');
  const voiceUsedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // T402-04: финальный фрагмент вставляется в позицию курсора, черновик не затирается.
  const insertVoiceText = (text: string) => {
    const el = textareaRef.current;
    const pos = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? pos;
    setDraft((prev) => {
      const before = prev.slice(0, pos);
      const after = prev.slice(end);
      const needSpace = before.length > 0 && !/\s$/.test(before);
      const insertion = (needSpace ? ' ' : '') + text.trim();
      const next = before + insertion + after;
      requestAnimationFrame(() => {
        const caret = (before + insertion).length;
        el?.focus();
        el?.setSelectionRange(caret, caret);
      });
      return next;
    });
    voiceUsedRef.current = true;
  };

  const addFiles = async () => {
    const files = await window.uac.pickFiles();
    if (files.length > 0) {
      setAttachments((prev) => [
        ...prev,
        ...files.filter((f) => !prev.some((p) => p.path === f.path))
      ]);
    }
  };
  // Черновик по диалогу: восстанавливается при переключении и после перезапуска (T204-01/03)
  useEffect(() => {
    const key = conversationId ?? 'new';
    draftLoadedFor.current = null;
    setDraft('');
    window.uac.getSetting(`draft.${key}`).then((raw) => {
      if (raw) setDraft(JSON.parse(raw) as string);
      draftLoadedFor.current = key;
    });
  }, [conversationId]);
  useEffect(() => {
    const key = conversationId ?? 'new';
    if (draftLoadedFor.current !== key) return; // не затираем сохранённый черновик до загрузки
    const timer = setTimeout(() => {
      void window.uac.setSetting(`draft.${key}`, JSON.stringify(draft));
    }, 300);
    return () => clearTimeout(timer);
  }, [draft, conversationId]);
  // Панель редактирования английской версии (T106-07)
  const [enPanelOpen, setEnPanelOpen] = useState(false);
  const [enDraft, setEnDraft] = useState('');
  const [enEdited, setEnEdited] = useState(false);
  const [enLoading, setEnLoading] = useState(false);
  const [enError, setEnError] = useState<string | null>(null);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [deeplKey, setDeeplKey] = useState('');
  const langMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.uac.getSetting('translation.deeplApiKey').then((raw) => {
      if (raw) setDeeplKey(JSON.parse(raw) as string);
    });
  }, []);

  const saveDeeplKey = (value: string) => {
    setDeeplKey(value);
    window.uac.setSetting('translation.deeplApiKey', JSON.stringify(value));
  };

  useEffect(() => {
    if (!langMenuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (!langMenuRef.current?.contains(e.target as Node)) setLangMenuOpen(false);
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, [langMenuOpen]);

  const canSend =
    !running &&
    draft.trim().length > 0 &&
    Boolean(selectedAgentId) &&
    Boolean(selectedModelId) &&
    Boolean(workingDirectory) &&
    !enLoading;

  const refreshTranslation = async (text: string) => {
    setEnLoading(true);
    setEnError(null);
    try {
      const preview = await window.uac.previewTranslation(text);
      if (preview.ok) {
        setEnDraft(preview.englishText);
        setEnEdited(false);
      } else {
        setEnError(preview.message ?? 'Перевод недоступен');
      }
    } finally {
      setEnLoading(false);
    }
  };

  const openEnPanel = () => {
    setEnPanelOpen(true);
    void refreshTranslation(draft.trim());
  };

  // Slash-команды (ST-303): меню при вводе '/', клавиатурная навигация, результат выполнения.
  const [slashIndex, setSlashIndex] = useState(0);
  const [commandResult, setCommandResult] = useState<{ ok: boolean; text: string } | null>(null);
  const slashQuery = draft.startsWith('/') ? draft.slice(1) : null;
  const slashItems = slashQuery !== null ? filterCommands(slashQuery) : [];
  const slashOpen = slashQuery !== null && slashItems.length > 0;

  const slashContext = (): SlashContext => ({
    conversationId,
    agents,
    selectedAgentId,
    selectedModelId,
    workingDirectory,
    translation,
    onTranslationChange,
    onPickWorkingDirectory,
    onNewConversation,
    running,
    onStop,
    onSend: (text: string) => onSend(text)
  });

  const runSlashCommand = async (index: number) => {
    const command = slashItems[index];
    if (!command) return;
    setDraft('');
    const blocked = command.availability(slashContext());
    // T303-06: недоступная команда не исполняется и не отображается как успех.
    if (blocked) {
      setCommandResult({ ok: false, text: `${command.title}: ${blocked}` });
      return;
    }
    try {
      const text = await command.run(slashContext());
      setCommandResult({ ok: true, text: `${command.title}: ${text}` });
    } catch (e) {
      setCommandResult({ ok: false, text: `${command.title}: ошибка — ${(e as Error).message}` });
    }
  };

  const submit = () => {
    if (!canSend) return;
    // Если пользователь правил английскую версию — отправляем именно её (T106-07)
    const override = enPanelOpen && enEdited && enDraft.trim() ? enDraft.trim() : undefined;
    onSend(
      draft.trim(),
      override,
      attachments.map((a) => a.path),
      voiceUsedRef.current || undefined
    );
    setDraft('');
    setAttachments([]);
    setEnPanelOpen(false);
    setEnDraft('');
    setEnEdited(false);
    voiceUsedRef.current = false;
  };

  const langLabel = translation.enabled
    ? `${SOURCE_LANGUAGES.find((l) => l.id === translation.sourceLanguage)?.label ?? 'Авто'}→EN`
    : 'Перевод: выкл';

  return (
    <div className="composer">
      {commandResult && (
        <div className={`command-result${commandResult.ok ? '' : ' error'}`} role="status">
          <span className="command-result-text">{commandResult.text}</span>
          <button
            className="attachment-remove"
            title="Скрыть"
            onClick={() => setCommandResult(null)}
          >
            ✕
          </button>
        </div>
      )}
      {slashOpen && (
        <div className="slash-menu" role="listbox" aria-label="Команды">
          {slashItems.map((c, i) => {
            const blocked = c.availability(slashContext());
            return (
              <button
                key={c.id}
                role="option"
                aria-selected={i === slashIndex}
                aria-disabled={Boolean(blocked)}
                className={`slash-item${i === slashIndex ? ' active' : ''}${blocked ? ' blocked' : ''}`}
                onMouseEnter={() => setSlashIndex(i)}
                onClick={() => void runSlashCommand(i)}
              >
                <span className="slash-icon">{c.icon}</span>
                <span className="slash-title">{c.title}</span>
                <span className="slash-category">{c.category}</span>
                <span className="slash-desc">{blocked ?? c.description}</span>
              </button>
            );
          })}
        </div>
      )}
      {attachments.length > 0 && (
        <div className="attachment-list">
          {attachments.map((a) => (
            <span key={a.path} className="attachment-chip" title={a.path}>
              📎 {a.name} · {formatSize(a.size)}
              <button
                className="attachment-remove"
                title="Убрать вложение"
                onClick={() => setAttachments((prev) => prev.filter((p) => p.path !== a.path))}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {enPanelOpen && (
        <div className="en-panel">
          <div className="en-panel-header">
            <span>Английская версия — уйдёт агенту{enEdited ? ' (изменена вручную)' : ''}</span>
            <div>
              <button
                className="toolbar-button"
                disabled={enLoading}
                onClick={() => void refreshTranslation(draft.trim())}
                title="Перевести заново"
              >
                ⟳ Перевести заново
              </button>
              <button
                className="toolbar-button"
                onClick={() => setEnPanelOpen(false)}
                title="Скрыть"
              >
                ✕
              </button>
            </div>
          </div>
          {enLoading ? (
            <div className="en-panel-loading">Переводим…</div>
          ) : (
            <textarea
              className="en-panel-text"
              value={enDraft}
              onChange={(e) => {
                setEnDraft(e.target.value);
                setEnEdited(true);
              }}
            />
          )}
          {enError && <div className="en-panel-error">{enError}</div>}
        </div>
      )}
      {!translation.enabled && (
        <div className="translation-off-hint">
          Перевод выключен — агент получит текст как есть: «{draft.trim().slice(0, 80) || '…'}»
        </div>
      )}
      {voicePartial && (
        <div className="voice-partial" title="Промежуточный результат распознавания">
          🎤 <i>{voicePartial}…</i>
        </div>
      )}
      <textarea
        ref={textareaRef}
        className="composer-input"
        placeholder={
          workingDirectory
            ? 'Сообщение… (Enter — отправить, Shift+Enter — новая строка)'
            : 'Сначала выберите папку проекта (кнопка 📁 ниже) — агент будет работать в ней'
        }
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setSlashIndex(0);
        }}
        onKeyDown={(e) => {
          if (slashOpen) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSlashIndex((i) => (i + 1) % slashItems.length);
              return;
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSlashIndex((i) => (i - 1 + slashItems.length) % slashItems.length);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setDraft('');
              return;
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              void runSlashCommand(slashIndex);
              return;
            }
          }
          if (e.key === 'Enter' && (enterSendsRef.current ? !e.shiftKey : e.ctrlKey)) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="composer-toolbar">
        <button
          className={`toolbar-button workdir${workingDirectory ? '' : ' required'}`}
          onClick={onPickWorkingDirectory}
          title={
            workingDirectory
              ? `Рабочая папка: ${workingDirectory} (нажмите, чтобы сменить)`
              : 'Выберите рабочую папку проекта — агент будет работать в ней (обязательно)'
          }
        >
          📁 {workingDirectory ? shortPath(workingDirectory) : 'Папка проекта…'}
        </button>
        <button
          className={`toolbar-button${attachments.length > 0 ? '' : ' off'}`}
          title="Прикрепить файлы к сообщению"
          disabled={running}
          onClick={() => void addFiles()}
        >
          📎 {attachments.length > 0 ? attachments.length : ''}
        </button>
        <McpPopover conversationId={conversationId} />
        <PermissionsPopover conversationId={conversationId} workingDirectory={workingDirectory} />
        <AgentModelPicker
          agents={agents}
          selectedAgentId={selectedAgentId}
          selectedModelId={selectedModelId}
          onSelect={onSelectAgentModel}
        />
        <div className="lang-menu" ref={langMenuRef}>
          <button
            className={`toolbar-button${translation.enabled ? '' : ' off'}`}
            onClick={() => setLangMenuOpen((v) => !v)}
            title="Настройки перевода запроса"
          >
            {langLabel}
          </button>
          {langMenuOpen && (
            <div className="lang-menu-popover">
              <label className="lang-menu-toggle">
                <input
                  type="checkbox"
                  checked={translation.enabled}
                  onChange={(e) =>
                    onTranslationChange({ ...translation, enabled: e.target.checked })
                  }
                />
                Переводить запрос на английский
              </label>
              <label className="lang-menu-toggle">
                <input
                  type="checkbox"
                  checked={translation.codeComments}
                  onChange={(e) =>
                    onTranslationChange({ ...translation, codeComments: e.target.checked })
                  }
                />
                Переводить комментарии в коде
              </label>
              <div className="lang-menu-title">DeepL API-ключ (необязательно)</div>
              <input
                className="lang-menu-key"
                type="password"
                placeholder="500 тыс. символов/мес бесплатно"
                defaultValue={deeplKey}
                onBlur={(e) => saveDeeplKey(e.target.value.trim())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
              />
              <div className="lang-menu-title">Язык оригинала</div>
              {SOURCE_LANGUAGES.map((l) => (
                <button
                  key={l.id}
                  className={`lang-menu-item${translation.sourceLanguage === l.id ? ' active' : ''}`}
                  onClick={() => {
                    onTranslationChange({ ...translation, sourceLanguage: l.id });
                    setLangMenuOpen(false);
                  }}
                >
                  {l.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {translation.enabled && (
          <button
            className="toolbar-button"
            disabled={draft.trim().length === 0 || running}
            onClick={() => (enPanelOpen ? setEnPanelOpen(false) : openEnPanel())}
            title="Показать и отредактировать английскую версию перед отправкой"
          >
            EN ⤳
          </button>
        )}
        <div className="spacer" />
        <VoiceButton disabled={running} onInsert={insertVoiceText} onPartial={setVoicePartial} />
        {running ? (
          <button className="toolbar-button send" onClick={onStop} title="Остановить">
            ■ Стоп
          </button>
        ) : (
          <button
            className="toolbar-button send"
            disabled={!canSend}
            onClick={submit}
            title="Отправить"
          >
            Отправить
          </button>
        )}
      </div>
    </div>
  );
}
