// Единый жизненный цикл запроса (ST-105): очередь, статусы, отмена, тайм-ауты,
// correlation ID, сохранение частичных ответов. События уходят в renderer через колбэк.
import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import type { WebContents } from 'electron';
import type { AgentAdapter, AgentEvent } from '../shared/agent-contract';
import type { ExecutionStatus } from '../shared/entities';
import { adapterRegistry } from './modules/agents/registry';
import {
  CachedTranslationProvider,
  DeepLProvider,
  FallbackTranslationProvider,
  GoogleTranslateProvider,
  LingvaProvider,
  MyMemoryProvider,
  TranslationError,
  TranslationService,
  StreamingResponseTranslator,
  detectSourceLanguage,
  type TranslationSettings
} from './modules/translation';
import type { Storage } from './modules/storage';

export interface SendRequestParams {
  agentId: string;
  modelId: string;
  conversationId: string;
  text: string;
  /** Явно выбранная пользователем рабочая папка — процесс агента запускается в ней. */
  workingDirectory: string;
  /**
   * T106-07: вручную отредактированная английская версия из composer.
   * Если задана — автоперевод не выполняется, агент получает именно её.
   */
  englishOverride?: string;
  /** Абсолютные пути вложений, выбранных пользователем (T205-05). */
  attachments?: string[];
  /** Текст продиктован голосом — сохраняем признак, аудио не хранится (T403-06). */
  viaVoice?: boolean;
}

interface ActiveRequest {
  requestId: string;
  messageId: string;
  conversationId: string;
  agentId: string;
  adapter: AgentAdapter;
  sessionId: string;
  accumulated: string;
}

// Лимиты контекста истории для новой сессии (P1)
const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_MESSAGE_CHARS = 800;
const MAX_HISTORY_CONTEXT_CHARS = 6000;

// Системная инструкция агенту (T110-04): отдельным помеченным блоком,
// не смешанная с текстом пользователя.
const AGENT_SYSTEM_INSTRUCTION =
  '[System instruction: Always respond in English, regardless of the conversation language. ' +
  'Preserve code blocks, commands, file paths and structured data untranslated.]';

interface ConversationSession {
  sessionId: string;
  agentId: string;
  modelId: string;
  workingDirectory: string;
}

export class RequestManager {
  /** Внешняя сессия агента на диалог; пересоздаётся при смене агента/модели. */
  private readonly sessions = new Map<string, ConversationSession>();
  private readonly active = new Map<string, ActiveRequest>();
  /** Диалоги с выполняющимся запросом (T111-03) — синхронный анти-дубль. */
  private readonly pendingConversations = new Set<string>();

  constructor(
    private readonly storage: Storage,
    private readonly translation: TranslationService,
    private readonly emit: (channel: string, payload: unknown) => void,
    private readonly mcp?: {
      applyForAgent(
        agentId: string,
        serverIds: string[] | null
      ): { ok: boolean; applied: string[]; message?: string };
    },
    private readonly permissions?: {
      applyForAgent(
        agentId: string,
        conversationId: string | null,
        projectDir: string | null
      ): { ok: boolean; applied: Record<string, string>; message?: string };
    }
  ) {}

  private translationSettings(): TranslationSettings {
    const enabled = this.storage.getSetting('translation.enabled')?.valueJson;
    const sourceLanguage = this.storage.getSetting('translation.sourceLanguage')?.valueJson;
    const codeComments = this.storage.getSetting('translation.codeComments')?.valueJson;
    return {
      enabled: enabled === null || enabled === undefined ? true : JSON.parse(enabled) === true,
      sourceLanguage: sourceLanguage ? (JSON.parse(sourceLanguage) as string) : 'auto',
      translateCodeComments: codeComments ? JSON.parse(codeComments) === true : false
    };
  }

  /** Язык интерфейса для обратного перевода ответа (ST-107). */
  private targetLanguage(): string {
    const raw = this.storage.getSetting('translation.targetLanguage')?.valueJson;
    return raw ? (JSON.parse(raw) as string) : 'ru';
  }

