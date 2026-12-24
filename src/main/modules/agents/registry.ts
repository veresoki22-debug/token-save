// Реестр адаптеров агентов. Новые агенты добавляются здесь, без изменений в UI.
import type { AgentAdapter } from '../../../shared/agent-contract';
import { KimiAdapter } from './kimi-adapter';
import { OpenCodeAdapter } from './opencode-adapter';
import { MockAgentAdapter } from './mock-adapter';

export class AdapterRegistry {
  private readonly adapters = new Map<string, AgentAdapter>();

  constructor() {
    this.register(new KimiAdapter());
    this.register(new OpenCodeAdapter());
    // mock — только для разработки UI
    if (process.env.UAC_ENABLE_MOCK === '1' || process.env.NODE_ENV !== 'production') {
      this.register(new MockAgentAdapter());
    }
  }

  private register(adapter: AgentAdapter): void {
    this.adapters.set(adapter.metadata().id, adapter);
  }

  get(agentId: string): AgentAdapter | null {
    return this.adapters.get(agentId) ?? null;
  }

  list(): AgentAdapter[] {
    return [...this.adapters.values()];
  }
}

export const adapterRegistry = new AdapterRegistry();
