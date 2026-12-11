import { useEffect, useMemo, useRef, useState } from 'react';
import { RANK, STAGE_LABEL, ago, api, tokens, usd, type AppState, type ModelTier, type Run, type RunEvent } from '../api.ts';
import { Village, type CrewMode, type CrewVisual, type VillageSnapshot } from '../village/engine.ts';
import { CrewAvatar } from './CrewAvatar.tsx';
import { CrewOptions } from './CrewOptions.tsx';

interface Props {
  state: AppState;
  liveEvents: RunEvent[];
  onOpenProject: (id: string, runId?: string) => void;
  onOpenApprovals: () => void;
  onOpenFinance: () => void;
  onNew: () => void;
  onChanged: () => void;
}

const RECENT = 20 * 60_000;

function crewVisuals(state: AppState): CrewVisual[] {
  const names = new Map(state.projects.map((p) => [p.id, p.name]));
  return state.agents.map((a) => {
    const runs = state.runs.filter((r) => r.agentId === a.id);
    const running = runs.filter((r) => r.status === 'running');
    const queued = runs.filter((r) => r.status === 'queued');
    const latest = runs[0];
    const active = running[0] ?? queued[0];
    const recent = latest?.endedAt ? Date.now() - latest.endedAt < RECENT : false;
    let mode: CrewMode = 'idle';
    if (running.length) mode = 'working';
    else if (queued.length) mode = 'queued';
    else if (latest && recent && latest.status === 'failed') mode = 'failed';
    else if (latest && recent && latest.status === 'stopped') mode = 'stopped';
    else if (latest && latest.endedAt && Date.now() - latest.endedAt < 3 * 60_000 && latest.status === 'done') mode = 'done';
    return {
      id: a.id,
      name: a.name,
      model: active?.model ?? state.finance.overrides[a.id] ?? a.model,
      mode,
      activity: running[0]?.activity ?? null,
      project: active?.projectId ? names.get(active.projectId) ?? null : null,
      count: running.length,
    };
  });
}

