import { describe, expect, it } from "vitest";
import { addContext, claimNextJob, createWorkbenchJob, registerAgent } from "@/lib/repository";

describe("agent decision handoff demo", () => {
  it("queues Agent B with Agent A's durable decision before Agent B acts", async () => {
    const planner = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Demo Planner Agent",
      role: "Planning",
      environment: "demo"
    });
    const implementer = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Demo Implementer Agent",
      role: "Implementation",
      environment: "demo"
    });

    await addContext({
      agentId: planner.agent.id,
      summary: "Session renewal planning is complete.",
      plan: "Next: implement backend regression coverage for session renewal.",
      decisions: ["Keep session signing on the backend for renewal tokens."],
      filesTouched: ["src/auth/session.ts"]
    });

    const queued = await createWorkbenchJob({
      agentId: implementer.agent.id,
      prompt: "Implement backend session renewal regression test and cite the auth decision."
    });
    const job = queued.jobs.find((candidate) => candidate.agentId === implementer.agent.id && candidate.prompt.includes("session renewal regression"));
    expect(job).toBeTruthy();

    const queuedPack = queued.contextPacks.find((pack) => pack.id === job?.contextPackId);
    expect(queuedPack).toBeTruthy();
    expect(queuedPack?.entries[0]).toMatchObject({
      agentId: planner.agent.id,
      cardType: "decision",
      summary: "Session renewal planning is complete.",
      decisions: ["Keep session signing on the backend for renewal tokens."],
      nextAction: "Use this card before planning the matching part of the request."
    });
    expect(queuedPack?.entries[0].relevance).toContain("Matches this run's intent");
    expect(queuedPack?.entries[0].intentMatches).toEqual(expect.arrayContaining(["backend", "session", "renewal"]));
    expect(queuedPack?.layers.map((layer) => layer.kind)).toEqual(expect.arrayContaining(["run_hint", "durable_decision"]));
    expect(queuedPack?.renderedMarkdown).toContain("Keep session signing on the backend for renewal tokens.");
    expect(job?.effectivePrompt).toContain("Before acting, read .multigents/context.md");
    expect(job?.effectivePrompt).toContain(`Shared context pack ${queuedPack?.id} has 1 entry available in .multigents/context.md.`);

    const claimed = await claimNextJob({ agentId: implementer.agent.id });
    if (!claimed.job || !("contextPack" in claimed) || !claimed.contextPack) {
      throw new Error("Expected the implementer connector claim to include a job and context pack.");
    }
    expect(claimed.job?.id).toBe(job?.id);
    expect(claimed.contextPack.id).toBe(queuedPack?.id);
    expect(claimed.contextPack.renderedMarkdown).toContain("## DECISION: Demo Planner Agent");
    expect(claimed.contextPack.renderedMarkdown).toContain("Next action: Use this card before planning the matching part of the request.");
  });
});
