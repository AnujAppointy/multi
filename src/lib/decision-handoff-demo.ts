import { addContext, claimNextJob, connectProvider, createWorkbenchJob, registerAgent } from "@/lib/repository";

export async function runDecisionHandoffDemo(input: { workspaceId?: string; requesterUserId?: string } = {}) {
  const workspaceId = input.workspaceId;
  const requesterUserId = input.requesterUserId ?? "user-dev-1";
  const suffix = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);

  await connectProvider({
    workspaceId,
    pluginId: "plugin-generic",
    authMode: "manual",
    label: "In-app decision handoff demo"
  });

  const planner = await registerAgent({
    workspaceId,
    ownerId: requesterUserId,
    pluginId: "plugin-generic",
    name: `Demo Planner ${suffix}`,
    role: "Planning",
    environment: "in-app demo"
  });
  const implementer = await registerAgent({
    workspaceId,
    ownerId: requesterUserId,
    pluginId: "plugin-generic",
    name: `Demo Implementer ${suffix}`,
    role: "Implementation",
    environment: "in-app demo"
  });

  const contextSnapshot = await addContext({
    agentId: planner.agent.id,
    summary: "Session renewal planning is complete.",
    plan: "Next: implement backend regression coverage for session renewal.",
    decisions: ["Keep session signing on the backend for renewal tokens."],
    filesTouched: ["src/auth/session.ts"]
  });

  const queued = await createWorkbenchJob({
    workspaceId,
    agentId: implementer.agent.id,
    requesterUserId,
    prompt: "Implement backend session renewal regression test and cite the auth decision."
  });
  const job = queued.jobs.find((candidate) => candidate.agentId === implementer.agent.id && candidate.prompt.includes("session renewal regression"));
  if (!job) throw new Error("Demo job was not queued for the implementer agent.");
  const contextPack = queued.contextPacks.find((pack) => pack.id === job.contextPackId);
  if (!contextPack) throw new Error("Demo context pack was not created for the implementer job.");
  const decisionEntry = contextPack.entries[0];
  const contextPreview = contextPack.renderedMarkdown.split("\n").slice(0, 28).join("\n");

  return {
    snapshot: queued,
    planner: planner.agent,
    implementer: implementer.agent,
    publishedContext: contextSnapshot.contexts[0],
    job,
    contextPack,
    proof: {
      contextFile: ".multigents/context.md",
      decision: "Keep session signing on the backend for renewal tokens.",
      relevance: decisionEntry?.relevance ?? "",
      nextAction: decisionEntry?.nextAction ?? "",
      contextPreview,
      command: implementer.agent.connectorCommand
    }
  };
}

export async function claimDecisionHandoffDemo(input: { agentId: string; expectedContextPackId?: string }) {
  const claimed = await claimNextJob({ agentId: input.agentId });
  if (!claimed.job || !("contextPack" in claimed) || !claimed.contextPack) {
    throw new Error("No queued demo job was available for connector claim.");
  }

  const contextPreview = claimed.contextPack.renderedMarkdown.split("\n").slice(0, 28).join("\n");

  return {
    job: claimed.job,
    contextPack: claimed.contextPack,
    runnerConfig: claimed.runnerConfig,
    proof: {
      status: claimed.job.status,
      claimedContextPackId: claimed.contextPack.id,
      sameContextPack: input.expectedContextPackId ? claimed.contextPack.id === input.expectedContextPackId : true,
      contextPreview
    }
  };
}
