import { useCallback, useEffect, useRef, useState } from 'react';
import { createUpdateBatcher } from '../perf/batching';
import type { RequestStatusPayload, TranslationReadyPayload } from '../../../preload/index';

export interface ToolActivity {
  toolCallId: string;
  toolName: string;
  /** Короткое описание: команда, путь файла и т.п. */
  summary: string;
  status: 'running' | 'done' | 'error';
  outputPreview: string | null;
  startedAt: number;
  durationMs: number | null;
}

export interface ChatMessage {
  id: string;
  /** id сообщения в БД (для панели версий и повторного перевода, ST-109). */
  dbId?: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  streaming: boolean;
  /** Продиктовано голосом (T403-06). */
  viaVoice?: boolean;
  status?: string;
  error?: string;
  /** EN-версия запроса, фактически отправленная агенту (показывается под сообщением). */
  enText?: string;
  /** Перевод ответа агента на язык интерфейса (основной текст, оригинал — под ним). */
  translationText?: string;
  /** Причина сбоя перевода этого сообщения (показывается предупреждением). */
  translationFailed?: string;
  /** Что делал агент: команды, правки файлов, чтения (в реальном времени). */
  activities?: ToolActivity[];
  /** Расход токенов, если агент его сообщает (OpenCode — да, Kimi — нет). */
  tokensInput?: number | null;
  tokensOutput?: number | null;
  /** true — цифры оценочные (агент расход не сообщает). */
  tokensEstimated?: boolean;
  /** Пути вложений пользователя (T205). */
  attachments?: string[];
  /** Мета: агент/модель/время (T206-03). */
  agentLabel?: string;
  timeLabel?: string;
}

/** Короткое описание вызова инструмента из его аргументов. */
function summarizeToolInput(inputJson: string | null): string {
  if (!inputJson) return '';
  try {
    const args = JSON.parse(inputJson) as Record<string, unknown>;
    const key = ['command', 'path', 'filePath', 'file_path', 'url', 'pattern', 'query'].find(
      (k) => typeof args[k] === 'string'
    );
    const value = key ? String(args[key]) : Object.values(args).find((v) => typeof v === 'string');
    const s = String(value ?? '');
    return s.length > 120 ? s.slice(0, 120) + '…' : s;
  } catch {
    return '';
  }
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'В очереди…',
  translating_request: 'Переводим запрос…',
  connecting: 'Подключение к агенту…',
  awaiting_response: 'Агент обрабатывает запрос…',
  receiving_response: 'Получаем ответ…',
  tool_running: 'Выполняется инструмент…',
  translating_response: 'Переводим ответ…',
  completed: 'Готово',
  cancelled: 'Отменено',
  error: 'Ошибка'
};

