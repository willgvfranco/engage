export type ModelTier = 'opus' | 'sonnet' | 'haiku';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
/** Which CLI runs the agent: Claude Code or OpenAI Codex. */
export type Engine = 'claude' | 'codex';

export interface AgentDef {
  id: string;
  name: string;
  room: string;
  model: ModelTier;
  effort: Effort;
  engine: Engine;
  /** Model name passed to the engine when it is not Claude, e.g. "gpt-6.2-sol" for Codex. */
  engineModel: string | null;
  /** Non-essential agents are paused first when the budget gets tight. */
  essential: boolean;
  order: number;
  allowedTools: string[];
  disallowedTools: string[];
  prompt: string;
}

export type Stage =
  | 'intake'
  | 'diagnose'
  | 'plan_review'
  | 'polish'
  | 'integrate'
  | 'translate'
  | 'revalidate'
  | 'release'
  | 'push_review'
  | 'pushing'
  | 'done'
  | 'failed';

export const PIPELINE: Stage[] = [
  'intake',
  'diagnose',
  'plan_review',
  'polish',
  'integrate',
  'translate',
  'revalidate',
  'release',
  'push_review',
  'pushing',
  'done',
];

export type RunStatus = 'queued' | 'running' | 'done' | 'failed' | 'stopped';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export const ZERO_USAGE: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export interface Project {
  id: string;
  name: string;
  source: string;
  workdir: string;
  baseBranch: string | null;
  stage: Stage;
  failedStage: Stage | null;
  error: string | null;
  githubRepo: string | null;
  githubUrl: string | null;
  visibility: 'private' | 'public';
  pmSessionId: string | null;
  plan: Plan | null;
  diagnosis: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Plan {
  summary: string;
  stack: string;
  grades: Record<string, string>;
  crew: Record<string, { enabled: boolean; focus: string }>;
  repo: RepoSettings;
  /** Locales the Translator adds to the app, e.g. ["pt-BR", "en"]. */
  languages: string[];
}

export interface RepoSettings {
  name: string;
  description: string;
  visibility: 'private' | 'public';
  topics?: string[];
  /** SPDX id of the license the Releaser adds, or "none" for all rights reserved. */
  license?: string;
  /** Protect the default branch: changes only through PRs approved by the code owner. Default true. */
  protectMain?: boolean;
  /** Set when the owner picked the target: the Releaser's suggestion no longer overrides it. */
  ownerSet?: boolean;
}

/** English is the default and fallback, Brazilian Portuguese the second option. */
export const LANGUAGES = ['en', 'pt-BR', 'ru', 'fr', 'es'] as const;

/** Licenses the owner can pick for the Releaser (SPDX ids). */
export const LICENSES = ['MIT', 'Apache-2.0', 'GPL-3.0-only', 'AGPL-3.0-only', 'LGPL-3.0-only', 'MPL-2.0', 'BSD-3-Clause', 'Unlicense', 'none'] as const;

export interface Run {
  id: string;
  projectId: string | null;
  agentId: string;
  task: string;
  model: ModelTier;
  effort: Effort;
  status: RunStatus;
  cwd: string;
  sessionId: string | null;
  activity: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
  toolCalls: number;
  resultText: string | null;
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
}

export type ApprovalKind = 'plan' | 'push' | 'budget';

export interface Approval {
  id: string;
  projectId: string | null;
  kind: ApprovalKind;
  title: string;
  details: Record<string, unknown>;
  status: 'pending' | 'approved' | 'rejected';
  note: string | null;
  createdAt: number;
  decidedAt: number | null;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  role: 'user' | 'pm' | 'system';
  text: string;
  createdAt: number;
}
