// Тестовый адаптер с заранее заданными ответами (T101-05).
// Только для разработки UI и автотестов — не считается реальной интеграцией.
import {
  AGENT_CONTRACT_VERSION,
  noCapabilities,
  type AgentAdapter,
  type AgentCapabilities,
  type AgentEvent,
  type AgentMetadata,
  type AgentModelInfo,
  type AgentSessionConfig,
  type AgentUsageInfo,
  type ConnectionCheckResult,
  type SendMessageParams
} from '../../../shared/agent-contract';

const MOCK_RESPONSE =
  'This is a scripted mock adapter response. It streams word by word, supports cancellation, ' +
  'and never talks to a real model. Use it to develop UI without an agent.';

export class MockAgentAdapter implements AgentAdapter {
  private readonly cancelled = new Set<string>();
  private sessionCounter = 0;

  metadata(): AgentMetadata {
    return {
      id: 'mock',
      name: 'Mock Agent',
      version: '0.0.1',
      contractVersion: AGENT_CONTRACT_VERSION
    };
  }

  capabilities(): AgentCapabilities {
    return {
      ...noCapabilities(),
      streaming: true,
      modelSelection: true,
      cancellation: true,
      sessionResume: true,
      usageInfo: true
    };
  }

  async checkConnection(): Promise<ConnectionCheckResult> {
    return { ok: true };
  }

  async listModels(): Promise<AgentModelInfo[]> {
    return [
      {
        id: 'mock/fast',
        displayName: 'Mock Fast',
        contextWindow: 8192,
        capabilities: [],
        source: 'provider'
      },
      {
        id: 'mock/smart',
        displayName: 'Mock Smart',
        contextWindow: 32768,
        capabilities: [],
        source: 'provider'
      }
    ];
  }

  async startSession(_config: AgentSessionConfig): Promise<{ sessionId: string }> {
    this.sessionCounter += 1;
    return { sessionId: `mock-session-${this.sessionCounter}` };
  }

  async endSession(_sessionId: string): Promise<void> {}

  async *sendMessage(params: SendMessageParams): AsyncIterable<AgentEvent> {
    const base = {
      requestId: params.requestId,
      conversationId: params.conversationId,
      sessionId: params.sessionId,
      messageId: params.messageId
    };

    yield { ...base, type: 'started' };

    const words = MOCK_RESPONSE.split(' ');
    let emitted = 0;
    for (const word of words) {
      if (this.cancelled.has(params.requestId)) {
        this.cancelled.delete(params.requestId);
        yield { ...base, type: 'cancelled' };
        return;
      }
      emitted += word.length + 1;
      yield { ...base, type: 'delta', text: word + ' ' };
      await new Promise((r) => setTimeout(r, 30));
    }

    yield {
      ...base,
      type: 'usage',
      tokensInput: params.text.length,
      tokensOutput: emitted,
      costMicros: null
    };
    yield { ...base, type: 'completed', finishReason: 'stop' };
  }

  async cancel(requestId: string): Promise<void> {
    this.cancelled.add(requestId);
  }

  async getUsageInfo(): Promise<AgentUsageInfo | null> {
    return {
      source: 'provider_exact',
      tokensUsed: 1000,
      tokensRemaining: 99000,
      requestsLimit: null,
      requestsRemaining: null,
      resetsAt: null
    };
  }
}
