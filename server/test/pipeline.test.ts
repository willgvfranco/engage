import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadAgents } from '../src/agents.ts';
import { Store } from '../src/db.ts';
import { Orchestrator } from '../src/orchestrator.ts';
import type { Stage } from '../src/types.ts';

const AGENTS = join(import.meta.dirname, '..', '..', 'agents');
const FAKE = join(import.meta.dirname, 'fake-claude.mjs');
const FAKE_CODEX = join(import.meta.dirname, 'fake-codex.mjs');

let dir: string;
let store: Store;
let orch: Orchestrator;

async function until<T>(fn: () => T | null | undefined | false, what: string, timeout = 60_000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout waiting for ${what}`);
}

const stageIs = (id: string, ...stages: Stage[]) => () => {
  const p = store.getProject(id)!;
  if (p.stage === 'failed' && !stages.includes('failed')) throw new Error(`pipeline failed: ${p.error}`);
  return stages.includes(p.stage) ? p : null;
};

function makeSource(): string {
  const src = join(dir, 'raw-app');
  mkdirSync(src);
  writeFileSync(join(src, 'index.html'), '<h1>raw</h1>');
  writeFileSync(join(src, 'shared.txt'), 'base\n');
  mkdirSync(join(src, 'node_modules'));
  writeFileSync(join(src, 'node_modules', 'junk.js'), '');
  return src;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'engage-test-'));
  process.env.ENGAGE_CLAUDE_BIN = FAKE;
  process.env.ENGAGE_CODEX_BIN = FAKE_CODEX;
  store = new Store(join(dir, 'engage.db'));
  orch = new Orchestrator(store, loadAgents(AGENTS), {
    root: dir,
    agentsDir: AGENTS,
    dataDir: join(dir, 'data'),
    workspacesDir: join(dir, 'ws'),
  });
  await orch.init();
});

afterEach(() => {
  delete process.env.FAKE_CLAUDE_CONFLICT;
  delete process.env.FAKE_CLAUDE_FAIL;
  orch.close();
  store.db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('pipeline', () => {
  it('goes from raw folder to a release waiting for push approval', async () => {
    const src = makeSource();
    const project = orch.createProject({ source: src, note: 'foco no mobile' });

    await until(stageIs(project.id, 'plan_review'), 'plan review');
    const p1 = store.getProject(project.id)!;
    expect(p1.plan?.grades.tests).toBe('F');
    expect(p1.pmSessionId).toMatch(/^sess-/);
    expect(existsSync(join(p1.workdir, 'repo', 'node_modules'))).toBe(false);
    expect(existsSync(join(src, '.git'))).toBe(false); // original untouched

    const plan = store.pendingApproval('plan', project.id)!;
    orch.decide(plan.id, 'approve', 'capricha');
    await until(stageIs(project.id, 'push_review'), 'push review');

    const wt = join(p1.workdir, 'wt-integration');
    for (const f of ['qa.txt', 'security.txt', 'designer.txt', 'integrator.txt', 'translator.txt', 'releaser.txt']) {
      expect(existsSync(join(wt, f)), f).toBe(true);
    }
    const runs = store.listRuns({ projectId: project.id });
    expect(runs.every((r) => r.status === 'done')).toBe(true);
    expect(runs.map((r) => r.agentId).sort()).toEqual(['designer', 'integrator', 'pm', 'qa', 'qa', 'releaser', 'security', 'translator']);
    // Designer and Translator run on Codex: tokens are tracked, the Claude budget is not spent.
    const codex = ['designer', 'translator'];
    expect(runs.filter((r) => !codex.includes(r.agentId)).every((r) => r.costUsd > 0 && r.toolCalls === 1)).toBe(true);
    expect(runs.filter((r) => codex.includes(r.agentId)).every((r) => r.costUsd === 0 && r.toolCalls === 2 && r.outputTokens > 0)).toBe(true);

    const reports = orch.projectDetail(project.id)!.reports.map((r) => r.name).sort();
    expect(reports).toEqual(['designer.md', 'integrator.md', 'qa-revalidate.md', 'qa.md', 'release.json', 'releaser.md', 'security.md', 'translator.md']);

    const push = store.pendingApproval('push', project.id)!;
    expect(push.details).toMatchObject({ mode: 'new', repo: 'fake-app', visibility: 'private', version: '1.0.0', topics: ['javascript', 'demo'] });
    expect(p1.plan?.languages).toEqual(['en', 'pt-BR', 'ru', 'fr', 'es']);
    expect(push.details).toMatchObject({ license: 'MIT', protectMain: true, assets: ['fake-app-1.0.0.zip'] });
  }, 90_000);

  it('lets the PM resolve merge conflicts between crew branches', async () => {
    process.env.FAKE_CLAUDE_CONFLICT = '1';
    const project = orch.createProject({ source: makeSource() });
    await until(stageIs(project.id, 'plan_review'), 'plan review');
    orch.decide(store.pendingApproval('plan', project.id)!.id, 'approve');
    await until(stageIs(project.id, 'push_review'), 'push review');

    const wt = join(store.getProject(project.id)!.workdir, 'wt-integration');
    const shared = readFileSync(join(wt, 'shared.txt'), 'utf8');
    expect(shared).not.toMatch(/<<<<<<<|>>>>>>>/);
    const conflictRuns = store.listRuns({ projectId: project.id }).filter((r) => r.task.startsWith('Resolver conflitos'));
    expect(conflictRuns.length).toBeGreaterThan(0);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: wt }).toString().trim()).toBe('');
  }, 90_000);

  it('integrates what succeeded when one crew member fails', async () => {
    process.env.FAKE_CLAUDE_FAIL = 'Designer';
    const project = orch.createProject({ source: makeSource() });
    await until(stageIs(project.id, 'plan_review'), 'plan review');
    orch.decide(store.pendingApproval('plan', project.id)!.id, 'approve');
    await until(stageIs(project.id, 'push_review'), 'push review');

    const wt = join(store.getProject(project.id)!.workdir, 'wt-integration');
    expect(existsSync(join(wt, 'qa.txt'))).toBe(true);
    expect(existsSync(join(wt, 'designer.txt'))).toBe(false);
    expect(store.listMessages(project.id).some((m) => m.text.includes('Não concluíram: designer'))).toBe(true);
  }, 90_000);

  it('PM chat can change the GitHub target and refresh the push approval', async () => {
    const project = orch.createProject({ source: makeSource() });
    await until(stageIs(project.id, 'plan_review'), 'plan review');
    orch.decide(store.pendingApproval('plan', project.id)!.id, 'approve');
    await until(stageIs(project.id, 'push_review'), 'push review');

    await orch.chat(project.id, 'muda o nome do repo');
    const push = store.pendingApproval('push', project.id)!;
    expect(push.details.repo).toBe('renamed-app');
    expect(store.listMessages(project.id).some((m) => m.role === 'pm' && m.text.includes('nova rodada'))).toBe(true);
  }, 90_000);

  it('crew options: translator off, fewer languages, repo made public', async () => {
    const project = orch.createProject({ source: makeSource() });
    await until(stageIs(project.id, 'plan_review'), 'plan review');
    orch.setProjectOptions(project.id, { languages: ['en', 'es', 'xx'], crew: { translator: { enabled: false } } });
    orch.setProjectOptions(project.id, { repo: { visibility: 'public', name: 'My Cool App', topics: ['React', 'pwa'], license: 'GPL-3.0-only' } });
    const p = store.getProject(project.id)!;
    expect(p.plan?.languages).toEqual(['en', 'es']);
    expect(p.plan?.repo).toMatchObject({ name: 'My-Cool-App', visibility: 'public', topics: ['react', 'pwa'], license: 'GPL-3.0-only' });
    orch.setProjectOptions(project.id, { repo: { license: 'WTFPL' } });
    expect(store.getProject(project.id)!.plan?.repo.license).toBe('GPL-3.0-only');
    expect(p.visibility).toBe('public');
    // The pending plan approval is replaced with the new options.
    const plan = store.pendingApproval('plan', project.id)!;
    expect(plan.details.languages).toEqual(['en', 'es']);
    expect(plan.details.repo).toMatchObject({ name: 'My-Cool-App', visibility: 'public' });
    expect(() => orch.setProjectOptions(project.id, { languages: [] })).toThrow();

    orch.decide(plan.id, 'approve');
    await until(stageIs(project.id, 'push_review'), 'push review');
    expect(store.listRuns({ projectId: project.id }).some((r) => r.agentId === 'translator')).toBe(false);
    expect(store.pendingApproval('push', project.id)!.details).toMatchObject({ repo: 'My-Cool-App', visibility: 'public', topics: ['react', 'pwa'], license: 'GPL-3.0-only' });
  }, 90_000);

  it('halts the crew and asks for budget when the limit is reached', async () => {
    orch.setBudgets({ window5hUsd: 0.0001 });
    const project = orch.createProject({ source: makeSource() });
    // The PM's first run spends past the tiny budget...
    await until(stageIs(project.id, 'plan_review'), 'plan review');
    orch.decide(store.pendingApproval('plan', project.id)!.id, 'approve');
    // ...so the polish runs wait in the queue and Finance asks the owner.
    const budget = await until(() => store.pendingApproval('budget', null), 'budget approval');
    expect(orch.financeSnapshot()).toMatchObject({ level: 'halt', running: 0 });
    expect(store.listRuns({ projectId: project.id }).filter((r) => r.status === 'queued').length).toBe(4);

    orch.setBudgets({ window5hUsd: 100 });
    orch.decide(budget.id, 'reject');
    await until(stageIs(project.id, 'push_review'), 'push review after budget raise');
  }, 90_000);
});
