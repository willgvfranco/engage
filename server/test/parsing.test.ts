import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { loadAgents, parseAgent } from '../src/agents.ts';
import { buildArgs } from '../src/claude.ts';
import { CodexParser, buildCodexArgs, isolatedEnv } from '../src/codex.ts';
import { tmpdir } from 'node:os';
import { extractFencedJson, parseStreamLine } from '../src/streamParser.ts';

describe('stream-json parser', () => {
  it('reads init, text, tool use, usage and result', () => {
    expect(parseStreamLine(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', model: 'claude-sonnet' }))).toEqual([
      { kind: 'init', sessionId: 's1', model: 'claude-sonnet' },
    ]);
    const assistant = parseStreamLine(
      JSON.stringify({
        type: 'assistant',
        message: {
          id: 'msg1',
          model: 'claude-sonnet',
          usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 },
          content: [
            { type: 'text', text: 'Looking around' },
            { type: 'tool_use', name: 'Bash', input: { command: 'npm test' } },
          ],
        },
      }),
    );
    expect(assistant).toEqual([
      { kind: 'usage', messageId: 'msg1', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 100, cacheWriteTokens: 20 } },
      { kind: 'text', text: 'Looking around' },
      { kind: 'tool', name: 'Bash', summary: 'Bash: npm test' },
    ]);
    expect(parseStreamLine(JSON.stringify({ type: 'result', subtype: 'success', result: 'ok', session_id: 's1', total_cost_usd: 0.2, num_turns: 3 }))).toEqual([
      { kind: 'result', sessionId: 's1', isError: false, text: 'ok', costUsd: 0.2, numTurns: 3 },
    ]);
  });

  it('ignores synthetic usage, noise and broken JSON', () => {
    expect(parseStreamLine(JSON.stringify({ type: 'assistant', message: { id: 'x', model: '<synthetic>', usage: {}, content: [] } }))).toEqual([]);
    expect(parseStreamLine('not json')).toEqual([]);
    expect(parseStreamLine('{broken')).toEqual([]);
  });

  it('flags error results', () => {
    const [ev] = parseStreamLine(JSON.stringify({ type: 'result', subtype: 'error_max_turns', result: '' }));
    expect(ev).toMatchObject({ kind: 'result', isError: true });
  });

  it('extracts the last fenced JSON block', () => {
    const text = 'a\n```json\n{"a":1}\n```\nb\n```json\n{"a":2}\n```';
    expect(extractFencedJson(text)).toEqual({ a: 2 });
    expect(extractFencedJson('```engage-action\n{"type":"rerun"}\n```', 'engage-action')).toEqual({ type: 'rerun' });
    expect(extractFencedJson('```json\n{nope}\n```')).toBeNull();
    expect(extractFencedJson('no block')).toBeNull();
  });
});

describe('agent definitions', () => {
  it('parses frontmatter, keeping commas inside tool patterns', () => {
    const agent = parseAgent('---\nid: x\nmodel: haiku\nessential: false\nallowedTools: Read, Bash(git log:*), Bash(a, b)\n---\nPrompt here');
    expect(agent).toMatchObject({ id: 'x', model: 'haiku', essential: false, prompt: 'Prompt here' });
    expect(agent.allowedTools).toEqual(['Read', 'Bash(git log:*)', 'Bash(a, b)']);
  });

  it('rejects invalid models', () => {
    expect(() => parseAgent('---\nid: x\nmodel: gpt\n---\n')).toThrow(/invalid model/);
  });

  it('ships the whole crew, all on medium effort, nobody allowed to push', () => {
    const agents = loadAgents(join(import.meta.dirname, '..', '..', 'agents'));
    expect([...agents.keys()]).toEqual(['pm', 'qa', 'security', 'designer', 'integrator', 'translator', 'releaser', 'finance']);
    for (const a of agents.values()) {
      expect(a.effort).toBe('medium');
      expect(a.allowedTools.some((t) => /git push|gh:/.test(t))).toBe(false);
    }
    expect(agents.get('designer')!.essential).toBe(false);
    expect(agents.get('translator')!.essential).toBe(false);
    expect(agents.get('integrator')).toMatchObject({ essential: false, engine: 'claude', model: 'sonnet' });
    for (const id of ['designer', 'translator']) expect(agents.get(id)).toMatchObject({ engine: 'codex', engineModel: 'gpt-6.2-sol', effort: 'medium' });
    expect(agents.get('releaser')!.engine).toBe('claude');
    expect(agents.get('finance')!.model).toBe('haiku');
  });
});

describe('claude CLI arguments', () => {
  it('runs headless, denies unlisted tools and keeps tool rules intact', () => {
    const agent = parseAgent('---\nid: qa\nallowedTools: Read, Bash(git log:*)\ndisallowedTools: Bash(git push:*)\n---\nx');
    const args = buildArgs({ agent, model: 'sonnet', effort: 'medium', cwd: '.', systemPromptFile: 'p.md', extraDirs: ['r'], resumeSessionId: 's' });
    expect(args).toContain('dontAsk');
    expect(args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--disallowedTools'))).toEqual(['Read', 'Bash(git log:*)']);
    expect(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2)).toEqual(['--resume', 's']);
    expect(args.slice(args.indexOf('--effort'), args.indexOf('--effort') + 2)).toEqual(['--effort', 'medium']);
  });
});

describe('codex', () => {
  it('maps codex JSONL to Engage events', () => {
    const p = new CodexParser();
    const ev = (o: unknown) => p.parse(JSON.stringify(o));
    expect(ev({ type: 'thread.started', thread_id: 't1' })).toEqual([{ kind: 'init', sessionId: 't1', model: '' }]);
    expect(ev({ type: 'item.started', item: { type: 'command_execution', command: 'npm test' } })[0]).toMatchObject({ kind: 'tool', summary: 'Shell: npm test' });
    expect(ev({ type: 'item.completed', item: { type: 'command_execution', command: 'x', exit_code: 1, status: 'failed' } })[0]).toMatchObject({ kind: 'tool_result', isError: true });
    expect(ev({ type: 'item.completed', item: { type: 'agent_message', text: 'pronto' } })[0]).toMatchObject({ kind: 'text', text: 'pronto' });
    expect(ev({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10, reasoning_output_tokens: 5 } })[0]).toMatchObject({
      kind: 'usage',
      usage: { inputTokens: 40, cacheReadTokens: 60, outputTokens: 15 },
    });
    expect(p.lastText).toBe('pronto');
    expect(ev('not json' as unknown)).toEqual([]);
  });

  it('runs headless in the workspace sandbox with no approvals', () => {
    const args = buildCodexArgs({ model: 'gpt-6.2-sol', effort: 'max', cwd: 'C:/wt', extraDirs: ['C:/reports'] });
    expect(args.slice(0, 2)).toEqual(['exec', '--json']);
    expect(args).toContain('approval_policy="never"');
    expect(args).toContain('model_reasoning_effort="xhigh"');
    expect(args.join(' ')).toContain('-s workspace-write');
    expect(args.join(' ')).toContain('--add-dir C:/reports');
    expect(args.at(-1)).toBe('-');
  });

  it('blocks git push and gh inside runs', () => {
    const env = isolatedEnv(join(tmpdir(), 'engage-isolation-test'));
    expect(env.GH_TOKEN).toBe('');
    expect(env.GIT_CONFIG_VALUE_0).toBe('https://');
  });
});