// Состояние одного диалога: отправка, стриминг, отмена, статусы (ST-105).
export function useChat(
  agentId: string | null,
  modelId: string | null,
  workingDirectory: string | null
) {
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [stageLabel, setStageLabel] = useState<string | null>(null);
  const assistantIdRef = useRef<string | null>(null);
  const lastUserIdRef = useRef<string | null>(null);

  // Пакетирование дельт: render не чаще кадра (T005-04)
  const appendDelta = useRef(
    createUpdateBatcher<string>((batch) => {
      const text = batch.join('');
      const id = assistantIdRef.current;
      if (!id) return;
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, text: m.text + text } : m)));
    })
  ).current;

  useEffect(() => {
    const offEvents = window.uac.onAgentEvent((event) => {
      if (event.type === 'delta') {
        appendDelta.push(event.text);
      }
      // Активность агента в реальном времени: старт/завершение инструментов
      if (event.type === 'tool_started' || event.type === 'tool_finished') {
        const id = assistantIdRef.current;
        if (!id) return;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== id) return m;
            const activities = [...(m.activities ?? [])];
            if (event.type === 'tool_started') {
              activities.push({
                toolCallId: event.toolCallId,
                toolName: event.toolName,
                summary: summarizeToolInput(event.inputJson),
                status: 'running',
                outputPreview: null,
                startedAt: Date.now(),
                durationMs: null
              });
            } else {
              const existing = activities.find((a) => a.toolCallId === event.toolCallId);
              if (existing) {
                existing.status = event.isError ? 'error' : 'done';
                existing.durationMs = event.durationMs ?? Date.now() - existing.startedAt;
                existing.outputPreview = event.outputJson
                  ? event.outputJson.split('\n').slice(0, 6).join('\n')
                  : null;
              }
            }
            return { ...m, activities };
          })
        );
      }
      // Расход токенов по запросу
      if (event.type === 'usage') {
        const id = assistantIdRef.current;
        if (id) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id
                ? {
                    ...m,
                    tokensInput: event.tokensInput ?? m.tokensInput,
                    tokensOutput: event.tokensOutput ?? m.tokensOutput,
                    tokensEstimated: event.estimated ?? m.tokensEstimated
                  }
                : m
            )
          );
        }
      }
      // Поток завершился — сбрасываем накопленное до обработки статуса,
      // иначе rAF-гонка теряет финальный текст (баг ST-105).
      if (event.type === 'completed' || event.type === 'cancelled' || event.type === 'error') {
        appendDelta.flush();
      }
    });
    const offStatus = window.uac.onRequestStatus((payload: RequestStatusPayload) => {
      setStageLabel(STATUS_LABELS[payload.status] ?? payload.status);
      if (
        payload.status === 'completed' ||
        payload.status === 'cancelled' ||
        payload.status === 'error'
      ) {
        setActiveRequestId(null);
        const id = assistantIdRef.current;
        if (id) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id
                ? {
                    ...m,
                    streaming: false,
                    status: payload.status,
                    error:
                      payload.status === 'error' ? (payload.message ?? 'Ошибка запроса') : undefined
                  }
                : m
            )
          );
        }
        assistantIdRef.current = null;
        setTimeout(() => setStageLabel(null), 3000);
      }
    });
    const offTranslation = window.uac.onTranslationReady((payload: TranslationReadyPayload) => {
      // Готовая языковая версия: EN под запросом пользователя, перевод ответа агента
      if (payload.role === 'user') {
        const id = lastUserIdRef.current;
        if (id) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === id
                ? payload.failed
                  ? { ...m, translationFailed: payload.failed }
                  : { ...m, enText: payload.text }
                : m
            )
          );
        }
      } else {
        // Поздние события (финальная сверка после completed, повторный перевод)
        // приходят, когда assistantIdRef уже сброшен — ищем по requestId.
        const id = assistantIdRef.current ?? `assistant-${payload.requestId}`;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === id
              ? payload.failed
                ? { ...m, translationFailed: payload.failed }
                : { ...m, translationText: payload.text, translationFailed: undefined }
              : m
          )
        );
      }
    });
    return () => {
      offEvents();
      offStatus();
      offTranslation();
    };
  }, [appendDelta]);

  const send = useCallback(
    async (text: string, englishOverride?: string, attachments?: string[], viaVoice?: boolean) => {
      if (!agentId || !modelId || !workingDirectory || activeRequestId) return;

      let convId = conversationId;
      if (!convId) {
        const conversation = await window.uac.createConversation({
          title: text.slice(0, 60) || 'Вложения',
          agentId,
          modelId,
          workingDirectory
        });
        convId = conversation.id;
        setConversationId(convId);
      }

      const userMessage: ChatMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        text,
        streaming: false,
        attachments,
        viaVoice: viaVoice ?? false
      };
      lastUserIdRef.current = userMessage.id;
      setMessages((prev) => [...prev, userMessage]);

      const { requestId, messageId, assistantMessageId } = await window.uac.sendRequest({
        agentId,
        modelId,
        conversationId: convId,
        text,
        workingDirectory,
        englishOverride,
        attachments,
        viaVoice
      });
      setActiveRequestId(requestId);

      const assistantMessage: ChatMessage = {
        id: `assistant-${requestId}`,
        dbId: assistantMessageId,
        role: 'assistant',
        text: '',
        streaming: true,
        agentLabel: `${agentId} / ${modelId}`,
        timeLabel: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
      };
      assistantIdRef.current = assistantMessage.id;
      setMessages((prev) => [
        ...prev.map((m) => (m.id === userMessage.id ? { ...m, dbId: messageId } : m)),
        assistantMessage
      ]);
    },
    [agentId, modelId, workingDirectory, conversationId, activeRequestId]
  );

  // Загрузка диалога из БД со всеми версиями (ST-109): оригиналы, EN-версии, переводы.
  const loadConversation = useCallback(async (id: string) => {
    const rows = await window.uac.listMessages(id);
    setConversationId(id);
    assistantIdRef.current = null;
    lastUserIdRef.current = null;
    setActiveRequestId(null);
    setMessages(
      rows.map((row) => {
        const original = row.versions.find((v) => v.kind === 'original');
        const english = [...row.versions].reverse().find((v) => v.kind === 'english');
        const translation = [...row.versions].reverse().find((v) => v.kind === 'translation');
        const base: ChatMessage = {
          id: `db-${row.id}`,
          dbId: row.id,
          role: row.role === 'user' ? 'user' : row.role === 'system' ? 'system' : 'assistant',
          text: original?.text ?? '',
          streaming: false,
          viaVoice: row.viaVoice,
          status: row.status,
          tokensInput: row.tokensInput,
          tokensOutput: row.tokensOutput,
          attachments: JSON.parse(row.attachmentsJson || '[]') as string[],
          agentLabel: row.agentId
            ? `${row.agentId}${row.modelExternalId ? ' / ' + row.modelExternalId : ''}`
            : undefined,
          timeLabel: new Date(row.createdAt).toLocaleTimeString('ru-RU', {
            hour: '2-digit',
            minute: '2-digit'
          })
        };
        if (row.role === 'user') {
          if (english && english.translationStatus !== 'failed' && english.text !== base.text) {
            base.enText = english.text;
          }
          if (english?.translationStatus === 'failed') {
            base.translationFailed = 'Перевод запроса не удался';
          }
        } else {
          if (translation?.translationStatus === 'done') {
            base.translationText = translation.text;
          } else if (translation?.translationStatus === 'failed') {
            base.translationFailed = 'Перевод ответа не удался';
          }
        }
        return base;
      })
    );
  }, []);

  const newConversation = useCallback(() => {
    setConversationId(null);
    setMessages([]);
    setActiveRequestId(null);
    assistantIdRef.current = null;
    lastUserIdRef.current = null;
  }, []);

  // Повторная генерация (T109-05): тот же текст пользователя уходит заново,
  // предыдущий ответ не изменяется — новый добавляется ниже.
  const regenerate = useCallback(
    (assistantId: string) => {
      const idx = messages.findIndex((m) => m.id === assistantId);
      const userBefore = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user');
      if (userBefore) void send(userBefore.text);
    },
    [messages, send]
  );

  const stop = useCallback(async () => {
    if (activeRequestId) {
      await window.uac.cancelRequest(activeRequestId);
    }
  }, [activeRequestId]);

  return {
    conversationId,
    messages,
    activeRequestId,
    stageLabel,
    send,
    stop,
    loadConversation,
    newConversation,
    regenerate
  };
}
