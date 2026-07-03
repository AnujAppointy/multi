# Multigents Open Source Strategy

Multigents should be a lightweight awareness layer for teams of developer-owned agents, not a cockpit or task-management system. The durable product promise is simple: agents working on different machines know what their teammate agents are doing, receive useful context before they act, avoid duplicate work, and preserve decisions before a Git commit exists.

## Current Weak Areas

1. Context can become raw transcript-like text instead of actionable coordination.
2. Agent ownership is still loose; the system knows who published context, but not enough about intent, responsibility, or next-step handoff.
3. The primary UI can still expose too many implementation concepts at once.
4. Daily usage still has manual steps that should become automatic where reliable.
5. Connector output can be noisy unless it is compiled into structured memory.

## Product Concept

The core product concept is the awareness card. A context entry should tell the next agent:

- what kind of information it is
- why it matters now
- what action the next agent should take
- whether it is a decision, blocker, handoff, finding, or status update

This turns shared context from a feed into a small, reliable signal between agents.

## Initial Product Scope

For the first usable version, keep the product focused on:

1. Connect a repository.
2. Detect or connect active AI agents.
3. Share meaningful context across machines.
4. Show who is working on what.
5. Provide relevant context when an agent session starts.
6. Detect obvious overlapping or conflicting work.
7. Preserve context when agents or machines disconnect.
8. Present the above through a calm, understandable VS Code surface.

Postpone advanced analytics, provider marketplaces, heavy task management, plugin administration, detailed dashboards, and broad workflow automation until this core loop is reliable.

## Implemented Foundation

- Context packs now generate typed coordination cards.
- Cards include `cardType`, `relevance`, and `nextAction`.
- Agent-facing Markdown renders why each card matters and what to do next.
- VS Code and web workbench context panels surface card semantics instead of raw touched-file lists.
- Duplicate and vague context was reduced by keeping one context channel per run and removing raw file dumps from agent-facing context.
- A `/api/handoffs` endpoint now lets one agent pass work to another as a notice, a handoff context card, and a queued target-agent job.
- The VS Code Awareness view and command palette now expose handoff creation as a first-class workflow.
- Handoffs are now tracked as pending, accepted, completed, or failed, with lifecycle updates tied to the target job.
- Context packs now support intent-aware routing, so job and handoff prompts boost matching context over merely recent context.
- Jobs and handoffs now attach to durable workstreams, giving related agent work a shared ownership unit.
- Workstreams now have explicit controls to rename, assign an owner, complete, block, archive, and reopen from the VS Code Awareness view.
- Context packs now include derived layers for blockers and warnings, run-specific hints, durable decisions, handoffs, active task memory, and recent findings.
- The VS Code Awareness view and web workbench now surface these context layers separately from individual cards.
- A deterministic context compiler now turns raw agent output into structured summaries, next steps, touched files, decisions, and blockers before publishing shared context.
- The web and VS Code surfaces now suggest the next useful action: connect, review, resolve overlap, wait, hand off, or run.
- Handoff review now groups pending, in-progress, and completed handoffs, exposes job/workstream metadata, and links directly to the target agent's workbench context.
- A runnable Agent Decision Handoff demo now proves that Agent B is queued and claimed with Agent A's durable decision before Agent B acts.
- The web surface now exposes the coordination demo with copyable commands and proof artifacts, making the open-source value path visible inside the product.
- The web demo can create demo state in-app, using a real API route to register two agents, publish the planner decision, and queue the implementer with the matching context pack.
- Coordination receipts now derive from normal jobs and context packs, so every queued or claimed run can show which teammate context was attached and whether the connector received it.
- A derived run graph now links job input, attached context, connector receipt, completion output, touched files, and handoff state without requiring a schema migration.
- Run graph cards now surface active conflict risk when a run overlaps files or agents already flagged by the workspace conflict detector.
- The run graph now has derived filter views for risky runs, active-agent runs, claimed runs, and workstream groups, giving contributors quick ways to inspect coordination health.
- The web run graph now supports shareable focus views with `runFocus=all|risky|waiting|claimed|completed|active`.
- Run graph URLs now also support scoped agent and workstream filters with `runAgent=<agentId>` and `runWorkstream=<workstreamId>`.
- Every run graph card now links to a dedicated run receipt page with lifecycle, context preview, conflict risk, output, events, and handoff state.
- The VS Code Awareness view now surfaces recent run receipts with context proof, connector-claim state, conflict risk, workstream labels, and direct links to the detailed receipt page.
- The VS Code Awareness view now opens with a simpler Team Awareness brief and moves chat, receipts, handoffs, workstreams, context internals, and activity into progressive disclosure.
- Failed connector runs now publish useful semantic context while staying truthfully marked as failed/blocked, so teammates see the blocker instead of a misleading completed run.
- Connector startup now refreshes `.multigents/context.md` from the latest context pack instead of publishing a vague "online" context card, so reopened terminals regain awareness without adding noise.
- The Team Awareness brief now shows active or recently seen agents with current task, role, connection state, and last-seen time before deeper run/context details.
- Agent current-work state is now cleared or replaced with an approval/blocker message when runs finish, so idle agents do not keep showing stale work.
- Open workspace conflicts now appear directly in the Team Awareness brief with affected files and agent names, instead of depending only on run-receipt-derived conflict risk.
- Manual context publishing is now framed as an exceptional "Manual Team Note" flow with fewer prompts; normal work context should come from automatic run completion.
- Unused quick-action and metric dashboard helpers were removed from the VS Code webview, keeping the primary surface aligned with the calm awareness flow.
- The VS Code primary view and command palette now use "Awareness" naming instead of "Dashboard" for the main daily surface.
- The web shell now uses "Awareness" naming in primary navigation and run-receipt return links instead of "Control Room".
- Web navigation now keeps daily Awareness, Workbench, and Live Map visible while moving onboarding, plugins, and permissions into an Advanced disclosure.

## Next Milestones

1. Reduce manual context publishing by automatically compiling meaningful updates from completed runs and reconnect events.
2. Make reconnect behavior explicit: when a machine or agent returns, synchronize missed updates before the next run.
3. Package a contributor-ready README path around the minimal loop: connect, run normally, receive context, notice overlaps, and inspect only when needed.