  private status(
    requestId: string,
    conversationId: string,
    status: ExecutionStatus,
    message?: string
  ): void {
    this.emit('request:status', { requestId, conversationId, status, message });
  }

  private agentEvent(event: AgentEvent): void {
    this.emit('agent:event', event);
  }

  /** Готовая языковая версия для UI: EN под запросом, перевод ответа (ST-106/ST-107). */
  private emitTranslation(
    conversationId: string,
    requestId: string,
    messageId: string,
    role: 'user' | 'assistant',
    language: string,
    text: string,
    failed?: string
  ): void {
    this.emit('translation:ready', {
      conversationId,
      requestId,
      messageId,
      role,
      language,
      text,
      failed
    });
  }

  async getOrCreateSession(
    conversationId: string,
    agentId: string,
    modelId: string,
    workingDirectory: string
  ): Promise<{ adapter: AgentAdapter; sessionId: string; isNew: boolean }> {
    const adapter = adapterRegistry.get(agentId);
    if (!adapter) {
      throw new Error(`Неизвестный агент: ${agentId}`);
    }
    const existing = this.sessions.get(conversationId);
    if (
      existing &&
      existing.agentId === agentId &&
      existing.modelId === modelId &&
      existing.workingDirectory === workingDirectory
    ) {
      return { adapter, sessionId: existing.sessionId, isNew: false };
    }
    if (existing) {
      await adapterRegistry.get(existing.agentId)?.endSession(existing.sessionId);
    }
    const { sessionId } = await adapter.startSession({ conversationId, modelId, workingDirectory });
    this.sessions.set(conversationId, { sessionId, agentId, modelId, workingDirectory });
    return { adapter, sessionId, isNew: true };
  }

  /**
   * P1: при смене агента/модели сессия новая и пустая — передаём ей историю диалога
   * контекстом первого сообщения. Берём английские версии, где есть (агенты работают на EN).
   */
  private buildHistoryContext(conversationId: string, excludeMessageId: string): string | null {
    const messages = this.storage
      .listMessages(conversationId)
      .filter((m) => m.id !== excludeMessageId && m.status === 'completed')
      .slice(-MAX_HISTORY_MESSAGES);
    if (messages.length === 0) return null;

    const lines: string[] = [];
    for (const m of messages) {
      const versions = this.storage.listMessageVersions(m.id);
      const preferred =
        versions.find((v) => v.kind === 'english' && v.translationStatus !== 'failed') ??
        versions.find((v) => v.kind === 'original');
      const text = (preferred?.text ?? '').trim().slice(0, MAX_HISTORY_MESSAGE_CHARS);
      if (text) {
        lines.push(`${m.role === 'user' ? 'User' : 'Assistant'}: ${text}`);
      }
    }
    if (lines.length === 0) return null;

    let context = lines.join('\n\n');
    // T110-06: сокращение под лимит контекста явно помечается — сохранённая история не меняется
    const truncated = context.length > MAX_HISTORY_CONTEXT_CHARS;
    if (truncated) {
      context = context.slice(-MAX_HISTORY_CONTEXT_CHARS);
    }
    return [
      `[Earlier conversation in this chat — use it as context. The history may be in Russian; always answer in English.${truncated ? ' Note: the history was truncated to fit the context limit — oldest messages were dropped.' : ''}]`,
      context,
      '[End of earlier conversation]',
      '',
      'The current user message follows after this line — answer it directly, using the history above:'
    ].join('\n');
  }

