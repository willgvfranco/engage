import type { Usage } from './types.ts';

/** Normalized view of one line of `claude -p --output-format stream-json`. */
export type StreamEvent =
  | { kind: 'init'; sessionId: string; model: string }
  | { kind: 'text'; text: string }
  | { kind: 'tool'; name: string; summary: string }
  | { kind: 'tool_result'; isError: boolean; text: string }
  | { kind: 'usage'; messageId: string; usage: Usage }
  | {
      kind: 'result';
      sessionId: string | null;
      isError: boolean;
      text: string;
      costUsd: number;
      numTurns: number;
    };

const MAX = 240;

function clip(text: string, max = MAX): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

function toolSummary(name: string, input: Record<string, unknown> | undefined): string {
  if (!input) return name;
  const pick = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const value =
    pick('command') ||
    pick('file_path') ||
    pick('path') ||
    pick('pattern') ||
    pick('query') ||
    pick('url') ||
    pick('description');
  return value ? `${name}: ${clip(value, 160)}` : name;
}

function readUsage(raw: Record<string, unknown> | undefined): Usage {
  const n = (k: string) => (typeof raw?.[k] === 'number' ? (raw[k] as number) : 0);
  return {
    inputTokens: n('input_tokens'),
    outputTokens: n('output_tokens'),
    cacheReadTokens: n('cache_read_input_tokens'),
    cacheWriteTokens: n('cache_creation_input_tokens'),
  };
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && 'text' in c ? String(c.text) : ''))
      .join(' ');
  }
  return '';
}

export function parseStreamLine(line: string): StreamEvent[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return [];
  let msg: any;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return [];
  }

  if (msg.type === 'system' && msg.subtype === 'init') {
    return [{ kind: 'init', sessionId: String(msg.session_id ?? ''), model: String(msg.model ?? '') }];
  }

  if (msg.type === 'assistant' && msg.message) {
    const events: StreamEvent[] = [];
    const m = msg.message;
    if (m.usage && m.id && m.model !== '<synthetic>') {
      events.push({ kind: 'usage', messageId: String(m.id), usage: readUsage(m.usage) });
    }
    for (const block of Array.isArray(m.content) ? m.content : []) {
      if (block.type === 'text' && block.text?.trim()) {
        events.push({ kind: 'text', text: clip(block.text, 600) });
      } else if (block.type === 'tool_use') {
        events.push({ kind: 'tool', name: String(block.name), summary: toolSummary(block.name, block.input) });
      }
    }
    return events;
  }

  if (msg.type === 'user' && Array.isArray(msg.message?.content)) {
    return msg.message.content
      .filter((b: any) => b.type === 'tool_result')
      .map((b: any) => ({ kind: 'tool_result', isError: Boolean(b.is_error), text: clip(resultText(b.content)) }));
  }

  if (msg.type === 'result') {
    return [
      {
        kind: 'result',
        sessionId: msg.session_id ? String(msg.session_id) : null,
        isError: Boolean(msg.is_error) || Boolean(msg.subtype && msg.subtype !== 'success'),
        text: typeof msg.result === 'string' ? msg.result : '',
        costUsd: typeof msg.total_cost_usd === 'number' ? msg.total_cost_usd : 0,
        numTurns: typeof msg.num_turns === 'number' ? msg.num_turns : 0,
      },
    ];
  }

  return [];
}

/** Extracts the last fenced block with the given tag (```json ... ```) and parses it. */
export function extractFencedJson<T = unknown>(text: string, tag = 'json'): T | null {
  const re = new RegExp('```' + tag + '\\s*\\n([\\s\\S]*?)```', 'g');
  let last: string | null = null;
  for (const m of text.matchAll(re)) last = m[1];
  if (last === null) return null;
  try {
    return JSON.parse(last) as T;
  } catch {
    return null;
  }
}
