import { useEffect, useState } from 'react';
import { LANGUAGES, LANGUAGE_LABEL, LICENSES, LICENSE_LABEL, STAGE_LABEL, api, type AppState, type Project } from '../api.ts';

/** Crew members the plan can switch on or off per project. */
const OPTIONAL_CREW = ['qa', 'security', 'designer', 'integrator', 'translator'];
const BUSY = ['intake', 'diagnose', 'polish', 'integrate', 'translate', 'revalidate', 'release', 'pushing'];

interface Props {
  agentId: string;
  state: AppState;
  onChanged: () => void;
}

/** Per-project options shown when you click a crew member in the village. */
export function CrewOptions({ agentId, state, onChanged }: Props) {
  const projects = state.projects;
  const preferred = projects.find((p) => !['done', 'failed'].includes(p.stage)) ?? projects[0];
  const [projectId, setProjectId] = useState<string | null>(preferred?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const project = projects.find((p) => p.id === projectId) ?? preferred;

  useEffect(() => setError(null), [projectId, agentId]);

  const isPublisher = agentId === 'releaser';
  const isOptional = OPTIONAL_CREW.includes(agentId);
  if (!isPublisher && !isOptional) return null;
  if (!project) {
    return (
      <section className="crew-options">
        <div className="feed-title">Opções</div>
        <p className="muted small">Nenhum projeto ainda. Traga um app e as opções aparecem aqui.</p>
      </section>
    );
  }

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="crew-options" aria-label="Opções do projeto">
      {error && (
        <p className="crew-options-error small" role="alert">
          {error}
        </p>
      )}
      {isPublisher && <VisibilityList projects={projects} selected={project.id} onSelect={setProjectId} run={run} />}

      <label className="agent-rank">
        Projeto
        <select value={project.id} onChange={(e) => setProjectId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {STAGE_LABEL[p.stage]}
            </option>
          ))}
        </select>
      </label>

      {isOptional && <CrewToggle key={`${project.id}-${agentId}`} agentId={agentId} project={project} run={run} />}
      {agentId === 'translator' && <LanguagePicker key={project.id} project={project} run={run} />}
      {isPublisher && <RepoForm key={`${project.id}-${project.updatedAt}`} project={project} run={run} />}
      {isPublisher && <ReleaseOptions key={`rel-${project.id}-${project.updatedAt}`} project={project} run={run} />}
    </section>
  );
}

type Runner = (fn: () => Promise<unknown>) => Promise<void>;

function laterNote(project: Project): string | null {
  if (BUSY.includes(project.stage)) return 'A tripulação está trabalhando: a mudança vale a partir da próxima rodada.';
  if (project.stage === 'done' || project.stage === 'push_review') return 'Já passou dessa etapa: vale para uma nova rodada (peça ao PM).';
  return null;
}

function CrewToggle({ agentId, project, run }: { agentId: string; project: Project; run: Runner }) {
  const crew = project.plan?.crew[agentId];
  const [focus, setFocus] = useState(crew?.focus ?? '');
  if (!project.plan) return <p className="muted small">O PM ainda está fazendo o diagnóstico; as opções liberam quando o plano sair.</p>;
  const enabled = crew?.enabled ?? false;
  const note = laterNote(project);
  return (
    <div className="crew-options-block">
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(e) => run(() => api.setOptions(project.id, { crew: { [agentId]: { enabled: e.target.checked } } }))} />
        Trabalha neste projeto
      </label>
      {enabled && (
        <label className="agent-rank">
          Foco (o que o PM pediu; pode editar)
          <textarea
            rows={4}
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            onBlur={() => focus !== (crew?.focus ?? '') && run(() => api.setOptions(project.id, { crew: { [agentId]: { focus } } }))}
          />
        </label>
      )}
      {note && <p className="muted small">{note}</p>}
    </div>
  );
}

function LanguagePicker({ project, run }: { project: Project; run: Runner }) {
  if (!project.plan) return null;
  const chosen = new Set(project.plan.languages ?? LANGUAGES);
  const toggle = (lang: string, on: boolean) => {
    const next = LANGUAGES.filter((l) => (l === lang ? on : chosen.has(l)));
    return run(() => api.setOptions(project.id, { languages: next }));
  };
  return (
    <fieldset className="crew-options-block">
      <legend className="small">Idiomas do app (inglês é o padrão, português a 2ª opção)</legend>
      {LANGUAGES.map((l) => (
        <label key={l} className="check">
          <input type="checkbox" checked={chosen.has(l)} disabled={l === 'en' || (chosen.has(l) && chosen.size === 1)} onChange={(e) => toggle(l, e.target.checked)} />
          {LANGUAGE_LABEL[l]}
        </label>
      ))}
    </fieldset>
  );
}

function Seg({ value, onChange, disabled }: { value: 'private' | 'public'; onChange: (v: 'private' | 'public') => void; disabled?: boolean }) {
  return (
    <div className="seg" role="radiogroup" aria-label="Visibilidade">
      {(['private', 'public'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} disabled={disabled} onClick={() => value !== v && onChange(v)}>
          {v === 'private' ? '🔒 Privado' : '🌍 Público'}
        </button>
      ))}
    </div>
  );
}

function visibilityOf(p: Project): 'private' | 'public' {
  // A repository already on GitHub has its own visibility; a planned one follows the plan.
  return p.githubRepo ? p.visibility : p.plan?.repo.visibility ?? p.visibility;
}