export function VillageView({ state, liveEvents, onOpenProject, onOpenApprovals, onOpenFinance, onNew, onChanged }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const villageRef = useRef<Village | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const handlers = useRef({ onOpenApprovals });
  handlers.current = { onOpenApprovals };

  const snapshot: VillageSnapshot = useMemo(() => {
    const active = state.projects.find((p) => !['done', 'failed'].includes(p.stage)) ?? state.projects[0];
    return {
      crew: crewVisuals(state),
      approvals: state.approvals.filter((a) => a.status === 'pending').length,
      finance: { ratio: state.finance.window5h / Math.max(0.0001, state.finance.budgets.window5hUsd), level: state.finance.level },
      bridge: { project: active?.name ?? null, stage: active ? STAGE_LABEL[active.stage] : null },
    };
  }, [state]);

  useEffect(() => {
    const v = new Village(canvasRef.current!, (click) => {
      if (click.kind === 'agent') setSelected(click.id);
      else if (click.kind === 'approvals') handlers.current.onOpenApprovals();
      else setSelected(null);
    });
    villageRef.current = v;
    return () => v.destroy();
  }, []);

  useEffect(() => {
    villageRef.current?.setSnapshot(snapshot);
  }, [snapshot]);

  useEffect(() => {
    villageRef.current?.setSelected(selected);
  }, [selected]);

  const runAgent = useMemo(() => new Map(state.runs.map((r) => [r.id, r.agentId])), [state.runs]);
  const agentName = useMemo(() => new Map(state.agents.map((a) => [a.id, a.name])), [state.agents]);
  const feed = liveEvents.filter((e) => e.kind === 'tool' || e.kind === 'finance' || e.kind === 'error' || e.kind === 'system').slice(-6).reverse();
  const crewNow = snapshot.crew;

  return (
    <div className="village">
      <canvas ref={canvasRef} className="village-canvas" aria-label="Vila da tripulação. Clique num tripulante para ver o que ele está fazendo." />

      <div className="village-hint">Arraste para mover · roda do mouse para zoom · clique num tripulante para ver opções (idiomas, repositório, quem trabalha)</div>

      <div className="village-controls">
        <button className="btn btn-small" onClick={() => villageRef.current?.zoomBy(1.25)} aria-label="Aproximar">
          +
        </button>
        <button className="btn btn-small" onClick={() => villageRef.current?.zoomBy(0.8)} aria-label="Afastar">
          −
        </button>
        <button className="btn btn-small" onClick={() => villageRef.current?.fit()}>
          Enquadrar
        </button>
      </div>

      <div className="village-legend" aria-label="Legenda de uniformes">
        <span><i className="sw sw-opus" /> opus</span>
        <span><i className="sw sw-sonnet" /> sonnet</span>
        <span><i className="sw sw-haiku" /> haiku</span>
      </div>

      {state.projects.length === 0 && (
        <div className="village-cta">
          <strong>A tripulação está no lounge esperando a primeira missão.</strong>
          <p>Traga um app cru: o PM diagnostica, você aprova, e QA, Security e Designer trabalham em paralelo.</p>
          <button className="btn btn-primary" onClick={onNew}>
            Receber um projeto
          </button>
        </div>
      )}

      {feed.length > 0 && (
        <div className="village-feed" aria-label="Atividade recente">
          <div className="feed-title">Atividade</div>
          {feed.map((e) => (
            <div key={e.id} className={`feed-line log-${e.kind}`}>
              <b>{agentName.get(runAgent.get(e.runId) ?? '')?.split(' ')[0] ?? '—'}</b> <span>{e.text}</span>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <AgentPanel
          agentId={selected}
          state={state}
          visual={crewNow.find((c) => c.id === selected)!}
          onClose={() => setSelected(null)}
          onOpenProject={onOpenProject}
          onOpenFinance={onOpenFinance}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

const MODE_LABEL: Record<CrewMode, string> = {
  idle: 'de folga no lounge',
  working: 'trabalhando',
  queued: 'na fila, esperando vaga',
  failed: 'a última missão falhou',
  stopped: 'a última missão foi parada',
  done: 'acabou de concluir',
};

function AgentPanel({
  agentId,
  state,
  visual,
  onClose,
  onOpenProject,
  onOpenFinance,
  onChanged,
}: {
  agentId: string;
  state: AppState;
  visual: CrewVisual;
  onClose: () => void;
  onOpenProject: (id: string, runId?: string) => void;
  onOpenFinance: () => void;
  onChanged: () => void;
}) {
  const agent = state.agents.find((a) => a.id === agentId)!;
  const names = new Map(state.projects.map((p) => [p.id, p.name]));
  const runs = state.runs.filter((r) => r.agentId === agentId).slice(0, 5);
  const current: Run | undefined = runs.find((r) => r.status === 'running' || r.status === 'queued') ?? runs[0];
  const override = state.finance.overrides[agentId] ?? null;
  const todaySpend = state.finance.byAgent.find((b) => b.key === agentId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <aside className="agent-panel" aria-label={`Detalhes de ${agent.name}`}>
      <div className="agent-panel-head">
        <CrewAvatar agentId={agentId} model={visual.model} size={52} working={visual.mode === 'working'} />
        <div>
          <strong>{agent.name}</strong>
          {agent.engine === 'codex' ? (
            <span className="rank rank-codex">
              Codex · {agent.engineModel ?? 'padrão'} · {agent.effort}
            </span>
          ) : (
            <span className={`rank rank-${visual.model}`}>
              {RANK[visual.model]} · {visual.model}
            </span>
          )}
          <span className="muted small">{agent.room}</span>
        </div>
        <button className="btn btn-small agent-close" onClick={onClose} aria-label="Fechar">
          ×
        </button>
      </div>

      <div className={`agent-status mode-${visual.mode}`}>
        <span className={`dot run-${visual.mode === 'working' ? 'running' : visual.mode === 'queued' ? 'queued' : visual.mode === 'failed' || visual.mode === 'stopped' ? 'failed' : 'done'}`} />
        {MODE_LABEL[visual.mode]}
        {visual.project ? ` · ${visual.project}` : ''}
      </div>

      {current && (
        <div className="agent-current">
          <div className="muted small">{current.task}</div>
          <p className="mono">{current.status === 'failed' || current.status === 'stopped' ? current.error : current.activity ?? '—'}</p>
          <div className="muted small">
            {tokens(current.inputTokens + current.outputTokens + current.cacheReadTokens + current.cacheWriteTokens)} tok · {usd(current.costUsd)} · {current.toolCalls}{' '}
            {current.toolCalls === 1 ? 'ação' : 'ações'}
          </div>
          <div className="agent-actions">
            {current.projectId && (
              <button className="btn btn-small" onClick={() => onOpenProject(current.projectId!, current.id)}>
                Ver log ao vivo
              </button>
            )}
            {(current.status === 'running' || current.status === 'queued') && (
              <button className="btn btn-small btn-danger" onClick={() => api.stopRun(current.id).then(onChanged)}>
                Parar
              </button>
            )}
          </div>
        </div>
      )}

      {agent.engine === 'codex' ? (
        <p className="muted small">
          Roda no Codex (plano do ChatGPT): não gasta o orçamento do Claude. Para trocar de motor ou modelo, edite <code>engine</code> e{' '}
          <code>engineModel</code> em <code>agents/{agentId}.md</code>.
        </p>
      ) : (
      <label className="agent-rank">
        Patente (próximas missões)
        <select value={override ?? ''} onChange={(e) => api.setModel(agentId, (e.target.value || null) as ModelTier | null).then(onChanged)}>
          <option value="">padrão ({agent.model})</option>
          <option value="opus">opus · vermelho</option>
          <option value="sonnet">sonnet · azul</option>
          <option value="haiku">haiku · amarelo</option>
        </select>
      </label>
      )}

      <div className="muted small">Hoje: {todaySpend ? `${usd(todaySpend.usd)} em ${todaySpend.runs} missões` : 'nenhum gasto'}</div>

      <CrewOptions agentId={agentId} state={state} onChanged={onChanged} />

      {agentId === 'finance' && (
        <button className="btn btn-small" onClick={onOpenFinance}>
          Abrir a Tesouraria
        </button>
      )}

      {runs.length > 0 && (
        <div className="agent-history">
          <div className="feed-title">Missões recentes</div>
          {runs.map((r) => (
            <button key={r.id} className="agent-run" onClick={() => r.projectId && onOpenProject(r.projectId, r.id)} disabled={!r.projectId}>
              <span className={`dot run-${r.status}`} />
              <span className="agent-run-main">
                <span>{r.task}</span>
                <span className="muted small">
                  {r.projectId ? names.get(r.projectId) : 'geral'} · {ago(r.endedAt ?? r.startedAt ?? r.createdAt)}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
}
