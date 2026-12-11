# Engage

Local "software house" of AI agents that polishes raw, vibe-coded apps into portfolio-ready
GitHub repositories. A PM agent diagnoses, the owner approves, QA / Security / Designer / Integrator (MCP server) work in
parallel on git worktrees, the PM merges, the Translator makes the app multilingual, QA revalidates, the Releaser documents and tags, and
Engage pushes after a second approval. Finance watches spend and throttles the crew.
The UI is a 2D top-down village (canvas) where each crew member walks to their room and works.

## Run

- `npm run dev`: API on 127.0.0.1:4317 (node --watch) + web on http://localhost:5180
- `scripts/engage.cmd` (desktop shortcut `Engage`): build + `npm start` in one console; closing it stops Engage.
- `npm run demo`: same, with a fake Claude CLI (`server/test/fake-claude.mjs`) and data in `demo/`
- Requires Node 26 (native TypeScript, `node:sqlite`), git, the Claude CLI logged in, the Codex CLI logged in (Designer and Translator run on `codex exec`), and gh for pushing.
- Demo uses API port 4318, so it never collides with a real Engage on 4317.

## Test

- `npm test` (vitest, server/test) and `npm run typecheck`.

## Layout

- `agents/*.md`: crew definitions (frontmatter: model, effort, tools; body: prompt). Reread on every run.
- `server/src`: orchestrator (pipeline, queue, finance gating), claude CLI runner, git worktrees, API + WebSocket.
- `web/src`: React UI; `web/src/village`: canvas village (map, scenery, sprites, engine).
- Runtime data (gitignored): `data/` (SQLite), `workspaces/<project>/` (repo copy, worktrees, reports).

## Notes

- Editing `server/src` restarts the server under `npm run dev`; integrate/revalidate/release resume, polish must be retried.
- Agents get a full shell; push, remotes, gh, deploy and publish are denied. Only Engage pushes, after approval.
- Context and decisions: Notion, Second Brain / Notas.
