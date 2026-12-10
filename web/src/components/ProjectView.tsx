import { useEffect, useMemo, useRef, useState } from 'react';
import { PIPELINE } from '../../../server/src/types.ts';
import { AREA_LABEL, RANK, STAGE_LABEL, ago, api, tokens, usd, type AgentInfo, type AppState, type ModelTier, type ProjectDetail, type Run, type RunEvent } from '../api.ts';
import { CrewAvatar } from './CrewAvatar.tsx';

interface Props {
  detail: ProjectDetail;
  initialRun?: string;
  state: AppState;
  liveEvents: RunEvent[];
  onChanged: () => void;
  onOpenApprovals: () => void;
}

const VISIBLE_STAGES = PIPELINE.filter((s) => s !== 'pushing');

export function ProjectView({ detail, initialRun, state, liveEvents, onChanged, onOpenApprovals }: Props) {
  const { project, runs, reports } = detail;
  const [selectedRun, setSelectedRun] = useState<string | null>(initialRun ?? null);
  const [tab, setTab] = useState<'log' | 'reports' | 'diagnosis'>('log');
  const crew = state.agents.filter((a) => a.id !== 'finance');
  const latest = useMemo(() => {
    const m = new Map<string, Run>();
    for (const r of runs) if (!m.has(r.agentId)) m.set(r.agentId, r);
    return m;
  }, [runs]);

  useEffect(() => {
    // Follow whoever is working when nothing is selected.
    if (!selectedRun && runs[0]) setSelectedRun(runs[0].id);
  }, [runs, selectedRun]);

  useEffect(() => setSelectedRun(initialRun ?? null), [project.id, initialRun]);

  const pendingHere = state.approvals.some((a) => a.status === 'pending' && a.projectId === project.id);
  const stageIdx = VISIBLE_STAGES.indexOf(project.stage === 'pushing' ? 'push_review' : project.stage);
  const failedIdx = project.failedStage ? VISIBLE_STAGES.indexOf(project.failedStage === 'pushing' ? 'push_review' : project.failedStage) : -1;

  return (
    <div className="project">
      <div className="project-main">
        <header className="project-head">
          <div>
            <h1>{project.name}</h1>
            <p className="muted mono">{project.source}</p>
          </div>
          <div className="project-meta">
            <span className={`pill stage-pill stage-${project.stage}`}>{STAGE_LABEL[project.stage]}</span>
            <span className="pill">gasto {usd(detail.spend)}</span>
            {project.githubUrl && (
              <a className="pill pill-link" href={project.githubUrl} target="_blank" rel="noreferrer">
                GitHub ↗
              </a>
            )}
            {pendingHere && (
              <button className="btn btn-attn btn-small" onClick={onOpenApprovals}>
                Precisa do seu OK
              </button>
            )}
            {project.stage === 'failed' && (
              <button className="btn btn-small" onClick={() => api.retry(project.id).then(onChanged)}>
                Tentar de novo
              </button>
            )}
          </div>
        </header>

        {project.error && project.stage === 'failed' && <p className="error banner-error">{project.error}</p>}

        <ol className="stepper" aria-label="Etapas">
          {VISIBLE_STAGES.map((s, i) => {
            const status =
              project.stage === 'failed'
                ? i < failedIdx
                  ? 'done'
                  : i === failedIdx
                    ? 'failed'
                    : 'todo'
                : project.stage === 'done' || i < stageIdx
                  ? 'done'
                  : i === stageIdx
                    ? 'current'
                    : 'todo';
            return (
              <li key={s} className={`step step-${status}`}>
                <span className="step-dot" aria-hidden />
                <span className="step-label">{STAGE_LABEL[s]}</span>
              </li>
            );
          })}
        </ol>

        {project.plan && (
          <div className="grades-bar">
            <span className="muted">Notas do diagnóstico</span>
            {Object.entries(project.plan.grades).map(([k, v]) => (
              <span key={k} className={`grade grade-${String(v).toUpperCase()}`}>
                {AREA_LABEL[k] ?? k} <b>{v}</b>
              </span>
            ))}
            {project.plan.stack && <span className="muted small">· {project.plan.stack}</span>}
          </div>
        )}

        <div className="crew-grid">
          {crew.map((a) => (
            <CrewCard
              key={a.id}
              agent={a}
              run={latest.get(a.id)}
              override={state.finance.overrides[a.id] ?? null}
              selected={latest.get(a.id)?.id === selectedRun}
              onSelect={(id) => {
                setSelectedRun(id);
                setTab('log');
              }}
              onChanged={onChanged}
              planned={project.plan ? project.plan.crew[a.id]?.enabled !== false : true}
            />
          ))}
        </div>

        <div className="panel">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'log'} className={tab === 'log' ? 'on' : ''} onClick={() => setTab('log')}>
              Log ao vivo
            </button>
            <button role="tab" aria-selected={tab === 'reports'} className={tab === 'reports' ? 'on' : ''} onClick={() => setTab('reports')}>
              Relatórios {reports.length > 0 && <span className="count">{reports.length}</span>}
            </button>
            <button role="tab" aria-selected={tab === 'diagnosis'} className={tab === 'diagnosis' ? 'on' : ''} onClick={() => setTab('diagnosis')}>
              Diagnóstico
            </button>
            {tab === 'log' && (
              <select className="run-select" value={selectedRun ?? ''} onChange={(e) => setSelectedRun(e.target.value)} aria-label="Execução">
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.agentId} · {r.task} · {r.status}
                  </option>
                ))}
              </select>
            )}
          </div>
          {tab === 'log' && <RunLog runId={selectedRun} liveEvents={liveEvents} />}
          {tab === 'reports' && <Reports reports={reports} />}
          {tab === 'diagnosis' && <pre className="doc">{project.diagnosis ?? 'O PM ainda não terminou o diagnóstico.'}</pre>}
        </div>
      </div>
      <Chat detail={detail} onChanged={onChanged} />
    </div>
  );
}

