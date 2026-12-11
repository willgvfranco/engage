#!/usr/bin/env node
// Stand-in for `claude -p --output-format stream-json` used by the test suite.
// It reads the system prompt file Engage passes, does a tiny bit of real git work
// in the cwd like a crew member would, and prints stream-json events.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};

if (args[0] === 'auth') {
  console.log(JSON.stringify({ loggedIn: true }));
  process.exit(0);
}
if (args[0] === '--version') {
  console.log('0.0.0 (fake claude)');
  process.exit(0);
}

const system = readFileSync(flag('--append-system-prompt-file'), 'utf8');
const prompt = readFileSync(0, 'utf8');
const model = flag('--model');
const agent = /^You are the ([A-Za-z ]+?) of Engage/m.exec(system)?.[1] ?? 'unknown';
const reportPath = /Report path: (.+?) \(write/.exec(system)?.[1];
const session = flag('--resume') ?? `sess-${Math.random().toString(16).slice(2, 10)}`;
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const git = (...a) => execFileSync('git', a, { cwd: process.cwd(), stdio: 'pipe' });

if (process.env.FAKE_CLAUDE_FAIL === agent) {
  out({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'fake failure', session_id: session });
  process.exit(1);
}

out({ type: 'system', subtype: 'init', session_id: session, model });
const usage = { input_tokens: 1200, output_tokens: 400, cache_read_input_tokens: 5000, cache_creation_input_tokens: 800 };
out({ type: 'assistant', message: { id: 'm1', model, usage, content: [{ type: 'text', text: `${agent} working` }] } });
out({ type: 'assistant', message: { id: 'm2', model, usage, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'npm test' } }] } });
out({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok', is_error: false }] } });

// Demo mode slows the fake down so the village has time to animate.
const delay = Number(process.env.FAKE_CLAUDE_DELAY ?? 0);
if (delay > 0) {
  for (const step of ['lendo o código', 'rodando os testes', 'escrevendo o relatório']) {
    await new Promise((r) => setTimeout(r, delay / 3));
    out({ type: 'assistant', message: { id: `d-${step}`, model, usage, content: [{ type: 'tool_use', name: 'Bash', input: { description: step } }] } });
  }
}

let result = `${agent} done`;
if (agent === 'Product Manager' && prompt.startsWith('Diagnose')) {
  result = [
    'Diagnóstico: app simples sem testes.',
    '```json',
    JSON.stringify({
      summary: 'Small app',
      stack: 'Vanilla JS',
      grades: { tests: 'F', security: 'C', docs: 'D', ux: 'C', deploy: 'F' },
      crew: { qa: { enabled: true, focus: '- add tests' }, security: { enabled: true, focus: '- check secrets' }, designer: { enabled: true, focus: '- tokens' }, integrator: { enabled: true, focus: '- read tools for the main data' }, translator: { enabled: true, focus: '- language option in the header' } },
      repo: { name: 'fake-app', description: 'A fake app', visibility: 'private' },
    }),
    '```',
  ].join('\n');
} else if (agent === 'Product Manager' && prompt.startsWith('Owner message')) {
  result = 'Vou pedir ao security uma nova rodada.\n```engage-action\n{"type":"set_repo","name":"renamed-app","visibility":"private"}\n```';
} else if (agent === 'Product Manager' && prompt.includes('has conflicts')) {
  // Resolve by keeping both sides.
  const files = prompt.split('\n').filter((l) => l.trim() && !l.includes(' ') && l.includes('.'));
  for (const f of files) {
    const text = readFileSync(join(process.cwd(), f), 'utf8').replace(/^(<<<<<<<|=======|>>>>>>>).*\n/gm, '');
    writeFileSync(join(process.cwd(), f), text);
    git('add', f);
  }
  git('commit', '--no-edit');
} else if (['QA Engineer', 'Security Officer', 'Designer', 'Integrator', 'Translator', 'Releaser'].includes(agent)) {
  const slug = agent.split(' ')[0].toLowerCase();
  writeFileSync(join(process.cwd(), `${slug}.txt`), `${slug} was here\n`);
  // Everyone touches the shared file to force a merge conflict in tests.
  if (process.env.FAKE_CLAUDE_CONFLICT) writeFileSync(join(process.cwd(), 'shared.txt'), `${slug} line\n`);
  git('add', '-A');
  git('commit', '--allow-empty', '-m', `chore: ${slug} work`);
  if (agent === 'Releaser') {
    git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0');
    mkdirSync(join(dirname(reportPath), 'assets'), { recursive: true });
    writeFileSync(join(dirname(reportPath), 'assets', 'fake-app-1.0.0.zip'), 'zip');
    writeFileSync(
      join(dirname(reportPath), 'release.json'),
      JSON.stringify({ name: 'fake-app', description: 'Polished fake app', version: '1.0.0', topics: ['javascript', 'demo'], notes: '## Highlights\n- First release', assets: ['fake-app-1.0.0.zip', 'missing.zip'] }),
    );
  }
}

if (reportPath) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `# Relatório ${agent}\n\nTudo certo.\n`);
}

out({ type: 'result', subtype: 'success', is_error: false, result, session_id: session, total_cost_usd: 0.0123, num_turns: 2 });
