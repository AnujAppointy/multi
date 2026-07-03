import { buildCoordinationReceipts } from "@/lib/coordination-receipt";
import type { AgentJobStatus, WorkspaceSnapshot } from "@/lib/types";

export type RunGraphItem = {
  id: string;
  jobId: string;
  agentId: string;
  agentName: string;
  status: AgentJobStatus;
  workstreamId?: string;
  workstreamTitle?: string;
  contextPackId?: string;
  contextProof: "queued_with_context" | "connector_received_context" | "missing_context";
  contextDecision?: string;
  contextPreview?: string;
  conflictRisk: "none" | "open";
  conflictSummaries: string[];
  conflictFiles: string[];
  outputSummary?: string;
  filesTouched: string[];
  handoffSummary?: string;
  steps: Array<{
    kind: "queued" | "context_attached" | "connector_claimed" | "conflict_risk" | "completed" | "handoff";
    label: string;
    detail: string;
    done: boolean;
  }>;
};

export type RunGraphFilters = {
  riskyRuns: RunGraphItem[];
  activeAgentRuns: RunGraphItem[];
  claimedRuns: RunGraphItem[];
  workstreamGroups: Array<{
    title: string;
    runs: RunGraphItem[];
    riskyCount: number;
  }>;
  summary: {
    total: number;
    risky: number;
    missingContext: number;
    waitingForConnector: number;
    completed: number;
  };
};

export type RunGraphFocus = "all" | "risky" | "waiting" | "claimed" | "completed" | "active";

export type RunGraphSelection = {
  focus?: RunGraphFocus;
  agentId?: string;
  workstreamId?: string;
};

export function buildRunGraph(snapshot: WorkspaceSnapshot, limit = 5): RunGraphItem[] {
  const receipts = new Map(buildCoordinationReceipts(snapshot, snapshot.jobs.length).map((receipt) => [receipt.jobId, receipt]));

  return [...snapshot.jobs]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
    .map((job) => {
      const agent = snapshot.agents.find((candidate) => candidate.id === job.agentId);
      const receipt = receipts.get(job.id);
      const workstream = job.workstreamId ? snapshot.workstreams.find((candidate) => candidate.id === job.workstreamId) : undefined;
      const completedEvent = snapshot.jobEvents.find((event) => event.jobId === job.id && event.type === "completed");
      const completionContext = completedEvent
        ? snapshot.contexts.find((context) => context.agentId === job.agentId && context.summary === completedEvent.body)
        : undefined;
      const handoff = snapshot.handoffs.find((candidate) => candidate.jobId === job.id);
      const contextFiles = receipt?.contextPackId
        ? snapshot.contextPacks.find((candidate) => candidate.id === receipt.contextPackId)?.entries.flatMap((entry) => entry.filesTouched) ?? []
        : [];
      const contextPack = receipt?.contextPackId ? snapshot.contextPacks.find((candidate) => candidate.id === receipt.contextPackId) : undefined;
      const relevantFiles = new Set([...(completionContext?.filesTouched ?? []), ...contextFiles]);
      const conflicts = snapshot.conflicts.filter((conflict) => {
        if (conflict.status !== "open") return false;
        if (conflict.agentIds.includes(job.agentId)) return true;
        return conflict.files.some((file) => relevantFiles.has(file));
      });
      const conflictFiles = Array.from(new Set(conflicts.flatMap((conflict) => conflict.files)));

      return {
        id: `${job.id}:run-graph`,
        jobId: job.id,
        agentId: job.agentId,
        agentName: agent?.name ?? job.agentId,
        status: job.status,
        workstreamId: job.workstreamId,
        workstreamTitle: workstream?.title,
        contextPackId: receipt?.contextPackId,
        contextProof: receipt?.proofState ?? "missing_context",
        contextDecision: receipt?.decision,
        contextPreview: contextPack?.renderedMarkdown,
        conflictRisk: conflicts.length ? "open" : "none",
        conflictSummaries: conflicts.map((conflict) => conflict.summary),
        conflictFiles,
        outputSummary: completedEvent?.body,
        filesTouched: completionContext?.filesTouched ?? [],
        handoffSummary: handoff?.summary,
        steps: [
          {
            kind: "queued",
            label: "Job queued",
            detail: job.originalPrompt || job.prompt,
            done: true
          },
          {
            kind: "context_attached",
            label: "Context attached",
            detail: receipt?.contextPackId ? `${receipt.contextPackId} with ${receipt.contextEntryCount} card${receipt.contextEntryCount === 1 ? "" : "s"}` : "No context pack was attached.",
            done: Boolean(receipt?.contextPackId)
          },
          {
            kind: "connector_claimed",
            label: "Connector received",
            detail: receipt?.claimedAt ? `Claimed at ${receipt.claimedAt}` : "Waiting for connector claim.",
            done: Boolean(receipt?.claimedAt)
          },
          {
            kind: "conflict_risk",
            label: "Conflict risk",
            detail: conflicts.length ? conflicts.map((conflict) => conflict.summary).join(" ") : "No active overlap detected.",
            done: conflicts.length === 0
          },
          {
            kind: "completed",
            label: "Output published",
            detail: completedEvent?.body ?? "Waiting for job completion.",
            done: Boolean(completedEvent)
          },
          {
            kind: "handoff",
            label: "Handoff state",
            detail: handoff ? `${handoff.status}: ${handoff.nextStep}` : "No handoff linked to this run.",
            done: Boolean(handoff)
          }
        ]
      };
    });
}