function CrewCard({
  agent,
  run,
  override,
  selected,
  planned,
  onSelect,
  onChanged,
}: {
  agent: AgentInfo;
  run: Run | undefined;
  override: ModelTier | null;
  selected: boolean;
  planned: boolean;
  onSelect: (id: string) => void;
  onChanged: () => void;
}) {
  const working = run?.status === 'running';
  const model = working ? run.model : override ?? agent.model;
  const status = run ? run.status : planned ? 'idle' : 'off';
  const label: Record<string, string> = {
    idle: 'aguardando',
    off: 'fora desta rodada',
    queued: 'na fila',
    running: 'trabalhando',
    done: 'concluído',
    failed: 'falhou',
    stopped: 'parado',
  };
  return (
    <div className={`crew-card status-${status} ${selected ? 'selected' : ''}`}>
      <button className="crew-card-main" onClick={() => run && onSelect(run.id)} disabled={!run}>
        <CrewAvatar agentId={agent.id} model={model} size={48} working={working} />
        <div className="crew-info">
          <strong>{agent.name}</strong>
          <span className={`rank rank-${model}`}>
            {RANK[model]} · {model}
          </span>
          <span className="crew-status">
            <span className={`dot run-${status}`} aria-hidden /> {label[status]}
            {run?.endedAt ? ` ${ago(run.endedAt)}` : ''}
          </span>
        </div>
      </button>
      <p className="crew-activity" title={run?.error ?? run?.activity ?? ''}>
        {run?.status === 'failed' || run?.status === 'stopped' ? run.error : run?.activity ?? agent.room}
      </p>
      <div className="crew-foot">
        <span className="muted small">
          {run ? `${tokens(run.inputTokens + run.outputTokens + run.cacheReadTokens + run.cacheWriteTokens)} tok · ${usd(run.costUsd)} · ${run.toolCalls} ${run.toolCalls === 1 ? 'ação' : 'ações'}` : '—'}
        </span>
        <div className="crew-ctrl">
          <select
            aria-label={`Patente de ${agent.name}`}
            value={override ?? ''}
            onChange={(e) => api.setModel(agent.id, (e.target.value || null) as ModelTier | null).then(onChanged)}
            title="Promover ou rebaixar (vale para as próximas execuções)"
          >
            <option value="">padrão ({agent.model})</option>
            <option value="opus">opus · vermelho</option>
            <option value="sonnet">sonnet · azul</option>
            <option value="haiku">haiku · amarelo</option>
          </select>
          {(run?.status === 'running' || run?.status === 'queued') && (
            <button className="btn btn-small btn-danger" onClick={() => api.stopRun(run.id).then(onChanged)}>
              Parar
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function RunLog({ runId, liveEvents }: { runId: string | null; liveEvents: RunEvent[] }) {
  const [events, setEvents] = useState<RunEvent[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    setEvents([]);
    if (runId) api.events(runId).then(setEvents).catch(() => setEvents([]));
  }, [runId]);

  const merged = useMemo(() => {
    const last = events.length ? events[events.length - 1].id : 0;
    return [...events, ...liveEvents.filter((e) => e.runId === runId && e.id > last)];
  }, [events, liveEvents, runId]);

  useEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [merged.length]);

  if (!runId) return <p className="muted pad">Nenhuma execução ainda.</p>;
  return (
    <div
      className="log"
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
    >
      {merged.length === 0 && <p className="muted">Aguardando o primeiro sinal…</p>}
      {merged.map((e) => (
        <div key={e.id} className={`log-line log-${e.kind}`}>
          <time>{new Date(e.createdAt).toLocaleTimeString('pt-BR')}</time>
          <span className="log-kind">{e.kind}</span>
          <span className="log-text">{e.text}</span>
        </div>
      ))}
    </div>
  );
}

function Reports({ reports }: { reports: ProjectDetail['reports'] }) {
  const [open, setOpen] = useState<string | null>(null);
  const current = reports.find((r) => r.name === open) ?? reports[0];
  if (!reports.length) return <p className="muted pad">Os relatórios aparecem aqui quando cada tripulante termina.</p>;
  return (
    <div className="reports">
      <div className="report-tabs">
        {reports.map((r) => (
          <button key={r.name} className={current?.name === r.name ? 'on' : ''} onClick={() => setOpen(r.name)}>
            {r.name}
          </button>
        ))}
      </div>
      <pre className="doc">{current?.content}</pre>
    </div>
  );
}

function Chat({ detail, onChanged }: { detail: ProjectDetail; onChanged: () => void }) {
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const pmBusy = detail.runs.some((r) => r.agentId === 'pm' && (r.status === 'running' || r.status === 'queued'));

  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [detail.messages.length]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    await api.chat(detail.project.id, t);
    onChanged();
  };

  return (
    <aside className="chat" aria-label="Conversa com o PM">
      <div className="chat-head">
        <CrewAvatar agentId="pm" model="sonnet" size={32} working={pmBusy} />
        <div>
          <strong>Product Manager</strong>
          <span className="muted small">{pmBusy ? 'pensando…' : 'na ponte'}</span>
        </div>
      </div>
      <div className="chat-body" ref={box}>
        {detail.messages.length === 0 && <p className="muted">O PM manda o diagnóstico aqui. Depois é só conversar.</p>}
        {detail.messages.map((m) => (
          <div key={m.id} className={`msg msg-${m.role}`}>
            <pre>{m.text}</pre>
            <time>{new Date(m.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</time>
          </div>
        ))}
      </div>
      <form className="chat-form" onSubmit={send}>
        <textarea
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="Ex.: roda o security de novo focando no login"
          aria-label="Mensagem para o PM"
        />
        <button className="btn btn-primary" disabled={!text.trim()}>
          Enviar
        </button>
      </form>
    </aside>
  );
}
