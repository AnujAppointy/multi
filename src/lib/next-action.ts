import type { WorkspaceSnapshot } from "@/lib/types";

export type NextActionGuidance = {
  kind: "setup" | "review" | "resolve_conflict" | "wait" | "handoff" | "run";
  title: string;
  detail: string;
  commandLabel: string;
  href: string;
  tone: "muted" | "ready" | "warning" | "danger";
};

const ACTIVE_JOB_STATUSES = new Set(["queued", "claimed", "running", "needs_approval"]);

export function buildNextActionGuidance(snapshot: WorkspaceSnapshot, agentId?: string): NextActionGuidance {
  const agent = agentId ? snapshot.agents.find((candidate) => candidate.id === agentId) : undefined;
  if (!snapshot.agents.length || (agentId && !agent)) {
    return {
      kind: "setup",
      title: "Connect the first agent",
      detail: "Register a local agent before work can be routed with shared context.",
      commandLabel: "Connect Agent",
      href: "/onboarding",
      tone: "muted"
    };
  }

  const pendingDiffs = snapshot.proposedDiffs.filter((diff) => diff.status === "pending" && (!agentId || diff.agentId === agentId));
  if (pendingDiffs.length) {
    return {
      kind: "review",
      title: "Review proposed diffs",
      detail: `${pendingDiffs.length} proposed diff${pendingDiffs.length === 1 ? "" : "s"} should be approved or rejected before more work is queued.`,
      commandLabel: "Open Workbench",
      href: agentId ? `/workbench?agent=${encodeURIComponent(agentId)}` : "/workbench",
      tone: "warning"
    };
  }

  const conflicts = snapshot.conflicts.filter((conflict) => conflict.status === "open" && (!agentId || conflict.agentIds.includes(agentId)));
  if (conflicts.length) {
    return {
      kind: "resolve_conflict",
      title: "Resolve overlap before running",
      detail: conflicts[0].summary,
      commandLabel: "Open Map",
      href: "#map",
      tone: "danger"
    };
  }

  const activeJobs = snapshot.jobs.filter((job) => ACTIVE_JOB_STATUSES.has(job.status) && (!agentId || job.agentId === agentId));
  if (activeJobs.length) {
    return {
      kind: "wait",
      title: "Wait for active work",
      detail: `${activeJobs.length} job${activeJobs.length === 1 ? " is" : "s are"} still running or waiting for approval.`,
      commandLabel: "Open Workbench",
      href: agentId ? `/workbench?agent=${encodeURIComponent(agentId)}` : "/workbench",
      tone: "muted"
    };
  }

  const pendingHandoff = snapshot.handoffs.find((handoff) => handoff.status === "pending" && (!agentId || handoff.toAgentId === agentId || handoff.fromAgentId === agentId));
  if (pendingHandoff) {
    return {
      kind: "handoff",
      title: "Ask another agent to continue",
      detail: `A handoff is pending: ${pendingHandoff.nextStep}`,
      commandLabel: "Open Workbench",
      href: pendingHandoff.toAgentId ? `/workbench?agent=${encodeURIComponent(pendingHandoff.toAgentId)}` : "/workbench",
      tone: "warning"
    };
  }

  return {
    kind: "run",
    title: "Run with shared context",
    detail: "The workspace is clear enough to queue the next agent task.",
    commandLabel: "Open Workbench",
    href: agentId ? `/workbench?agent=${encodeURIComponent(agentId)}` : "/workbench",
    tone: "ready"
  };
}
