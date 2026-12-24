import { useEffect, useMemo, useState } from 'react';
import type {
  AgentCapabilities,
  AgentMetadata,
  AgentModelInfo
} from '../../../shared/agent-contract';

type AgentEntry = { metadata: AgentMetadata; capabilities: AgentCapabilities };

interface Props {
  agents: AgentEntry[];
  selectedAgentId: string | null;
  selectedModelId: string | null;
  onSelect: (agentId: string, modelId: string) => void;
}

// Селектор агента и модели (T104-05): группировка по агентам, поиск, ручной ввод (T104-04).
export function AgentModelPicker({ agents, selectedAgentId, selectedModelId, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [manualId, setManualId] = useState('');
  const [modelsByAgent, setModelsByAgent] = useState<Record<string, AgentModelInfo[]>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    for (const agent of agents) {
      window.uac.listModels(agent.metadata.id, null).then((res) => {
        setModelsByAgent((prev) => ({ ...prev, [agent.metadata.id]: res.models }));
        setErrors((prev) => ({ ...prev, [agent.metadata.id]: res.ok ? '' : (res.message ?? '') }));
      });
    }
  }, [open, agents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const result: Record<string, AgentModelInfo[]> = {};
    for (const agent of agents) {
      const models = modelsByAgent[agent.metadata.id] ?? [];
      result[agent.metadata.id] = q
        ? models.filter(
            (m) => m.id.toLowerCase().includes(q) || (m.displayName ?? '').toLowerCase().includes(q)
          )
        : models;
    }
    return result;
  }, [agents, modelsByAgent, search]);

  const label = selectedAgentId
    ? `${agents.find((a) => a.metadata.id === selectedAgentId)?.metadata.name ?? selectedAgentId} / ${
        selectedModelId ?? 'модель?'
      }`
    : 'Выбрать агента';

  const chooseManual = (agentId: string) => {
    const id = manualId.trim();
    if (id) {
      onSelect(agentId, id);
      setManualId('');
      setOpen(false);
    }
  };

  return (
    <div className="picker">
      <button className="toolbar-button" onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
      {open && (
        <div className="picker-popover" role="listbox">
          <input
            className="picker-search"
            placeholder="Поиск модели…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoFocus
          />
          <div className="picker-scroll">
            {agents.map((agent) => (
              <div key={agent.metadata.id} className="picker-group">
                <div className="picker-group-title">{agent.metadata.name}</div>
                {errors[agent.metadata.id] && (
                  <div className="picker-error">{errors[agent.metadata.id]}</div>
                )}
                {filtered[agent.metadata.id]?.map((m) => (
                  <button
                    key={m.id}
                    className="picker-item"
                    onClick={() => {
                      onSelect(agent.metadata.id, m.id);
                      setOpen(false);
                    }}
                  >
                    <span>{m.displayName ?? m.id}</span>
                    <span className="picker-item-meta">
                      {m.id}
                      {m.contextWindow ? ` · ${Math.round(m.contextWindow / 1024)}k` : ''}
                    </span>
                  </button>
                ))}
                <div className="picker-manual">
                  <input
                    placeholder="ID модели вручную…"
                    value={manualId}
                    onChange={(e) => setManualId(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && chooseManual(agent.metadata.id)}
                  />
                  <button onClick={() => chooseManual(agent.metadata.id)}>OK</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
