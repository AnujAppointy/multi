import type { AgentJobStatus, WorkspaceSnapshot } from "@/lib/types";

export type CoordinationReceipt = {
  id: string;
  jobId: string;
  agentId: string;
  agentName: string;
  jobStatus: AgentJobStatus;
  proofState: "queued_with_context" | "connector_received_context" | "missing_context";
  contextPackId?: string;
  contextEntryCount: number;
  primaryCardType?: string;
  decision?: string;
  relevance?: string;
  nextAction?: string;
  queuedAt?: string;
  claimedAt?: string;
  contextPreview?: string;
};

export function buildCoordinationReceipts(snapshot: WorkspaceSnapshot, limit = 6): CoordinationReceipt[] {
  return [...snapshot.jobs]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit)
    .map((job) => {
      const agent = snapshot.agents.find((candidate) => candidate.id === job.agentId);
      const contextPack = job.contextPackId ? snapshot.contextPacks.find((candidate) => candidate.id === job.contextPackId) : undefined;
      const primaryEntry = contextPack?.entries[0];
      const claimedAt = job.claimedAt ?? snapshot.jobEvents.find((event) => event.jobId === job.id && event.type === "claimed")?.createdAt;
      const proofState = !contextPack
        ? "missing_context"
        : claimedAt || ["claimed", "running", "completed", "failed", "needs_approval"].includes(job.status)
          ? "connector_received_context"
          : "queued_with_context";

      return {
        id: `${job.id}:${job.contextPackId ?? "missing"}`,
        jobId: job.id,
        agentId: job.agentId,
        agentName: agent?.name ?? job.agentId,
        jobStatus: job.status,
        proofState,
        contextPackId: job.contextPackId,
        contextEntryCount: contextPack?.entries.length ?? 0,
        primaryCardType: primaryEntry?.cardType,
        decision: primaryEntry?.decisions[0],
        relevance: primaryEntry?.relevance,
        nextAction: primaryEntry?.nextAction,
        queuedAt: snapshot.jobEvents.find((event) => event.jobId === job.id && event.type === "queued")?.createdAt ?? job.createdAt,
        claimedAt,
        contextPreview: contextPack?.renderedMarkdown.split("\n").slice(0, 18).join("\n")
      };
    });
}
