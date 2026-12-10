import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAgents } from './agents.ts';
import { createApi } from './api.ts';
import { Store } from './db.ts';
import { Orchestrator } from './orchestrator.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const paths = {
  root,
  agentsDir: join(root, 'agents'),
  // Absolute paths: agents run with a worktree as cwd and receive these paths in their prompt.
  dataDir: resolve(process.env.ENGAGE_DATA_DIR ?? join(root, 'data')),
  workspacesDir: resolve(process.env.ENGAGE_WORKSPACES_DIR ?? join(root, 'workspaces')),
};
mkdirSync(paths.dataDir, { recursive: true });
mkdirSync(paths.workspacesDir, { recursive: true });

const store = new Store(join(paths.dataDir, 'engage.db'));
const orchestrator = new Orchestrator(store, loadAgents(paths.agentsDir), paths);
await orchestrator.init();

const port = Number(process.env.ENGAGE_PORT ?? 4317);
const server = createApi(orchestrator, store, { webDist: join(root, 'web', 'dist') });
// Loopback only: this server can run agents and push to GitHub.
server.listen(port, '127.0.0.1', () => {
  const d = orchestrator.doctor;
  console.log(`Engage API on http://127.0.0.1:${port}`);
  console.log(`claude: ${d?.claudeBin ?? 'NOT FOUND'} (${d?.claudeLoggedIn ? 'logged in' : 'not logged in'})`);
  console.log(`gh: ${d?.gh ?? 'not installed'}${d?.gh ? ` (${d.ghLoggedIn ? 'logged in' : 'not logged in'})` : ''}`);
});
