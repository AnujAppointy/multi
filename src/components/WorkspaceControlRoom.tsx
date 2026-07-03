import Link from "next/link";
import { Bot, Code2, FileText, GitBranch, MessageSquareText, PlayCircle, PlugZap, Radio, RefreshCw, TerminalSquare } from "lucide-react";
import { CopyButton } from "@/components/CopyButton";
import { DecisionHandoffDemoButton } from "@/components/DecisionHandoffDemoButton";
import { LiveAgentMap } from "@/components/LiveAgentMap";
import { buildCoordinationReceipts } from "@/lib/coordination-receipt";
import { buildHandoffReviewItems } from "@/lib/handoff-review";
import { buildNextActionGuidance } from "@/lib/next-action";
import { buildRunGraph, buildRunGraphFilters, selectRunGraphFocus, type RunGraphFocus } from "@/lib/run-graph";
import type { Agent, ContextSnapshot, WorkspaceSnapshot } from "@/lib/types";

const runFocusLabels: Array<{ focus: RunGraphFocus; label: string }> = [
  { focus: "all", label: "All" },
  { focus: "risky", label: "Risky" },
  { focus: "waiting", label: "Waiting" },
  { focus: "claimed", label: "Claimed" },
  { focus: "completed", label: "Completed" },
  { focus: "active", label: "Active" }
];

