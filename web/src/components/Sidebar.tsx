import { useState } from 'react';
import { STAGE_LABEL, ago, type AppState } from '../api.ts';
import type { View } from '../App.tsx';
import { CrewAvatar } from './CrewAvatar.tsx';

interface Props {
  state: AppState;
  view: View;
  onSelect: (v: View) => void;
  onNew: () => void;
}

export function Sidebar({ state, view, onSelect, onNew }: Props) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const projects = state.projects.filter((p) => !q || p.name.toLowerCase().includes(q));
  const crew = state.agents.filter((a) => !q || a.name.toLowerCase().includes(q));
  const latestByAgent = new Map<string, (typeof state.runs)[number]>();
  for (const r of state.runs) if (!latestByAgent.has(r.agentId)) latestByAgent.set(r.agentId, r);

  return (
    <aside className="sidebar">
      <input
        className="search"
        placeholder="Buscar projeto ou tripulante"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Buscar"
      />
      <section>
        <div className="side-title">
          Projetos <span>{state.projects.length}</span>
        </div>
        {projects.length === 0 && (
          <button className="side-empty" onClick={onNew}>
            Nenhum projeto ainda. Traga o primeiro.
          </button>
        )}
        {projects.map((p) => (
          <button
            key={p.id}
            className={`side-item ${view.kind === 'project' && view.id === p.id ? 'active' : ''}`}
            onClick={() => onSelect({ kind: 'project', id: p.id })}
          >
            <span className={`dot stage-${p.stage}`} aria-hidden />
            <span className="side-main">
              <span className="side-name">{p.name}</span>
              <span className="side-sub">
                {STAGE_LABEL[p.stage]} · {ago(p.updatedAt)}
              </span>
            </span>
          </button>
        ))}
      </section>
      <section>
        <div className="side-title">
          Tripulação <span>{state.agents.length}</span>
        </div>
        {crew.map((a) => {
          const run = latestByAgent.get(a.id);
          const model = state.finance.overrides[a.id] ?? a.model;
          const working = run?.status === 'running';
          return (
            <div key={a.id} className="side-crew">
              <CrewAvatar agentId={a.id} model={working ? run!.model : model} size={28} working={working} />
              <span className="side-main">
                <span className="side-name">{a.name}</span>
                <span className="side-sub">{working ? run!.activity ?? 'trabalhando' : a.room}</span>
              </span>
            </div>
          );
        })}
      </section>
    </aside>
  );
}
