import { useEffect, useRef, useState } from 'react';
import { listMicrophones, VoiceRecognizer, type VoiceState } from '../voice/recognizer';

interface VoiceButtonProps {
  disabled: boolean;
  /** Вставка распознанного текста в позицию курсора (T402-04). */
  onInsert: (text: string) => void;
  onPartial: (text: string) => void;
}

const STATE_LABEL: Record<VoiceState, string> = {
  idle: 'Готов',
  requesting: 'Запрос микрофона и модели…',
  listening: 'Слушаю — говорите',
  speech: 'Идёт речь…',
  silence: 'Тишина — завершаю',
  processing: 'Обработка…',
  error: 'Ошибка'
};

function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

// Кнопка микрофона и панель диктовки (ST-401/402/404): состояния, таймер,
// громкость, выбор языка/устройства/тишины, отмена без потери черновика.
export function VoiceButton({ disabled, onInsert, onPartial }: VoiceButtonProps) {
  const [state, setState] = useState<VoiceState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [language, setLanguage] = useState<'ru' | 'en'>('ru');
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [silenceMs, setSilenceMs] = useState(4000);
  const [devices, setDevices] = useState<{ deviceId: string; label: string }[]>([]);
  const recognizerRef = useRef<VoiceRecognizer | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const recording = state !== 'idle' && state !== 'error';

  useEffect(() => {
    window.uac.getSetting('voice.language').then((raw) => {
      if (raw) setLanguage(JSON.parse(raw) as 'ru' | 'en');
    });
    window.uac.getSetting('voice.silenceMs').then((raw) => {
      if (raw) setSilenceMs(JSON.parse(raw) as number);
    });
    window.uac.getSetting('voice.deviceId').then((raw) => {
      if (raw) setDeviceId(JSON.parse(raw) as string);
    });
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [recording]);

  // Микрофон освобождается при закрытии окна (T401-06)
  useEffect(() => {
    return () => recognizerRef.current?.cancel();
  }, []);

  const start = async () => {
    setError(null);
    setSeconds(0);
    const recognizer = new VoiceRecognizer(
      { language, deviceId, silenceMs },
      {
        onState: (s, detail) => {
          setState(s);
          if (s === 'error') setError(detail ?? 'Неизвестная ошибка');
        },
        onPartial,
        onFinal: onInsert,
        onLevel: setLevel
      }
    );
    recognizerRef.current = recognizer;
    await recognizer.start();
  };

  const stop = () => void recognizerRef.current?.stop();
  const cancel = () => {
    recognizerRef.current?.cancel();
    setError(null);
  };

  // Хоткей диктовки (T401-05): Ctrl+M переключает запись.
  const recordingRef = useRef(recording);
  recordingRef.current = recording;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyM') {
        e.preventDefault();
        if (recordingRef.current) {
          recognizerRef.current?.stop();
        } else if (!disabled) {
          void start();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [disabled, language, deviceId, silenceMs]);

  const openSettings = async () => {
    setSettingsOpen((v) => !v);
    if (!settingsOpen) {
      try {
        setDevices(await listMicrophones());
      } catch {
        setDevices([]);
      }
    }
  };

  useEffect(() => {
    if (!settingsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setSettingsOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [settingsOpen]);

  const save = (key: string, value: unknown) => window.uac.setSetting(key, JSON.stringify(value));

  return (
    <div className="voice-root" ref={rootRef}>
      {recording && (
        <div className={`voice-panel state-${state}`} role="status">
          <span className="voice-dot" style={{ transform: `scale(${1 + level})` }} />
          <span className="voice-state">{STATE_LABEL[state]}</span>
          <span className="voice-timer">{formatTime(seconds)}</span>
          <span className="voice-level">
            <span className="voice-level-fill" style={{ width: `${Math.round(level * 100)}%` }} />
          </span>
          <button className="mcp-link" onClick={stop} title="Остановить и оставить текст">
            ⏹ Готово
          </button>
          <button className="mcp-link danger" onClick={cancel} title="Отменить запись">
            ✕ Отмена
          </button>
        </div>
      )}
      {error && (
        <div className="voice-panel state-error" role="alert">
          <span className="voice-error-text">🎤 {error}</span>
          <button className="mcp-link" onClick={() => void start()}>
            ↻ Ещё раз
          </button>
          <button className="mcp-link" onClick={() => setError(null)}>
            ✕
          </button>
        </div>
      )}
      <button
        className={`toolbar-button voice-button${recording ? ' recording' : ''}`}
        disabled={disabled && !recording}
        onClick={() => (recording ? stop() : void start())}
        title={
          recording
            ? 'Остановить диктовку'
            : 'Диктовка голосом (Ctrl+M). Распознавание офлайн (Vosk), текст попадёт в поле ввода.'
        }
      >
        🎤
      </button>
      <button
        className="toolbar-button voice-settings"
        onClick={() => void openSettings()}
        title="Настройки диктовки"
      >
        ⚙
      </button>
      {settingsOpen && (
        <div className="mcp-popover voice-settings-popover">
          <div className="mcp-popover-header">
            <span>Диктовка</span>
          </div>
          <label className="lang-menu-toggle">
            Язык распознавания
            <select
              value={language}
              onChange={(e) => {
                const v = e.target.value as 'ru' | 'en';
                setLanguage(v);
                save('voice.language', v);
              }}
            >
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </select>
          </label>
          <label className="lang-menu-toggle">
            Микрофон
            <select
              value={deviceId ?? ''}
              onChange={(e) => {
                const v = e.target.value || null;
                setDeviceId(v);
                save('voice.deviceId', v);
              }}
            >
              <option value="">По умолчанию</option>
              {devices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label className="lang-menu-toggle">
            Автостоп после тишины
            <select
              value={silenceMs}
              onChange={(e) => {
                const v = Number(e.target.value);
                setSilenceMs(v);
                save('voice.silenceMs', v);
              }}
            >
              <option value={0}>выключен</option>
              <option value={3000}>3 с</option>
              <option value={4000}>4 с</option>
              <option value={6000}>6 с</option>
              <option value={10000}>10 с</option>
            </select>
          </label>
          <div className="mcp-form-hint">
            Модель (~45 МБ) скачивается один раз при первой диктовке и кэшируется.
          </div>
        </div>
      )}
    </div>
  );
}

// Хоткей диктовки (T401-05): Ctrl+M переключает запись (обработчик внутри VoiceButton).
