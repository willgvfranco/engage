import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type AppState, type ProjectDetail, type RunEvent } from './api.ts';
import { TopBar } from './components/TopBar.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { ProjectView } from './components/ProjectView.tsx';
import { FinanceView } from './components/FinanceView.tsx';
import { ApprovalsDrawer } from './components/ApprovalsDrawer.tsx';
import { NewProjectDialog } from './components/NewProjectDialog.tsx';
import { DoctorBanner } from './components/DoctorBanner.tsx';
import { VillageView } from './components/VillageView.tsx';

export type View = { kind: 'project'; id: string; runId?: string } | { kind: 'finance' } | { kind: 'home' };

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [view, setView] = useState<View>({ kind: 'home' });
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [liveEvents, setLiveEvents] = useState<RunEvent[]>([]);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [connected, setConnected] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const refresh = useCallback(async () => {
    try {
      setState(await api.state());
      setLoadError(null);
      const v = viewRef.current;
      if (v.kind === 'project') setDetail(await api.project(v.id));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, view]);

  // Live updates: events stream in directly, everything else triggers a debounced refetch.
  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: number | undefined;
    let retry: number | undefined;
    let closed = false;
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${proto}://${location.host}/ws`);
      socket.onopen = () => {
        setConnected(true);
        void refresh();
      };
      socket.onclose = () => {
        setConnected(false);
        if (!closed) retry = window.setTimeout(connect, 2000);
      };
      socket.onmessage = (msg) => {
        const data = JSON.parse(msg.data);
        if (data.type === 'event') {
          setLiveEvents((prev) => [...prev.slice(-400), data.payload]);
        } else {
          window.clearTimeout(timer);
          timer = window.setTimeout(() => void refresh(), 250);
        }
      };
    };
    connect();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      window.clearTimeout(retry);
      socket?.close();
    };
  }, [refresh]);

  if (!state) {
    return (
      <div className="boot">
        <div className="boot-mark" />
        <p>{loadError ? `Não consegui falar com o servidor: ${loadError}` : 'Ligando os motores…'}</p>
      </div>
    );
  }

  const pending = state.approvals.filter((a) => a.status === 'pending');

  return (
    <div className="app">
      <TopBar
        state={state}
        connected={connected}
        pendingCount={pending.length}
        onApprovals={() => setApprovalsOpen(true)}
        onFinance={() => setView({ kind: 'finance' })}
        onNew={() => setNewOpen(true)}
        onHome={() => setView({ kind: 'home' })}
      />
      <DoctorBanner doctor={state.doctor} onRecheck={() => api.doctor().then(refresh)} />
      <div className="layout">
        <Sidebar state={state} view={view} onSelect={setView} onNew={() => setNewOpen(true)} />
        <main className={`main ${view.kind === 'home' ? 'main-village' : ''}`}>
          {view.kind === 'finance' && <FinanceView state={state} onChanged={refresh} />}
          {view.kind === 'project' && detail && detail.project.id === view.id && (
            <ProjectView
              detail={detail}
              initialRun={view.runId}
              state={state}
              liveEvents={liveEvents}
              onChanged={refresh}
              onOpenApprovals={() => setApprovalsOpen(true)}
            />
          )}
          {view.kind === 'home' && (
            <VillageView
              state={state}
              liveEvents={liveEvents}
              onOpenProject={(id, runId) => setView({ kind: 'project', id, runId })}
              onOpenApprovals={() => setApprovalsOpen(true)}
              onOpenFinance={() => setView({ kind: 'finance' })}
              onNew={() => setNewOpen(true)}
              onChanged={refresh}
            />
          )}
        </main>
      </div>
      {approvalsOpen && (
        <ApprovalsDrawer
          approvals={state.approvals}
          projects={state.projects}
          onClose={() => setApprovalsOpen(false)}
          onChanged={refresh}
        />
      )}
      {newOpen && (
        <NewProjectDialog
          onClose={() => setNewOpen(false)}
          onCreated={(id) => {
            setNewOpen(false);
            setView({ kind: 'project', id });
          }}
        />
      )}
    </div>
  );
}
