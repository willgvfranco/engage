import { spawn, execFile } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import type { SpawnedRun } from './claude.ts';
import type { StreamEvent } from './streamParser.ts';
import type { Effort } from './types.ts';

const exec = promisify(execFile);
const isWindows = process.platform === 'win32';

/** Finds the codex CLI: ENGAGE_CODEX_BIN, then PATH. */
export async function locateCodex(): Promise<string | null> {
  const fromEnv = process.env.ENGAGE_CODEX_BIN ? resolve(process.env.ENGAGE_CODEX_BIN) : null;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  try {
    const { stdout } = await exec(isWindows ? 'where.exe' : 'which', ['codex']);
    const first = stdout.split(/\r?\n/).find((l) => l.trim() && (!isWindows || /\.(exe|cmd)$/i.test(l.trim())))?.trim();
    if (!first) return null;
    // The npm shim (codex.cmd) needs a shell, which mangles quoted -c values: run its script with node instead.
    const script = join(dirname(first), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    return /\.cmd$/i.test(first) && existsSync(script) ? script : first;
  } catch {
    return null;
  }
}

/** Scripts (.js/.mjs) run under this Node; binaries run directly. */
function command(bin: string): [string, string[]] {
  return /\.m?js$/i.test(bin) ? [process.execPath, [bin]] : [bin, []];
}

/** Codex has no "max" effort; xhigh is its highest. */
function codexEffort(e: Effort): string {
  return e === 'max' ? 'xhigh' : e;
}

export interface CodexOptions {
  bin: string;
  model: string;
  effort: Effort;
  cwd: string;
  /** Instructions and task in one text: codex exec has no separate system prompt file. */
  prompt: string;
  extraDirs: string[];
  /** Empty folder used as gh's config dir, so gh has no login inside the run. */
  isolationDir: string;
  onEvent: (event: StreamEvent) => void;
  onStderr: (line: string) => void;
}

export function buildCodexArgs(o: Pick<CodexOptions, 'model' | 'effort' | 'cwd' | 'extraDirs'>): string[] {
  const args = [
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    // The owner's interactive config (plugins, notify hooks) stays out of crew runs.
    '--ignore-user-config',
    '-m', o.model,
    '-c', `model_reasoning_effort="${codexEffort(o.effort)}"`,
    // Headless: never stop to ask. Commands still run inside the workspace-write sandbox.
    '-c', 'approval_policy="never"',
    '-s', 'workspace-write',
    // npm/pip installs need the network; pushing is blocked by the git/gh isolation below.
    '-c', 'sandbox_workspace_write.network_access=true',
    '-C', o.cwd,
  ];
  // --ignore-user-config drops [windows] sandbox = "elevated"; without it every command is refused.
  if (isWindows) args.push('-c', 'windows.sandbox="elevated"');
  for (const dir of o.extraDirs) args.push('--add-dir', dir);
  args.push('-');
  return args;
}

/** Environment that makes `git push` and `gh` fail inside a run, whatever the agent tries. */
export function isolatedEnv(isolationDir: string): NodeJS.ProcessEnv {
  mkdirSync(isolationDir, { recursive: true });
  return {
    ...process.env,
    GH_CONFIG_DIR: isolationDir,
    GH_TOKEN: '',
    GITHUB_TOKEN: '',
    GIT_TERMINAL_PROMPT: '0',
    // Rewrite every push URL to a scheme git cannot reach.
    GIT_CONFIG_COUNT: '3',
    GIT_CONFIG_KEY_0: 'url.engage-push-blocked:///.pushInsteadOf',
    GIT_CONFIG_VALUE_0: 'https://',
    GIT_CONFIG_KEY_1: 'url.engage-push-blocked:///.pushInsteadOf',
    GIT_CONFIG_VALUE_1: 'git@',
    GIT_CONFIG_KEY_2: 'url.engage-push-blocked:///.pushInsteadOf',
    GIT_CONFIG_VALUE_2: 'ssh://',
  };
}

function clip(text: string, max = 160): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** Turns codex's JSONL events into Engage's stream events. Stateful: keeps the last message. */
export class CodexParser {
  lastText = '';
  failed: string | null = null;
  private turn = 0;

  parse(line: string): StreamEvent[] {
    let ev: any;
    try {
      ev = JSON.parse(line);
    } catch {
      return [];
    }
    const item = ev.item ?? {};
    switch (ev.type) {
      case 'thread.started':
        return [{ kind: 'init', sessionId: String(ev.thread_id ?? ''), model: '' }];
      case 'item.started':
        if (item.type === 'command_execution') return [{ kind: 'tool', name: 'Shell', summary: `Shell: ${clip(String(item.command ?? ''))}` }];
        return [];
      case 'item.completed':
        if (item.type === 'agent_message' && typeof item.text === 'string') {
          this.lastText = item.text;
          return [{ kind: 'text', text: item.text }];
        }
        if (item.type === 'file_change') {
          const files = (item.changes ?? []).map((c: any) => c.path).filter(Boolean).join(', ');
          return [{ kind: 'tool', name: 'Edit', summary: `Edit: ${clip(files || 'arquivos')}` }];
        }
        if (item.type === 'command_execution' && (item.status === 'failed' || (item.exit_code ?? 0) !== 0)) {
          return [{ kind: 'tool_result', isError: true, text: clip(String(item.aggregated_output || item.command || 'comando falhou'), 240) }];
        }
        if (item.type === 'error' && item.message) return [{ kind: 'tool_result', isError: true, text: clip(String(item.message), 240) }];
        return [];
      case 'turn.completed': {
        const u = ev.usage ?? {};
        const cached = Number(u.cached_input_tokens ?? 0);
        return [
          {
            kind: 'usage',
            messageId: `turn-${++this.turn}`,
            usage: {
              inputTokens: Math.max(0, Number(u.input_tokens ?? 0) - cached),
              cacheReadTokens: cached,
              cacheWriteTokens: Number(u.cache_write_input_tokens ?? 0),
              outputTokens: Number(u.output_tokens ?? 0) + Number(u.reasoning_output_tokens ?? 0),
            },
          },
        ];
      }
      case 'turn.failed':
      case 'error':
        this.failed = String(ev.error?.message ?? ev.message ?? 'codex falhou');
        return [{ kind: 'tool_result', isError: true, text: clip(this.failed, 240) }];
      default:
        return [];
    }
  }
}

export function spawnCodex(o: CodexOptions): SpawnedRun {
  const [cmd, pre] = command(o.bin);
  const child = spawn(cmd, [...pre, ...buildCodexArgs(o)], {
    cwd: o.cwd,
    windowsHide: true,
    env: isolatedEnv(o.isolationDir),
  });
  child.stdin?.end(o.prompt);

  const parser = new CodexParser();
  createInterface({ input: child.stdout! }).on('line', (line) => {
    for (const ev of parser.parse(line)) o.onEvent(ev);
  });
  createInterface({ input: child.stderr! }).on('line', (line) => {
    // codex logs every INFO line to stderr; keep warnings and errors only.
    if (line.trim() && !/\bINFO\b/.test(line)) o.onStderr(line);
  });

  const done = new Promise<{ code: number | null }>((resolveDone) => {
    const finish = (code: number | null) => {
      o.onEvent({
        kind: 'result',
        sessionId: null,
        isError: code !== 0 || parser.failed !== null,
        text: parser.failed ?? parser.lastText,
        // Codex runs on the ChatGPT plan: no per-token bill to estimate in USD.
        costUsd: 0,
        numTurns: 1,
      });
      resolveDone({ code });
    };
    child.on('close', (code) => finish(code));
    child.on('error', () => finish(-1));
  });

  const kill = () => {
    if (child.exitCode !== null || !child.pid) return;
    if (isWindows) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill('SIGTERM');
  };
  return { child, done, kill };
}

export async function codexStatus(bin: string | null): Promise<{ version: string | null; loggedIn: boolean }> {
  if (!bin) return { version: null, loggedIn: false };
  const run = async (args: string[]) => {
    const [cmd, pre] = command(bin);
    try {
      const { stdout, stderr } = await exec(cmd, [...pre, ...args], { timeout: 15_000, windowsHide: true });
      return { ok: true, out: `${stdout}${stderr}`.trim() };
    } catch (err: any) {
      return { ok: false, out: `${err?.stdout ?? ''}${err?.stderr ?? ''}`.trim() };
    }
  };
  const version = (await run(['--version'])).out.split(/\r?\n/)[0] || null;
  const login = await run(['login', 'status']);
  return { version, loggedIn: login.ok && !/not logged in/i.test(login.out) };
}

export function codexIsolationDir(dataDir: string): string {
  return join(dataDir, 'codex-isolation');
}
