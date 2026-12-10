import { execFile } from 'node:child_process';
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export class GitError extends Error {}

export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
    return stdout.trim();
  } catch (err: any) {
    const detail = `${err?.stderr ?? ''}${err?.stdout ?? ''}`.trim() || String(err?.message ?? err);
    throw new GitError(`git ${args.join(' ')}: ${detail}`);
  }
}

export async function tryGit(cwd: string, args: string[]): Promise<string | null> {
  try {
    return await git(cwd, args);
  } catch {
    return null;
  }
}

/** Heavy or generated folders never copied into the workspace. */
const SKIP = new Set(['node_modules', 'dist', 'build', '.next', '.nuxt', '.svelte-kit', '.turbo', '.vercel', '.venv', 'venv', '__pycache__', 'coverage', '.cache']);

export function isRemote(source: string): boolean {
  return /^(https?:\/\/|git@)/.test(source);
}

export function githubSlug(url: string | null): string | null {
  if (!url) return null;
  const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

async function ensureIdentity(repo: string) {
  const email = await tryGit(repo, ['config', 'user.email']);
  if (!email) {
    await git(repo, ['config', 'user.email', 'engage@localhost']);
    await git(repo, ['config', 'user.name', 'Engage']);
  }
}

/**
 * Brings the owner's project into Engage's workspace without touching the original:
 * a copy of the working tree (with git history, without build output), then a snapshot
 * commit of any uncommitted work so every crew member starts from the same point.
 */
export async function importSource(source: string, repoDir: string): Promise<{ baseBranch: string; originUrl: string | null }> {
  await mkdir(join(repoDir, '..'), { recursive: true });
  if (existsSync(repoDir)) await rm(repoDir, { recursive: true, force: true });

  if (isRemote(source)) {
    await git(join(repoDir, '..'), ['clone', source, basename(repoDir)]);
  } else {
    if (!existsSync(source)) throw new Error(`Pasta não encontrada: ${source}`);
    await cp(source, repoDir, {
      recursive: true,
      filter: (src) => !SKIP.has(basename(src)),
    });
  }

  if (!existsSync(join(repoDir, '.git'))) {
    await git(repoDir, ['init', '-b', 'main']);
  }
  await ensureIdentity(repoDir);

  await git(repoDir, ['add', '-A']);
  const dirty = await git(repoDir, ['status', '--porcelain']);
  if (dirty) await git(repoDir, ['commit', '-m', 'chore: snapshot before Engage polish']);

  const baseBranch = await git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const originUrl = await tryGit(repoDir, ['remote', 'get-url', 'origin']);
  return { baseBranch, originUrl };
}

export async function addWorktree(repoDir: string, path: string, branch: string, from: string): Promise<void> {
  if (existsSync(path)) {
    await tryGit(repoDir, ['worktree', 'remove', '--force', path]);
    await rm(path, { recursive: true, force: true });
  }
  await git(repoDir, ['worktree', 'prune']);
  await git(repoDir, ['worktree', 'add', '-B', branch, path, from]);
}

/** Commits anything an agent left uncommitted. Returns true if a commit was made. */
export async function commitLeftovers(cwd: string, message: string): Promise<boolean> {
  await git(cwd, ['add', '-A']);
  if (!(await git(cwd, ['status', '--porcelain']))) return false;
  await git(cwd, ['commit', '-m', message]);
  return true;
}

export async function hasCommitsAhead(cwd: string, base: string, branch: string): Promise<boolean> {
  const count = await git(cwd, ['rev-list', '--count', `${base}..${branch}`]);
  return Number(count) > 0;
}

/** Tries to merge a branch. Returns the list of conflicting files (empty on success). */
export async function merge(cwd: string, branch: string, message: string): Promise<string[]> {
  try {
    await git(cwd, ['merge', '--no-ff', branch, '-m', message]);
    return [];
  } catch {
    const conflicts = await tryGit(cwd, ['diff', '--name-only', '--diff-filter=U']);
    const files = conflicts ? conflicts.split(/\r?\n/).filter(Boolean) : [];
    if (!files.length) throw new GitError(`merge de ${branch} falhou sem conflitos detectáveis`);
    return files;
  }
}

export async function mergeInProgress(cwd: string): Promise<boolean> {
  return (await tryGit(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])) !== null;
}
