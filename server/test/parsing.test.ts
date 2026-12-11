import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { loadAgents, parseAgent } from '../src/agents.ts';
import { buildArgs } from '../src/claude.ts';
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
    expect([...agents.keys()]).toEqual(['pm', 'qa', 'security', 'designer', 'translator', 'releaser', 'finance']);
    for (const a of agents.values()) {
      expect(a.effort).toBe('medium');
      expect(a.allowedTools.some((t) => /git push|gh:/.test(t))).toBe(false);
    }
    expect(agents.get('designer')!.essential).toBe(false);
    expect(agents.get('translator')!.essential).toBe(false);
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
