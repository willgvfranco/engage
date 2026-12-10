import type { ModelTier, Usage } from './types.ts';

/**
 * Budget enforcement is deterministic code on purpose: a model must never be the
 * thing that decides whether models keep spending.
 *
 * All amounts are *estimated* USD at API prices. On a Pro/Max subscription nothing is
 * billed per token; the estimate is a common unit to compare agents and models and to
 * stay inside the plan's 5-hour and weekly limits.
 */
export interface Budgets {
  /** Rolling 5-hour window, mirrors the plan's session limit. */
  window5hUsd: number;
  dailyUsd: number;
  projectUsd: number;
  /** A single run above this is treated as a runaway and stopped. */
  perRunUsd: number;
  maxToolCalls: number;
  maxConcurrent: number;
}

export const DEFAULT_BUDGETS: Budgets = {
  window5hUsd: 6,
  dailyUsd: 15,
  projectUsd: 8,
  perRunUsd: 2.5,
  maxToolCalls: 250,
  maxConcurrent: 3,
};

export type Level = 'ok' | 'warn' | 'downgrade' | 'essential' | 'halt';

export const LEVEL_THRESHOLDS: Array<[Level, number]> = [
  ['halt', 1],
  ['essential', 0.95],
  ['downgrade', 0.9],
  ['warn', 0.8],
];

/** USD per million tokens. Approximate; edit if prices change. */
export const PRICES: Record<ModelTier, { input: number; output: number }> = {
  opus: { input: 5, output: 25 },
  sonnet: { input: 3, output: 15 },
  haiku: { input: 1, output: 5 },
};

const CACHE_READ_FACTOR = 0.1;
const CACHE_WRITE_FACTOR = 1.25;

export function estimateCost(model: ModelTier, u: Usage): number {
  const p = PRICES[model];
  const usd =
    (u.inputTokens * p.input +
      u.cacheWriteTokens * p.input * CACHE_WRITE_FACTOR +
      u.cacheReadTokens * p.input * CACHE_READ_FACTOR +
      u.outputTokens * p.output) /
    1_000_000;
  return Math.round(usd * 10_000) / 10_000;
}

export function levelFor(ratio: number): Level {
  for (const [level, threshold] of LEVEL_THRESHOLDS) if (ratio >= threshold) return level;
  return 'ok';
}

export interface Spend {
  window5h: number;
  today: number;
  project?: number;
}

export interface Assessment {
  level: Level;
  ratio: number;
  /** Which budget is closest to its limit. */
  binding: 'window5h' | 'daily' | 'project';
}

export function assess(spend: Spend, b: Budgets): Assessment {
  const candidates: Array<[Assessment['binding'], number]> = [
    ['window5h', b.window5hUsd > 0 ? spend.window5h / b.window5hUsd : 0],
    ['daily', b.dailyUsd > 0 ? spend.today / b.dailyUsd : 0],
  ];
  if (spend.project !== undefined) {
    candidates.push(['project', b.projectUsd > 0 ? spend.project / b.projectUsd : 0]);
  }
  const [binding, ratio] = candidates.reduce((a, c) => (c[1] > a[1] ? c : a));
  return { level: levelFor(ratio), ratio, binding };
}

export function concurrencyFor(level: Level, max: number): number {
  switch (level) {
    case 'halt':
      return 0;
    case 'essential':
      return 1;
    case 'downgrade':
      return Math.min(max, 2);
    default:
      return max;
  }
}

const LADDER: ModelTier[] = ['haiku', 'sonnet', 'opus'];

export function demote(model: ModelTier): ModelTier {
  return LADDER[Math.max(0, LADDER.indexOf(model) - 1)];
}

/** Model a new run should use: the owner's override if any, demoted one rank under pressure. */
export function resolveModel(base: ModelTier, override: ModelTier | null, level: Level): ModelTier {
  const chosen = override ?? base;
  return level === 'downgrade' || level === 'essential' ? demote(chosen) : chosen;
}

export function canStart(essential: boolean, level: Level): boolean {
  if (level === 'halt') return false;
  if (level === 'essential') return essential;
  return true;
}

/** Returns a reason if a running job should be killed, null otherwise. */
export function tripReason(run: { costUsd: number; toolCalls: number }, b: Budgets): string | null {
  if (b.perRunUsd > 0 && run.costUsd > b.perRunUsd) {
    return `custo da execução passou do limite por run (~US$ ${run.costUsd.toFixed(2)} > ${b.perRunUsd})`;
  }
  if (b.maxToolCalls > 0 && run.toolCalls > b.maxToolCalls) {
    return `possível loop: ${run.toolCalls} chamadas de ferramenta (limite ${b.maxToolCalls})`;
  }
  return null;
}

/** Minutes until the 5h budget runs out at the pace of the last hour; null if not spending. */
export function minutesToExhaustion(window5h: number, lastHour: number, b: Budgets): number | null {
  if (lastHour <= 0) return null;
  const remaining = b.window5hUsd - window5h;
  if (remaining <= 0) return 0;
  return Math.round(remaining / (lastHour / 60));
}

export function sanitizeBudgets(input: Partial<Record<keyof Budgets, unknown>>, current: Budgets): Budgets {
  const next = { ...current };
  for (const key of Object.keys(DEFAULT_BUDGETS) as Array<keyof Budgets>) {
    const v = Number(input[key]);
    if (input[key] !== undefined && Number.isFinite(v) && v >= 0) next[key] = v;
  }
  next.maxConcurrent = Math.max(1, Math.min(6, Math.round(next.maxConcurrent)));
  next.maxToolCalls = Math.round(next.maxToolCalls);
  return next;
}
