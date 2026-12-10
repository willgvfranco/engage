import { LEVEL_LABEL, usd, type AppState } from '../api.ts';

interface Props {
  state: AppState;
  connected: boolean;
  pendingCount: number;
  onApprovals: () => void;
  onFinance: () => void;
  onNew: () => void;
  onHome: () => void;
}

export function TopBar({ state, connected, pendingCount, onApprovals, onFinance, onNew, onHome }: Props) {
  const f = state.finance;
  const working = state.runs.filter((r) => r.status === 'running').length;
  const pct = Math.min(100, Math.round((f.window5h / Math.max(0.01, f.budgets.window5hUsd)) * 100));
  return (
    <header className="topbar">
      <button className="brand" onClick={onHome} aria-label="Início">
        <span className="brand-mark" aria-hidden />
        <span className="brand-name">Engage</span>
        <span className={`conn ${connected ? 'on' : 'off'}`} title={connected ? 'Ao vivo' : 'Reconectando'} />
      </button>
      <div className="stats">
        <Stat value={state.projects.length} label="projetos" />
        <Stat value={working} label="trabalhando" />
        <Stat value={f.queued} label="na fila" />
        <Stat value={pendingCount} label="esperam seu OK" highlight={pendingCount > 0} />
      </div>
      <button className={`budget level-${f.level}`} onClick={onFinance} title={LEVEL_LABEL[f.level]}>
        <span className="budget-label">Janela 5h</span>
        <span className="meter" aria-hidden>
          <span style={{ width: `${pct}%` }} />
        </span>
        <span className="budget-value">
          {usd(f.window5h)} <small>/ {usd(f.budgets.window5hUsd)}</small>
        </span>
      </button>
      <div className="actions">
        <button className={`btn ${pendingCount ? 'btn-attn' : ''}`} onClick={onApprovals}>
          Aprovações {pendingCount > 0 && <span className="count">{pendingCount}</span>}
        </button>
        <button className="btn" onClick={onHome}>
          Vila
        </button>
        <button className="btn" onClick={onFinance}>
          Finanças
        </button>
        <button className="btn btn-primary" onClick={onNew}>
          + Projeto
        </button>
      </div>
    </header>
  );
}

function Stat({ value, label, highlight }: { value: number; label: string; highlight?: boolean }) {
  return (
    <div className={`stat ${highlight ? 'stat-hi' : ''}`}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}
