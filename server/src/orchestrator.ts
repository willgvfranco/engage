import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { loadAgents } from './agents.ts';
import { locateClaude, runDoctor, spawnClaude, type Doctor, type SpawnedRun } from './claude.ts';
import { codexIsolationDir, spawnCodex } from './codex.ts';
import type { StreamEvent } from './streamParser.ts';
import type { Store } from './db.ts';
import {
  DEFAULT_BUDGETS,
  assess,
  canStart,
  concurrencyFor,
  estimateCost,
  minutesToExhaustion,
  resolveModel,
  sanitizeBudgets,
  tripReason,
  type Budgets,
  type Level,
} from './finance.ts';
import { addWorktree, commitLeftovers, git, githubSlug, hasCommitsAhead, importSource, merge, mergeInProgress, tryGit } from './git.ts';
import { extractFencedJson } from './streamParser.ts';
import { LANGUAGES, LICENSES, type AgentDef, type Approval, type ModelTier, type Plan, type Project, type RepoSettings, type Run, type Stage, type Usage } from './types.ts';

const exec = promisify(execFile);
const HOUR = 3_600_000;
const POLISH_CREW = ['qa', 'security', 'designer', 'integrator'];
/** Crew members the plan can switch on or off per project. */
const OPTIONAL_CREW = [...POLISH_CREW, 'translator'];
const BUSY_STAGES: Stage[] = ['intake', 'diagnose', 'polish', 'integrate', 'translate', 'revalidate', 'release', 'pushing'];

export interface ProjectOptions {
  repo?: Partial<RepoSettings>;
  languages?: string[];
  crew?: Record<string, { enabled?: boolean; focus?: string }>;
}

function cleanLanguages(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const set = new Set(value.filter((l): l is string => typeof l === 'string'));
  if (!set.size) return null;
  // English is always the default and fallback.
  set.add('en');
  return LANGUAGES.filter((l) => set.has(l));
}

function cleanTopics(value: unknown): string[] | undefined {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : null;
  if (!raw) return undefined;
  return [...new Set(raw.map((t) => String(t).trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean))].slice(0, 20);
}

function cleanLicense(value: unknown): string | undefined {
  return typeof value === 'string' && (LICENSES as readonly string[]).includes(value) ? value : undefined;
}

interface ReleaseInfo {
  version: string | null;
  notes: string;
  assets: string[];
}

function repoSlug(name: string): string {
  return name.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
}
const LEVEL_ORDER: Level[] = ['ok', 'warn', 'downgrade', 'essential', 'halt'];

export interface Paths {
  root: string;
  agentsDir: string;
  dataDir: string;
  workspacesDir: string;
}

interface RunRequest {
  projectId: string | null;
  agentId: string;
  task: string;
  prompt: string;
  cwd: string;
  reportPath?: string;
  branch?: string;
  resumeSessionId?: string | null;
  allowedTools?: string[];
  disallowedTools?: string[];
}

interface Pending {
  run: Run;
  req: RunRequest;
  resolve: (run: Run) => void;
}

interface Live {
  kill: () => void;
  stopReason: string | null;
}

interface PipelineOptions {
  agents?: string[];
  focus?: Record<string, string>;
  ownerNote?: string | null;
}

export type BusMessage =
  | { type: 'event'; payload: { runId: string; kind: string; text: string; createdAt: number } }
  | { type: 'changed'; payload: { scope: 'run' | 'project' | 'approval' | 'finance' | 'message' | 'doctor'; projectId?: string | null } };

