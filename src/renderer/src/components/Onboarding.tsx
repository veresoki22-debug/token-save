// Мастер первого запуска (ST-112): язык/перевод → проверка агентов → модель → папка.
// Пропускается кнопкой «Пропустить», открывается повторно из шапки сайдбара (шестерёнка).
import { useEffect, useState } from 'react';
import type { AgentCapabilities, AgentMetadata } from '../../../shared/agent-contract';

interface AgentEntry {
  metadata: AgentMetadata;
  capabilities: AgentCapabilities;
}

interface OnboardingProps {
  agents: AgentEntry[];
  onFinish: (result: {
    agentId: string | null;
    modelId: string | null;
    workingDirectory: string | null;
    translationEnabled: boolean;
  }) => void;
  onSkip: () => void;
}

type AgentCheck = { status: 'idle' | 'checking' | 'ok' | 'fail'; message?: string };

export function Onboarding({ agents, onFinish, onSkip }: OnboardingProps) {
  const [step, setStep] = useState(0);
  const [translationEnabled, setTranslationEnabled] = useState(true);
  const [deeplKey, setDeeplKey] = useState('');
  const [translationCheck, setTranslationCheck] = useState<AgentCheck>({ status: 'idle' });
  const [checks, setChecks] = useState<Record<string, AgentCheck>>({});
  const [agentId, setAgentId] = useState<string | null>(null);
  const [models, setModels] = useState<{ id: string; displayName: string | null }[]>([]);
  const [modelId, setModelId] = useState<string | null>(null);
  const [manualModel, setManualModel] = useState('');
  const [workdir, setWorkdir] = useState<string | null>(null);

  const checkAgent = async (id: string) => {
    setChecks((c) => ({ ...c, [id]: { status: 'checking' } }));
    const result = await window.uac.checkAgent(id);
    setChecks((c) => ({
      ...c,
      [id]: result.ok
        ? { status: 'ok' }
        : { status: 'fail', message: result.message ?? 'Недоступен' }
    }));
  };

  useEffect(() => {
    if (agentId) {
      window.uac.listModels(agentId, agentId).then((r) => {
        setModels(r.models.map((m) => ({ id: m.id, displayName: m.displayName })));
      });
    }
  }, [agentId]);

  const checkTranslation = async () => {
    setTranslationCheck({ status: 'checking' });
    if (deeplKey.trim()) {
      await window.uac.setSetting('translation.deeplApiKey', JSON.stringify(deeplKey.trim()));
    }
    const result = await window.uac.previewTranslation('проверка связи');
    setTranslationCheck(
      result.ok
        ? { status: 'ok', message: result.englishText }
        : { status: 'fail', message: result.message ?? 'Недоступен' }
    );
  };

  const finish = () => {
    if (manualModel.trim() && agentId) {
      void window.uac.addManualModel(agentId, manualModel.trim());
    }
    void window.uac.setSetting('translation.enabled', JSON.stringify(translationEnabled));
    onFinish({
      agentId,
      modelId: manualModel.trim() || modelId,
      workingDirectory: workdir,
      translationEnabled
    });
  };

  const steps = ['Язык и перевод', 'Агенты', 'Модель', 'Папка проекта'];

  return (
    <div className="onboarding-backdrop">
      <div className="onboarding">
        <div className="onboarding-head">
          <h2>Первый запуск</h2>
          <div className="onboarding-steps">
            {steps.map((s, i) => (
              <span
                key={s}
                className={`onboarding-step${i === step ? ' active' : ''}${i < step ? ' done' : ''}`}
              >
                {i + 1}. {s}
              </span>
            ))}
          </div>
        </div>

        {step === 0 && (
          <div className="onboarding-body">
            <p>Интерфейс — русский, тёмная тема. Агенты получают английский текст.</p>
            <label className="lang-menu-toggle">
              <input
                type="checkbox"
                checked={translationEnabled}
                onChange={(e) => setTranslationEnabled(e.target.checked)}
              />
              Переводить запросы на английский и ответы на русский
            </label>
            {translationEnabled && (
              <>
                <div className="lang-menu-title">
                  DeepL API-ключ (необязательно, стабильнее качество)
                </div>
                <input
                  className="lang-menu-key"
                  type="password"
                  value={deeplKey}
                  onChange={(e) => setDeeplKey(e.target.value)}
                  placeholder="Без ключа — бесплатная цепочка переводчиков"
                />
                <button className="toolbar-button" onClick={() => void checkTranslation()}>
                  Проверить перевод
                </button>
                {translationCheck.status === 'checking' && <p className="ob-note">Проверяем…</p>}
                {translationCheck.status === 'ok' && (
                  <p className="ob-ok">✓ Перевод работает: «{translationCheck.message}»</p>
                )}
                {translationCheck.status === 'fail' && (
                  <p className="ob-fail">✗ {translationCheck.message}</p>
                )}
              </>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="onboarding-body">
            <p>Достаточно одного работающего агента — остальное настроите позже.</p>
            {agents
              .filter((a) => a.metadata.id !== 'mock')
              .map((a) => {
                const check = checks[a.metadata.id] ?? { status: 'idle' };
                return (
                  <div key={a.metadata.id} className="ob-agent-row">
                    <label className="lang-menu-toggle">
                      <input
                        type="radio"
                        name="ob-agent"
                        checked={agentId === a.metadata.id}
                        onChange={() => setAgentId(a.metadata.id)}
                      />
                      {a.metadata.name}
                    </label>
                    <button
                      className="toolbar-button"
                      onClick={() => void checkAgent(a.metadata.id)}
                    >
                      Проверить
                    </button>
                    {check.status === 'checking' && <span className="ob-note">…</span>}
                    {check.status === 'ok' && <span className="ob-ok">✓ доступен</span>}
                    {check.status === 'fail' && <span className="ob-fail">✗ {check.message}</span>}
                  </div>
                );
              })}
          </div>
        )}

        {step === 2 && (
          <div className="onboarding-body">
            {!agentId ? (
              <p className="ob-note">Сначала выберите агента на предыдущем шаге.</p>
            ) : (
              <>
                {models.map((m) => (
                  <label key={m.id} className="lang-menu-toggle ob-model">
                    <input
                      type="radio"
                      name="ob-model"
                      checked={modelId === m.id && !manualModel}
                      onChange={() => {
                        setModelId(m.id);
                        setManualModel('');
                      }}
                    />
                    {m.displayName ?? m.id}
                  </label>
                ))}
                <div className="lang-menu-title">или вручную:</div>
                <input
                  className="lang-menu-key"
                  value={manualModel}
                  onChange={(e) => setManualModel(e.target.value)}
                  placeholder="идентификатор модели"
                />
              </>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="onboarding-body">
            <p>Агент будет работать строго в этой папке.</p>
            <button
              className="toolbar-button"
              onClick={() => void window.uac.pickWorkingDirectory().then((d) => d && setWorkdir(d))}
            >
              📁 Выбрать папку
            </button>
            {workdir && <p className="ob-ok">✓ {workdir}</p>}
          </div>
        )}

        <div className="onboarding-foot">
          <button className="message-action" onClick={onSkip}>
            Пропустить
          </button>
          <div style={{ flex: 1 }} />
          {step > 0 && (
            <button className="toolbar-button" onClick={() => setStep(step - 1)}>
              Назад
            </button>
          )}
          {step < steps.length - 1 ? (
            <button className="toolbar-button primary" onClick={() => setStep(step + 1)}>
              Дальше
            </button>
          ) : (
            <button
              className="toolbar-button primary"
              disabled={!agentId || !(modelId || manualModel.trim()) || !workdir}
              onClick={finish}
            >
              Начать работу
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
