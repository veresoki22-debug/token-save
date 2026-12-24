// Голосовой ввод (ST-401/402): офлайн-распознавание Vosk в renderer.
// Захват getUserMedia → AudioContext → ScriptProcessor → KaldiRecognizer.
import { createModel, type KaldiRecognizer, type Model } from 'vosk-browser';

export type VoiceState =
  | 'idle' // готовность
  | 'requesting' // запрос разрешения/модели
  | 'listening' // слушаем, речи ещё нет
  | 'speech' // идёт речь
  | 'silence' // пауза после речи
  | 'processing' // добор финального результата
  | 'error';

export interface VoiceCallbacks {
  onState(state: VoiceState, detail?: string): void;
  onPartial(text: string): void;
  onFinal(text: string): void;
  onLevel(level: number): void; // 0..1 громкость для анимации
}

export interface VoiceOptions {
  language: 'ru' | 'en';
  deviceId?: string | null;
  /** Автостоп после тишины (мс); 0 — выключено. */
  silenceMs: number;
}

const MODEL_URLS: Record<'ru' | 'en', string> = {
  ru: 'https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip',
  en: 'https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip'
};

// Модели кэшируются в IndexedDB самим vosk-browser — повторная загрузка только при смене языка.
const modelCache = new Map<string, Promise<Model>>();

function loadModel(language: 'ru' | 'en'): Promise<Model> {
  let cached = modelCache.get(language);
  if (!cached) {
    cached = createModel(MODEL_URLS[language]);
    modelCache.set(language, cached);
  }
  return cached;
}

export class VoiceRecognizer {
  private stream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private recognizer: KaldiRecognizer | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPartial = '';
  private hadSpeech = false;
  private stopped = true;

  constructor(
    private readonly options: VoiceOptions,
    private readonly cb: VoiceCallbacks
  ) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.cb.onState('requesting');
    let model: Model;
    try {
      // Разрешение микрофона и модель запрашиваем параллельно — разрешение только здесь (T401-02)
      const [m, stream] = await Promise.all([
        loadModel(this.options.language),
        navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: this.options.deviceId ? { exact: this.options.deviceId } : undefined,
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true
          }
        })
      ]);
      model = m;
      this.stream = stream;
    } catch (e) {
      const err = e as DOMException;
      this.cb.onState(
        'error',
        err.name === 'NotAllowedError' || err.name === 'SecurityError'
          ? 'Доступ к микрофону запрещён. Разрешите микрофон: Windows → Параметры → Конфиденциальность → Микрофон, и перезапустите приложение.'
          : err.name === 'NotFoundError'
            ? 'Микрофон не найден. Проверьте подключение устройства.'
            : `Не удалось запустить распознавание: ${err.message}`
      );
      this.release();
      return;
    }
    if (this.stopped) {
      this.release();
      return;
    }

    this.audioContext = new AudioContext();
    const source = this.audioContext.createMediaStreamSource(this.stream);
    // Анализатор громкости для анимации (T404-02)
    const analyser = this.audioContext.createAnalyser();
    analyser.fftSize = 256;
    source.connect(analyser);
    const levelData = new Uint8Array(analyser.frequencyBinCount);
    const levelTimer = setInterval(() => {
      analyser.getByteTimeDomainData(levelData);
      let max = 0;
      for (const v of levelData) max = Math.max(max, Math.abs(v - 128) / 128);
      this.cb.onLevel(Math.min(1, max * 2.5));
    }, 100);
    this.levelTimer = levelTimer;

    this.recognizer = new model.KaldiRecognizer(this.audioContext.sampleRate);
    this.recognizer.setWords(false);

    this.recognizer.on('partialresult', (message) => {
      const partial =
        (message as unknown as { result?: { partial?: string } }).result?.partial ?? '';
      if (partial !== this.lastPartial) {
        this.lastPartial = partial;
        if (partial.trim()) {
          this.hadSpeech = true;
          this.cb.onState('speech');
          this.cb.onPartial(partial);
          this.armSilenceTimer();
        }
      }
    });
    this.recognizer.on('result', (message) => {
      const text = (message as unknown as { result?: { text?: string } }).result?.text ?? '';
      if (text.trim()) {
        this.cb.onFinal(text);
        this.lastPartial = '';
        this.cb.onPartial('');
        this.armSilenceTimer();
      }
    });

    this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (e) => {
      try {
        this.recognizer?.acceptWaveformFloat(
          e.inputBuffer.getChannelData(0),
          e.inputBuffer.sampleRate
        );
      } catch {
        // переполнение буфера распознавателя — пропускаем кадр
      }
    };
    source.connect(this.processor);
    this.processor.connect(this.audioContext.destination);
    this.cb.onState('listening');
  }

  private levelTimer: ReturnType<typeof setInterval> | null = null;

  private armSilenceTimer(): void {
    if (this.options.silenceMs <= 0) return;
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (!this.stopped && this.hadSpeech) {
        this.cb.onState('silence');
        // Длинная тишина после речи — автостоп (T402-07)
        void this.stop();
      }
    }, this.options.silenceMs);
  }

  /** Остановка с добором финального результата (текст сохраняется). */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.cb.onState('processing');
    this.release();
    this.cb.onState('idle');
  }

  /** Отмена без изменений: промежуточный текст отбрасывается, вставленный остаётся (T404-06). */
  cancel(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.release();
    this.cb.onPartial('');
    this.cb.onState('idle');
  }

  /** Микрофон освобождается всегда — после остановки, отмены, ошибки (T401-06). */
  private release(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    if (this.levelTimer) clearInterval(this.levelTimer);
    this.silenceTimer = null;
    this.levelTimer = null;
    this.processor?.disconnect();
    this.processor = null;
    try {
      this.recognizer?.remove();
    } catch {
      // уже удалён
    }
    this.recognizer = null;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    void this.audioContext?.close().catch(() => undefined);
    this.audioContext = null;
    this.lastPartial = '';
    this.hadSpeech = false;
  }
}

export async function listMicrophones(): Promise<{ deviceId: string; label: string }[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((d) => d.kind === 'audioinput')
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Микрофон ${i + 1}` }));
}
