import { useEffect, useState } from 'react';
import { AREA_LABEL, LANGUAGE_LABEL, ago, api, usd, type Approval, type Project } from '../api.ts';

interface Props {
  approvals: Approval[];
  projects: Project[];
  onClose: () => void;
  onChanged: () => void;
}

export function ApprovalsDrawer({ approvals, projects, onClose, onChanged }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const names = new Map(projects.map((p) => [p.id, p.name]));
  const pending = approvals.filter((a) => a.status === 'pending');
  const decided = approvals.filter((a) => a.status !== 'pending').slice(0, 10);

  return (
    <div className="overlay overlay-right" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" aria-label="Caixa de aprovações">
        <div className="drawer-head">
          <h2>Caixa de aprovações</h2>
          <button className="btn btn-small" onClick={onClose} aria-label="Fechar">
            Fechar
          </button>
        </div>
        {pending.length === 0 && <p className="muted pad">Nada esperando por você.</p>}
        {pending.map((a) => (
          <ApprovalCard key={a.id} approval={a} projectName={a.projectId ? names.get(a.projectId) : undefined} onChanged={onChanged} />
        ))}
        {decided.length > 0 && <div className="side-title pad">Decididas</div>}
        {decided.map((a) => (
          <div key={a.id} className="approval decided">
            <span className={`pill ${a.status === 'approved' ? 'pill-ok' : 'pill-bad'}`}>{a.status === 'approved' ? 'aprovada' : 'recusada'}</span>
            <span>{a.title}</span>
            <small className="muted">{ago(a.decidedAt)}</small>
          </div>
        ))}
      </aside>
    </div>
  );
}

function ApprovalCard({ approval: a, projectName, onChanged }: { approval: Approval; projectName?: string; onChanged: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = a.details as Record<string, any>;

  const decide = async (decision: 'approve' | 'reject') => {
    setBusy(true);
    setError(null);
    try {
      await api.decide(a.id, decision, note);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className={`approval kind-${a.kind}`}>
      <div className="approval-head">
        <span className="pill">{a.kind === 'plan' ? 'Plano' : a.kind === 'push' ? 'GitHub' : 'Orçamento'}</span>
        <strong>{a.title}</strong>
        <small className="muted">
          {projectName ? `${projectName} · ` : ''}
          {ago(a.createdAt)}
        </small>
      </div>

      {a.kind === 'plan' && (
        <div className="approval-body">
          {d.summary && <p>{d.summary}</p>}
          {d.stack && <p className="muted">Stack: {d.stack}</p>}
          {d.grades && (
            <div className="grades">
              {Object.entries(d.grades as Record<string, string>).map(([k, v]) => (
                <span key={k} className={`grade grade-${String(v).toUpperCase()}`}>
                  {AREA_LABEL[k] ?? k} <b>{v}</b>
                </span>
              ))}
            </div>
          )}
          {Object.entries((d.crew ?? {}) as Record<string, { enabled: boolean; focus: string }>).map(([agent, c]) => (
            <div key={agent} className={`focus ${c.enabled ? '' : 'off'}`}>
              <strong>{agent}</strong> {c.enabled ? '' : '(fora desta rodada)'}
              {c.enabled && <pre>{c.focus}</pre>}
            </div>
          ))}
          {Array.isArray(d.languages) && d.crew?.translator?.enabled && (
            <p className="muted">Idiomas: {(d.languages as string[]).map((l) => LANGUAGE_LABEL[l] ?? l).join(', ')}</p>
          )}
          {d.repo && (
            <p className="muted">
              Repositório: {d.repo.name} ({d.repo.visibility === 'public' ? 'público' : 'privado'}, licença {d.repo.license ?? 'MIT'}) · {d.repo.description}
            </p>
          )}
          <p className="muted small">Dica: clique nos tripulantes na vila para ligar/desligar cada um, escolher idiomas ou mudar o repositório.</p>
        </div>
      )}

      {a.kind === 'push' && (
        <div className="approval-body">
          <dl className="kv">
            <dt>Destino</dt>
            <dd>{d.repo}</dd>
            {d.visibility && (
              <>
                <dt>Visibilidade</dt>
                <dd>{d.visibility === 'public' ? 'Público' : 'Privado'}</dd>
              </>
            )}
            {d.license && (
              <>
                <dt>Licença</dt>
                <dd>{d.license === 'none' ? 'Nenhuma (todos os direitos reservados)' : d.license}</dd>
              </>
            )}
            {d.protectMain !== undefined && (
              <>
                <dt>Main</dt>
                <dd>{d.protectMain ? 'Protegida: só PR aprovado pelo code owner' : 'Sem proteção'}</dd>
              </>
            )}
            {Array.isArray(d.assets) && (
              <>
                <dt>Downloads</dt>
                <dd>{d.assets.length ? (d.assets as string[]).join(', ') : 'nenhum arquivo para baixar'}</dd>
              </>
            )}
            {Array.isArray(d.topics) && d.topics.length > 0 && (
              <>
                <dt>Tópicos</dt>
                <dd>{(d.topics as string[]).join(', ')}</dd>
              </>
            )}
            {d.version && (
              <>
                <dt>Versão</dt>
                <dd>{d.version}</dd>
              </>
            )}
          </dl>
          <p>{d.effect}</p>
        </div>
      )}

      {a.kind === 'budget' && (
        <div className="approval-body">
          <dl className="kv">
            <dt>Janela 5h</dt>
            <dd>
              {usd(d.window5h ?? 0)} / {usd(d.budgets?.window5hUsd ?? 0)}
            </dd>
            <dt>Hoje</dt>
            <dd>
              {usd(d.today ?? 0)} / {usd(d.budgets?.dailyUsd ?? 0)}
            </dd>
            {d.projectSpend !== undefined && (
              <>
                <dt>Projeto</dt>
                <dd>
                  {usd(d.projectSpend)} / {usd(d.budgets?.projectUsd ?? 0)}
                </dd>
              </>
            )}
          </dl>
          <p>{d.effect}</p>
        </div>
      )}

      {a.kind !== 'budget' && (
        <textarea
          rows={2}
          placeholder={a.kind === 'plan' ? 'Recado para a tripulação (opcional)' : 'Observação (opcional)'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      {error && <p className="error">{error}</p>}
      <div className="dialog-actions">
        <button className="btn" disabled={busy} onClick={() => decide('reject')}>
          Recusar
        </button>
        <button className="btn btn-primary" disabled={busy} onClick={() => decide('approve')}>
          {a.kind === 'plan' ? 'Aprovar e começar' : a.kind === 'push' ? 'Aprovar envio' : 'Liberar +50%'}
        </button>
      </div>
    </div>
  );
}
