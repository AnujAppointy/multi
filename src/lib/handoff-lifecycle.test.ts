import { describe, expect, it } from "vitest";
import { claimNextJob, completeJob, createHandoff, getSnapshot, registerAgent } from "@/lib/repository";

describe("handoff lifecycle", () => {
  it("tracks a handoff from creation through target job completion", async () => {
    const from = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Planner Test Agent",
      role: "Planning",
      environment: "test"
    });
    const to = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Implementer Test Agent",
      role: "Implementation",
      environment: "test"
    });

    const created = await createHandoff({
      fromAgentId: from.agent.id,
      toAgentId: to.agent.id,
      summary: "Planning is complete.",
      nextStep: "Implement the planned change.",
      acceptanceCriteria: ["Target job is queued"],
      priority: "high"
    });

    expect(created.handoff.status).toBe("pending");
    expect(created.snapshot.handoffs.find((handoff) => handoff.id === created.handoff.id)).toMatchObject({
      status: "pending",
      jobId: created.handoff.jobId
    });

    const claimed = await claimNextJob({ agentId: to.agent.id });
    expect(claimed.job?.id).toBe(created.handoff.jobId);

    const accepted = await getSnapshot();
    expect(accepted.handoffs.find((handoff) => handoff.id === created.handoff.id)?.status).toBe("accepted");

    const completed = await completeJob({
      jobId: created.handoff.jobId!,
      summary: "Implemented the planned change."
    });

    expect(completed.handoffs.find((handoff) => handoff.id === created.handoff.id)).toMatchObject({
      status: "completed",
      jobId: created.handoff.jobId
    });
  });
});