  /**
   * Повторный перевод сообщения (T107-04/T109): берёт сохранённый оригинал из БД
   * и переводит заново. Предыдущие версии не изменяются — добавляется новая.
   */
  async retryTranslation(messageId: string): Promise<{ ok: boolean; message?: string }> {
    const message = this.storage.getMessage(messageId);
    if (!message) return { ok: false, message: 'Сообщение не найдено' };
    const original = this.storage.listMessageVersions(messageId).find((v) => v.kind === 'original');
    if (!original) return { ok: false, message: 'Нет сохранённого оригинала' };

    const settings = this.translationSettings();
    const target = this.targetLanguage();
    const role = message.role === 'user' ? 'user' : 'assistant';
    if (!settings.enabled) return { ok: false, message: 'Перевод выключен в настройках' };

    try {
      if (role === 'assistant') {
        if (target === 'en') return { ok: false, message: 'Целевой язык — английский' };
        const result = await this.translation.translateResponse(original.text, target, false);
        this.storage.addMessageVersion(messageId, {
          kind: 'translation',
          text: result.text,
          language: target,
          translationStatus: 'done',
          translationProvider: result.providerId
        });
        this.emitTranslation(
          message.conversationId,
          message.requestId ?? '',
          messageId,
          'assistant',
          target,
          result.text
        );
      } else {
        const result = await this.translation.translateRequest(original.text, settings);
        this.storage.addMessageVersion(messageId, {
          kind: 'english',
          text: result.englishText,
          language: 'en',
          translationStatus: 'done',
          translationProvider: result.providerId
        });
        this.emitTranslation(
          message.conversationId,
          message.requestId ?? '',
          messageId,
          'user',
          'en',
          result.englishText
        );
      }
      return { ok: true };
    } catch (e) {
      const reason = e instanceof TranslationError ? e.message : 'Сервис перевода недоступен';
      this.emitTranslation(
        message.conversationId,
        message.requestId ?? '',
        messageId,
        role,
        role === 'assistant' ? target : 'en',
        '',
        reason
      );
      return { ok: false, message: reason };
    }
  }

  /** Отправка сообщения. Дубль requestId невозможен — id генерируется здесь. */
  async send(
    params: SendRequestParams
  ): Promise<{ requestId: string; messageId: string; assistantMessageId: string }> {
    const requestId = randomUUID();
    const messageId = randomUUID();
    const assistantMessageId = randomUUID();
    const correlationId = randomUUID().slice(0, 8);
    const { agentId, modelId, conversationId, text } = params;

    // T111-03: идемпотентность — в диалоге одновременно выполняется не более одного
    // запроса; повторный клик/двойной вызов отклоняется до создания сообщений.
    // Маркер ставится синхронно, до async execute — гонка двух быстрых send исключена.
    if (this.pendingConversations.has(conversationId)) {
      this.status(
        requestId,
        conversationId,
        'error',
        'Предыдущий запрос в этом диалоге ещё выполняется'
      );
      return { requestId, messageId, assistantMessageId };
    }
    this.pendingConversations.add(conversationId);

    // Рабочая папка обязательна: агент запускается строго в явно выбранном каталоге
    try {
      if (!params.workingDirectory || !statSync(params.workingDirectory).isDirectory()) {
        throw new Error('not-a-directory');
      }
    } catch {
      this.status(
        requestId,
        conversationId,
        'error',
        'Выберите существующую рабочую папку проекта'
      );
      this.pendingConversations.delete(conversationId);
      return { requestId, messageId, assistantMessageId };
    }

    this.status(requestId, conversationId, 'pending');

    // Оригинал сохраняется ДО вызова переводчика (T106-03) и никогда не перезаписывается
    const detected = detectSourceLanguage(text);
    this.storage.saveMessageWithVersions(
      {
        id: messageId,
        conversationId,
        role: 'user',
        agentId,
        modelExternalId: modelId,
        requestId,
        sessionId: null,
        status: 'completed',
        errorJson: null,
        tokensInput: null,
        tokensOutput: null,
        costMicros: null,
        attachmentsJson: JSON.stringify(params.attachments ?? []),
        viaVoice: params.viaVoice ?? false
      },
      [{ kind: 'original', text, language: detected === 'auto' ? null : detected }]
    );

    void this.execute(requestId, messageId, assistantMessageId, correlationId, params).catch(
      (e) => {
        console.error(`[${correlationId}] непойманная ошибка запроса:`, (e as Error).message);
        this.status(requestId, conversationId, 'error', 'Внутренняя ошибка запроса');
      }
    );

    return { requestId, messageId, assistantMessageId };
  }

