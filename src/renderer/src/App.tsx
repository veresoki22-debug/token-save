import { useCallback, useEffect, useRef, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { MessageArea } from './components/MessageArea';
import { Composer, type TranslationUiSettings } from './components/Composer';
import { StatusBar } from './components/StatusBar';
import { Onboarding } from './components/Onboarding';
import { SettingsModal } from './components/SettingsModal';
import { perfMetrics } from './perf/metrics';
import { useChat } from './hooks/useChat';
import type { AgentCapabilities, AgentMetadata } from '../../shared/agent-contract';
import type { Conversation } from '../../shared/entities';

const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 480;

type AgentEntry = { metadata: AgentMetadata; capabilities: AgentCapabilities };

export function App() {
  const [sidebarWidth, setSidebarWidth] = useState(280);
  const [agents, setAgents] = useState<AgentEntry[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [workingDirectory, setWorkingDirectory] = useState<string | null>(null);
  const [translation, setTranslation] = useState<TranslationUiSettings>({
    enabled: true,
    sourceLanguage: 'auto',
    codeComments: false
  });
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const dragging = useRef(false);

  useEffect(() => {
    perfMetrics.start();
    perfMetrics.countRender();
    // Доступ к снимку метрик для нагрузочной проверки (ST-506), содержимого сообщений здесь нет.
    (window as unknown as { __perf: typeof perfMetrics }).__perf = perfMetrics;
  }, []);

  // Внешний вид при старте (ST-501/503): тема, шрифт, компактность — до первого кадра.
  useEffect(() => {
    Promise.all([
      window.uac.getSetting('ui.theme'),
      window.uac.getSetting('ui.fontSize'),
      window.uac.getSetting('ui.compact')
    ]).then(([theme, size, compact]) => {
      document.body.dataset.theme = theme ? (JSON.parse(theme) as string) : 'dark';
      document.body.style.setProperty(
        '--app-font-size',
        `${size ? (JSON.parse(size) as number) : 14}px`
      );
      document.body.classList.toggle('compact', compact !== null && JSON.parse(compact) === true);
    });
  }, []);

  // Глобальные shortcuts (T505-02): Ctrl+N — новый диалог, Ctrl+K — поиск.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && e.code === 'KeyN') {
        e.preventDefault();
        newConversationRef.current?.();
      }
      if (e.ctrlKey && e.code === 'KeyK') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('.sidebar-search-input')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Загрузка агентов и восстановление последнего выбора (T104-06)
  useEffect(() => {
    window.uac.listAgents().then(async (list) => {
      setAgents(list);
      const [agent, model, workdir, trEnabled, trSource, trComments, obDone] = await Promise.all([
        window.uac.getSetting('ui.selectedAgent'),
        window.uac.getSetting('ui.selectedModel'),
        window.uac.getSetting('ui.workingDirectory'),
        window.uac.getSetting('translation.enabled'),
        window.uac.getSetting('translation.sourceLanguage'),
        window.uac.getSetting('translation.codeComments'),
        window.uac.getSetting('ui.onboardingDone')
      ]);
      // Первый запуск: мастер настройки (ST-112), пока пользователь его не прошёл/не пропустил
      if (obDone === null) setOnboardingOpen(true);
      if (agent) setSelectedAgentId(JSON.parse(agent));
      if (model) setSelectedModelId(JSON.parse(model));
      if (workdir) setWorkingDirectory(JSON.parse(workdir));
      setTranslation({
        enabled: trEnabled === null ? true : JSON.parse(trEnabled) === true,
        sourceLanguage: trSource ? (JSON.parse(trSource) as string) : 'auto',
        codeComments: trComments !== null && JSON.parse(trComments) === true
      });
    });
  }, []);

  const onTranslationChange = useCallback((next: TranslationUiSettings) => {
    setTranslation(next);
    window.uac.setSetting('translation.enabled', JSON.stringify(next.enabled));
    window.uac.setSetting('translation.sourceLanguage', JSON.stringify(next.sourceLanguage));
    window.uac.setSetting('translation.codeComments', JSON.stringify(next.codeComments));
  }, []);

  // Рефы синхронизируются ниже (после useChat) — нужны колбэку выбора папки,
  // объявленному до useChat по порядку хуков.
  const workingDirectoryRef = useRef<string | null>(null);
  const conversationIdRef = useRef<string | null>(null);
  const loadConversationRef = useRef<((id: string) => Promise<void>) | null>(null);
  const newConversationRef = useRef<(() => void) | null>(null);

  const onPickWorkingDirectory = useCallback(async () => {
    const dir = await window.uac.pickWorkingDirectory();
    if (dir) {
      // ST-304: смена проекта фиксируется системной записью в истории активного диалога.
      const prev = workingDirectoryRef.current;
      const convId = conversationIdRef.current;
      if (prev !== dir && convId) {
        void window.uac
          .addSystemNote(convId, `Рабочая папка изменена: ${prev ?? '—'} → ${dir}`)
          .then(() => void loadConversationRef.current?.(convId));
      }
      setWorkingDirectory(dir);
      window.uac.setSetting('ui.workingDirectory', JSON.stringify(dir));
    }
  }, []);

  const onSelectAgentModel = useCallback((agentId: string, modelId: string) => {
    setSelectedAgentId(agentId);
    setSelectedModelId(modelId);
    window.uac.setSetting('ui.selectedAgent', JSON.stringify(agentId));
    window.uac.setSetting('ui.selectedModel', JSON.stringify(modelId));
  }, []);

  const finishOnboarding = useCallback(
    (result: {
      agentId: string | null;
      modelId: string | null;
      workingDirectory: string | null;
      translationEnabled: boolean;
    }) => {
      if (result.agentId && result.modelId) onSelectAgentModel(result.agentId, result.modelId);
      if (result.workingDirectory) {
        setWorkingDirectory(result.workingDirectory);
        window.uac.setSetting('ui.workingDirectory', JSON.stringify(result.workingDirectory));
      }
      setTranslation((t) => ({ ...t, enabled: result.translationEnabled }));
      window.uac.setSetting('ui.onboardingDone', JSON.stringify(true));
      setOnboardingOpen(false);
    },
    [onSelectAgentModel]
  );

  const skipOnboarding = useCallback(() => {
    window.uac.setSetting('ui.onboardingDone', JSON.stringify(true));
    setOnboardingOpen(false);
  }, []);

  const {
    conversationId,
    messages,
    activeRequestId,
    stageLabel,
    send,
    stop,
    loadConversation,
    newConversation,
    regenerate
  } = useChat(selectedAgentId, selectedModelId, workingDirectory);

  useEffect(() => {
    workingDirectoryRef.current = workingDirectory;
    conversationIdRef.current = conversationId;
    loadConversationRef.current = loadConversation;
    newConversationRef.current = newConversation;
  });

  // Список диалогов в сайдбаре; обновляется при создании/изменении диалогов
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const refreshConversations = useCallback(() => {
    window.uac.listConversations().then(setConversations);
  }, []);
  useEffect(refreshConversations, [refreshConversations, conversationId]);

  // Восстановление последнего открытого диалога (T201-05)
  useEffect(() => {
    window.uac.getSetting('ui.selectedConversation').then((raw) => {
      if (raw) void loadConversation(JSON.parse(raw) as string);
    });
    // один раз при старте
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSelectConversation = useCallback(
    (id: string) => {
      void loadConversation(id);
      window.uac.setSetting('ui.selectedConversation', JSON.stringify(id));
    },
    [loadConversation]
  );

  const onResizeStart = useCallback(() => {
    dragging.current = true;
    const onMove = (e: MouseEvent) => {
      if (!dragging.current) return;
      setSidebarWidth(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, e.clientX)));
    };
    const onUp = () => {
      dragging.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  return (
    <div className="app-shell">
      <div className="app-main">
        <div style={{ width: sidebarWidth, display: 'flex', flexShrink: 0 }}>
          <Sidebar
            conversations={conversations}
            selectedId={conversationId}
            onSelect={onSelectConversation}
            onNew={newConversation}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onChanged={refreshConversations}
            onDeletedSelected={newConversation}
          />
        </div>
        <div
          className="sidebar-resizer"
          onMouseDown={onResizeStart}
          role="separator"
          aria-orientation="vertical"
        />
        <div className="chat-area">
          <MessageArea
            messages={messages}
            stageLabel={stageLabel}
            onRegenerate={regenerate}
            running={activeRequestId !== null}
          />
          <Composer
            conversationId={conversationId}
            agents={agents}
            selectedAgentId={selectedAgentId}
            selectedModelId={selectedModelId}
            onSelectAgentModel={onSelectAgentModel}
            workingDirectory={workingDirectory}
            onPickWorkingDirectory={onPickWorkingDirectory}
            translation={translation}
            onTranslationChange={onTranslationChange}
            running={activeRequestId !== null}
            onSend={send}
            onStop={stop}
            onNewConversation={newConversation}
          />
        </div>
      </div>
      <StatusBar
        agentId={selectedAgentId}
        modelId={selectedModelId}
        conversationId={conversationId}
        stageLabel={stageLabel}
        completedCount={messages.filter((m) => m.role === 'assistant' && !m.streaming).length}
      />
      {onboardingOpen && (
        <Onboarding agents={agents} onFinish={finishOnboarding} onSkip={skipOnboarding} />
      )}
      {settingsOpen && (
        <SettingsModal
          translation={translation}
          onTranslationChange={onTranslationChange}
          agentId={selectedAgentId}
          modelId={selectedModelId}
          conversationId={conversationId}
          workingDirectory={workingDirectory}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
