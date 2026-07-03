import type { Agent, ConflictSignal, ContextSnapshot } from "@/lib/types";

export function detectConflicts(workspaceId: string, agents: Agent[], contexts: ContextSnapshot[]) {
  const latestByAgent = new Map<string, ContextSnapshot>();

  for (const context of contexts) {
    const previous = latestByAgent.get(context.agentId);
    if (!previous || previous.createdAt < context.createdAt) {
      latestByAgent.set(context.agentId, context);
    }
  }

  const fileOwners = new Map<string, string[]>();
  for (const [agentId, context] of latestByAgent) {
    for (const file of context.filesTouched) {
      fileOwners.set(file, [...(fileOwners.get(file) ?? []), agentId]);
    }
  }

  const signals: ConflictSignal[] = [];
  for (const [file, agentIds] of fileOwners) {
    const activeAgents = agentIds.filter((agentId) => {
      const agent = agents.find((candidate) => candidate.id === agentId);
      return agent?.status === "active" || agent?.status === "blocked";
    });

    if (activeAgents.length < 2) continue;

    const agentNames = activeAgents
      .map((agentId) => agents.find((agent) => agent.id === agentId)?.name ?? agentId)
      .join(" and ");

    signals.push({
      id: `conflict-${file.replace(/[^a-z0-9]/gi, "-").toLowerCase()}`,
      workspaceId,
      agentIds: activeAgents,
      files: [file],
      severity: file.includes("schema") || file.includes(".env") ? "high" : "medium",
      status: "open",
      summary: `${agentNames} are both active around ${file}.`,
      createdAt: new Date().toISOString()
    });
  }

  return signals;
}
