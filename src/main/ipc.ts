// IPC-слой main-процесса. Renderer общается только через эти обработчики (preload).
import { ipcMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { adapterRegistry } from './modules/agents/registry';
import type { RequestManager, SendRequestParams } from './request-manager';
import type { Storage } from './modules/storage';
import type { McpModule } from './modules/mcp';
import type { McpServerInput } from '../shared/mcp';
import type { PermissionModule } from './modules/permissions';
import type { Permission } from '../shared/entities';
import type { UsageModule } from './modules/usage';

export function registerIpcHandlers(
  storage: Storage,
  requests: RequestManager,
  mcp: McpModule,
  permissions: PermissionModule,
  usage: UsageModule
): void {
  // Список агентов с метаданными и возможностями
  ipcMain.handle('agents:list', () =>
    adapterRegistry.list().map((a) => ({
      metadata: a.metadata(),
      capabilities: a.capabilities()
    }))
  );

  ipcMain.handle('agents:check', async (_e, agentId: string) => {
    const adapter = adapterRegistry.get(agentId);
    if (!adapter) {
      return { ok: false, message: `Неизвестный агент: ${agentId}` };
    }
    return adapter.checkConnection();
  });

  // Модели: динамически от агента + кэш в БД + пользовательские (manual)
  ipcMain.handle('agents:models', async (_e, agentId: string, connectionId: string | null) => {
    const adapter = adapterRegistry.get(agentId);
    if (!adapter) {
      return { ok: false as const, message: `Неизвестный агент: ${agentId}`, models: [] };
    }
    try {
      const fresh = await adapter.listModels();
      if (connectionId) {
        for (const m of fresh) {
          storage.upsertModel({
            id: `${connectionId}:${m.id}`,
            connectionId,
            externalId: m.id,
            displayName: m.displayName,
            source: 'provider',
            capabilitiesJson: JSON.stringify({
              capabilities: m.capabilities,
              contextWindow: m.contextWindow
            }),
            contextWindow: m.contextWindow,
            isAvailable: true
          });
        }
      }
      return { ok: true as const, models: fresh };
    } catch (e) {
      // fallback: кэшированные и пользовательские модели из БД
      const cached = connectionId ? storage.listModels(connectionId) : [];
      return {
        ok: false as const,
        message: `Список моделей не обновлён: ${(e as Error).message}. Показаны сохранённые.`,
        models: cached.map((m) => ({
          id: m.externalId,
          displayName: m.displayName,
          contextWindow: m.contextWindow,
          capabilities: [] as string[],
          source: m.source
        }))
      };
    }
  });

  // Пользовательская модель (ручной ввод идентификатора)
  ipcMain.handle('agents:addManualModel', (_e, connectionId: string, modelId: string) => {
    storage.upsertModel({
      id: `${connectionId}:${modelId}`,
      connectionId,
      externalId: modelId,
      displayName: null,
      source: 'manual',
      capabilitiesJson: null,
      contextWindow: null,
      isAvailable: true
    });
    return { ok: true };
  });

  // Настройки (выбранные агент/модель и прочее)
  ipcMain.handle('settings:get', (_e, key: string) => storage.getSetting(key)?.valueJson ?? null);
  ipcMain.handle('settings:set', (_e, key: string, valueJson: string) => {
    storage.setSetting(key, valueJson);
    return { ok: true };
  });

  // Диалоги
  ipcMain.handle(
    'conversations:create',
    (_e, input: { title: string; agentId?: string; modelId?: string; workingDirectory?: string }) =>
      storage.createConversation(input)
  );
  ipcMain.handle('conversations:search', (_e, query: string, agentId: string | null) =>
    storage.searchConversations(query, agentId)
  );
  ipcMain.handle('conversations:list', () => storage.listConversations());
  ipcMain.handle('conversations:rename', (_e, id: string, title: string) => {
    storage.renameConversation(id, title);
    return { ok: true };
  });
  ipcMain.handle('conversations:pin', (_e, id: string, pinned: boolean) => {
    storage.setConversationPinned(id, pinned);
    return { ok: true };
  });
  ipcMain.handle('conversations:delete', (_e, id: string) => {
    requests.cancelAllForConversation(id);
    storage.deleteConversation(id);
    return { ok: true };
  });

  // Экспорт диалога в Markdown (T206-06): все языковые версии, без секретов.
  ipcMain.handle('conversations:export', async (_e, id: string) => {
    const conversation = storage.getConversation(id);
    if (!conversation) return { ok: false as const, message: 'Диалог не найден' };
    const { dialog } = await import('electron');
    const result = await dialog.showSaveDialog({
      title: 'Экспорт диалога',
      defaultPath: `${(conversation.title || 'dialog').slice(0, 50)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    });
    if (result.canceled || !result.filePath) return { ok: false as const, message: 'Отменено' };

    const lines: string[] = [
      `# ${conversation.title || 'Диалог'}`,
      '',
      `_Экспортировано ${new Date().toLocaleString('ru-RU')}_`,
      ''
    ];
    for (const m of storage.listMessages(id)) {
      const versions = storage.listMessageVersions(m.id);
      const original = versions.find((v) => v.kind === 'original');
      const english = versions.find((v) => v.kind === 'english' && v.translationStatus === 'done');
      const translation = versions.find(
        (v) => v.kind === 'translation' && v.translationStatus === 'done'
      );
      const who = m.role === 'user' ? '👤 Пользователь' : `🤖 ${m.agentId ?? 'Агент'}`;
      const status = m.status === 'completed' ? '' : ` _(статус: ${m.status})_`;
      lines.push(`## ${who} — ${m.createdAt}${status}`, '');
      if (original) lines.push(original.text, '');
      if (english && english.text !== original?.text) {
        lines.push('**EN (отправлено агенту):**', '', english.text, '');
      }
      if (translation) {
        lines.push('**Перевод:**', '', translation.text, '');
      }
    }
    const { writeFileSync } = await import('node:fs');
    writeFileSync(result.filePath, lines.join('\n'), 'utf-8');
    return { ok: true as const, path: result.filePath };
  });
  ipcMain.handle('conversations:messages', (_e, conversationId: string) => {
    const messages = storage.listMessages(conversationId);
    return messages.map((m) => ({
      ...m,
      versions: storage.listMessageVersions(m.id)
    }));
  });

  // Языковые версии одного сообщения (ST-109)
  ipcMain.handle('messages:versions', (_e, messageId: string) =>
    storage.listMessageVersions(messageId)
  );

  // Жизненный цикл запроса (ST-105)
  ipcMain.handle('request:send', (_e, params: SendRequestParams) => requests.send(params));

  // Системная запись в историю диалога (ST-304): смена проекта и др. операции.
  ipcMain.handle('conversations:systemNote', (_e, conversationId: string, text: string) => {
    if (!storage.getConversation(conversationId)) {
      return { ok: false as const, message: 'Диалог не найден' };
    }
    storage.saveMessageWithVersions(
      {
        id: randomUUID(),
        conversationId,
        role: 'system',
        agentId: null,
        modelExternalId: null,
        requestId: null,
        sessionId: null,
        status: 'completed',
        errorJson: null,
        tokensInput: null,
        tokensOutput: null,
        costMicros: null,
        attachmentsJson: '[]',
        viaVoice: false
      },
      [{ kind: 'original', text, language: null }]
    );
    return { ok: true as const };
  });
  ipcMain.handle('request:cancel', (_e, requestId: string) => requests.cancel(requestId));

  // Предпросмотр перевода черновика (ST-106)
  ipcMain.handle('translation:preview', (_e, text: string) => requests.previewTranslation(text));

  // Повторный перевод сообщения (T107-04/ST-109)
  ipcMain.handle('translation:retry', (_e, messageId: string) =>
    requests.retryTranslation(messageId)
  );

  // Заготовка id диалога без создания записи (диалог материализуется с первым сообщением)
  ipcMain.handle('conversations:draftId', () => randomUUID());

  // MCP-серверы (ST-301/302): UI получает только маскированное представление без секретов.
  ipcMain.handle('mcp:list', () => mcp.list());
  ipcMain.handle('mcp:upsert', (_e, input: McpServerInput) => mcp.upsert(input));
  ipcMain.handle('mcp:delete', (_e, id: string) => {
    mcp.remove(id);
    return { ok: true };
  });
  ipcMain.handle('mcp:setEnabled', (_e, id: string, enabled: boolean) => {
    mcp.setEnabled(id, enabled);
    return { ok: true };
  });
  ipcMain.handle('mcp:check', (_e, id: string) => mcp.check(id));
  ipcMain.handle(
    'conversations:setMcpServers',
    (_e, conversationId: string, serverIds: string[]) => {
      const conversation = storage.getConversation(conversationId);
      if (!conversation) return { ok: false as const, message: 'Диалог не найден' };
      storage.updateConversationMcpServers(conversationId, serverIds);
      return { ok: true as const };
    }
  );

  // Права (ST-305): эффективные решения с областями + установка решения.
  ipcMain.handle(
    'permissions:resolve',
    (_e, conversationId: string | null, projectDir: string | null) =>
      permissions.resolve(conversationId, projectDir)
  );
  ipcMain.handle(
    'permissions:set',
    (
      _e,
      scope: 'global' | 'project' | 'conversation',
      scopeRef: string | null,
      action: Permission['action'],
      decision: 'allow' | 'deny'
    ) => {
      permissions.set(scope, scopeRef, action, decision);
      return { ok: true };
    }
  );

  // Лимиты (ST-405/406): единый вид + история снимков
  ipcMain.handle('usage:get', (_e, agentId: string | null, conversationId: string | null) =>
    usage.getUsage(agentId, conversationId)
  );
  ipcMain.handle('usage:history', (_e, limit?: number) => usage.history(limit));

  // Приватность (T502-06): очистка данных по явному действию пользователя
  ipcMain.handle('privacy:clearConversations', () => {
    storage.deleteAllConversations();
    return { ok: true };
  });
  ipcMain.handle('privacy:clearSecrets', () => {
    storage.deleteAllSecrets();
    storage.setSetting('translation.deeplApiKey', 'null');
    return { ok: true };
  });
}
