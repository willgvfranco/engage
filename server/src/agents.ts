import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentDef, Effort, Engine, ModelTier } from './types.ts';

const MODELS: ModelTier[] = ['opus', 'sonnet', 'haiku'];
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  // Tool patterns may contain commas inside parentheses, e.g. Bash(a, b); split only at depth 0.
  const out: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of value) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (current.trim()) out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Parses an agent markdown file: a `---` frontmatter of `key: value` lines, then the prompt. */
export function parseAgent(source: string, fileName = 'agent'): AgentDef {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source);
  if (!match) throw new Error(`${fileName}: missing frontmatter`);
  const meta: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    meta[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  const model = (meta.model ?? 'sonnet') as ModelTier;
  const effort = (meta.effort ?? 'medium') as Effort;
  if (!meta.id) throw new Error(`${fileName}: missing id`);
  if (!MODELS.includes(model)) throw new Error(`${fileName}: invalid model "${model}"`);
  if (!EFFORTS.includes(effort)) throw new Error(`${fileName}: invalid effort "${effort}"`);
  const engine = (meta.engine ?? 'claude') as Engine;
  if (engine !== 'claude' && engine !== 'codex') throw new Error(`${fileName}: invalid engine "${engine}"`);
  return {
    id: meta.id,
    name: meta.name ?? meta.id,
    room: meta.room ?? '',
    model,
    effort,
    engine,
    engineModel: meta.engineModel || null,
    essential: meta.essential !== 'false',
    order: Number(meta.order ?? 99),
    allowedTools: splitList(meta.allowedTools),
    disallowedTools: splitList(meta.disallowedTools),
    prompt: match[2].trim(),
  };
}

export function loadAgents(dir: string): Map<string, AgentDef> {
  const agents = new Map<string, AgentDef>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md'))) {
    const agent = parseAgent(readFileSync(join(dir, file), 'utf8'), file);
    agents.set(agent.id, agent);
  }
  return new Map([...agents].sort((a, b) => a[1].order - b[1].order));
}
