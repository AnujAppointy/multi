import type { AgentHandoff, WorkspaceSnapshot } from "@/lib/types";

export type HandoffReviewItem = {
  id: string;
  title: string;
  detail: string;
  status: AgentHandoff["status"];
  priority: AgentHandoff["priority"];
  group: "needs_attention" | "in_progress" | "done";
  fromAgent: string;
  toAgent: string;
  workstream: string;
  jobId?: string;
  jobStatus?: string;
  href: string;
  createdAt: string;
  updatedAt: string;
};

export function buildHandoffReviewItems(snapshot: WorkspaceSnapshot, agentId?: string): HandoffReviewItem[] {
  const agents = new Map(snapshot.agents.map((agent) => [agent.id, agent.name]));
  const jobs = new Map(snapshot.jobs.map((job) => [job.id, job]));
  const workstreams = new Map(snapshot.workstreams.map((workstream) => [workstream.id, workstream.title]));

  return [...snapshot.handoffs]
    .filter((handoff) => !agentId || handoff.fromAgentId === agentId || handoff.toAgentId === agentId)
    .map((handoff) => {
      const job = handoff.jobId ? jobs.get(handoff.jobId) : undefined;
      return {
        id: handoff.id,
        title: `${agents.get(handoff.fromAgentId) ?? handoff.fromAgentId} -> ${agents.get(handoff.toAgentId) ?? handoff.toAgentId}`,
        detail: `${handoff.summary} Next: ${handoff.nextStep}`,
        status: handoff.status,
        priority: handoff.priority,
        group: handoffGroup(handoff),
        fromAgent: agents.get(handoff.fromAgentId) ?? handoff.fromAgentId,
        toAgent: agents.get(handoff.toAgentId) ?? handoff.toAgentId,
        workstream: handoff.workstreamId ? workstreams.get(handoff.workstreamId) ?? handoff.workstreamId : "No workstream",
        jobId: handoff.jobId,
        jobStatus: job?.status,
        href: `/workbench?agent=${encodeURIComponent(handoff.toAgentId)}${handoff.jobId ? `&job=${encodeURIComponent(handoff.jobId)}` : ""}`,
        createdAt: handoff.createdAt,
        updatedAt: handoff.completedAt ?? handoff.acceptedAt ?? handoff.createdAt
      };
    })
    .sort((a, b) => groupRank(a.group) - groupRank(b.group) || priorityRank(b.priority) - priorityRank(a.priority) || b.updatedAt.localeCompare(a.updatedAt));
}

function handoffGroup(handoff: AgentHandoff): HandoffReviewItem["group"] {
  if (handoff.status === "pending") return "needs_attention";
  if (handoff.status === "accepted") return "in_progress";
  return "done";
}

function groupRank(group: HandoffReviewItem["group"]) {
  if (group === "needs_attention") return 0;
  if (group === "in_progress") return 1;
  return 2;
}

function priorityRank(priority: AgentHandoff["priority"]) {
  if (priority === "high") return 3;
  if (priority === "normal") return 2;
  return 1;
}
