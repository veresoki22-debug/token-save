// Контрактные проверки адаптера (T101-06): обязательный набор для каждого адаптера.
// Это исполняемый harness, а не тестовый файл — вызывается из скриптов проверки
// или из тестов пользователя: runContractChecks(new KimiAdapter()) и т.д.
import {
  checkContractCompatibility,
  type AgentAdapter,
  type AgentEvent
} from '../../../shared/agent-contract';

export interface ContractCheckResult {
  name: string;
  ok: boolean;
  detail?: string;
}

const IDS = {
  conversationId: 'contract-conversation',
  messageId: 'contract-message',
  requestId: 'contract-request'
};

export async function runContractChecks(adapter: AgentAdapter): Promise<ContractCheckResult[]> {
  const results: ContractCheckResult[] = [];
  const check = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, detail });
  };
  const fail = (name: string, e: unknown) => {
    results.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
  };

  // 1. Метаданные и версия контракта (T101-07)
  try {
    const meta = adapter.metadata();
    check('metadata: id и name заданы', Boolean(meta.id && meta.name));
    const compat = checkContractCompatibility(adapter);
    check('metadata: версия контракта совместима', compat.ok, compat.message);
  } catch (e) {
    fail('metadata', e);
  }

  // 2. Проверка подключения
  try {
    const conn = await adapter.checkConnection();
    check(
      'checkConnection: возвращает структуру результата',
      typeof conn.ok === 'boolean',
      conn.message
    );
  } catch (e) {
    fail('checkConnection', e);
  }

  // 3. Модели
  try {
    const models = await adapter.listModels();
    check(
      'listModels: массив с id у каждой модели',
      Array.isArray(models) && models.every((m) => m.id)
    );
  } catch (e) {
    fail('listModels', e);
  }

  // 4. Сессия + полный цикл сообщения
  let sessionId = '';
  try {
    const models = await adapter.listModels();
    const modelId = models[0]?.id ?? 'unknown';
    const session = await adapter.startSession({ conversationId: IDS.conversationId, modelId });
    sessionId = session.sessionId;
    check('startSession: sessionId возвращён', Boolean(sessionId));

    const events: AgentEvent[] = [];
    for await (const event of adapter.sendMessage({
      ...IDS,
      sessionId,
      text: 'Contract check message'
    })) {
      events.push(event);
    }

    const types = events.map((e) => e.type);
    check('sendMessage: первое событие started', types[0] === 'started', types.join(','));
    check(
      'sendMessage: есть терминальное событие',
      types.includes('completed') || types.includes('cancelled') || types.includes('error')
    );
    check(
      'sendMessage: все события несут requestId/conversationId/sessionId/messageId (T101-08)',
      events.every(
        (e) =>
          e.requestId === IDS.requestId &&
          e.conversationId === IDS.conversationId &&
          e.messageId === IDS.messageId &&
          e.sessionId === sessionId
      )
    );
    check(
      'sendMessage: ошибки нормализованы (если были)',
      events
        .filter((e) => e.type === 'error')
        .every((e) => e.type === 'error' && Boolean(e.error.code))
    );
  } catch (e) {
    fail('sendMessage cycle', e);
  } finally {
    if (sessionId) {
      try {
        await adapter.endSession(sessionId);
      } catch {
        // завершение сессии не критично для проверки цикла
      }
    }
  }

  // 5. Отмена (только если заявлена в матрице)
  try {
    if (adapter.capabilities().cancellation) {
      const models = await adapter.listModels();
      const session = await adapter.startSession({
        conversationId: IDS.conversationId,
        modelId: models[0]?.id ?? ''
      });
      const requestId = `${IDS.requestId}-cancel`;
      const iterable = adapter.sendMessage({
        ...IDS,
        requestId,
        sessionId: session.sessionId,
        text: 'Long message to cancel'
      });
      const stream = iterable[Symbol.asyncIterator]();

      const first = await stream.next();
      await adapter.cancel(requestId);
      let lastType = first.value?.type;
      for (;;) {
        const next = await stream.next();
        if (next.done) break;
        lastType = next.value.type;
      }
      check(
        'cancel: поток завершается cancelled, а не completed',
        lastType === 'cancelled',
        `последнее событие: ${lastType}`
      );
      await adapter.endSession(session.sessionId);
    } else {
      check('cancel: пропущено (не заявлено в матрице)', true);
    }
  } catch (e) {
    fail('cancel', e);
  }

  return results;
}

export function formatCheckResults(adapterName: string, results: ContractCheckResult[]): string {
  const lines = results.map(
    (r) => `${r.ok ? '✓' : '✗'} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`
  );
  const failed = results.filter((r) => !r.ok).length;
  return [
    `Контрактные проверки ${adapterName}: ${results.length - failed}/${results.length} пройдено`,
    ...lines
  ].join('\n');
}
