// Реестр slash-команд (ST-303): категории, доступность по возможностям агента,
// исполнение с фактическим результатом (T303-05/06).
import type { AgentCapabilities, AgentMetadata } from '../../shared/agent-contract';
import type { TranslationUiSettings } from './components/Composer';

export interface SlashContext {
  conversationId: string | null;
  agents: { metadata: AgentMetadata; capabilities: AgentCapabilities }[];
  selectedAgentId: string | null;
  selectedModelId: string | null;
  workingDirectory: string | null;
  translation: TranslationUiSettings;
  onTranslationChange: (next: TranslationUiSettings) => void;
  onPickWorkingDirectory: () => void;
  onNewConversation: () => void;
  running: boolean;
  onStop: () => void;
  /** Отправка сообщения агенту — нужна команде /init (ST-304). */
  onSend: (text: string) => void;
}

export interface SlashCommand {
  id: string;
  title: string;
  category: string;
  description: string;
  icon: string;
  /** null — доступна всегда; строка — причина недоступности. */
  availability(ctx: SlashContext): string | null;
  run(ctx: SlashContext): Promise<string>;
}

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    id: 'project',
    title: '/project',
    category: 'Проект',
    description: 'Выбрать или сменить рабочую папку проекта',
    icon: '📁',
    availability: () => null,
    run: async (ctx) => {
      ctx.onPickWorkingDirectory();
      return 'Открыл выбор папки проекта';
    }
  },
  {
    id: 'init',
    title: '/init',
    category: 'Проект',
    description: 'Инициализировать проект: агент просканирует код и создаст AGENTS.md',
    icon: '🛠',
    availability: (ctx) => {
      if (ctx.running) return 'Дождитесь завершения текущего запроса';
      if (!ctx.workingDirectory) return 'Сначала выберите рабочую папку (/project)';
      if (!ctx.selectedAgentId || !ctx.selectedModelId) return 'Сначала выберите агента и модель';
      return null;
    },
    run: async (ctx) => {
      ctx.onSend(
        'Initialize this project for AI-assisted development: scan the repository structure, read the key files (package.json, configs, entry points), and create a concise AGENTS.md at the project root describing the purpose, tech stack, directory layout, and the exact commands to build, run and test the project.'
      );
      return 'Запрос на инициализацию проекта отправлен агенту';
    }
  },
  {
    id: 'agent',
    title: '/agent',
    category: 'Агент',
    description: 'Показать текущего агента и модель',
    icon: '🤖',
    availability: (ctx) => (ctx.selectedAgentId ? null : 'Агент не выбран'),
    run: async (ctx) =>
      `Агент: ${ctx.selectedAgentId}, модель: ${ctx.selectedModelId ?? 'по умолчанию'}`
  },
  {
    id: 'model',
    title: '/model',
    category: 'Агент',
    description: 'Сменить модель (через пикер в панели снизу)',
    icon: '🎛',
    availability: (ctx) => {
      const agent = ctx.agents.find((a) => a.metadata.id === ctx.selectedAgentId);
      if (!agent) return 'Агент не выбран';
      return agent.capabilities.modelSelection ? null : 'Агент не поддерживает выбор модели';
    },
    run: async () => 'Выберите модель в пикере рядом с полем ввода'
  },
  {
    id: 'clear',
    title: '/clear',
    category: 'Диалог',
    description: 'Начать новый диалог',
    icon: '✨',
    availability: (ctx) => (ctx.running ? 'Дождитесь завершения запроса или остановите его' : null),
    run: async (ctx) => {
      ctx.onNewConversation();
      return 'Новый диалог создан';
    }
  },
  {
    id: 'export',
    title: '/export',
    category: 'Диалог',
    description: 'Экспортировать диалог в Markdown',
    icon: '⤓',
    availability: (ctx) => (ctx.conversationId ? null : 'Нет активного диалога для экспорта'),
    run: async (ctx) => {
      const result = await window.uac.exportConversation(ctx.conversationId!);
      return result.ok
        ? `Экспортировано: ${result.path}`
        : `Экспорт не выполнен: ${result.message}`;
    }
  },
  {
    id: 'translate',
    title: '/translate',
    category: 'Перевод',
    description: 'Включить/выключить перевод запросов на английский',
    icon: '🌐',
    availability: () => null,
    run: async (ctx) => {
      ctx.onTranslationChange({ ...ctx.translation, enabled: !ctx.translation.enabled });
      return `Перевод запросов: ${ctx.translation.enabled ? 'выключен' : 'включён'}`;
    }
  },
  {
    id: 'stop',
    title: '/stop',
    category: 'Система',
    description: 'Остановить выполняющийся запрос',
    icon: '⏹',
    availability: (ctx) => (ctx.running ? null : 'Нет выполняющегося запроса'),
    run: async (ctx) => {
      ctx.onStop();
      return 'Запрос остановлен';
    }
  },
  {
    id: 'permissions',
    title: '/permissions',
    category: 'Права',
    description: 'Показать эффективные права агента',
    icon: '🛡',
    availability: () => null,
    run: async (ctx) => {
      const items = await window.uac.permissionsResolve(ctx.conversationId, ctx.workingDirectory);
      return items
        .map((p) => `${p.effective === 'allow' ? '✓' : '✕'} ${p.label} (${p.source})`)
        .join('\n');
    }
  },
  {
    id: 'context',
    title: '/context',
    category: 'Контекст',
    description: 'Показать рабочую папку и состояние контекста',
    icon: '📂',
    availability: () => null,
    run: async (ctx) =>
      ctx.workingDirectory
        ? `Рабочая папка: ${ctx.workingDirectory}`
        : 'Рабочая папка не выбрана — агент не запустится (/project)'
  },
  {
    id: 'help',
    title: '/help',
    category: 'Система',
    description: 'Список доступных команд',
    icon: '❓',
    availability: () => null,
    run: async (ctx) => {
      const lines = SLASH_COMMANDS.map((c) => {
        const blocked = c.availability(ctx);
        return `${c.title} — ${c.description}${blocked ? ` (недоступна: ${blocked})` : ''}`;
      });
      return lines.join('\n');
    }
  }
];

export function filterCommands(query: string): SlashCommand[] {
  const q = query.toLowerCase();
  return SLASH_COMMANDS.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      c.id.includes(q) ||
      c.description.toLowerCase().includes(q) ||
      c.category.toLowerCase().includes(q)
  );
}
