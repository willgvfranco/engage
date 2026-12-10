import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUDGETS,
  assess,
  canStart,
  concurrencyFor,
  demote,
  estimateCost,
  levelFor,
  minutesToExhaustion,
  resolveModel,
  sanitizeBudgets,
  tripReason,
} from '../src/finance.ts';

describe('finance rules', () => {
  it('maps spend ratio to enforcement levels', () => {
    expect(levelFor(0.5)).toBe('ok');
    expect(levelFor(0.8)).toBe('warn');
    expect(levelFor(0.9)).toBe('downgrade');
    expect(levelFor(0.96)).toBe('essential');
    expect(levelFor(1)).toBe('halt');
    expect(levelFor(3)).toBe('halt');
  });

  it('uses the budget closest to its limit', () => {
    const b = { ...DEFAULT_BUDGETS, window5hUsd: 10, dailyUsd: 10, projectUsd: 2 };
    expect(assess({ window5h: 1, today: 9.5 }, b)).toMatchObject({ binding: 'daily', level: 'essential' });
    expect(assess({ window5h: 1, today: 1, project: 2 }, b)).toMatchObject({ binding: 'project', level: 'halt' });
  });

  it('reduces concurrency as pressure rises', () => {
    expect(concurrencyFor('ok', 3)).toBe(3);
    expect(concurrencyFor('warn', 3)).toBe(3);
    expect(concurrencyFor('downgrade', 3)).toBe(2);
    expect(concurrencyFor('essential', 3)).toBe(1);
    expect(concurrencyFor('halt', 3)).toBe(0);
  });

  it('demotes one rank under pressure, never below haiku', () => {
    expect(demote('opus')).toBe('sonnet');
    expect(demote('sonnet')).toBe('haiku');
    expect(demote('haiku')).toBe('haiku');
    expect(resolveModel('sonnet', null, 'ok')).toBe('sonnet');
    expect(resolveModel('sonnet', 'opus', 'warn')).toBe('opus');
    expect(resolveModel('sonnet', 'opus', 'downgrade')).toBe('sonnet');
    expect(resolveModel('sonnet', null, 'essential')).toBe('haiku');
  });

  it('lets only essential crew start near the limit', () => {
    expect(canStart(false, 'downgrade')).toBe(true);
    expect(canStart(false, 'essential')).toBe(false);
    expect(canStart(true, 'essential')).toBe(true);
    expect(canStart(true, 'halt')).toBe(false);
  });

  it('trips the breaker on runaway cost or tool loops', () => {
    const b = { ...DEFAULT_BUDGETS, perRunUsd: 1, maxToolCalls: 10 };
    expect(tripReason({ costUsd: 0.5, toolCalls: 5 }, b)).toBeNull();
    expect(tripReason({ costUsd: 1.5, toolCalls: 5 }, b)).toMatch(/limite por run/);
    expect(tripReason({ costUsd: 0.5, toolCalls: 11 }, b)).toMatch(/loop/);
  });

  it('estimates cost from tokens with cache discounts', () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 0 };
    expect(estimateCost('sonnet', usage)).toBeCloseTo(3.3, 5);
    expect(estimateCost('haiku', { ...usage, inputTokens: 0, cacheReadTokens: 0, outputTokens: 1_000_000 })).toBe(5);
  });

  it('projects when the window budget runs out', () => {
    const b = { ...DEFAULT_BUDGETS, window5hUsd: 6 };
    expect(minutesToExhaustion(3, 0, b)).toBeNull();
    expect(minutesToExhaustion(3, 1.5, b)).toBe(120);
    expect(minutesToExhaustion(7, 1, b)).toBe(0);
  });

  it('sanitizes budget input', () => {
    const next = sanitizeBudgets({ window5hUsd: '9', dailyUsd: -1, maxConcurrent: 40, perRunUsd: 'abc' }, DEFAULT_BUDGETS);
    expect(next.window5hUsd).toBe(9);
    expect(next.dailyUsd).toBe(DEFAULT_BUDGETS.dailyUsd);
    expect(next.maxConcurrent).toBe(6);
    expect(next.perRunUsd).toBe(DEFAULT_BUDGETS.perRunUsd);
  });
});
