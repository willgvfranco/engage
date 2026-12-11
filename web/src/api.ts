import type { Approval, ChatMessage, ModelTier, Project, RepoSettings, Run } from '../../server/src/types.ts';

export type { Approval, ChatMessage, ModelTier, Project, RepoSettings, Run };
export { LANGUAGES, LICENSES } from '../../server/src/types.ts';

export interface AgentInfo {
  id: string;
  name: string;
  room: string;
  model: ModelTier;
  effort: string;
  engine: 'claude' | 'codex';
  engineModel: string | null;
  essential: boolean;
  order: number;
}

export interface Budgets {
  window5hUsd: number;
  dailyUsd: number;
  projectUsd: number;
  perRunUsd: number;
  maxToolCalls: number;
  maxConcurrent: number;
}

export type Level = 'ok' | 'warn' | 'downgrade' | 'essential' | 'halt';

export interface Finance {
  budgets: Budgets;
  window5h: number;
  today: number;
  lastHour: number;
  level: Level;
  ratio: number;
  binding: string;
  minutesLeft: number | null;
  concurrency: number;
  running: number;
  queued: number;
  byAgent: Array<{ key: string | null; usd: number; tokens: number; runs: number }>;
  byProject: Array<{ key: string | null; usd: number; tokens: number; runs: number }>;
  byHour: Array<{ hour: number; usd: number }>;
  overrides: Record<string, ModelTier>;
  briefing: { text: string; at: number } | null;
}

export interface Doctor {
  claudeBin: string | null;
  claudeVersion: string | null;
  claudeLoggedIn: boolean;
  git: string | null;
  gh: string | null;
  ghLoggedIn: boolean;
  codexBin: string | null;
  codexVersion: string | null;
  codexLoggedIn: boolean;
}

export interface AppState {
  agents: AgentInfo[];
  projects: Project[];
  runs: Run[];
  approvals: Approval[];
  finance: Finance;
  doctor: Doctor | null;
}

export interface ProjectDetail {
  project: Project;
  runs: Run[];
  messages: ChatMessage[];
  reports: Array<{ name: string; content: string }>;
  spend: number;
}

export interface RunEvent {
  id: number;
  runId: string;
  kind: string;
  text: string;
  createdAt: number;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Engage': '1' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    // The browser could not reach the server at all: it is not running.
    throw new Error('O Engage está desligado. Abra o atalho "Engage" na área de trabalho e tente de novo.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}

export const api = {
  state: () => call<AppState>('GET', '/api/state'),
  project: (id: string) => call<ProjectDetail>('GET', `/api/projects/${id}`),
  events: (runId: string) => call<RunEvent[]>('GET', `/api/runs/${runId}/events`),
  createProject: (body: { source: string; name?: string; visibility: string; note?: string }) =>
    call<Project>('POST', '/api/projects', body),
  chat: (id: string, text: string) => call('POST', `/api/projects/${id}/chat`, { text }),
  retry: (id: string) => call('POST', `/api/projects/${id}/retry`),
  decide: (id: string, decision: 'approve' | 'reject', note?: string) =>
    call<Approval>('POST', `/api/approvals/${id}`, { decision, note }),
  setOptions: (
    id: string,
    body: { repo?: Partial<RepoSettings>; languages?: string[]; crew?: Record<string, { enabled?: boolean; focus?: string }> },
  ) => call<Project>('PATCH', `/api/projects/${id}/options`, body),
  editGithub: (id: string, body: { visibility?: 'public' | 'private'; description?: string; topics?: string[]; protectMain?: boolean }) =>
    call<Project>('PATCH', `/api/projects/${id}/github`, body),
  stopRun: (id: string) => call('POST', `/api/runs/${id}/stop`),
  setModel: (agentId: string, model: ModelTier | null) => call('POST', `/api/agents/${agentId}/model`, { model }),
  setBudgets: (b: Partial<Budgets>) => call<Budgets>('PUT', '/api/finance/budgets', b),
  briefing: () => call('POST', '/api/finance/briefing'),
  doctor: () => call<Doctor>('POST', '/api/doctor'),
};

export const usd = (n: number) => `US$ ${n.toFixed(n < 1 ? 3 : 2)}`;

export const tokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

export function ago(ts: number | null): string {
  if (!ts) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `há ${s}s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return new Date(ts).toLocaleDateString('pt-BR');
}

export const STAGE_LABEL: Record<string, string> = {
  intake: 'Recebendo',
  diagnose: 'Diagnóstico',
  plan_review: 'Aprovar plano',
  polish: 'Polimento',
  integrate: 'Integração',
  translate: 'Tradução',
  revalidate: 'Revalidação',
  release: 'Release',
  push_review: 'Aprovar envio',
  pushing: 'Enviando',
  done: 'Concluído',
  failed: 'Falhou',
};

export const LEVEL_LABEL: Record<Level, string> = {
  ok: 'Tranquilo',
  warn: 'Atenção (80%)',
  downgrade: 'Rebaixando modelos (90%)',
  essential: 'Só essenciais (95%)',
  halt: 'Equipe parada (100%)',
};

export const AREA_LABEL: Record<string, string> = {
  tests: 'Testes',
  security: 'Segurança',
  docs: 'Docs',
  ux: 'UX',
  deploy: 'Deploy',
};

/** Each language in its own name, as the Translator shows it in the app. */
export const LANGUAGE_LABEL: Record<string, string> = {
  en: 'English (padrão)',
  'pt-BR': 'Português (Brasil)',
  ru: 'Русский',
  fr: 'Français',
  es: 'Español',
};

export const LICENSE_LABEL: Record<string, string> = {
  MIT: 'MIT (simples, permissiva)',
  'Apache-2.0': 'Apache 2.0 (permissiva + patentes)',
  'GPL-3.0-only': 'GPL 3.0 (copyleft)',
  'AGPL-3.0-only': 'AGPL 3.0 (copyleft, inclui uso em servidor)',
  'LGPL-3.0-only': 'LGPL 3.0 (copyleft fraca, bom p/ libs)',
  'MPL-2.0': 'MPL 2.0 (copyleft por arquivo)',
  'BSD-3-Clause': 'BSD 3-Clause (permissiva)',
  Unlicense: 'Unlicense (domínio público)',
  none: 'Nenhuma (todos os direitos reservados)',
};

export const RANK: Record<ModelTier, string> = { opus: 'Comando', sonnet: 'Ciências', haiku: 'Operações' };
