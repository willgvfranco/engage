import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { Approval, ApprovalKind, ChatMessage, Plan, Project, Run } from './types.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, source TEXT NOT NULL, workdir TEXT NOT NULL,
  base_branch TEXT, stage TEXT NOT NULL, failed_stage TEXT, error TEXT,
  github_repo TEXT, github_url TEXT, visibility TEXT NOT NULL DEFAULT 'private',
  pm_session_id TEXT, plan TEXT, diagnosis TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY, project_id TEXT, agent_id TEXT NOT NULL, task TEXT NOT NULL,
  model TEXT NOT NULL, effort TEXT NOT NULL, status TEXT NOT NULL, cwd TEXT NOT NULL,
  session_id TEXT, activity TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0, tool_calls INTEGER NOT NULL DEFAULT 0,
  result_text TEXT, error TEXT,
  created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS runs_by_time ON runs(started_at);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, kind TEXT NOT NULL,
  text TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_by_run ON events(run_id, id);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, project_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL,
  details TEXT NOT NULL, status TEXT NOT NULL, note TEXT,
  created_at INTEGER NOT NULL, decided_at INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

type Row = Record<string, any>;

function toProject(r: Row): Project {
  return {
    id: r.id,
    name: r.name,
    source: r.source,
    workdir: r.workdir,
    baseBranch: r.base_branch,
    stage: r.stage,
    failedStage: r.failed_stage,
    error: r.error,
    githubRepo: r.github_repo,
    githubUrl: r.github_url,
    visibility: r.visibility,
    pmSessionId: r.pm_session_id,
    plan: r.plan ? (JSON.parse(r.plan) as Plan) : null,
    diagnosis: r.diagnosis,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function toRun(r: Row): Run {
  return {
    id: r.id,
    projectId: r.project_id,
    agentId: r.agent_id,
    task: r.task,
    model: r.model,
    effort: r.effort,
    status: r.status,
    cwd: r.cwd,
    sessionId: r.session_id,
    activity: r.activity,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    cacheReadTokens: r.cache_read_tokens,
    cacheWriteTokens: r.cache_write_tokens,
    costUsd: r.cost_usd,
    toolCalls: r.tool_calls,
    resultText: r.result_text,
    error: r.error,
    createdAt: r.created_at,
    startedAt: r.started_at,
    endedAt: r.ended_at,
  };
}

function toApproval(r: Row): Approval {
  return {
    id: r.id,
    projectId: r.project_id,
    kind: r.kind,
    title: r.title,
    details: JSON.parse(r.details),
    status: r.status,
    note: r.note,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

const PROJECT_COLUMNS: Record<string, string> = {
  name: 'name',
  baseBranch: 'base_branch',
  stage: 'stage',
  failedStage: 'failed_stage',
  error: 'error',
  githubRepo: 'github_repo',
  githubUrl: 'github_url',
  visibility: 'visibility',
  pmSessionId: 'pm_session_id',
  plan: 'plan',
  diagnosis: 'diagnosis',
};

const RUN_COLUMNS: Record<string, string> = {
  model: 'model',
  status: 'status',
  sessionId: 'session_id',
  activity: 'activity',
  inputTokens: 'input_tokens',
  outputTokens: 'output_tokens',
  cacheReadTokens: 'cache_read_tokens',
  cacheWriteTokens: 'cache_write_tokens',
  costUsd: 'cost_usd',
  toolCalls: 'tool_calls',
  resultText: 'result_text',
  error: 'error',
  startedAt: 'started_at',
  endedAt: 'ended_at',
};

function buildUpdate(columns: Record<string, string>, patch: Record<string, unknown>) {
  const sets: string[] = [];
  const values: Array<string | number | null> = [];
  for (const [key, value] of Object.entries(patch)) {
    const col = columns[key];
    if (!col || value === undefined) continue;
    sets.push(`${col} = ?`);
    values.push(
      value === null ? null : typeof value === 'object' ? JSON.stringify(value) : (value as string | number),
    );
  }
  return { sets, values };
}

export class Store {
  readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA);
    // Runs that were alive when the server stopped can never finish now.
    this.db
      .prepare(
        "UPDATE runs SET status = 'stopped', error = 'servidor reiniciado', ended_at = ? WHERE status IN ('queued','running')",
      )
      .run(Date.now());
  }

  // Projects
  createProject(p: { name: string; source: string; workdir: string; visibility: 'private' | 'public' }): Project {
    const id = randomUUID().slice(0, 8);
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO projects (id, name, source, workdir, stage, visibility, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'intake', ?, ?, ?)`,
      )
      .run(id, p.name, p.source, p.workdir.replace('{id}', id), p.visibility, now, now);
    return this.getProject(id)!;
  }

  getProject(id: string): Project | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
    return row ? toProject(row as Row) : null;
  }

  listProjects(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all() as Row[]).map(toProject);
  }

  updateProject(id: string, patch: Partial<Project>): Project {
    const { sets, values } = buildUpdate(PROJECT_COLUMNS, patch as Record<string, unknown>);
    sets.push('updated_at = ?');
    values.push(Date.now());
    this.db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
    return this.getProject(id)!;
  }

  // Runs
  createRun(r: Pick<Run, 'projectId' | 'agentId' | 'task' | 'model' | 'effort' | 'cwd'>): Run {
    const id = randomUUID().slice(0, 12);
    this.db
      .prepare(
        `INSERT INTO runs (id, project_id, agent_id, task, model, effort, status, cwd, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
      )
      .run(id, r.projectId, r.agentId, r.task, r.model, r.effort, r.cwd, Date.now());
    return this.getRun(id)!;
  }

  getRun(id: string): Run | null {
    const row = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id);
    return row ? toRun(row as Row) : null;
  }

  updateRun(id: string, patch: Partial<Run>): Run {
    const { sets, values } = buildUpdate(RUN_COLUMNS, patch as Record<string, unknown>);
    if (sets.length) this.db.prepare(`UPDATE runs SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
    return this.getRun(id)!;
  }

  listRuns(opts: { projectId?: string; limit?: number } = {}): Run[] {
    const limit = opts.limit ?? 200;
    const rows = opts.projectId
      ? this.db.prepare('SELECT * FROM runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?').all(opts.projectId, limit)
      : this.db.prepare('SELECT * FROM runs ORDER BY created_at DESC LIMIT ?').all(limit);
    return (rows as Row[]).map(toRun);
  }

  /** Estimated spend of runs started since `since` (live runs included). */
  spendSince(since: number, projectId?: string): number {
    const row = projectId
      ? this.db.prepare('SELECT COALESCE(SUM(cost_usd),0) AS s FROM runs WHERE started_at >= ? AND project_id = ?').get(since, projectId)
      : this.db.prepare('SELECT COALESCE(SUM(cost_usd),0) AS s FROM runs WHERE started_at >= ?').get(since);
    return Number((row as Row).s);
  }

  projectSpend(projectId: string): number {
    const row = this.db.prepare('SELECT COALESCE(SUM(cost_usd),0) AS s FROM runs WHERE project_id = ?').get(projectId);
    return Number((row as Row).s);
  }

  spendBy(column: 'agent_id' | 'project_id', since: number): Array<{ key: string | null; usd: number; tokens: number; runs: number }> {
    const rows = this.db
      .prepare(
        `SELECT ${column} AS key, SUM(cost_usd) AS usd,
                SUM(input_tokens + output_tokens + cache_read_tokens + cache_write_tokens) AS tokens, COUNT(*) AS runs
         FROM runs WHERE started_at >= ? GROUP BY ${column} ORDER BY usd DESC`,
      )
      .all(since) as Row[];
    return rows.map((r) => ({ key: r.key, usd: Number(r.usd), tokens: Number(r.tokens), runs: Number(r.runs) }));
  }

  spendByHour(since: number): Array<{ hour: number; usd: number }> {
    const rows = this.db
      .prepare(
        `SELECT (started_at / 3600000) * 3600000 AS hour, SUM(cost_usd) AS usd
         FROM runs WHERE started_at >= ? GROUP BY hour ORDER BY hour`,
      )
      .all(since) as Row[];
    return rows.map((r) => ({ hour: Number(r.hour), usd: Number(r.usd) }));
  }

  // Events (live log)
  addEvent(runId: string, kind: string, text: string): { id: number; runId: string; kind: string; text: string; createdAt: number } {
    const createdAt = Date.now();
    const res = this.db.prepare('INSERT INTO events (run_id, kind, text, created_at) VALUES (?, ?, ?, ?)').run(runId, kind, text, createdAt);
    return { id: Number(res.lastInsertRowid), runId, kind, text, createdAt };
  }

  listEvents(runId: string, limit = 500) {
    const rows = this.db
      .prepare('SELECT * FROM (SELECT * FROM events WHERE run_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id')
      .all(runId, limit) as Row[];
    return rows.map((r) => ({ id: r.id, runId: r.run_id, kind: r.kind, text: r.text, createdAt: r.created_at }));
  }

  // Approvals
  createApproval(a: { projectId: string | null; kind: ApprovalKind; title: string; details: Record<string, unknown> }): Approval {
    const id = randomUUID().slice(0, 8);
    this.db
      .prepare(
        `INSERT INTO approvals (id, project_id, kind, title, details, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(id, a.projectId, a.kind, a.title, JSON.stringify(a.details), Date.now());
    return this.getApproval(id)!;
  }

  getApproval(id: string): Approval | null {
    const row = this.db.prepare('SELECT * FROM approvals WHERE id = ?').get(id);
    return row ? toApproval(row as Row) : null;
  }

  listApprovals(limit = 50): Approval[] {
    return (
      this.db
        .prepare("SELECT * FROM approvals ORDER BY (status = 'pending') DESC, created_at DESC LIMIT ?")
        .all(limit) as Row[]
    ).map(toApproval);
  }

  pendingApproval(kind: ApprovalKind, projectId: string | null): Approval | null {
    const row = projectId
      ? this.db.prepare("SELECT * FROM approvals WHERE kind = ? AND project_id = ? AND status = 'pending'").get(kind, projectId)
      : this.db.prepare("SELECT * FROM approvals WHERE kind = ? AND project_id IS NULL AND status = 'pending'").get(kind);
    return row ? toApproval(row as Row) : null;
  }

  decideApproval(id: string, status: 'approved' | 'rejected', note: string | null): Approval {
    this.db
      .prepare("UPDATE approvals SET status = ?, note = ?, decided_at = ? WHERE id = ? AND status = 'pending'")
      .run(status, note, Date.now(), id);
    return this.getApproval(id)!;
  }

  // Chat
  addMessage(projectId: string, role: ChatMessage['role'], text: string): ChatMessage {
    const msg: ChatMessage = { id: randomUUID().slice(0, 12), projectId, role, text, createdAt: Date.now() };
    this.db
      .prepare('INSERT INTO messages (id, project_id, role, text, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(msg.id, projectId, role, text, msg.createdAt);
    return msg;
  }

  listMessages(projectId: string): ChatMessage[] {
    return (
      this.db.prepare('SELECT * FROM messages WHERE project_id = ? ORDER BY created_at').all(projectId) as Row[]
    ).map((r) => ({ id: r.id, projectId: r.project_id, role: r.role, text: r.text, createdAt: r.created_at }));
  }

  // Settings
  getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
    return row ? (JSON.parse(row.value) as T) : fallback;
  }

  setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }
}
