# Engage

Local AI crew that takes a raw, vibe-coded app and ships it portfolio-ready: tests, security, design polish, an MCP server for AI agents, translations, docs and a GitHub release. Every crew member is a headless Claude Code session running on your own plan, and a deterministic Finance officer keeps spending in check.

```
You ──► Product Manager ── diagnosis, A–F grades, plan ──► ✋ you approve
            ├── QA Engineer ─────┐
            ├── Security Officer ├──► PM merges branches ──► QA revalidates ──► Releaser ──► ✋ you approve ──► GitHub
            ├── Designer ────────┤
            └── Integrator ──────┘        (Translator adds English as default, then pt-BR/ru/fr/es)
                    (Finance Officer watches every run)
```

## Crew

| Agent | Uniform | What it does |
| --- | --- | --- |
| Product Manager | 🔵 sonnet | Diagnoses the project, grades it, plans the crew's work, resolves merge conflicts, talks with you |
| QA Engineer | 🔵 sonnet | Unit/integration tests, Playwright E2E, responsive checks at 375/768/1440, CI workflow, bug fixes |
| Security Officer | 🔵 sonnet | OWASP Top 10 / ASVS L1, secrets in code and git history, dependency audit, RLS, headers, `SECURITY.md` |
| Designer (UX/UI) | 🟢 codex gpt-6.2-sol | Design tokens, type scale, WCAG AA contrast, consistent components, missing UI states, usability |
| Integrator (MCP) | 🔵 sonnet | Decides if the app is worth exposing to AI agents; if so, adds a small stdio MCP server (read-only by default, writes behind an env flag) so users can point Claude Code or Codex at the app, plus a test and `docs/mcp.md`. Skips apps with nothing to expose |
| Translator | 🟢 codex gpt-6.2-sol | i18n with the stack's standard library, a language option in the app's settings (English default, then Português, Русский, Français, Español), real translations. Runs after the Designer |
| Releaser | 🔵 sonnet | Marketing-style compact README, verified one-command quick setup, chosen license, semver tag, downloadable release build. All in English |
| Finance Officer | 🟡 haiku | Writes spending briefings. Enforcement itself is plain code (see below) |

Uniform color is the model rank: 🔴 opus (command), 🔵 sonnet (science), 🟡 haiku (operations). All agents run with `--effort medium`. You can promote or demote anyone from the UI; it applies to the next run.

Click any crew member in the village for per-project options: switch QA/Security/Designer/Integrator/Translator on or off and edit their focus, pick the Translator's languages, and on the Releaser (the publisher, at the Post Office) choose each repository's name, description, topics and visibility. Projects already on GitHub change visibility through `gh` after a confirmation.

### Codex agents

An agent's frontmatter picks its engine: `engine: codex` and `engineModel: gpt-6.2-sol` run it with `codex exec` (ChatGPT plan, does not spend the Claude budget) at the agent's `effort`. Codex runs use the workspace-write sandbox with network on, no approvals, and an environment where `git push` and `gh` cannot authenticate. Its sandbox keeps `.git` read-only, so Engage commits a Codex agent's work when it finishes. Needs `npm install -g @openai/codex` and `codex login`.

### Publishing

After the push approval Engage creates the repository (or opens a PR on an existing one), adds `.github/CODEOWNERS`, protects the default branch (changes only through PRs approved by the code owner; admins can still merge their own PRs because GitHub never lets authors approve themselves) and publishes the GitHub release with the Releaser's files. In PR mode the release stays a draft until you merge. Branch protection on private repositories needs GitHub Pro.

Agents are plain Markdown files in [`agents/`](agents/): frontmatter for model, effort and tool permissions, then the prompt. Edit them freely.

## How it stays safe

- **Your original folder is never touched.** Engage copies the project (with git history, without `node_modules`/build output) into `workspaces/<id>/repo` and snapshots uncommitted work in a commit.
- **One git worktree per crew member** (`engage/qa`, `engage/security`, `engage/designer`, `engage/integrator`), so parallel agents never edit the same checkout. The PM merges them into `engage/integration`.
- **Headless permissions:** runs use `--permission-mode dontAsk` with an allow-list per agent. No agent may `git push`, add remotes, or call `gh`.
- **Two human gates:** the plan, and the push. Engage itself pushes, only after you approve. An existing repository gets a branch and a Pull Request, never a direct push to its main branch. A new repository is created **private** by default.
- **Loopback only:** the API listens on `127.0.0.1`, rejects non-local origins, and mutating calls need an `X-Engage` header.

## Finance rules

Spending is estimated in USD at API prices (on Pro/Max nothing is billed per token; it is a common unit to stay inside the plan's limits). Budgets are editable in the UI.

| Pressure | Effect |
| --- | --- |
| 80% | Warning in the top bar |
| 90% | New runs start one rank lower; at most 2 agents at once |
| 95% | Only essential crew runs, one at a time (Designer waits) |
| 100% | Nothing new starts; a budget request lands in your approvals inbox |
| Circuit breaker | A run above the per-run cost or tool-call limit is killed |

Default budgets: US$ 6 per 5-hour window, US$ 15 per day, US$ 8 per project, US$ 2.50 per run, 250 tool calls per run, 3 agents at once. Calibrate them to your real usage.

## Requirements

- Node.js 24+ (uses the built-in `node:sqlite` and native TypeScript)
- Git
- Claude Code CLI, logged in. Engage finds it on `PATH`, in `ENGAGE_CLAUDE_BIN`, or the copy bundled with the Claude desktop app.
- GitHub CLI (`gh`), logged in, only for the final push

## Getting started

```bash
npm install
npm run dev        # API on 127.0.0.1:4317, UI on http://localhost:5180
```

Click **+ Projeto**, paste a local folder or a git URL, and talk to the PM.

### Desktop launcher

`scripts/engage.cmd` builds the UI, starts Engage in its console window and opens the browser. Closing the window stops Engage. Point a desktop shortcut at it (icon: `scripts/engage.ico`).

### Demo mode

`npm run demo` runs the whole pipeline against the fake `claude` used by the tests. No model is called, nothing is spent, nothing goes to GitHub, and data goes to `./demo`.

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | API with watch + Vite UI |
| `npm run demo` | Same, with the fake claude |
| `npm test` | Unit tests and full pipeline tests with the fake claude |
| `npm run typecheck` | TypeScript check for server and UI |
| `npm run build` / `npm start` | Build the UI, serve everything from the API port |

## Configuration

| Variable | Default |
| --- | --- |
| `ENGAGE_PORT` | `4317` |
| `ENGAGE_CLAUDE_BIN` | auto-detected |
| `ENGAGE_DATA_DIR` | `./data` (SQLite, prompts) |
| `ENGAGE_WORKSPACES_DIR` | `./workspaces` |

## Roadmap

- **Phase 2:** top-down 2D office map with clickable crew members walking between rooms
- **Phase 3:** Publisher (Vercel, Docker/VPS, Expo EAS), Showcase (screenshots, demo GIF, case study)
