import { spawn, execFile, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { codexStatus, locateCodex } from './codex.ts';
import { parseStreamLine, type StreamEvent } from './streamParser.ts';
import type { AgentDef, Effort, ModelTier } from './types.ts';

const exec = promisify(execFile);
const isWindows = process.platform === 'win32';

/** Finds the claude CLI: ENGAGE_CLAUDE_BIN, then PATH, then the copy bundled with the desktop app. */
export async function locateClaude(): Promise<string | null> {
  // Absolute, because runs spawn with the project worktree as cwd.
  const fromEnv = process.env.ENGAGE_CLAUDE_BIN ? resolve(process.env.ENGAGE_CLAUDE_BIN) : null;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  try {
    const { stdout } = await exec(isWindows ? 'where.exe' : 'which', ['claude']);
    const first = stdout.split(/\r?\n/).find((l) => l.trim() && (!isWindows || /\.(exe|cmd)$/i.test(l.trim())));
    if (first) return first.trim();
  } catch {
    // not on PATH
  }

  if (isWindows && process.env.LOCALAPPDATA) {
    const base = join(process.env.LOCALAPPDATA, 'Claude-Data');
    const found: Array<{ path: string; mtime: number }> = [];
    try {
      for (const pkg of readdirSync(base)) {
        const cc = join(base, pkg, 'claude-code');
        if (!existsSync(cc)) continue;
        for (const version of readdirSync(cc)) {
          for (const build of readdirSync(join(cc, version))) {
            const exe = join(cc, version, build, 'claude.exe');
            if (existsSync(exe)) found.push({ path: exe, mtime: statSync(exe).mtimeMs });
          }
        }
      }
    } catch {
      // folder missing
    }
    found.sort((a, b) => b.mtime - a.mtime);
    if (found[0]) return found[0].path;
  }
  return null;
}

/** Finds the GitHub CLI even when this process started before it was added to PATH. */
export async function locateGh(): Promise<string | null> {
  try {
    const { stdout } = await exec(isWindows ? 'where.exe' : 'which', ['gh']);
    const first = stdout.split(/\r?\n/).find((l) => l.trim());
    if (first) return first.trim();
  } catch {
    // not on PATH
  }
  const candidates = isWindows
    ? [
        join(process.env.ProgramFiles ?? 'C:\\Program Files', 'GitHub CLI', 'gh.exe'),
        join(process.env.LOCALAPPDATA ?? '', 'Programs', 'GitHub CLI', 'gh.exe'),
      ]
    : ['/usr/local/bin/gh', '/opt/homebrew/bin/gh', '/usr/bin/gh'];
  return candidates.find((c) => existsSync(c)) ?? null;
}

export interface Doctor {
  claudeBin: string | null;
  claudeVersion: string | null;
  claudeLoggedIn: boolean;
  git: string | null;
  gh: string | null;
  ghBin: string | null;
  ghLoggedIn: boolean;
  codexBin: string | null;
  codexVersion: string | null;
  codexLoggedIn: boolean;
  checkedAt: number;
}

async function tryExec(cmd: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  if (cmd.endsWith('.mjs')) [cmd, args] = [process.execPath, [cmd, ...args]];
  try {
    const { stdout, stderr } = await exec(cmd, args, { timeout: 15_000, windowsHide: true });
    return { ok: true, out: `${stdout}${stderr}`.trim() };
  } catch (err: any) {
    return { ok: false, out: `${err?.stdout ?? ''}${err?.stderr ?? ''}`.trim() };
  }
}

export async function runDoctor(): Promise<Doctor> {
  const claudeBin = await locateClaude();
  let claudeVersion: string | null = null;
  let claudeLoggedIn = false;
  if (claudeBin) {
    claudeVersion = (await tryExec(claudeBin, ['--version'])).out.split(/\r?\n/)[0] || null;
    const auth = await tryExec(claudeBin, ['auth', 'status']);
    try {
      claudeLoggedIn = Boolean(JSON.parse(auth.out).loggedIn);
    } catch {
      claudeLoggedIn = false;
    }
  }
  const git = await tryExec('git', ['--version']);
  const ghBin = await locateGh();
  const gh = ghBin ? await tryExec(ghBin, ['--version']) : { ok: false, out: '' };
  const ghAuth = gh.ok && ghBin ? await tryExec(ghBin, ['auth', 'status']) : { ok: false, out: '' };
  const codexBin = await locateCodex();
  const codex = await codexStatus(codexBin);
  return {
    claudeBin,
    claudeVersion,
    claudeLoggedIn,
    git: git.ok ? git.out.split(/\r?\n/)[0] : null,
    gh: gh.ok ? gh.out.split(/\r?\n/)[0] : null,
    ghBin: gh.ok ? ghBin : null,
    ghLoggedIn: ghAuth.ok,
    codexBin,
    codexVersion: codex.version,
    codexLoggedIn: codex.loggedIn,
    checkedAt: Date.now(),
  };
}

export interface SpawnOptions {
  bin: string;
  agent: AgentDef;
  model: ModelTier;
  effort: Effort;
  cwd: string;
  prompt: string;
  systemPromptFile: string;
  extraDirs: string[];
  resumeSessionId?: string | null;
  allowedTools?: string[];
  disallowedTools?: string[];
  onEvent: (event: StreamEvent) => void;
  onStderr: (line: string) => void;
}

export function buildArgs(o: Omit<SpawnOptions, 'bin' | 'onEvent' | 'onStderr' | 'prompt'>): string[] {
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', o.model,
    '--effort', o.effort,
    // Headless: anything not explicitly allowed is denied instead of prompting.
    '--permission-mode', 'dontAsk',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--append-system-prompt-file', o.systemPromptFile,
  ];
  for (const dir of o.extraDirs) args.push('--add-dir', dir);
  if (o.resumeSessionId) args.push('--resume', o.resumeSessionId);
  const allowed = o.allowedTools ?? o.agent.allowedTools;
  const disallowed = o.disallowedTools ?? o.agent.disallowedTools;
  // Variadic flags: one argv entry per rule, so rules with spaces like "Bash(git log:*)" stay intact.
  if (allowed.length) args.push('--allowedTools', ...allowed);
  if (disallowed.length) args.push('--disallowedTools', ...disallowed);
  return args;
}

export interface SpawnedRun {
  child: ChildProcess;
  done: Promise<{ code: number | null }>;
  kill: () => void;
}

export function spawnClaude(o: SpawnOptions): SpawnedRun {
  // A .mjs "binary" runs under Node: used by the test suite's fake claude.
  const [cmd, pre] = o.bin.endsWith('.mjs') ? [process.execPath, [o.bin]] : [o.bin, []];
  const child = spawn(cmd, [...pre, ...buildArgs(o)], {
    cwd: o.cwd,
    windowsHide: true,
    env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'engage' },
  });
  // The prompt goes through stdin: Windows caps command lines at ~32k chars.
  child.stdin?.end(o.prompt);

  createInterface({ input: child.stdout! }).on('line', (line) => {
    for (const ev of parseStreamLine(line)) o.onEvent(ev);
  });
  createInterface({ input: child.stderr! }).on('line', (line) => {
    if (line.trim()) o.onStderr(line);
  });

  const done = new Promise<{ code: number | null }>((resolve) => {
    child.on('close', (code) => resolve({ code }));
    child.on('error', () => resolve({ code: -1 }));
  });

  const kill = () => {
    if (child.exitCode !== null || !child.pid) return;
    if (isWindows) {
      // Kill the whole tree: claude spawns shells and test runners.
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      child.kill('SIGTERM');
    }
  };

  return { child, done, kill };
}
