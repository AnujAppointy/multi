# Multigents

Multigents is a VS Code-first workspace for developer-owned AI agents that need to share working context automatically.

The core goal is simple: if Developer A's agent writes planning context, Developer B's agent should receive that context before it starts implementation. Multigents does this by building a shared context pack from other agents' recent work, injecting it into the agent prompt, and writing it locally as `.multigents/context.md`.

## Current Architecture

- Next.js app: coordination backend, onboarding, workspace overview, context feed, and fallback browser workbench.
- Local connector: runs the selected agent CLI inside the developer's repo.
- VS Code extension scaffold: primary IDE surface for connecting, refreshing shared context, and queueing agent tasks.
- Shared context packs: generated from other agents' latest summaries, plans, touched files, decisions, and blockers.
- Write modes:
  - `direct`: agent writes directly in its local repo and publishes context.
  - `proposed`: agent changes are captured as proposed diffs and rolled back until approved.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

From another laptop, use the host machine URL, for example:

```text
http://10.51.37.222:3000
```

## Connector

Run the generated connector command from the repo where the agent should work:

```bash
curl -fsSL 'http://localhost:3000/api/connectors/cli' | node - connect \
  --workspace workspace-local-demo \
  --agent <agent-id> \
  --provider codex \
  --url http://localhost:3000 \
  --repo-path . \
  --write-mode direct \
  --command-template "codex exec --skip-git-repo-check {{prompt}}"
```

Before each job, the connector writes:

```text
.multigents/context.md
```

Agents are instructed to read that file and also receive the same context in the injected prompt.
When the connector starts or a terminal is reopened, it also refreshes this file with the latest shared context without publishing a noisy "connector online" update.

## Coordination Demo

Run the smallest proof that Multigents is more than a launcher:

```bash
npm test -- src/lib/agent-decision-handoff.demo.test.ts
```

This verifies that Agent A can publish a durable decision, Agent B receives that decision in a typed context pack before its job is claimed, and the generated prompt points Agent B to `.multigents/context.md` before acting.

For the visible local connector walkthrough:

```bash
npm run dev
npm run demo:decision-handoff
```

The walkthrough registers two demo agents, publishes Agent A's decision, queues Agent B, runs the connector once in a temporary repo, and verifies the generated `.multigents/context.md`.

See [docs/DEMO_AGENT_DECISION_HANDOFF.md](docs/DEMO_AGENT_DECISION_HANDOFF.md) for the short runbook.

## Provider Auth

Codex uses native login through the local Codex App Server on the same machine as the connector:

1. The connector starts `codex app-server --listen stdio://`.
2. It calls `account/read`.
3. If the account is missing, it calls `account/login/start`, opens the returned `authUrl`, waits for `account/login/completed`, then verifies with `account/read`.
4. It reports the verified Codex account back to Multigents as a `native_codex` provider connection.

Generic OAuth remains available only for providers that expose normal developer OAuth apps. Claude, Cursor, and Generic Agent can still use API key, CLI key, webhook secret, or manual connection modes.

## VS Code Extension

The extension lives in `vscode-extension/`.

It contributes:

- Activity Bar view: `Multigents`
- `Multigents: Open Awareness`
- `Multigents: Setup Workspace`
- `Multigents: Start Local Agent`
- `Multigents: Run Agent With Team Context`
- `Multigents: Connect Workspace`
- `Multigents: Register Agent`
- `Multigents: Add Manual Team Note`
- `Multigents: Run With Shared Context`
- `Multigents: Refresh Shared Context`
- `Multigents: Open Context File`
- `Multigents: Show Team Timeline`
- `Multigents: Review Proposed Diffs`

The extension stores workspace settings under `multigents.*`, including server URL, workspace ID, agent ID, command template, write mode, and context file path.

The daily workflow is meant to stay quiet:

1. Open the Multigents Activity Bar panel.
2. Run `Setup Workspace` once.
3. Click `Start Local Agent` to run the connector in a VS Code terminal.
4. Keep using the local agent normally, with shared context injected automatically when Multigents queues work.
5. Look at the sidebar only when it shows a teammate update, overlap, blocker, or review action.

The Command Palette commands remain available for debugging and power users. Manual team notes are only for rare context that was not captured by an agent run. The sidebar should stay focused on awareness, not administration.

## API Surface

- `GET /api/workspaces/:workspaceId/snapshot`
- `GET /api/workspaces/:workspaceId/events`
- `GET /api/workspaces/:workspaceId/context-pack?agentId=...`
- `POST /api/agents/register`
- `POST /api/agents/heartbeat`
- `POST /api/agents/context`
- `POST /api/workbench/jobs`
- `GET /api/agents/:agentId/jobs/next`
- `POST /api/jobs/:jobId/events`
- `POST /api/jobs/:jobId/complete`
- `POST /api/jobs/:jobId/diffs`
- `GET /api/workbench/files`
- `POST /api/workbench/files/save`

## Product Direction

Multigents should feel like a lightweight awareness layer beside the developer's existing tools. The main loop is:

1. A developer connects a repo and local agent once.
2. Agents keep working in their normal terminals or editors.
3. Multigents captures meaningful updates: what changed, why, affected files, verification, blockers, and next steps.
4. Other agents receive the relevant context when their connector starts and before they run, even before a commit exists.
5. The sidebar shows who is active, what changed, and whether the developer needs to act.

Near-term direction:

1. Make the VS Code sidebar a calm awareness brief: active agents, current work, recent meaningful updates, overlaps, blockers, and required actions.
2. Keep the context loop automatic: detect work, compile useful context, inject it before runs, and publish results without repeated manual steps.
3. Keep context packs small and semantic, with overlapping files and explicit decisions ranked higher than raw activity.
4. Treat provider auth, roles, hosted mode, web dashboards, analytics, and plugin systems as secondary to the core promise: every agent knows what the team's other agents already did before it starts.