function stripFence(text: string, tag: string): string {
  return text.replace(new RegExp('```' + tag + '\\s*\\n[\\s\\S]*?```', 'g'), '').trim();
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class Orchestrator {
  readonly bus = new EventEmitter();
  private agentCache: Map<string, AgentDef>;

  /** Re-reads agents/*.md on use, so prompt and permission edits apply without a restart. */
  get agents(): Map<string, AgentDef> {
    try {
      const fresh = loadAgents(this.paths.agentsDir);
      if (fresh.size) this.agentCache = fresh;
    } catch {
      // keep the last good definitions
    }
    return this.agentCache;
  }
  doctor: Doctor | null = null;

  private readonly store: Store;
  private readonly paths: Paths;
  private claudeBin: string | null = null;
  private queue: Pending[] = [];
  private live = new Map<string, Live>();
  private ticker: NodeJS.Timeout | null = null;

  constructor(store: Store, agents: Map<string, AgentDef>, paths: Paths) {
    this.store = store;
    this.agentCache = agents;
    this.paths = paths;
  }

  async init(): Promise<void> {
    this.claudeBin = await locateClaude();
    await this.refreshDoctor();
    // Budgets drift as the 5h window slides; re-check the queue regularly.
    this.ticker = setInterval(() => this.pump(), 30_000);
    this.ticker.unref();
    this.resumeInterrupted();
    void this.syncGithubVisibility();
  }

  /** A restart (for example node --watch) kills running agents. Pick their pipelines back up. */
  private resumeInterrupted() {
    for (const p of this.store.listProjects()) {
      if (p.stage === 'integrate' || p.stage === 'translate' || p.stage === 'revalidate' || p.stage === 'release') {
        this.say(p.id, 'system', `Servidor reiniciado durante "${p.stage}". Retomando de onde parou.`);
        void this.runFrom(p.id, p.stage);
      } else if (p.stage === 'intake' || p.stage === 'diagnose' || p.stage === 'polish' || p.stage === 'pushing') {
        // Polish and push are not resumed automatically: a retry rebuilds worktrees or talks to GitHub.
        this.setStage(p.id, 'failed', { failedStage: p.stage, error: 'servidor reiniciado' });
        this.say(p.id, 'system', `Servidor reiniciado durante "${p.stage}". Use "Tentar de novo" para continuar.`);
      }
    }
  }

  /** Stops background timers (tests close the database right after). */
  close() {
    if (this.ticker) clearInterval(this.ticker);
  }

  async refreshDoctor(): Promise<Doctor> {
    this.doctor = await runDoctor();
    this.claudeBin = this.doctor.claudeBin;
    this.emit({ type: 'changed', payload: { scope: 'doctor' } });
    return this.doctor;
  }

  private emit(msg: BusMessage) {
    this.bus.emit('msg', msg);
  }

  private changed(scope: 'run' | 'project' | 'approval' | 'finance' | 'message', projectId?: string | null) {
    this.emit({ type: 'changed', payload: { scope, projectId } });
  }

  // ---------------------------------------------------------------- finance

  budgets(): Budgets {
    return { ...DEFAULT_BUDGETS, ...this.store.getSetting<Partial<Budgets>>('budgets', {}) };
  }

  setBudgets(input: Record<string, unknown>): Budgets {
    const next = sanitizeBudgets(input, this.budgets());
    this.store.setSetting('budgets', next);
    this.changed('finance');
    this.pump();
    return next;
  }

  modelOverrides(): Record<string, ModelTier> {
    return this.store.getSetting<Record<string, ModelTier>>('modelOverrides', {});
  }

  setModelOverride(agentId: string, model: ModelTier | null) {
    if (!this.agents.has(agentId)) throw new Error(`Agente desconhecido: ${agentId}`);
    const overrides = this.modelOverrides();
    if (model) overrides[agentId] = model;
    else delete overrides[agentId];
    this.store.setSetting('modelOverrides', overrides);
    this.changed('finance');
  }

  private startOfDay(): number {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  financeSnapshot() {
    const now = Date.now();
    const b = this.budgets();
    const window5h = this.store.spendSince(now - 5 * HOUR);
    const today = this.store.spendSince(this.startOfDay());
    const lastHour = this.store.spendSince(now - HOUR);
    const a = assess({ window5h, today }, b);
    return {
      budgets: b,
      window5h,
      today,
      lastHour,
      level: a.level,
      ratio: a.ratio,
      binding: a.binding,
      minutesLeft: minutesToExhaustion(window5h, lastHour, b),
      concurrency: concurrencyFor(a.level, b.maxConcurrent),
      running: this.live.size,
      queued: this.queue.length,
      byAgent: this.store.spendBy('agent_id', this.startOfDay()),
      byProject: this.store.spendBy('project_id', now - 7 * 24 * HOUR),
      byHour: this.store.spendByHour(now - 24 * HOUR),
      overrides: this.modelOverrides(),
      briefing: this.store.getSetting<{ text: string; at: number } | null>('financeBriefing', null),
    };
  }

  private levelFor(projectId: string | null): Level {
    const b = this.budgets();
    const now = Date.now();
    const global = assess({ window5h: this.store.spendSince(now - 5 * HOUR), today: this.store.spendSince(this.startOfDay()) }, b).level;
    if (!projectId) return global;
    const project = assess({ window5h: 0, today: 0, project: this.store.projectSpend(projectId) }, b).level;
    return LEVEL_ORDER[Math.max(LEVEL_ORDER.indexOf(global), LEVEL_ORDER.indexOf(project))];
  }

  private pump() {
    const b = this.budgets();
    const globalLevel = this.levelFor(null);
    const limit = concurrencyFor(globalLevel, b.maxConcurrent);
    const blockedProjects = new Set<string | null>();
    let i = 0;
    while (this.live.size < limit && i < this.queue.length) {
      const pending = this.queue[i];
      const agent = this.agents.get(pending.run.agentId)!;
      const level = this.levelFor(pending.run.projectId);
      if (!canStart(agent.essential, level)) {
        if (level === 'halt') blockedProjects.add(globalLevel === 'halt' ? null : pending.run.projectId);
        i++;
        continue;
      }
      this.queue.splice(i, 1);
      void this.execute(pending, level);
    }
    if (globalLevel === 'halt' && this.queue.length) blockedProjects.add(null);
    for (const projectId of blockedProjects) this.requestBudget(projectId);
    this.changed('finance');
  }

  private requestBudget(projectId: string | null) {
    if (this.store.pendingApproval('budget', projectId)) return;
    const snap = this.financeSnapshot();
    const project = projectId ? this.store.getProject(projectId) : null;
    this.store.createApproval({
      projectId,
      kind: 'budget',
      title: project ? `Orçamento do projeto ${project.name} esgotado` : 'Orçamento esgotado: equipe parada',
      details: {
        binding: project ? 'project' : snap.binding,
        window5h: snap.window5h,
        today: snap.today,
        projectSpend: projectId ? this.store.projectSpend(projectId) : undefined,
        budgets: snap.budgets,
        queued: this.queue.length,
        effect: 'Aprovar aumenta em 50% o limite que estourou e libera a fila.',
      },
    });
    this.changed('approval', projectId);
  }

  // ---------------------------------------------------------------- runs

  startRun(req: RunRequest): Promise<Run> {
    const agent = this.agents.get(req.agentId);
    if (!agent) throw new Error(`Agente desconhecido: ${req.agentId}`);
    const run = this.store.createRun({
      projectId: req.projectId,
      agentId: agent.id,
      task: req.task,
      model: agent.model,
      effort: agent.effort,
      cwd: req.cwd,
    });
    this.changed('run', req.projectId);
    return new Promise((resolve) => {
      this.queue.push({ run, req, resolve });
      this.pump();
    });
  }

  stopRun(runId: string): boolean {
    const idx = this.queue.findIndex((p) => p.run.id === runId);
    if (idx >= 0) {
      const [pending] = this.queue.splice(idx, 1);
      const run = this.store.updateRun(runId, { status: 'stopped', error: 'removido da fila', endedAt: Date.now() });
      pending.resolve(run);
      this.changed('run', run.projectId);
      return true;
    }
    const live = this.live.get(runId);
    if (!live) return false;
    live.stopReason = 'parado pelo comandante';
    live.kill();
    return true;
  }

  private systemPrompt(agent: AgentDef, req: RunRequest, project: Project | null): string {
    const lines = [
      agent.prompt,
      '',
      '## Engage mission context',
      project ? `- Project: ${project.name}` : null,
      `- Working directory: ${req.cwd}${req.branch ? ` (git worktree on branch \`${req.branch}\`)` : ''}. Only modify files inside it.`,
      req.reportPath ? `- Report path: ${req.reportPath} (write your final report there in Markdown, overwrite if it exists).` : null,
      '- Dependencies are not installed in fresh worktrees; install them first if you need to run the project.',
      '- Never push, never add git remotes, never print or copy secret values into reports.',
      '- When you finish, reply with a 3 to 5 line summary in Brazilian Portuguese.',
    ];
    return lines.filter((l) => l !== null).join('\n');
  }

  private async execute(pending: Pending, level: Level): Promise<void> {
    const { req } = pending;
    const runId = pending.run.id;
    const agent = this.agents.get(req.agentId)!;
    const model = resolveModel(agent.model, this.modelOverrides()[agent.id] ?? null, level);
    const engineModel = agent.engineModel ?? 'gpt-6.2-sol';
    const live: Live = { kill: () => {}, stopReason: null };
    this.live.set(runId, live);

    const finish = (patch: Partial<Run>) => {
      this.live.delete(runId);
      const run = this.store.updateRun(runId, { ...patch, endedAt: Date.now() });
      this.changed('run', run.projectId);
      pending.resolve(run);
      this.pump();
    };

    this.store.updateRun(runId, { status: 'running', model, startedAt: Date.now(), activity: 'iniciando' });
    if (agent.engine === 'claude' && model !== (this.modelOverrides()[agent.id] ?? agent.model)) {
      this.logEvent(runId, 'finance', `Finanças rebaixou ${agent.name} para ${model} (orçamento em nível "${level}").`);
    }
    this.changed('run', req.projectId);

    const codexBin = this.doctor?.codexBin ?? null;
    if (agent.engine === 'codex' && !codexBin) {
      finish({ status: 'failed', error: 'CLI do Codex não encontrado. Instale com: npm install -g @openai/codex e rode codex login.' });
      return;
    }
    if (agent.engine === 'claude' && !this.claudeBin) {
      finish({ status: 'failed', error: 'CLI do Claude não encontrado. Veja o Diagnóstico.' });
      return;
    }

    const project = req.projectId ? this.store.getProject(req.projectId) : null;
    const promptDir = join(this.paths.dataDir, 'prompts');
    await mkdir(promptDir, { recursive: true });
    const systemPromptFile = join(promptDir, `${runId}.md`);
    await writeFile(systemPromptFile, this.systemPrompt(agent, req, project), 'utf8');

    const extraDirs = req.reportPath ? [join(req.reportPath, '..')] : [];
    const messages = new Map<string, Usage>();
    let toolCalls = 0;
    let costUsd = 0;
    let finalCost = 0;
    let sessionId: string | null = null;
    let resultText = '';
    let resultError = false;
    const stderrTail: string[] = [];
    let lastFlush = 0;

    const flush = (activity?: string, force = false) => {
      const now = Date.now();
      if (!force && now - lastFlush < 700 && !activity) return;
      lastFlush = now;
      const total = [...messages.values()].reduce(
        (a, u) => ({
          inputTokens: a.inputTokens + u.inputTokens,
          outputTokens: a.outputTokens + u.outputTokens,
          cacheReadTokens: a.cacheReadTokens + u.cacheReadTokens,
          cacheWriteTokens: a.cacheWriteTokens + u.cacheWriteTokens,
        }),
        { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      );
      // Codex runs on the ChatGPT plan: tokens are tracked, but they do not spend the Claude budget.
      costUsd = agent.engine === 'codex' ? 0 : estimateCost(model, total);
      this.store.updateRun(runId, { ...total, costUsd: Math.max(costUsd, finalCost), toolCalls, activity });
      this.changed('run', req.projectId);

      const reason = tripReason({ costUsd, toolCalls }, this.budgets());
      if (reason && !live.stopReason) {
        live.stopReason = `Finanças acionou o disjuntor: ${reason}`;
        this.logEvent(runId, 'finance', live.stopReason);
        live.kill();
      }
    };

    const onEvent = (ev: StreamEvent) => {
        switch (ev.kind) {
          case 'init':
            sessionId = ev.sessionId;
            this.store.updateRun(runId, { sessionId });
            this.logEvent(runId, 'system', `Sessão iniciada (${agent.engine === 'codex' ? `codex ${engineModel}` : ev.model || model}).`);
            break;
          case 'text':
            this.logEvent(runId, 'text', ev.text);
            flush(ev.text.slice(0, 140));
            break;
          case 'tool':
            toolCalls++;
            this.logEvent(runId, 'tool', ev.summary);
            flush(ev.summary);
            break;
          case 'tool_result':
            if (ev.isError) this.logEvent(runId, 'error', ev.text);
            break;
          case 'usage': {
            // The same message id can be reported more than once as it streams; keep the latest.
            messages.set(ev.messageId, ev.usage);
            flush();
            break;
          }
          case 'result':
            sessionId = ev.sessionId ?? sessionId;
            resultText = ev.text;
            resultError = ev.isError;
            finalCost = ev.costUsd;
            break;
        }
    };
    const onStderr = (raw: string) => {
      const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
      stderrTail.push(line);
      if (stderrTail.length > 40) stderrTail.shift();
      this.logEvent(runId, 'stderr', line);
    };

    let spawned: SpawnedRun;
    if (agent.engine === 'codex') {
      spawned = spawnCodex({
        bin: codexBin!,
        model: engineModel,
        effort: agent.effort,
        cwd: req.cwd,
        // codex exec has no system prompt flag: instructions and task go together.
        prompt: `${this.systemPrompt(agent, req, project)}\n\n---\n\n# Task\n\n${req.prompt}`,
        extraDirs,
        isolationDir: codexIsolationDir(this.paths.dataDir),
        onEvent,
        onStderr,
      });
    } else {
      spawned = spawnClaude({
        bin: this.claudeBin!,
        agent,
        model,
        effort: agent.effort,
        cwd: req.cwd,
        prompt: req.prompt,
        systemPromptFile,
        extraDirs,
        resumeSessionId: req.resumeSessionId,
        allowedTools: req.allowedTools,
        disallowedTools: req.disallowedTools,
        onEvent,
        onStderr,
      });
    }
    live.kill = spawned.kill;

    const { code } = await spawned.done;
    flush(undefined, true);
    const cost = Math.max(costUsd, finalCost);

    if (live.stopReason) {
      finish({ status: 'stopped', error: live.stopReason, costUsd: cost, sessionId, resultText: resultText || null });
    } else if (code === 0 && !resultError) {
      this.logEvent(runId, 'system', 'Missão concluída.');
      finish({ status: 'done', costUsd: cost, sessionId, resultText, activity: 'concluído' });
    } else {
      // Prefer the line that names the error over the last line of a stack trace.
      const stderrError = stderrTail.find((l) => /\b(error|erro|not logged in|denied)\b/i.test(l))?.trim() ?? stderrTail.at(-1)?.trim();
      const error = resultText || stderrError || `processo terminou com código ${code}`;
      this.logEvent(runId, 'error', error);
      finish({ status: 'failed', costUsd: cost, sessionId, resultText: resultText || null, error });
    }
  }

  private logEvent(runId: string, kind: string, text: string) {
    const ev = this.store.addEvent(runId, kind, text);
    this.emit({ type: 'event', payload: ev });
  }

  // ---------------------------------------------------------------- projects

  private ws(project: Project) {
    const root = project.workdir;
    return {
      root,
      repo: join(root, 'repo'),
      reports: join(root, 'reports'),
      wt: (name: string) => join(root, `wt-${name}`),
    };
  }

  createProject(input: { name?: string; source?: string; visibility?: string; note?: string }): Project {
    const source = (input.source ?? '').trim();
    if (!source) throw new Error('Informe a pasta do projeto ou a URL do repositório.');
    const name = (input.name ?? '').trim() || source.split(/[\\/]/).filter(Boolean).pop()!.replace(/\.git$/, '');
    const project = this.store.createProject({
      name,
      source,
      workdir: join(this.paths.workspacesDir, '{id}'),
      visibility: input.visibility === 'public' ? 'public' : 'private',
    });
    if (input.note?.trim()) this.store.addMessage(project.id, 'user', input.note.trim());
    this.changed('project', project.id);
    void this.runFrom(project.id, 'intake');
    return project;
  }

  projectDetail(id: string) {
    const project = this.store.getProject(id);
    if (!project) return null;
    return {
      project,
      runs: this.store.listRuns({ projectId: id, limit: 100 }),
      messages: this.store.listMessages(id),
      reports: this.readReports(project),
      spend: this.store.projectSpend(id),
    };
  }

  private readReports(project: Project): Array<{ name: string; content: string }> {
    const dir = this.ws(project).reports;
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.endsWith('.md') || f.endsWith('.json'))
      .map((f) => ({ name: f, content: readFileSync(join(dir, f), 'utf8') }));
  }

  private setStage(id: string, stage: Stage, extra: Partial<Project> = {}): Project {
    const p = this.store.updateProject(id, { stage, ...extra });
    this.changed('project', id);
    return p;
  }

  private say(projectId: string, role: 'pm' | 'system', text: string) {
    this.store.addMessage(projectId, role, text);
    this.changed('message', projectId);
  }

  retry(id: string) {
    const p = this.store.getProject(id);
    if (!p || p.stage !== 'failed' || !p.failedStage) throw new Error('Não há etapa com falha para repetir.');
    void this.runFrom(id, p.failedStage);
  }

  private async runFrom(id: string, start: Stage, opts: PipelineOptions = {}): Promise<void> {
    let stage = start;
    try {
      if (stage === 'intake') {
        await this.intake(id);
        stage = 'diagnose';
      }
      if (stage === 'diagnose' || stage === 'plan_review') {
        await this.diagnose(id);
        return; // continues when the owner approves the plan
      }
      let polished: string[] | undefined;
      if (stage === 'polish') {
        polished = await this.polish(id, opts);
        stage = 'integrate';
      }
      if (stage === 'integrate') {
        await this.integrate(id, polished);
        stage = 'translate';
      }
      if (stage === 'translate') {
        await this.translate(id, opts);
        stage = 'revalidate';
      }
      if (stage === 'revalidate') {
        await this.revalidate(id, opts);
        stage = 'release';
      }
      if (stage === 'release') {
        await this.release(id, opts);
        stage = 'push_review';
      }
      if (stage === 'push_review') {
        this.requestPush(id);
        return; // continues when the owner approves the push
      }
      if (stage === 'pushing') await this.push(id);
    } catch (err) {
      const failedAt = this.store.getProject(id)?.stage ?? stage;
      const message = errorText(err);
      this.setStage(id, 'failed', { failedStage: failedAt === 'failed' ? stage : failedAt, error: message });
      this.say(id, 'system', `Falha na etapa "${failedAt}": ${message}`);
    }
  }

  private async mustSucceed(run: Run, what: string): Promise<Run> {
    if (run.status !== 'done') throw new Error(`${what}: ${run.error ?? run.status}`);
    return run;
  }

  private async intake(id: string) {
    const project = this.setStage(id, 'intake', { error: null, failedStage: null });
    const ws = this.ws(project);
    const { baseBranch, originUrl } = await importSource(project.source, ws.repo);
    await mkdir(ws.reports, { recursive: true });
    const slug = githubSlug(originUrl);
    this.store.updateProject(id, { baseBranch, githubRepo: slug });
    if (slug) {
      // Show the repository's real visibility in the Publisher panel.
      const vis = await this.gh(ws.root, ['repo', 'view', slug, '--json', 'visibility', '-q', '.visibility']).catch(() => '');
      if (/^(public|private)$/i.test(vis)) this.store.updateProject(id, { visibility: vis.toLowerCase() as 'public' | 'private' });
    }
    this.say(id, 'system', `Projeto importado para o espaço de trabalho (branch ${baseBranch}). O original não foi alterado.`);
  }

  private async diagnose(id: string) {
    const project = this.setStage(id, 'diagnose', { error: null, failedStage: null });
    const ws = this.ws(project);
    const notes = this.store
      .listMessages(id)
      .filter((m) => m.role === 'user')
      .map((m) => `- ${m.text}`)
      .join('\n');
    const run = await this.startRun({
      projectId: id,
      agentId: 'pm',
      task: 'Diagnóstico e plano',
      cwd: ws.repo,
      prompt: [
        'Diagnose this project and plan the crew work, as described in your instructions.',
        project.githubRepo ? `It already has a GitHub repository: ${project.githubRepo}.` : 'It has no GitHub repository yet.',
        `Owner's preferred visibility: ${project.visibility}.`,
        notes ? `Owner notes:\n${notes}` : '',
      ].join('\n'),
    });
    await this.mustSucceed(run, 'O PM não concluiu o diagnóstico');
    const plan = this.normalizePlan(extractFencedJson<Plan>(run.resultText ?? ''), project);
    if (!plan) throw new Error('O PM não devolveu um plano em JSON válido.');
    const diagnosis = stripFence(run.resultText ?? '', 'json');
    this.store.updateProject(id, { plan, diagnosis, pmSessionId: run.sessionId });
    this.say(id, 'pm', diagnosis);
    this.requestPlanApproval(id, plan);
  }

  private normalizePlan(raw: Plan | null, project: Project): Plan | null {
    if (!raw || typeof raw !== 'object') return null;
    const crew: Plan['crew'] = {};
    for (const a of OPTIONAL_CREW) {
      const c = raw.crew?.[a];
      crew[a] = { enabled: c?.enabled !== false, focus: typeof c?.focus === 'string' ? c.focus : '' };
    }
    const fallbackName = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    return {
      summary: String(raw.summary ?? ''),
      stack: String(raw.stack ?? ''),
      grades: raw.grades ?? {},
      crew,
      repo: {
        name: raw.repo?.name || fallbackName,
        description: raw.repo?.description ?? '',
        // Public when the owner picked it in the dialog or asked for it in the notes (the PM reads them).
        visibility: project.visibility === 'public' || raw.repo?.visibility === 'public' ? 'public' : 'private',
        topics: cleanTopics(raw.repo?.topics),
        license: cleanLicense(raw.repo?.license) ?? 'MIT',
        protectMain: true,
      },
      languages: cleanLanguages(raw.languages) ?? [...LANGUAGES],
    };
  }

  private requestPlanApproval(id: string, plan: Plan) {
    this.setStage(id, 'plan_review');
    const project = this.store.getProject(id)!;
    this.store.createApproval({
      projectId: id,
      kind: 'plan',
      title: `Plano do PM para ${project.name}`,
      details: { summary: plan.summary, stack: plan.stack, grades: plan.grades, crew: plan.crew, repo: plan.repo, languages: plan.languages },
    });
    this.changed('approval', id);
  }

  private crewPrompt(agentId: string, focus: string, ownerNote: string | null | undefined): string {
    return [
      `Your mission on this project, as ${this.agents.get(agentId)?.name}.`,
      focus ? `The PM asked you to focus on:\n${focus}` : 'Use your own judgement on what matters most.',
      ownerNote ? `Note from the owner: ${ownerNote}` : '',
      this.commitHint(agentId),
    ].join('\n\n');
  }

  /** Codex's sandbox keeps .git read-only: Codex agents leave the commit to Engage. */
  private commitHint(agentId: string): string {
    return this.agents.get(agentId)?.engine === 'codex'
      ? 'Do not run git commit (the sandbox keeps .git read-only): Engage commits your changes when you finish. Write your report before you finish.'
      : 'Commit your work on the current branch as you go. Write your report before you finish.';
  }

  private leftoverMessage(agentId: string, languages?: string[]): string {
    const codex = this.agents.get(agentId)?.engine === 'codex';
    if (agentId === 'designer') return codex ? 'style(ui): improve UX flows and visual polish' : 'style(ui): commit remaining design changes';
    if (agentId === 'integrator') return 'feat(mcp): commit remaining MCP server changes';
    if (agentId === 'translator') return codex ? `feat(i18n): add language option and translations (${(languages ?? []).join(', ')})` : 'feat(i18n): commit remaining translation changes';
    return `chore(${agentId}): commit remaining crew changes`;
  }

  private async polish(id: string, opts: PipelineOptions): Promise<string[]> {
    const project = this.setStage(id, 'polish', { error: null, failedStage: null });
    const plan = project.plan;
    if (!plan) throw new Error('Projeto sem plano aprovado.');
    const ws = this.ws(project);
    const agents = (opts.agents ?? POLISH_CREW.filter((a) => plan.crew[a]?.enabled)).filter((a) => POLISH_CREW.includes(a));
    if (!agents.length) return [];

    // Re-runs build on top of the already integrated work.
    const from = (await tryGit(ws.repo, ['rev-parse', '--verify', 'engage/integration'])) ? 'engage/integration' : project.baseBranch!;
    // git worktree add is not safe to run concurrently on one repository.
    for (const a of agents) await addWorktree(ws.repo, ws.wt(a), `engage/${a}`, from);

    const results = await Promise.all(
      agents.map(async (a) => {
        const run = await this.startRun({
          projectId: id,
          agentId: a,
          task: opts.agents ? 'Nova rodada pedida pelo PM' : 'Polimento',
          cwd: ws.wt(a),
          branch: `engage/${a}`,
          reportPath: join(ws.reports, `${a}.md`),
          prompt: this.crewPrompt(a, opts.focus?.[a] ?? plan.crew[a]?.focus ?? '', opts.ownerNote),
        });
        if (run.status === 'done') await commitLeftovers(ws.wt(a), this.leftoverMessage(a));
        return { agent: a, ok: run.status === 'done', error: run.error };
      }),
    );

    const ok = results.filter((r) => r.ok).map((r) => r.agent);
    const failed = results.filter((r) => !r.ok);
    if (failed.length) {
      this.say(id, 'system', `Não concluíram: ${failed.map((f) => `${f.agent} (${f.error ?? 'falhou'})`).join('; ')}. O trabalho deles não será integrado.`);
    }
    if (!ok.length) throw new Error('Nenhum tripulante concluiu o polimento.');
    return ok;
  }

  private async integrate(id: string, agents?: string[]) {
    const project = this.setStage(id, 'integrate', { error: null, failedStage: null });
    const ws = this.ws(project);
    const wt = ws.wt('integration');
    if (!existsSync(wt)) await addWorktree(ws.repo, wt, 'engage/integration', project.baseBranch!);

    const candidates = agents ?? POLISH_CREW;
    for (const a of candidates) {
      const branch = `engage/${a}`;
      if (!(await tryGit(wt, ['rev-parse', '--verify', branch]))) continue;
      if (!(await hasCommitsAhead(wt, 'HEAD', branch))) continue;
      const conflicts = await merge(wt, branch, `merge: ${a} crew polish`);
      if (!conflicts.length) continue;

      this.say(id, 'system', `Conflito ao juntar ${a}: ${conflicts.join(', ')}. O PM vai resolver.`);
      await this.startRun({
        projectId: id,
        agentId: 'pm',
        task: `Resolver conflitos (${a})`,
        cwd: wt,
        branch: 'engage/integration',
        allowedTools: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash', 'PowerShell'],
        disallowedTools: ['git push', 'git remote', 'git merge --abort', 'git reset', 'gh'].flatMap((c) => [`Bash(${c}:*)`, `PowerShell(${c}:*)`]),
        prompt: `A merge of branch ${branch} into engage/integration has conflicts in:\n${conflicts.join('\n')}\n\nResolve every conflict keeping the intent of both sides, stage the files and finish the merge with \`git commit --no-edit\`.`,
      });
      const left = await tryGit(wt, ['diff', '--name-only', '--diff-filter=U']);
      if (left) {
        await tryGit(wt, ['merge', '--abort']);
        throw new Error(`Conflitos não resolvidos ao juntar ${a}: ${left.replace(/\n/g, ', ')}`);
      }
      if (await mergeInProgress(wt)) await git(wt, ['commit', '--no-edit']);
    }
  }

  private async translate(id: string, opts: PipelineOptions) {
    const before = this.store.getProject(id);
    const crew = before?.plan?.crew.translator;
    // Older plans predate the Translator: treat a missing entry as off.
    if (!before?.plan || !crew?.enabled) return;
    if (opts.agents && !opts.agents.includes('translator')) return;
    const project = this.setStage(id, 'translate', { error: null, failedStage: null });
    const ws = this.ws(project);
    const wt = ws.wt('integration');
    const languages = project.plan!.languages?.length ? project.plan!.languages : [...LANGUAGES];
    const run = await this.startRun({
      projectId: id,
      agentId: 'translator',
      task: `Tradução (${languages.join(', ')})`,
      cwd: wt,
      branch: 'engage/integration',
      reportPath: join(ws.reports, 'translator.md'),
      prompt: [
        'Make this app multilingual, as described in your instructions.',
        `Languages to support: ${languages.join(', ')}.`,
        (opts.focus?.translator ?? crew.focus) ? `The PM asked you to focus on:\n${opts.focus?.translator ?? crew.focus}` : '',
        opts.ownerNote ? `Note from the owner: ${opts.ownerNote}` : '',
        this.commitHint('translator'),
      ].join('\n\n'),
    });
    if (run.status !== 'done') {
      // Translation is optional: keep the release going without it.
      await tryGit(wt, ['merge', '--abort']);
      this.say(id, 'system', `O Translator não concluiu (${run.error ?? run.status}). O app segue sem tradução; peça uma nova rodada ao PM se quiser.`);
      return;
    }
    await commitLeftovers(wt, this.leftoverMessage('translator', languages));
  }

  private async revalidate(id: string, opts: PipelineOptions) {
    const project = this.setStage(id, 'revalidate', { error: null, failedStage: null });
    const ws = this.ws(project);
    const wt = ws.wt('integration');
    const run = await this.startRun({
      projectId: id,
      agentId: 'qa',
      task: 'Revalidação após integração',
      cwd: wt,
      branch: 'engage/integration',
      reportPath: join(ws.reports, 'qa-revalidate.md'),
      prompt: [
        'Revalidate after the merge, as described in your instructions. The security, design and translation changes are now merged into this branch.',
        opts.ownerNote ? `Note from the owner: ${opts.ownerNote}` : '',
      ].join('\n\n'),
    });
    await this.mustSucceed(run, 'A revalidação do QA não concluiu');
    await commitLeftovers(wt, 'test: commit remaining revalidation changes');
  }

  private async release(id: string, opts: PipelineOptions) {
    const project = this.setStage(id, 'release', { error: null, failedStage: null });
    const ws = this.ws(project);
    const wt = ws.wt('integration');
    const author = (await tryGit(wt, ['log', '-1', '--format=%an', project.baseBranch!])) ?? '';
    const run = await this.startRun({
      projectId: id,
      agentId: 'releaser',
      task: 'Documentação e release',
      cwd: wt,
      branch: 'engage/integration',
      reportPath: join(ws.reports, 'releaser.md'),
      prompt: [
        'Prepare the release, as described in your instructions.',
        `Proposed repository: ${project.plan?.repo.name} — ${project.plan?.repo.description}`,
        project.githubRepo ? `Existing GitHub repository: ${project.githubRepo}` : 'No GitHub repository yet; Engage will create one.',
        `License (SPDX id chosen by the owner): ${project.plan?.repo.license ?? 'MIT'}${project.plan?.repo.license === 'none' ? ' (no LICENSE file, all rights reserved)' : ''}`,
        author ? `Copyright holder for LICENSE: ${author}` : '',
        `Release files folder: ${join(ws.reports, 'assets')}`,
        `Crew reports are in ${ws.reports}; use them for the CHANGELOG.`,
        opts.ownerNote ? `Note from the owner: ${opts.ownerNote}` : '',
      ].join('\n'),
    });
    await this.mustSucceed(run, 'O Releaser não concluiu');
    await commitLeftovers(wt, 'chore(release): commit remaining release changes');

    const releaseFile = join(ws.reports, 'release.json');
    if (existsSync(releaseFile) && project.plan && !project.plan.repo.ownerSet) {
      try {
        const info = JSON.parse(readFileSync(releaseFile, 'utf8'));
        const plan: Plan = {
          ...project.plan,
          repo: {
            ...project.plan.repo,
            name: typeof info.name === 'string' && info.name ? info.name : project.plan.repo.name,
            description: typeof info.description === 'string' && info.description ? info.description : project.plan.repo.description,
            topics: project.plan.repo.topics?.length ? project.plan.repo.topics : cleanTopics(info.topics),
          },
        };
        this.store.updateProject(id, { plan });
      } catch {
        // keep the PM's proposal
      }
    }
  }

  private requestPush(id: string) {
    const project = this.setStage(id, 'push_review', { error: null, failedStage: null });
    if (this.store.pendingApproval('push', id)) return;
    const ws = this.ws(project);
    const { version, assets } = this.releaseInfo(project);
    const existing = project.githubRepo;
    const repo = project.plan?.repo;
    const extras = {
      license: repo?.license ?? 'MIT',
      protectMain: repo?.protectMain !== false,
      assets,
    };
    this.store.createApproval({
      projectId: id,
      kind: 'push',
      title: existing ? `Enviar PR para ${existing}` : `Criar repositório ${project.plan?.repo.name} no GitHub`,
      details: existing
        ? {
            mode: 'existing',
            repo: existing,
            branch: 'engage/polish',
            version,
            ...extras,
            effect: 'Envia a branch engage/polish e abre um Pull Request (nada vai direto para a branch principal) e deixa a release como rascunho até você fazer o merge.',
          }
        : {
            mode: 'new',
            repo: project.plan?.repo.name,
            description: project.plan?.repo.description,
            visibility: project.plan?.repo.visibility ?? project.visibility,
            topics: project.plan?.repo.topics ?? [],
            version,
            ...extras,
            effect: 'Cria o repositório na sua conta com o gh, envia a main e as tags, protege a main e publica a release com os arquivos para baixar.',
          },
    });
    this.say(id, 'system', `Tudo pronto em ${ws.wt('integration')}. Aguardando sua aprovação para enviar ao GitHub.`);
    this.changed('approval', id);
  }

  private async gh(cwd: string, args: string[]): Promise<string> {
    if (process.env.ENGAGE_DEMO) throw new Error('Modo demo: nada é enviado ao GitHub.');
    try {
      const bin = this.doctor?.ghBin ?? 'gh';
      const { stdout } = await exec(bin, args, { cwd, windowsHide: true, timeout: 120_000 });
      return stdout.trim();
    } catch (err: any) {
      if (err?.code === 'ENOENT') throw new Error('GitHub CLI (gh) não está instalado. Instale com: winget install GitHub.cli e depois rode gh auth login.');
      throw new Error(`gh ${args[0]} ${args[1] ?? ''}: ${`${err?.stderr ?? ''}${err?.stdout ?? ''}`.trim() || err?.message}`);
    }
  }

  private async push(id: string) {
    if (process.env.ENGAGE_DEMO) throw new Error('Modo demo: nada é enviado ao GitHub.');
    const project = this.setStage(id, 'pushing', { error: null, failedStage: null });
    const doctor = await this.refreshDoctor();
    if (!doctor.gh) throw new Error('GitHub CLI (gh) não está instalado. Instale com: winget install GitHub.cli e depois rode gh auth login.');
    if (!doctor.ghLoggedIn) throw new Error('GitHub CLI sem login. Rode: gh auth login');
    const wt = this.ws(project).wt('integration');
    const plan = project.plan!;

    if (project.githubRepo) {
      if (plan.repo.protectMain !== false) await this.addCodeowners(wt);
      const url = `https://github.com/${project.githubRepo}.git`;
      await git(wt, ['push', url, 'HEAD:refs/heads/engage/polish', '--follow-tags']);
      const base = (await this.gh(wt, ['repo', 'view', project.githubRepo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'])) || 'main';
      const prUrl = await this.gh(wt, [
        'pr', 'create', '--repo', project.githubRepo, '--head', 'engage/polish', '--base', base,
        '--title', 'Engage polish: tests, security, design and release',
        '--body', this.prBody(project),
      ]);
      this.setStage(id, 'done', { githubUrl: prUrl.split(/\r?\n/).pop() ?? prUrl });
      this.say(id, 'system', `Pull Request aberto: ${prUrl}`);
      if (plan.repo.protectMain !== false) await this.protectBranch(id, project.githubRepo, base);
      await this.publishRelease(id, project, project.githubRepo, true);
      return;
    }

    if (plan.repo.protectMain !== false) await this.addCodeowners(wt);
    await this.gh(wt, [
      'repo', 'create', plan.repo.name,
      plan.repo.visibility === 'public' ? '--public' : '--private',
      '--description', plan.repo.description || plan.summary.slice(0, 300),
      '--source', '.', '--remote', 'github',
    ]);
    await git(wt, ['push', 'github', 'HEAD:refs/heads/main', '--follow-tags']);
    const info = JSON.parse(await this.gh(wt, ['repo', 'view', '--json', 'url,nameWithOwner']));
    if (plan.repo.topics?.length) {
      await this.gh(wt, ['repo', 'edit', info.nameWithOwner, '--add-topic', plan.repo.topics.join(',')]).catch((err) =>
        this.say(id, 'system', `Repositório criado, mas não consegui aplicar os tópicos: ${errorText(err)}`),
      );
    }
    this.setStage(id, 'done', { githubRepo: info.nameWithOwner, githubUrl: info.url, visibility: plan.repo.visibility });
    this.say(id, 'system', `Repositório publicado: ${info.url}`);
    if (plan.repo.protectMain !== false) await this.protectBranch(id, info.nameWithOwner, 'main');
    await this.publishRelease(id, project, info.nameWithOwner, false);
  }

  private releaseInfo(project: Project): ReleaseInfo {
    const dir = this.ws(project).reports;
    let info: any = {};
    try {
      info = JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8'));
    } catch {
      info = {};
    }
    const assets = (Array.isArray(info.assets) ? info.assets : [])
      .filter((a: unknown): a is string => typeof a === 'string' && !/[\\/]/.test(a))
      .filter((a: string) => existsSync(join(dir, 'assets', a)));
    return { version: typeof info.version === 'string' ? info.version : null, notes: typeof info.notes === 'string' ? info.notes : '', assets };
  }

  private ownerLogin: string | null = null;
  private async githubLogin(cwd: string): Promise<string> {
    this.ownerLogin ??= await this.gh(cwd, ['api', 'user', '-q', '.login']);
    return this.ownerLogin;
  }

  /** Adds .github/CODEOWNERS naming the owner, so their review is what unlocks merges. */
  private async addCodeowners(wt: string) {
    const file = join(wt, '.github', 'CODEOWNERS');
    if (existsSync(file)) return;
    const login = await this.githubLogin(wt);
    await mkdir(join(wt, '.github'), { recursive: true });
    await writeFile(file, `# Every change needs a review from the owner.\n* @${login}\n`, 'utf8');
    await git(wt, ['add', '.github/CODEOWNERS']);
    await git(wt, ['commit', '-m', 'chore: add CODEOWNERS']);
  }

  /**
   * Main only changes through pull requests approved by a code owner. Admins (the owner) may still
   * merge their own PRs: GitHub never lets an author approve their own pull request.
   */
  async protectBranch(projectId: string, repo: string, branch: string): Promise<boolean> {
    const body = {
      required_status_checks: null,
      enforce_admins: false,
      required_pull_request_reviews: { required_approving_review_count: 1, require_code_owner_reviews: true, dismiss_stale_reviews: true },
      restrictions: null,
      allow_force_pushes: false,
      allow_deletions: false,
    };
    const file = join(this.paths.dataDir, `protection-${projectId}.json`);
    await writeFile(file, JSON.stringify(body), 'utf8');
    try {
      await this.gh(this.paths.root, ['api', '-X', 'PUT', `repos/${repo}/branches/${branch}/protection`, '--input', file]);
      this.say(projectId, 'system', `Branch ${branch} protegida em ${repo}: só entra por Pull Request aprovado pelo code owner.`);
      return true;
    } catch (err) {
      const msg = errorText(err);
      const plan = /upgrade|GitHub Pro|not available|403/i.test(msg)
        ? ' O GitHub só protege branches de repositórios privados nos planos pagos (Pro/Team); em repositório público funciona no plano grátis.'
        : '';
      this.say(projectId, 'system', `Não consegui proteger ${branch} em ${repo}: ${msg.slice(0, 200)}.${plan}`);
      return false;
    }
  }

  /** Publishes the GitHub release for the Releaser's tag, with the downloadable files. Draft when the work is still in a PR. */
  private async publishRelease(projectId: string, project: Project, repo: string, draft: boolean) {
    const fresh = this.store.getProject(projectId) ?? project;
    const { version, notes, assets } = this.releaseInfo(fresh);
    if (!version) return;
    const tag = `v${version.replace(/^v/, '')}`;
    const wt = this.ws(fresh).wt('integration');
    if (!(await tryGit(wt, ['rev-parse', '--verify', `refs/tags/${tag}`]))) {
      this.say(projectId, 'system', `Sem a tag ${tag}; release não publicada.`);
      return;
    }
    const notesFile = join(this.ws(fresh).reports, 'release-notes.md');
    await writeFile(notesFile, notes || `Release ${tag}.`, 'utf8');
    const files = assets.map((a) => join(this.ws(fresh).reports, 'assets', a));
    try {
      const url = await this.gh(wt, [
        'release', 'create', tag, ...files,
        '--repo', repo, '--title', tag, '--notes-file', notesFile, '--verify-tag',
        ...(draft ? ['--draft'] : ['--latest']),
      ]);
      this.say(projectId, 'system', `${draft ? 'Release em rascunho (publique depois do merge)' : 'Release publicada'}: ${url}${files.length ? ` · ${files.length} arquivo(s) para baixar` : ''}`);
    } catch (err) {
      this.say(projectId, 'system', `Não consegui criar a release ${tag}: ${errorText(err).slice(0, 200)}`);
    }
  }

  /** Reads each GitHub repository's real visibility, so the Publisher panel never shows a stale one. */
  private async syncGithubVisibility() {
    if (process.env.ENGAGE_DEMO || !this.doctor?.ghLoggedIn) return;
    for (const p of this.store.listProjects()) {
      if (!p.githubRepo) continue;
      const vis = await this.gh(this.paths.root, ['repo', 'view', p.githubRepo, '--json', 'visibility', '-q', '.visibility']).catch(() => '');
      if (/^(public|private)$/i.test(vis) && vis.toLowerCase() !== p.visibility) {
        this.store.updateProject(p.id, { visibility: vis.toLowerCase() as 'public' | 'private' });
        this.changed('project', p.id);
      }
    }
  }

  private prBody(project: Project): string {
    const plan = project.plan;
    const grades = plan ? Object.entries(plan.grades).map(([k, v]) => `| ${k} | ${v} |`).join('\n') : '';
    return [
      'This PR was prepared by the Engage crew (QA, Security, Designer, Translator, Releaser).',
      '',
      plan?.summary ?? '',
      '',
      grades ? `| Area | Grade before |\n| --- | --- |\n${grades}` : '',
      '',
      'Each crew member committed with Conventional Commits; see the commit list for details.',
    ].join('\n');
  }

  // ---------------------------------------------------------------- approvals

  decide(approvalId: string, decision: 'approve' | 'reject', note?: string): Approval {
    const current = this.store.getApproval(approvalId);
    if (!current) throw new Error('Aprovação não encontrada.');
    if (current.status !== 'pending') throw new Error('Essa aprovação já foi decidida.');
    const a = this.store.decideApproval(approvalId, decision === 'approve' ? 'approved' : 'rejected', note?.trim() || null);
    this.changed('approval', a.projectId);
    const pid = a.projectId;

    if (a.kind === 'plan' && pid) {
      if (decision === 'approve') void this.runFrom(pid, 'polish', { ownerNote: a.note });
      else this.say(pid, 'system', 'Plano rejeitado. Converse com o PM para ajustar e ele gera um novo.');
    }
    if (a.kind === 'push' && pid) {
      if (decision === 'approve') void this.runFrom(pid, 'pushing');
      else this.say(pid, 'system', 'Envio ao GitHub recusado. Peça ajustes ao PM ou aprove depois.');
    }
    if (a.kind === 'budget' && decision === 'approve') {
      const b = this.budgets();
      const binding = String(a.details.binding);
      if (binding === 'project') b.projectUsd = Math.round(b.projectUsd * 1.5 * 100) / 100;
      else if (binding === 'daily') b.dailyUsd = Math.round(b.dailyUsd * 1.5 * 100) / 100;
      else b.window5hUsd = Math.round(b.window5hUsd * 1.5 * 100) / 100;
      this.setBudgets(b as unknown as Record<string, unknown>);
    }
    return a;
  }

  // ---------------------------------------------------------------- PM chat

  async chat(projectId: string, text: string): Promise<void> {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error('Projeto não encontrado.');
    if (!text.trim()) return;
    this.store.addMessage(projectId, 'user', text.trim());
    this.changed('message', projectId);

    if (!project.pmSessionId) {
      this.say(projectId, 'system', 'O PM ainda não terminou o diagnóstico. Sua mensagem foi anotada e entra no plano.');
      return;
    }

    const ws = this.ws(project);
    const cwd = existsSync(ws.wt('integration')) ? ws.wt('integration') : ws.repo;
    const reports = this.readReports(project)
      .filter((r) => r.name.endsWith('.md'))
      .map((r) => `### ${r.name}\n${r.content.slice(0, 2500)}`)
      .join('\n\n');
    const runs = this.store
      .listRuns({ projectId, limit: 12 })
      .map((r) => `- ${r.agentId}: ${r.task} → ${r.status}${r.error ? ` (${r.error})` : ''}`)
      .join('\n');

    const run = await this.startRun({
      projectId,
      agentId: 'pm',
      task: 'Conversa com o comandante',
      cwd,
      resumeSessionId: project.pmSessionId,
      prompt: [
        `Owner message: ${text.trim()}`,
        '',
        `Current stage: ${project.stage}${project.error ? ` (error: ${project.error})` : ''}`,
        `GitHub target: ${project.githubRepo ?? `new repo "${project.plan?.repo.name}" (${project.plan?.repo.visibility})`}`,
        `Recent crew runs:\n${runs}`,
        reports ? `Crew reports:\n${reports}` : 'No crew reports yet.',
      ].join('\n'),
    });

    if (run.status !== 'done') {
      this.say(projectId, 'system', `O PM não conseguiu responder: ${run.error ?? run.status}`);
      return;
    }
    if (run.sessionId) this.store.updateProject(projectId, { pmSessionId: run.sessionId });
    const reply = run.resultText ?? '';
    this.say(projectId, 'pm', stripFence(reply, 'engage-action') || '(sem resposta)');
    const action = extractFencedJson<Record<string, any>>(reply, 'engage-action');
    if (action) this.applyAction(projectId, action);
  }

  private applyAction(projectId: string, action: Record<string, any>) {
    const project = this.store.getProject(projectId)!;
    const busy = BUSY_STAGES.includes(project.stage);

    if (action.type === 'set_repo' && project.plan) {
      this.updateRepoPlan(projectId, {
        name: typeof action.name === 'string' ? action.name : undefined,
        description: typeof action.description === 'string' ? action.description : undefined,
        visibility: action.visibility === 'public' ? 'public' : 'private',
      });
      return;
    }

    if (action.type === 'set_languages' && project.plan) {
      this.setProjectOptions(projectId, { languages: action.languages });
      return;
    }

    if (action.type === 'rerun') {
      if (busy) {
        this.say(projectId, 'system', 'A tripulação ainda está trabalhando; peça de novo quando a etapa atual terminar.');
        return;
      }
      const agents = (Array.isArray(action.agents) ? action.agents : []).filter((a: unknown) => typeof a === 'string' && OPTIONAL_CREW.includes(a));
      if (!agents.length) return;
      for (const kind of ['plan', 'push'] as const) {
        const pending = this.store.pendingApproval(kind, projectId);
        if (pending) this.store.decideApproval(pending.id, 'rejected', 'substituída por nova rodada');
      }
      if (agents.includes('translator') && project.plan && !project.plan.crew.translator?.enabled) {
        this.setProjectOptions(projectId, { crew: { translator: { enabled: true } } });
      }
      this.say(projectId, 'system', `Nova rodada: ${agents.join(', ')}.`);
      void this.runFrom(projectId, 'polish', { agents, focus: action.focus ?? {} });
    }
  }

  // ---------------------------------------------------------------- project options (crew panels)

  /** Changes the GitHub target planned for a project that is not on GitHub yet. */
  private updateRepoPlan(projectId: string, change: Partial<RepoSettings>) {
    const project = this.store.getProject(projectId)!;
    const visibility = change.visibility === 'public' ? 'public' : change.visibility === 'private' ? 'private' : undefined;
    if (!project.plan) {
      if (visibility) this.store.updateProject(projectId, { visibility });
      this.changed('project', projectId);
      return;
    }
    const current = project.plan.repo;
    const repo: RepoSettings = {
      name: change.name !== undefined && repoSlug(change.name) ? repoSlug(change.name) : current.name,
      description: change.description !== undefined ? String(change.description).slice(0, 350) : current.description,
      visibility: visibility ?? current.visibility,
      topics: change.topics !== undefined ? cleanTopics(change.topics) : current.topics,
      license: cleanLicense(change.license) ?? current.license ?? 'MIT',
      protectMain: typeof change.protectMain === 'boolean' ? change.protectMain : current.protectMain !== false,
      ownerSet: true,
    };
    if (JSON.stringify(repo) === JSON.stringify(current)) return;
    this.store.updateProject(projectId, { plan: { ...project.plan, repo }, visibility: repo.visibility });
    this.say(projectId, 'system', `Destino no GitHub atualizado: ${repo.name} (${repo.visibility === 'public' ? 'público' : 'privado'}).`);
    const pendingPlan = this.store.pendingApproval('plan', projectId);
    if (pendingPlan) {
      this.store.decideApproval(pendingPlan.id, 'rejected', 'substituída após mudança de destino');
      this.requestPlanApproval(projectId, this.store.getProject(projectId)!.plan!);
    }
    const pending = this.store.pendingApproval('push', projectId);
    if (pending) {
      this.store.decideApproval(pending.id, 'rejected', 'substituída após mudança de destino');
      this.changed('approval', projectId);
      this.requestPush(projectId);
    }
  }

  /** Options set by clicking crew members in the village: repo target, languages, who works. */
  setProjectOptions(projectId: string, opts: ProjectOptions): Project {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error('Projeto não encontrado.');
    if (opts.repo) {
      // A repository already on GitHub is edited live (editPublishedRepo); only the Releaser's license stays in the plan.
      const liveKeys = Object.keys(opts.repo).filter((k) => k !== 'license' && (opts.repo as Record<string, unknown>)[k] !== undefined);
      if (project.githubRepo && liveKeys.length) throw new Error('Este projeto já está no GitHub; use a edição do repositório publicado.');
      this.updateRepoPlan(projectId, project.githubRepo ? { license: opts.repo.license } : opts.repo);
    }
    const fresh = this.store.getProject(projectId)!;
    if ((opts.languages !== undefined || opts.crew) && !fresh.plan) throw new Error('O PM ainda não fez o plano deste projeto.');
    if (fresh.plan && (opts.languages !== undefined || opts.crew)) {
      const plan: Plan = { ...fresh.plan, crew: { ...fresh.plan.crew }, languages: fresh.plan.languages ?? [...LANGUAGES] };
      if (opts.languages !== undefined) {
        const list = cleanLanguages(opts.languages);
        if (!list) throw new Error('Escolha pelo menos um idioma.');
        plan.languages = list;
      }
      for (const [agent, c] of Object.entries(opts.crew ?? {})) {
        if (!OPTIONAL_CREW.includes(agent) || !c) continue;
        const prev = plan.crew[agent] ?? { enabled: false, focus: '' };
        plan.crew[agent] = {
          enabled: typeof c.enabled === 'boolean' ? c.enabled : prev.enabled,
          focus: typeof c.focus === 'string' ? c.focus.slice(0, 2000) : prev.focus,
        };
      }
      this.store.updateProject(projectId, { plan });
      // Keep a pending plan approval in sync with what the owner just changed.
      const pending = this.store.pendingApproval('plan', projectId);
      if (pending) {
        this.store.decideApproval(pending.id, 'rejected', 'substituída após ajuste nas opções');
        this.requestPlanApproval(projectId, plan);
      }
      this.changed('project', projectId);
    }
    return this.store.getProject(projectId)!;
  }

  /** Edits a repository that is already on GitHub: visibility, description, topics. */
  async editPublishedRepo(projectId: string, change: Partial<RepoSettings>): Promise<Project> {
    const project = this.store.getProject(projectId);
    if (!project) throw new Error('Projeto não encontrado.');
    if (!project.githubRepo) throw new Error('Este projeto ainda não está no GitHub.');
    if (BUSY_STAGES.includes(project.stage)) throw new Error('Espere a etapa atual terminar.');
    const repo = project.githubRepo;
    const visibility = change.visibility === 'public' || change.visibility === 'private' ? change.visibility : undefined;
    const args = ['repo', 'edit', repo];
    const notes: string[] = [];
    if (visibility) {
      args.push('--visibility', visibility, '--accept-visibility-change-consequences');
      notes.push(visibility === 'public' ? 'agora é público' : 'agora é privado');
    }
    if (typeof change.description === 'string') {
      args.push('--description', change.description.slice(0, 350));
      notes.push('descrição atualizada');
    }
    const topics = change.topics !== undefined ? cleanTopics(change.topics) : undefined;
    if (topics?.length) {
      args.push('--add-topic', topics.join(','));
      notes.push(`tópicos: ${topics.join(', ')}`);
    }
    if (notes.length) {
      await this.gh(this.paths.root, args);
      this.say(projectId, 'system', `GitHub (${repo}): ${notes.join('; ')}.`);
    }

    const protect = typeof change.protectMain === 'boolean' ? change.protectMain : project.plan?.repo.protectMain !== false;
    // Protection is the default and follows visibility changes (a private repo on the free plan cannot have it).
    if (typeof change.protectMain === 'boolean' || (visibility && protect)) {
      const branch = (await this.gh(this.paths.root, ['repo', 'view', repo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name'])) || 'main';
      if (protect) await this.protectBranch(projectId, repo, branch);
      else {
        await this.gh(this.paths.root, ['api', '-X', 'DELETE', `repos/${repo}/branches/${branch}/protection`]).catch(() => '');
        this.say(projectId, 'system', `Proteção removida da branch ${branch} em ${repo}.`);
      }
    }

    const updated = this.store.updateProject(projectId, {
      ...(visibility ? { visibility } : {}),
      ...(project.plan
        ? {
            plan: {
              ...project.plan,
              repo: {
                ...project.plan.repo,
                ...(visibility ? { visibility } : {}),
                ...(typeof change.description === 'string' ? { description: change.description.slice(0, 350) } : {}),
                ...(topics?.length ? { topics } : {}),
                protectMain: protect,
              },
            },
          }
        : {}),
    });
    this.changed('project', projectId);
    return updated;
  }


  // ---------------------------------------------------------------- finance briefing

  async financeBriefing(): Promise<string> {
    const snap = this.financeSnapshot();
    const projects = new Map(this.store.listProjects().map((p) => [p.id, p.name]));
    const run = await this.startRun({
      projectId: null,
      agentId: 'finance',
      task: 'Resumo de gastos',
      cwd: this.paths.dataDir,
      prompt: JSON.stringify(
        {
          window5hUsd: snap.window5h,
          todayUsd: snap.today,
          lastHourUsd: snap.lastHour,
          level: snap.level,
          minutesUntilWindowBudget: snap.minutesLeft,
          budgets: snap.budgets,
          byAgentToday: snap.byAgent,
          byProjectWeek: snap.byProject.map((p) => ({ ...p, key: p.key ? projects.get(p.key) ?? p.key : 'sem projeto' })),
          recentRuns: this.store.listRuns({ limit: 15 }).map((r) => ({ agent: r.agentId, model: r.model, status: r.status, usd: r.costUsd, toolCalls: r.toolCalls, error: r.error })),
        },
        null,
        2,
      ),
    });
    const text = run.status === 'done' ? run.resultText ?? '' : `Não consegui gerar o resumo: ${run.error ?? run.status}`;
    this.store.setSetting('financeBriefing', { text, at: Date.now() });
    this.changed('finance');
    return text;
  }

  state() {
    return {
      agents: [...this.agents.values()].map(({ prompt, ...rest }) => rest),
      projects: this.store.listProjects(),
      runs: this.store.listRuns({ limit: 60 }),
      approvals: this.store.listApprovals(40),
      finance: this.financeSnapshot(),
      doctor: this.doctor,
    };
  }
}