export function WorkspaceControlRoom({
  runAgentId,
  runFocus = "all",
  runWorkstreamId,
  snapshot
}: {
  runAgentId?: string;
  runFocus?: RunGraphFocus;
  runWorkstreamId?: string;
  snapshot: WorkspaceSnapshot;
}) {
  const connectedAgents = snapshot.agents.filter((agent) => agent.connectionStatus === "connected").length;
  const pendingCommands = snapshot.commands.filter((command) => command.status === "pending").length;
  const latestContexts = latestContextByAgent(snapshot);
  const guidance = buildNextActionGuidance(snapshot);
  const handoffReview = buildHandoffReviewItems(snapshot);
  const coordinationReceipts = buildCoordinationReceipts(snapshot);
  const runGraph = buildRunGraph(snapshot);
  const runGraphFilters = buildRunGraphFilters(snapshot);
  const focusedRunGraph = selectRunGraphFocus(runGraph, runGraphFilters, {
    agentId: runAgentId,
    focus: runFocus,
    workstreamId: runWorkstreamId
  });
  const runAgent = runAgentId ? snapshot.agents.find((agent) => agent.id === runAgentId) : undefined;
  const runWorkstream = runWorkstreamId ? snapshot.workstreams.find((workstream) => workstream.id === runWorkstreamId) : undefined;
  const handoffNeedsAttention = handoffReview.filter((item) => item.group === "needs_attention").length;
  const handoffInProgress = handoffReview.filter((item) => item.group === "in_progress").length;

  return (
    <div className="control-room">
      <section className="ide-hero">
        <div className="ide-hero-copy">
          <p className="eyebrow">{snapshot.workspace.repoUrl}</p>
          <h1 className="page-title">Shared-context IDE for developer agents</h1>
          <p className="hero-copy">
            Multigents now centers on one loop: each developer works in VS Code, their agent publishes context, and the next agent receives that context automatically before it runs.
          </p>
          <div className="hero-actions">
            <Link className="button primary" href="/onboarding"><PlugZap size={16} /> Connect Agent</Link>
            <Link className="button" href="/workbench"><MessageSquareText size={16} /> Open Workbench</Link>
          </div>
        </div>
        <div className="ide-hero-panel">
          <div className="pipeline-step active">
            <span><Code2 size={16} /></span>
            <strong>VS Code Agent</strong>
            <p>Developer prompts their local agent.</p>
          </div>
          <div className="pipeline-step">
            <span><RefreshCw size={16} /></span>
            <strong>Context Pack</strong>
            <p>Plans and decisions from other agents are injected.</p>
          </div>
          <div className="pipeline-step">
            <span><FileText size={16} /></span>
            <strong>.multigents/context.md</strong>
            <p>Readable shared context is written into the repo.</p>
          </div>
        </div>
      </section>

      <section className="ide-status-strip">
        <span><Radio size={16} /> {connectedAgents}/{snapshot.agents.length} agents connected</span>
        <span><Bot size={16} /> {snapshot.contexts.length} context updates</span>
        <span><FileText size={16} /> {snapshot.contextPacks.length} context packs built</span>
        <span><GitBranch size={16} /> {snapshot.conflicts.length} overlaps</span>
      </section>

      <section className="content-band demo-band">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Coordination demo</p>
            <h2>Prove Agent B starts with Agent A&apos;s decision</h2>
            <p className="muted">Run the local walkthrough to register two demo agents, publish a durable decision, queue the second agent, and verify the connector writes focused context before the command runs.</p>
          </div>
          <div className="demo-actions">
            <DecisionHandoffDemoButton workspaceId={snapshot.workspace.id} />
            <CopyButton value="npm run demo:decision-handoff" />
          </div>
        </div>
        <div className="demo-grid">
          <div className="demo-command">
            <span><TerminalSquare size={16} /></span>
            <code>npm run dev</code>
          </div>
          <div className="demo-command">
            <span><PlayCircle size={16} /></span>
            <code>npm run demo:decision-handoff</code>
          </div>
          <div className="demo-proof">
            <strong>Proof artifacts</strong>
            <p>.multigents/context.md / agent-b-effective-prompt.txt / agent-b-shared-context.md</p>
          </div>
        </div>
      </section>

      <section className={`content-band next-action next-action-${guidance.tone}`}>
        <div className="section-heading">
          <div>
            <p className="eyebrow">Next safest action</p>
            <h2>{guidance.title}</h2>
            <p className="muted">{guidance.detail}</p>
          </div>
          <Link className="button primary" href={guidance.href}>{guidance.commandLabel}</Link>
        </div>
      </section>

      <section className="content-band">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Coordination receipts</p>
            <h2>Proof every run had teammate context</h2>
            <p className="muted">Each receipt links a job to the context pack attached before the agent ran, then shows when the connector received it.</p>
          </div>
        </div>
        <div className="receipt-grid">
          {coordinationReceipts.length ? coordinationReceipts.map((receipt) => (
            <div className="receipt-card" key={receipt.id}>
              <div className="connector-top">
                <div>
                  <strong>{receipt.agentName}</strong>
                  <p>{receipt.jobStatus} / {receipt.contextPackId ?? "no context pack"}</p>
                </div>
                <span className={`tag ${receipt.proofState === "missing_context" ? "amber" : "green"}`}>
                  {receipt.proofState.replaceAll("_", " ")}
                </span>
              </div>
              <div className="tag-row">
                <span className="tag">{receipt.contextEntryCount} cards</span>
                {receipt.primaryCardType ? <span className="tag">{receipt.primaryCardType}</span> : null}
                {receipt.claimedAt ? <span className="tag green">claimed</span> : <span className="tag amber">waiting for connector</span>}
              </div>
              {receipt.decision ? <p><strong>Decision:</strong> {receipt.decision}</p> : null}
              {receipt.relevance ? <p className="muted">{receipt.relevance}</p> : null}
              {receipt.nextAction ? <p><strong>Next:</strong> {receipt.nextAction}</p> : null}
              {receipt.contextPreview ? (
                <details className="demo-preview">
                  <summary>Preview attached context</summary>
                  <pre>{receipt.contextPreview}</pre>
                </details>
              ) : null}
            </div>
          )) : (
            <div className="empty-state compact">
              <strong>No coordination receipts yet</strong>
              <p className="muted">Queue a Workbench job or run the coordination demo to prove which context pack the next agent receives.</p>
            </div>
          )}
        </div>
      </section>

      <section className="context-board">
        <div className="content-band">
          <div className="section-heading">
            <div>
              <h2>Connected Agent Workspaces</h2>
              <p className="muted">Each connector runs inside a developer repo and keeps shared context available to its agent.</p>
            </div>
            <Link className="button primary" href="/onboarding"><PlugZap size={16} /> Add Agent</Link>
          </div>
          <div className="connector-grid">
            {snapshot.agents.map((agent) => (
              <ConnectorCard key={agent.id} agent={agent} snapshot={snapshot} />
            ))}
            {snapshot.agents.length === 0 ? (
              <div className="empty-state">
                <strong>No agents connected yet</strong>
                <p className="muted">Start from Onboarding, register two agents, then run each connector command on a different terminal or machine.</p>
              </div>
            ) : null}
          </div>
        </div>

        <div className="content-band">
          <div className="section-heading">
            <div>
              <h2>Handoff Review</h2>
              <p className="muted">{handoffNeedsAttention} pending / {handoffInProgress} in progress. Jump directly to the target agent when a handoff needs continuation.</p>
            </div>
          </div>
          <div className="shared-context-list">
            {handoffReview.length ? handoffReview.slice(0, 6).map((item) => (
              <div className="context-card" key={item.id}>
                <div className="connector-top">
                  <div>
                    <strong>{item.title}</strong>
                    <p>{item.workstream} / {item.updatedAt}</p>
                  </div>
                  <span className={`tag ${item.group === "needs_attention" ? "amber" : item.group === "in_progress" ? "green" : ""}`}>{item.status}</span>
                </div>
                <p>{item.detail}</p>
                <div className="tag-row">
                  <span className="tag">{item.priority}</span>
                  <span className="tag">{item.group.replaceAll("_", " ")}</span>
                  {item.jobStatus ? <span className="tag">job {item.jobStatus}</span> : null}
                </div>
                <div className="connector-actions">
                  <Link className="button" href={item.href}><MessageSquareText size={15} /> Open Job</Link>
                </div>
              </div>
            )) : (
              <div className="empty-state compact">
                <strong>No handoffs yet</strong>
                <p className="muted">Create a handoff when one agent should continue another agent&apos;s work.</p>
              </div>
            )}
          </div>
        </div>

        <div className="content-band">
          <div className="section-heading">
            <div>
              <h2>Shared Context Board</h2>
              <p className="muted">This is what other agents will receive automatically in their next job.</p>
            </div>
          </div>
          <div className="shared-context-list">
            {latestContexts.length ? latestContexts.map(({ agent, context }) => (
              <div className="context-card" key={context.id}>
                <div className="connector-top">
                  <div>
                    <strong>{agent?.name ?? context.agentId}</strong>
                    <p>{agent?.role ?? "Agent"} / {context.createdAt}</p>
                  </div>
                  <span className="tag green">shared</span>
                </div>
                <p>{context.summary}</p>
                {context.plan ? <p className="muted">{context.plan}</p> : null}
                <div className="tag-row">
                  {context.filesTouched.map((file) => <span className="tag" key={file}>{file}</span>)}
                  {context.blockers.length ? <span className="tag amber">{context.blockers.length} blockers</span> : null}
                </div>
              </div>
            )) : (
              <div className="empty-state compact">
                <strong>No shared context yet</strong>
                <p className="muted">Run a planning task on one agent. Its summary, touched files, and decisions will appear here for the next agent.</p>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="content-band">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Run graph</p>
            <h2>Input, context, connector, output</h2>
            <p className="muted">Follow recent runs from queue time through context attachment, connector receipt, completion output, and handoff state.</p>
          </div>
        </div>
        <div className="run-filter-strip">
          <span className="tag">{runGraphFilters.summary.total} total runs</span>
          <span className={runGraphFilters.summary.risky ? "tag amber" : "tag green"}>{runGraphFilters.summary.risky} risky</span>
          <span className={runGraphFilters.summary.waitingForConnector ? "tag amber" : "tag green"}>{runGraphFilters.summary.waitingForConnector} waiting for connector</span>
          <span className={runGraphFilters.summary.missingContext ? "tag amber" : "tag green"}>{runGraphFilters.summary.missingContext} missing context</span>
          <span className="tag green">{runGraphFilters.summary.completed} completed</span>
        </div>
        <div className="run-focus-tabs">
          {runFocusLabels.map((item) => (
            <Link className={item.focus === runFocus ? "tag green" : "tag"} href={runGraphHref({ agentId: runAgentId, focus: item.focus, workstreamId: runWorkstreamId })} key={item.focus}>
              {item.label}
            </Link>
          ))}
          {runAgentId || runWorkstreamId ? <Link className="tag amber" href={runGraphHref({ focus: runFocus })}>Clear scoped filters</Link> : null}
        </div>
        {runAgent || runWorkstream ? (
          <div className="run-scope-banner">
            <strong>Scoped view</strong>
            <p>{runAgent ? `Agent: ${runAgent.name}. ` : ""}{runWorkstream ? `Workstream: ${runWorkstream.title}.` : ""}</p>
          </div>
        ) : null}
        <div className="run-filter-panels">
          <div>
            <strong>Risk focus</strong>
            <p>{runGraphFilters.riskyRuns.length ? runGraphFilters.riskyRuns.map((run) => run.agentName).join(", ") : "No active overlap risk."}</p>
          </div>
          <div>
            <strong>Active agents</strong>
            <p>{runGraphFilters.activeAgentRuns.length ? runGraphFilters.activeAgentRuns.map((run) => run.agentName).join(", ") : "No active run owners."}</p>
          </div>
          <div>
            <strong>Workstreams</strong>
            <p>{runGraphFilters.workstreamGroups.length ? runGraphFilters.workstreamGroups.map((group) => `${group.title} (${group.runs.length})`).join(", ") : "No workstream runs yet."}</p>
          </div>
        </div>
        <div className="run-graph-list">
          {focusedRunGraph.length ? focusedRunGraph.map((run) => (
            <article className="run-graph-card" key={run.id}>
              <div className="connector-top">
                <div>
                  <strong>{run.agentName}</strong>
                  <p>{run.workstreamTitle ?? "No workstream"} / {run.status}</p>
                </div>
                <div className="tag-row">
                  <span className={`tag ${run.contextProof === "missing_context" ? "amber" : "green"}`}>{run.contextProof.replaceAll("_", " ")}</span>
                  <span className={`tag ${run.conflictRisk === "open" ? "amber" : "green"}`}>{run.conflictRisk === "open" ? "conflict risk" : "no overlap"}</span>
                </div>
              </div>
              <div className="run-steps">
                {run.steps.map((step) => (
                  <div className={step.done ? "run-step done" : "run-step"} key={step.kind}>
                    <span>{step.done ? "✓" : "•"}</span>
                    <div>
                      <strong>{step.label}</strong>
                      <p>{step.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
              {run.contextDecision ? <p><strong>Context decision:</strong> {run.contextDecision}</p> : null}
              <div className="tag-row">
                <Link className="tag green" href={`/runs/${run.jobId}`}>Open run receipt</Link>
                <Link className="tag" href={runGraphHref({ agentId: run.agentId, focus: runFocus, workstreamId: runWorkstreamId })}>Filter this agent</Link>
                {run.workstreamId ? <Link className="tag" href={runGraphHref({ agentId: runAgentId, focus: runFocus, workstreamId: run.workstreamId })}>Filter this workstream</Link> : null}
              </div>
              {run.conflictSummaries.length ? (
                <div className="conflict-callout">
                  <strong>Conflict risk</strong>
                  {run.conflictSummaries.map((summary) => <p key={summary}>{summary}</p>)}
                  <div className="tag-row">{run.conflictFiles.map((file) => <span className="tag amber" key={file}>{file}</span>)}</div>
                </div>
              ) : null}
              {run.outputSummary ? <p><strong>Output:</strong> {run.outputSummary}</p> : null}
              {run.filesTouched.length ? (
                <div className="tag-row">{run.filesTouched.map((file) => <span className="tag" key={file}>{file}</span>)}</div>
              ) : null}
            </article>
          )) : (
            <div className="empty-state compact">
              <strong>No {runFocus === "all" ? "" : `${runFocus} `}runs found</strong>
              <p className="muted">Queue a job, run the coordination demo, or switch to another run graph focus.</p>
            </div>
          )}
        </div>
      </section>

      <section className="content-band">
        <div className="section-heading">
          <div>
            <h2>Recent Workspace Activity</h2>
            <p className="muted">A compact feed of jobs, context updates, requests, and overlap signals.</p>
          </div>
        </div>
        <div className="feed horizontal-feed">
          {buildFeed(snapshot).length ? buildFeed(snapshot).map((item) => (
            <div className="feed-item" key={item.id}>
              <span className={`feed-dot ${item.tone}`} />
              <div>
                <strong>{item.title}</strong>
                <p>{item.detail}</p>
              </div>
            </div>
          )) : <p className="muted">No activity yet.</p>}
        </div>
      </section>

      <section id="map">
        <div className="section-heading">
          <div>
            <h2>Live Context Map</h2>
            <p className="muted">The map is the shared view of who is active, what they know, and what context they published.</p>
          </div>
          <Link className="button" href="/workbench"><MessageSquareText size={16} /> Open Workbench</Link>
        </div>
        <LiveAgentMap initialSnapshot={snapshot} />
      </section>
    </div>
  );
}

function runGraphHref(input: { agentId?: string; focus?: RunGraphFocus; workstreamId?: string }) {
  const params = new URLSearchParams();
  if (input.focus && input.focus !== "all") params.set("runFocus", input.focus);
  if (input.agentId) params.set("runAgent", input.agentId);
  if (input.workstreamId) params.set("runWorkstream", input.workstreamId);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

function ConnectorCard({ agent, snapshot }: { agent: Agent; snapshot: WorkspaceSnapshot }) {
  const plugin = snapshot.plugins.find((candidate) => candidate.id === agent.pluginId);
  const owner = snapshot.users.find((candidate) => candidate.id === agent.ownerId);
  const runnerConfig = snapshot.runnerConfigs.find((config) => config.agentId === agent.id);

  return (
    <article className="connector-card">
      <div className="connector-top">
        <div>
          <strong>{agent.name}</strong>
          <p>{plugin?.name} / {owner?.name}</p>
        </div>
        <span className={`status-pill ${agent.status}`}>{agent.connectionStatus.replaceAll("_", " ")}</span>
      </div>
      <div className="agent-mode-row">
        <span className="tag green">{runnerConfig?.writeMode ?? "direct"} writes</span>
        <span className="tag">{runnerConfig?.contextFilePath ?? ".multigents/context.md"}</span>
      </div>
      <code>{agent.connectorCommand}</code>
      <div className="connector-actions">
        <Link className="button" href={`/workbench?agent=${agent.id}`}><MessageSquareText size={15} /> Work Here</Link>
        <CopyButton value={agent.connectorCommand} />
      </div>
    </article>
  );
}

function latestContextByAgent(snapshot: WorkspaceSnapshot): Array<{ agent?: Agent; context: ContextSnapshot }> {
  const seen = new Set<string>();
  return [...snapshot.contexts]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .filter((context) => {
      if (seen.has(context.agentId)) return false;
      seen.add(context.agentId);
      return true;
    })
    .slice(0, 8)
    .map((context) => ({
      context,
      agent: snapshot.agents.find((candidate) => candidate.id === context.agentId)
    }));
}

function buildFeed(snapshot: WorkspaceSnapshot) {
  return [
    ...snapshot.commands.slice(0, 3).map((command) => {
      const requester = snapshot.agents.find((agent) => agent.id === command.requesterAgentId);
      const target = snapshot.agents.find((agent) => agent.id === command.targetAgentId);
      return {
        id: command.id,
        tone: command.status === "pending" ? "amber" : "green",
        title: `${command.status} command request`,
        detail: `${requester?.name} -> ${target?.name}: ${command.requestedAction}`
      };
    }),
    ...snapshot.conflicts.slice(0, 3).map((conflict) => ({
      id: conflict.id,
      tone: "amber",
      title: `${conflict.severity} overlap`,
      detail: conflict.summary
    })),
    ...snapshot.contexts.slice(0, 4).map((context) => {
      const agent = snapshot.agents.find((candidate) => candidate.id === context.agentId);
      return {
        id: context.id,
        tone: "green",
        title: `${agent?.name} published context`,
        detail: context.summary
      };
    })
  ].slice(0, 8);
}
