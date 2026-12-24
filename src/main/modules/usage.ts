// Модуль лимитов (ST-405/406): единый формат данных об использовании.
// Источники: provider_exact (провайдер), local_estimate (сумма событий диалога),
// unavailable — без выдуманных нулей и процентов.
import { randomUUID } from 'node:crypto';
import type { Storage } from './storage';
import { adapterRegistry } from './agents/registry';
import type { AgentUsageInfo } from '../../shared/agent-contract';

export interface UsageView {
  /** provider_exact | local_estimate | unavailable (T406-01). */
  source: 'provider_exact' | 'local_estimate' | 'unavailable';
  /** Локальный расход текущего диалога по событиям (всегда считается, T406-02). */
  conversation: { input: number; output: number } | null;
  provider: AgentUsageInfo | null;
  capturedAt: string;
}

export class UsageModule {
  constructor(private readonly storage: Storage) {}

  async getUsage(agentId: string | null, conversationId: string | null): Promise<UsageView> {
    const conversation = conversationId ? this.storage.conversationTokens(conversationId) : null;

    let provider: AgentUsageInfo | null = null;
    if (agentId) {
      const adapter = adapterRegistry.get(agentId);
      try {
        provider = (await adapter?.getUsageInfo?.()) ?? null;
      } catch {
        provider = null;
      }
    }

    // Остаток провайдера считаем только при подтверждённом общем лимите (T406-05) —
    // адаптеры это гарантируют контрактом AgentUsageInfo.
    const source: UsageView['source'] =
      provider?.source === 'provider_exact'
        ? 'provider_exact'
        : conversation
          ? 'local_estimate'
          : 'unavailable';

    const view: UsageView = {
      source,
      conversation,
      provider,
      capturedAt: new Date().toISOString()
    };

    // История снимков для отладки (T406-06); гарантируем строку connection (FK).
    try {
      const connectionId = agentId ?? 'unknown';
      if (!this.storage.getConnection(connectionId)) {
        this.storage.createConnection({
          id: connectionId,
          agentId: agentId ?? 'unknown',
          name: agentId ?? 'unknown',
          secretRef: null,
          baseUrl: null,
          defaultModelId: null,
          workingDirectory: null,
          requestParamsJson: null,
          timeoutMs: null
        });
      }
      this.storage.saveUsageSnapshot({
        connectionId,
        conversationId,
        source,
        tokensUsed: conversation ? conversation.input + conversation.output : null,
        tokensRemaining: provider?.tokensRemaining ?? null,
        requestsLimit: provider?.requestsLimit ?? null,
        requestsRemaining: provider?.requestsRemaining ?? null,
        resetsAt: provider?.resetsAt ?? null
      });
    } catch {
      // snapshots — отладочная история, сбой записи не мешает отображению
    }
    return view;
  }

  history(limit = 10) {
    return this.storage.listUsageSnapshots(limit).map((s) => ({
      ...s,
      // В journal не попадает ничего лишнего — только показатели и время.
      id: s.id || randomUUID()
    }));
  }
}