export function getRunGraphItem(snapshot: WorkspaceSnapshot, jobId: string): RunGraphItem | undefined {
  return buildRunGraph(snapshot, snapshot.jobs.length).find((run) => run.jobId === jobId);
}

export function selectRunGraphFocus(runs: RunGraphItem[], filters: RunGraphFilters, selection: RunGraphFocus | RunGraphSelection, limit = 5): RunGraphItem[] {
  const normalized = typeof selection === "string" ? { focus: selection } : selection;
  const focus = normalized.focus ?? "all";
  const focused = (() => {
    if (focus === "risky") return filters.riskyRuns;
    if (focus === "claimed") return filters.claimedRuns;
    if (focus === "active") return filters.activeAgentRuns;
    if (focus === "waiting") return runs.filter((run) => !run.steps.find((step) => step.kind === "connector_claimed")?.done);
    if (focus === "completed") return runs.filter((run) => run.status === "completed");
    return runs;
  })();

  const selected = focused.filter((run) => {
    if (normalized.agentId && run.agentId !== normalized.agentId) return false;
    if (normalized.workstreamId && run.workstreamId !== normalized.workstreamId) return false;
    return true;
  });

  return selected.slice(0, limit);
}

export function buildRunGraphFilters(snapshot: WorkspaceSnapshot, limit = 8): RunGraphFilters {
  const runs = buildRunGraph(snapshot, Math.max(limit, snapshot.jobs.length));
  const activeAgentIds = new Set(snapshot.agents.filter((agent) => agent.status === "active" || agent.status === "blocked").map((agent) => agent.id));
  const workstreamGroups = new Map<string, RunGraphItem[]>();

  for (const run of runs) {
    const title = run.workstreamTitle ?? "No workstream";
    workstreamGroups.set(title, [...(workstreamGroups.get(title) ?? []), run]);
  }

  return {
    riskyRuns: runs.filter((run) => run.conflictRisk === "open").slice(0, limit),
    activeAgentRuns: runs.filter((run) => {
      const job = snapshot.jobs.find((candidate) => candidate.id === run.jobId);
      return job ? activeAgentIds.has(job.agentId) : false;
    }).slice(0, limit),
    claimedRuns: runs.filter((run) => run.contextProof === "connector_received_context").slice(0, limit),
    workstreamGroups: Array.from(workstreamGroups.entries())
      .map(([title, groupedRuns]) => ({
        title,
        runs: groupedRuns.slice(0, limit),
        riskyCount: groupedRuns.filter((run) => run.conflictRisk === "open").length
      }))
      .sort((a, b) => b.riskyCount - a.riskyCount || b.runs.length - a.runs.length)
      .slice(0, limit),
    summary: {
      total: runs.length,
      risky: runs.filter((run) => run.conflictRisk === "open").length,
      missingContext: runs.filter((run) => run.contextProof === "missing_context").length,
      waitingForConnector: runs.filter((run) => !run.steps.find((step) => step.kind === "connector_claimed")?.done).length,
      completed: runs.filter((run) => run.status === "completed").length
    }
  };
}