  private async execute(
    requestId: string,
    userMessageId: string,
    assistantMessageId: string,
    correlationId: string,
    params: SendRequestParams
  ): Promise<void> {
    const { agentId, modelId, conversationId, text } = params;

    try {
      // Перевод запроса RU→EN (ST-106) идёт ПАРАЛЛЕЛЬНО с подключением к агенту —
      // перевод не добавляет задержку к старту сессии.
      const translatePromise = (async (): Promise<string> => {
        if (params.englishOverride) {
          this.storage.addMessageVersion(userMessageId, {
            kind: 'english',
            text: params.englishOverride,
            language: 'en',
            translationStatus: 'edited_manually',
            translationProvider: null
          });
          this.emitTranslation(
            conversationId,
            requestId,
            userMessageId,
            'user',
            'en',
            params.englishOverride
          );
          return params.englishOverride;
        }
        const settings = this.translationSettings();
        if (!settings.enabled) {
          return text;
        }
        this.status(requestId, conversationId, 'translating_request', 'Переводим запрос…');
        try {
          const translated = await this.translation.translateRequest(text, settings);
          if (translated.wasTranslated) {
            // английская версия — отдельной записью с собственным статусом (T106-04)
            this.storage.addMessageVersion(userMessageId, {
              kind: 'english',
              text: translated.englishText,
              language: 'en',
              translationStatus: 'done',
              translationProvider: translated.providerId
            });
            this.emitTranslation(
              conversationId,
              requestId,
              userMessageId,
              'user',
              'en',
              translated.englishText
            );
          }
          return translated.englishText;
        } catch (e) {
          // Перевод недоступен — не блокируем запрос: агенту уйдёт оригинал,
          // версия english фиксирует сбой для диагностики (ST-109 покажет это).
          console.warn(
            `[${correlationId}] перевод запроса не удался:`,
            e instanceof TranslationError ? `${e.code}: ${e.message}` : (e as Error).message
          );
          this.storage.addMessageVersion(userMessageId, {
            kind: 'english',
            text,
            language: 'en',
            translationStatus: 'failed',
            translationProvider: null
          });
          // P2: явно сообщаем UI о сбое — пользователь видит, что ушёл оригинал
          const reason = e instanceof TranslationError ? e.message : 'Сервис перевода недоступен';
          this.emitTranslation(conversationId, requestId, userMessageId, 'user', 'en', '', reason);
          return text;
        }
      })();

      this.status(requestId, conversationId, 'connecting', `Подключение к ${agentId}…`);
      const [translatedText, { adapter, sessionId, isNew }] = await Promise.all([
        translatePromise,
        this.getOrCreateSession(conversationId, agentId, modelId, params.workingDirectory)
      ]);

      // P1: новая сессия (первое сообщение диалога или смена агента/модели/папки) —
      // подкладываем историю диалога контекстом, чтобы агент продолжил с места.
      let agentText = translatedText;
      if (isNew) {
        const history = this.buildHistoryContext(conversationId, userMessageId);
        if (history) {
          agentText = history + agentText;
          // T110-05: пользователь видит, что создана новая сессия с переносом контекста
          this.status(
            requestId,
            conversationId,
            'connecting',
            'Новая сессия агента — передаём контекст диалога…'
          );
          console.log(`[${correlationId}] новая сессия — передана историю диалога контекстом`);
        }
      }
      // T205-05: вложения — только явно выбранные пользователем файлы, как ссылки;
      // агент читает их своими инструментами при необходимости.
      if (params.attachments && params.attachments.length > 0) {
        const list = params.attachments.map((p) => `"${p}"`).join(', ');
        agentText += `\n\n[Files attached by the user for context: ${list} — read them if needed.]`;
      }
      // T110-04: системная инструкция — отдельным блоком перед контекстом,
      // не смешанная с текстом пользователя.
      if (this.translationSettings().enabled) {
        agentText = `${AGENT_SYSTEM_INSTRUCTION}\n\n${agentText}`;
      }

      // ST-305: применяем права к конфигу агента до запуска CLI.
      if (this.permissions) {
        const applied = this.permissions.applyForAgent(
          agentId,
          conversationId,
          params.workingDirectory
        );
        if (!applied.ok) {
          console.warn(`[${correlationId}] права не применены: ${applied.message}`);
        }
      }

      // ST-302 (T302-06): применяем выбранные MCP-серверы в конфиг агента до запуска CLI.
      if (this.mcp) {
        const conversation = this.storage.getConversation(conversationId);
        let selectedIds: string[] | null = null;
        try {
          const parsed = JSON.parse(conversation?.mcpServerIdsJson ?? '[]') as string[];
          if (parsed.length > 0) selectedIds = parsed;
        } catch {
          // повреждённый json — применяем глобально включённые серверы
        }
        if (!selectedIds) {
          // Диалог мог быть ещё не материализован при выборе — фолбэк на настройку из UI.
          const raw = this.storage.getSetting(`mcp.selected.${conversationId}`)?.valueJson;
          try {
            const parsed = raw ? (JSON.parse(raw) as string[]) : [];
            if (parsed.length > 0) selectedIds = parsed;
          } catch {
            // игнорируем повреждённую настройку
          }
        }
        const applied = this.mcp.applyForAgent(agentId, selectedIds);
        if (!applied.ok) {
          console.warn(`[${correlationId}] MCP-конфиг не применён: ${applied.message}`);
          this.status(
            requestId,
            conversationId,
            'connecting',
            `MCP: конфиг не применён (${applied.message})`
          );
        } else if (applied.applied.length > 0) {
          console.log(`[${correlationId}] MCP-серверы применены: ${applied.applied.join(', ')}`);
        }
      }

      const request: ActiveRequest = {
        requestId,
        messageId: assistantMessageId,
        conversationId,
        agentId,
        adapter,
        sessionId,
        accumulated: ''
      };
      this.active.set(requestId, request);

      this.status(
        requestId,
        conversationId,
        'awaiting_response',
        `${agentId} обрабатывает запрос…`
      );

      let finalStatus: ExecutionStatus = 'completed';
      let sawTerminal = false;
      let errorJson: string | null = null;
      let savedAssistant = false;
      let tokensInput: number | null = null;
      let tokensOutput: number | null = null;
      let costMicros: number | null = null;

      const saveAssistant = (status: ExecutionStatus, error: string | null) => {
        const versions =
          request.accumulated.length > 0
            ? [{ kind: 'original' as const, text: request.accumulated, language: 'en' }]
            : [];
        if (!savedAssistant) {
          this.storage.saveMessageWithVersions(
            {
              id: assistantMessageId,
              conversationId,
              role: 'assistant',
              agentId,
              modelExternalId: modelId,
              requestId,
              sessionId,
              status,
              errorJson: error,
              tokensInput,
              tokensOutput,
              costMicros,
              attachmentsJson: '[]',
              viaVoice: false
            },
            versions
          );
          savedAssistant = true;
        } else {
          this.storage.updateMessageStatus(assistantMessageId, status, error);
        }
      };

      console.log(`[${correlationId}] старт стрима агента ${agentId}, модель ${modelId}`);
      const streamStartedAt = Date.now();

      // Потоковый перевод ответа (ST-108): завершённые абзацы переводим по мере стрима,
      // финальная сверка — после завершения (translator.finish()).
      const responseSettings = this.translationSettings();
      const responseTarget = this.targetLanguage();
      const willTranslateResponse = responseSettings.enabled && responseTarget !== 'en';
      let translatorSkipped = false;
      const translator = willTranslateResponse
        ? new StreamingResponseTranslator(this.translation, {
            targetLanguage: responseTarget,
            translateCodeComments: responseSettings.translateCodeComments,
            onPartial: (text) =>
              this.emitTranslation(
                conversationId,
                requestId,
                assistantMessageId,
                'assistant',
                responseTarget,
                text
              ),
            onFailed: (reason) => {
              console.warn(`[${correlationId}] потоковый перевод ответа не удался:`, reason);
              this.emitTranslation(
                conversationId,
                requestId,
                assistantMessageId,
                'assistant',
                responseTarget,
                '',
                reason
              );
            }
          })
        : null;
      for await (const event of adapter.sendMessage({
        requestId,
        conversationId,
        sessionId,
        messageId: assistantMessageId,
        text: agentText
      })) {
        console.log(
          `[${correlationId}] событие ${event.type} через ${((Date.now() - streamStartedAt) / 1000).toFixed(1)}с`
        );
        // поздние события отменённого запроса не применяются (ST-111 задел)
        if (!this.active.has(requestId)) {
          continue;
        }
        switch (event.type) {
          case 'started':
            this.status(requestId, conversationId, 'receiving_response', 'Получаем ответ…');
            break;
          case 'delta':
            request.accumulated += event.text;
            // Агент иногда отвечает сразу на языке интерфейса (напр. по-русски) —
            // такой ответ не переводим, иначе переводчик перефразирует оригинал.
            if (translator && !translatorSkipped) {
              if (
                request.accumulated.length >= 60 &&
                detectSourceLanguage(request.accumulated) === responseTarget
              ) {
                translatorSkipped = true;
                translator.skip();
                console.log(
                  `[${correlationId}] ответ уже на языке интерфейса (${responseTarget}) — перевод пропущен`
                );
              } else {
                translator.push(event.text);
              }
            }
            this.agentEvent(event);
            break;
          case 'tool_started':
            this.status(requestId, conversationId, 'tool_running', `Инструмент: ${event.toolName}`);
            this.agentEvent(event);
            break;
          case 'tool_finished':
            this.status(requestId, conversationId, 'receiving_response', 'Получаем ответ…');
            this.agentEvent(event);
            break;
          case 'usage':
            tokensInput = event.tokensInput ?? tokensInput;
            tokensOutput = event.tokensOutput ?? tokensOutput;
            costMicros = event.costMicros ?? costMicros;
            this.agentEvent(event);
            break;
          case 'completed':
            finalStatus = 'completed';
            sawTerminal = true;
            break;
          case 'cancelled':
            finalStatus = 'cancelled';
            sawTerminal = true;
            break;
          case 'error':
            finalStatus = 'error';
            sawTerminal = true;
            errorJson = JSON.stringify({ code: event.error.code, message: event.error.message });
            break;
        }
      }
      // T111-04: конечный автомат — без терминального события агента статус «cancelled»:
      // внешняя отмена (cancel()) убрала запрос из active, события игнорировались.
      // «completed» после отмены невозможен.
      if (!sawTerminal) {
        finalStatus = 'cancelled';
      }

      // Агент не сообщил расход (Kimi) — показываем оценку по символам.
      // EN ≈ 4 символа/токен; вход = текст запроса, выход = весь ответ.
      if (tokensInput === null && tokensOutput === null && request.accumulated.length > 0) {
        this.agentEvent({
          requestId,
          conversationId,
          sessionId,
          messageId: assistantMessageId,
          type: 'usage',
          tokensInput: Math.max(1, Math.ceil(agentText.length / 4)),
          tokensOutput: Math.max(1, Math.ceil(request.accumulated.length / 4)),
          costMicros: null,
          estimated: true
        });
      }

      // частичный ответ сохраняется при отмене/ошибке (T105-05)
      console.log(
        `[${correlationId}] стрим завершён: ${finalStatus}, текста: ${request.accumulated.length}`
      );
      saveAssistant(finalStatus, errorJson);

      // Обратный перевод ответа EN→язык интерфейса (ST-107/108).
      // Полный английский оригинал уже сохранён (T107-01).
      // ST-108: частичные переводы уже шли во время стрима, финальная сверка — translator.finish().
      if (translator && !translatorSkipped && finalStatus === 'completed') {
        translatorSkipped = detectSourceLanguage(request.accumulated) === responseTarget;
      }
      if (
        translator &&
        !translatorSkipped &&
        finalStatus === 'completed' &&
        request.accumulated.length > 0
      ) {
        this.status(requestId, conversationId, 'translating_response', 'Переводим ответ…');
        const finalText = await translator.finish();
        if (finalText !== null) {
          this.storage.addMessageVersion(assistantMessageId, {
            kind: 'translation',
            text: finalText,
            language: responseTarget,
            translationStatus: 'done',
            translationProvider: this.translation.providerId
          });
          this.emitTranslation(
            conversationId,
            requestId,
            assistantMessageId,
            'assistant',
            responseTarget,
            finalText
          );
        } else {
          this.storage.addMessageVersion(assistantMessageId, {
            kind: 'translation',
            text: request.accumulated,
            language: responseTarget,
            translationStatus: 'failed',
            translationProvider: null
          });
          // P2: причина уже отправлена через onFailed — дублирующий emit не нужен
        }
      }
      this.agentEvent({
        requestId,
        conversationId,
        sessionId,
        messageId: assistantMessageId,
        type:
          finalStatus === 'completed'
            ? 'completed'
            : finalStatus === 'cancelled'
              ? 'cancelled'
              : 'error',
        ...(finalStatus === 'error'
          ? {
              error: JSON.parse(
                errorJson ?? '{"code":"unknown","message":"Ошибка","retryable":false}'
              )
            }
          : finalStatus === 'completed'
            ? { finishReason: 'stop' as const }
            : {})
      } as AgentEvent);
      this.status(requestId, conversationId, finalStatus);
      console.log(`[${correlationId}] запрос завершён со статусом ${finalStatus}`);
    } catch (e) {
      const message = (e as Error).message;
      console.error(`[${correlationId}] ошибка выполнения:`, message);
      this.status(requestId, conversationId, 'error', message);
    } finally {
      this.active.delete(requestId);
      this.pendingConversations.delete(conversationId);
    }
  }

