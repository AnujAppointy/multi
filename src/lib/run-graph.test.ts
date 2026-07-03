import { describe, expect, it } from "vitest";
import { buildRunGraph, buildRunGraphFilters, getRunGraphItem, selectRunGraphFocus } from "@/lib/run-graph";
import { claimDecisionHandoffDemo, runDecisionHandoffDemo } from "@/lib/decision-handoff-demo";
import { addContext, claimNextJob, completeJob, createHandoff, createWorkbenchJob, getSnapshot, registerAgent } from "@/lib/repository";

describe("buildRunGraph", () => {
  it("links job input, context receipt, connector claim, and completion output", async () => {
    const demo = await runDecisionHandoffDemo();
    await claimDecisionHandoffDemo({
      agentId: demo.implementer.id,
      expectedContextPackId: demo.contextPack.id
    });
    await completeJob({
      jobId: demo.job.id,
      summary: "Implemented session renewal regression coverage.\nFiles: src/auth/session.test.ts"
    });

    const snapshot = await getSnapshot();
    const graph = buildRunGraph(snapshot);
    const item = graph.find((candidate) => candidate.jobId === demo.job.id);

    expect(item).toMatchObject({
      jobId: demo.job.id,
      agentName: demo.implementer.name,
      status: "completed",
      contextPackId: demo.contextPack.id,
      contextProof: "connector_received_context",
      contextDecision: "Keep session signing on the backend for renewal tokens.",
      outputSummary: "Implemented session renewal regression coverage."
    });
    expect(item?.filesTouched).toEqual(["src/auth/session.test.ts"]);
    expect(item?.contextPreview).toContain("Keep session signing on the backend for renewal tokens.");
    expect(getRunGraphItem(snapshot, demo.job.id)?.jobId).toBe(demo.job.id);
    expect(item?.steps.map((step) => [step.kind, step.done])).toEqual([
      ["queued", true],
      ["context_attached", true],
      ["connector_claimed", true],
      ["conflict_risk", true],
      ["completed", true],
      ["handoff", false]
    ]);
  });

  it("links handoff state to the target agent run", async () => {
    const from = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Graph Planner Agent",
      role: "Planning",
      environment: "test"
    });
    const to = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Graph Implementer Agent",
      role: "Implementation",
      environment: "test"
    });
    const created = await createHandoff({
      fromAgentId: from.agent.id,
      toAgentId: to.agent.id,
      summary: "Planner found the auth renewal path.",
      nextStep: "Implement the renewal path.",
      acceptanceCriteria: ["Implementation is queued"]
    });

    await claimNextJob({ agentId: to.agent.id });
    const snapshot = await getSnapshot();
    const item = buildRunGraph(snapshot).find((candidate) => candidate.jobId === created.handoff.jobId);

    expect(item).toMatchObject({
      jobId: created.handoff.jobId,
      handoffSummary: "Planner found the auth renewal path.",
      contextProof: "connector_received_context"
    });
    expect(item?.steps.find((step) => step.kind === "handoff")).toMatchObject({
      done: true,
      detail: "accepted: Implement the renewal path."
    });
  });

  it("surfaces active file overlap as conflict risk inside the run lifecycle", async () => {
    const first = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Graph Conflict Planner",
      role: "Planning",
      environment: "test"
    });
    const second = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Graph Conflict Implementer",
      role: "Implementation",
      environment: "test"
    });

    await addContext({
      agentId: first.agent.id,
      summary: "Planning auth schema changes.",
      filesTouched: ["src/auth/session.ts"]
    });
    await addContext({
      agentId: second.agent.id,
      summary: "Implementing auth session changes.",
      filesTouched: ["src/auth/session.ts"]
    });
    await createWorkbenchJob({
      agentId: first.agent.id,
      prompt: "Continue auth schema planning"
    });
    const queued = await createWorkbenchJob({
      agentId: second.agent.id,
      prompt: "Continue auth session implementation"
    });
    const job = queued.jobs.find((candidate) => candidate.agentId === second.agent.id && candidate.prompt.includes("auth session implementation"));
    expect(job).toBeTruthy();

    const snapshot = await getSnapshot();
    const item = buildRunGraph(snapshot).find((candidate) => candidate.jobId === job?.id);

    expect(item).toMatchObject({
      jobId: job?.id,
      conflictRisk: "open",
      conflictFiles: ["src/auth/session.ts"]
    });
    expect(item?.conflictSummaries[0]).toContain("src/auth/session.ts");
    expect(item?.steps.find((step) => step.kind === "conflict_risk")).toMatchObject({
      done: false
    });
  });

  it("builds focused run graph filters for risky, active, claimed, and workstream views", async () => {
    const demo = await runDecisionHandoffDemo();
    await claimDecisionHandoffDemo({
      agentId: demo.implementer.id,
      expectedContextPackId: demo.contextPack.id
    });

    const snapshot = await getSnapshot();
    const filters = buildRunGraphFilters(snapshot);

    expect(filters.summary.total).toBeGreaterThan(0);
    expect(filters.claimedRuns.some((run) => run.jobId === demo.job.id)).toBe(true);
    expect(filters.activeAgentRuns.some((run) => run.agentName === demo.implementer.name)).toBe(true);
    expect(filters.workstreamGroups.some((group) => group.runs.some((run) => run.jobId === demo.job.id))).toBe(true);
  });

  it("selects focused run graph slices for shareable control-room views", async () => {
    const demo = await runDecisionHandoffDemo();
    const snapshotBeforeClaim = await getSnapshot();
    const runsBeforeClaim = buildRunGraph(snapshotBeforeClaim, snapshotBeforeClaim.jobs.length);
    const filtersBeforeClaim = buildRunGraphFilters(snapshotBeforeClaim);

    expect(selectRunGraphFocus(runsBeforeClaim, filtersBeforeClaim, "waiting").some((run) => run.jobId === demo.job.id)).toBe(true);

    await claimDecisionHandoffDemo({
      agentId: demo.implementer.id,
      expectedContextPackId: demo.contextPack.id
    });
    await completeJob({
      jobId: demo.job.id,
      summary: "Completed focused run graph demo."
    });

    const snapshotAfterCompletion = await getSnapshot();
    const runsAfterCompletion = buildRunGraph(snapshotAfterCompletion, snapshotAfterCompletion.jobs.length);
    const filtersAfterCompletion = buildRunGraphFilters(snapshotAfterCompletion);

    expect(selectRunGraphFocus(runsAfterCompletion, filtersAfterCompletion, "claimed").some((run) => run.jobId === demo.job.id)).toBe(true);
    expect(selectRunGraphFocus(runsAfterCompletion, filtersAfterCompletion, "completed").some((run) => run.jobId === demo.job.id)).toBe(true);
    expect(selectRunGraphFocus(runsAfterCompletion, filtersAfterCompletion, "all").length).toBeGreaterThanOrEqual(selectRunGraphFocus(runsAfterCompletion, filtersAfterCompletion, "completed").length);
    expect(selectRunGraphFocus(runsAfterCompletion, filtersAfterCompletion, { focus: "completed", agentId: demo.implementer.id }).map((run) => run.jobId)).toContain(demo.job.id);
    expect(selectRunGraphFocus(runsAfterCompletion, filtersAfterCompletion, { focus: "completed", workstreamId: demo.job.workstreamId }).map((run) => run.jobId)).toContain(demo.job.id);
  });
});