/** Flips visibility: planned repos change the plan, published ones go through gh after a confirmation. */
function setVisibility(p: Project, v: 'private' | 'public', run: Runner) {
  if (p.githubRepo) {
    const warn =
      v === 'public'
        ? `Tornar ${p.githubRepo} PÚBLICO no GitHub agora? Qualquer pessoa vai poder ver o código e o histórico.`
        : `Tornar ${p.githubRepo} PRIVADO no GitHub agora? Stars e forks públicos podem ser perdidos.`;
    if (!window.confirm(warn)) return;
    return run(() => api.editGithub(p.id, { visibility: v }));
  }
  return run(() => api.setOptions(p.id, { repo: { visibility: v } }));
}

function VisibilityList({ projects, selected, onSelect, run }: { projects: Project[]; selected: string; onSelect: (id: string) => void; run: Runner }) {
  return (
    <div className="crew-options-block">
      <div className="feed-title">Visibilidade no GitHub</div>
      {projects.map((p) => (
        <div key={p.id} className={`vis-row ${p.id === selected ? 'selected' : ''}`}>
          <button className="vis-name" onClick={() => onSelect(p.id)} title={p.githubRepo ?? 'ainda não publicado'}>
            {p.name}
            <span className="muted small">{p.githubRepo ? 'no GitHub' : STAGE_LABEL[p.stage]}</span>
          </button>
          <Seg value={visibilityOf(p)} onChange={(v) => setVisibility(p, v, run)} disabled={BUSY.includes(p.stage) && !!p.githubRepo} />
        </div>
      ))}
    </div>
  );
}

function RepoForm({ project, run }: { project: Project; run: Runner }) {
  const repo = project.plan?.repo;
  const [name, setName] = useState(repo?.name ?? '');
  const [description, setDescription] = useState(repo?.description ?? '');
  const [topics, setTopics] = useState((repo?.topics ?? []).join(', '));
  const topicList = topics.split(',').map((t) => t.trim()).filter(Boolean);

  if (project.githubRepo) {
    return (
      <div className="crew-options-block">
        <div className="feed-title">Repositório publicado</div>
        <a className="pill pill-link" href={project.githubUrl ?? `https://github.com/${project.githubRepo}`} target="_blank" rel="noreferrer">
          {project.githubRepo} ↗
        </a>
        <label className="agent-rank">
          Descrição
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={350} />
        </label>
        <label className="agent-rank">
          Tópicos (vírgula)
          <input value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="react, pwa, supabase" />
        </label>
        <button className="btn btn-small" onClick={() => run(() => api.editGithub(project.id, { description, topics: topicList }))}>
          Salvar no GitHub
        </button>
      </div>
    );
  }

  if (!repo) return <p className="muted small">Sem plano ainda: por enquanto dá para escolher só a visibilidade, acima.</p>;
  const dirty = name !== repo.name || description !== repo.description || topicList.join(',') !== (repo.topics ?? []).join(',');
  return (
    <div className="crew-options-block">
      <div className="feed-title">Repositório novo</div>
      <label className="agent-rank">
        Nome
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
      </label>
      <label className="agent-rank">
        Descrição
        <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={350} />
      </label>
      <label className="agent-rank">
        Tópicos (vírgula)
        <input value={topics} onChange={(e) => setTopics(e.target.value)} placeholder="react, pwa, supabase" />
      </label>
      <button className="btn btn-small btn-primary" disabled={!dirty || !name.trim()} onClick={() => run(() => api.setOptions(project.id, { repo: { name, description, topics: topicList } }))}>
        Salvar destino
      </button>
      <p className="muted small">Nada vai para o GitHub sem a sua aprovação final.</p>
    </div>
  );
}

/** License and branch protection: what the Releaser adds and how main is guarded on GitHub. */
function ReleaseOptions({ project, run }: { project: Project; run: Runner }) {
  const repo = project.plan?.repo;
  if (!repo) return null;
  const protect = repo.protectMain !== false;
  const released = ['push_review', 'pushing', 'done'].includes(project.stage);
  const setProtect = (on: boolean) => {
    if (project.githubRepo && !window.confirm(on ? `Proteger a branch principal de ${project.githubRepo} agora?` : `Remover a proteção da branch principal de ${project.githubRepo}?`)) return;
    return run(() => (project.githubRepo ? api.editGithub(project.id, { protectMain: on }) : api.setOptions(project.id, { repo: { protectMain: on } })));
  };
  return (
    <div className="crew-options-block">
      <div className="feed-title">Licença e proteção</div>
      <label className="agent-rank">
        Licença
        <select value={repo.license ?? 'MIT'} onChange={(e) => run(() => api.setOptions(project.id, { repo: { license: e.target.value } }))}>
          {LICENSES.map((l) => (
            <option key={l} value={l}>
              {LICENSE_LABEL[l] ?? l}
            </option>
          ))}
        </select>
      </label>
      {released && <p className="muted small">O Releaser já rodou: a licença nova entra numa nova rodada (peça ao PM).</p>}
      <label className="check">
        <input type="checkbox" checked={protect} onChange={(e) => setProtect(e.target.checked)} />
        Proteger a main: só entra por PR aprovado pelo code owner (você)
      </label>
      <p className="muted small">
        Você, como admin, ainda pode fazer merge dos próprios PRs (o GitHub não deixa o autor aprovar o próprio PR). Em repo privado, a proteção exige GitHub Pro.
      </p>
    </div>
  );
}