  /** T106-07: предпросмотр перевода черновика для редактирования до отправки. */
  async previewTranslation(text: string): Promise<{
    ok: boolean;
    englishText: string;
    sourceLanguage: string;
    wasTranslated: boolean;
    message?: string;
  }> {
    try {
      const result = await this.translation.translateRequest(text, this.translationSettings());
      return {
        ok: true,
        englishText: result.englishText,
        sourceLanguage: result.sourceLanguage,
        wasTranslated: result.wasTranslated
      };
    } catch (e) {
      return {
        ok: false,
        englishText: text,
        sourceLanguage: 'auto',
        wasTranslated: false,
        message:
          e instanceof TranslationError ? e.message : 'Перевод недоступен: ' + (e as Error).message
      };
    }
  }

  async cancel(requestId: string): Promise<void> {
    const request = this.active.get(requestId);
    if (!request) {
      return;
    }
    this.active.delete(requestId); // поздние события будут игнорироваться
    this.pendingConversations.delete(request.conversationId);
    await request.adapter.cancel(requestId);
    this.status(requestId, request.conversationId, 'cancelled');
  }

  cancelAllForConversation(conversationId: string): void {
    for (const [requestId, request] of this.active) {
      if (request.conversationId === conversationId) {
        void this.cancel(requestId);
      }
    }
  }
}

export function createRequestManager(
  storage: Storage,
  sender: WebContents,
  mcp?: ConstructorParameters<typeof RequestManager>[3],
  permissions?: ConstructorParameters<typeof RequestManager>[4]
): RequestManager {
  const translation = new TranslationService(
    new CachedTranslationProvider(
      new FallbackTranslationProvider([
        new DeepLProvider(() => {
          const raw = storage.getSetting('translation.deeplApiKey')?.valueJson;
          return raw ? (JSON.parse(raw) as string) : null;
        }),
        new GoogleTranslateProvider(),
        new MyMemoryProvider(),
        new LingvaProvider()
      ])
    )
  );
  return new RequestManager(
    storage,
    translation,
    (channel, payload) => {
      if (!sender.isDestroyed()) {
        sender.send(channel, payload);
      }
    },
    mcp,
    permissions
  );
}
