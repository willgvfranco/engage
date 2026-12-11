#!/usr/bin/env node
// Stand-in for `codex exec --json` used by the test suite and demo mode.
// It reads the prompt from stdin, does a tiny bit of real git work in the cwd like a crew member
// would, and prints codex JSONL events.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.0.0 (fake)');
  process.exit(0);
}
if (args[0] === 'login') {
  console.log('Logged in using ChatGPT');
  process.exit(0);
}

const prompt = readFileSync(0, 'utf8');
const agent = /You are the ([A-Za-z ]+?) of Engage/m.exec(prompt)?.[1] ?? 'unknown';
const reportPath = /Report path: (.+?) \(write/.exec(prompt)?.[1];
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const git = (...a) => execFileSync('git', a, { cwd: process.cwd(), stdio: 'pipe' });

out({ type: 'thread.started', thread_id: `thread-${Math.random().toString(16).slice(2, 10)}` });
out({ type: 'turn.started' });

if (process.env.FAKE_CLAUDE_FAIL === agent) {
  out({ type: 'turn.failed', error: { message: 'fake failure' } });
  process.exit(1);
}

out({ type: 'item.completed', item: { id: 'i0', type: 'agent_message', text: `${agent} working` } });
out({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'npm test', status: 'in_progress' } });
out({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'npm test', exit_code: 0, status: 'completed' } });

const delay = Number(process.env.FAKE_CLAUDE_DELAY ?? 0);
if (delay > 0) {
  for (const step of ['lendo o código', 'ajustando a interface', 'escrevendo o relatório']) {
    await new Promise((r) => setTimeout(r, delay / 3));
    out({ type: 'item.started', item: { id: `d-${step}`, type: 'command_execution', command: step, status: 'in_progress' } });
  }
}

const slug = agent.split(' ')[0].toLowerCase();
writeFileSync(join(process.cwd(), `${slug}.txt`), `${slug} was here\n`);
if (process.env.FAKE_CLAUDE_CONFLICT) writeFileSync(join(process.cwd(), 'shared.txt'), `${slug} line\n`);
git('add', '-A');
git('commit', '--allow-empty', '-m', `chore: ${slug} work`);
out({ type: 'item.completed', item: { id: 'i2', type: 'file_change', changes: [{ path: `${slug}.txt`, kind: 'add' }], status: 'completed' } });

if (reportPath) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `# Relatório ${agent}\n\nTudo certo.\n`);
}

out({ type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: `${agent} done` } });
out({
  type: 'turn.completed',
  usage: { input_tokens: 9000, cached_input_tokens: 6000, cache_write_input_tokens: 0, output_tokens: 300, reasoning_output_tokens: 50 },
});
