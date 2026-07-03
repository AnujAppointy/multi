import { describe, expect, it } from "vitest";
import { buildCoordinationReceipts } from "@/lib/coordination-receipt";
import { claimDecisionHandoffDemo, runDecisionHandoffDemo } from "@/lib/decision-handoff-demo";
import { getSnapshot } from "@/lib/repository";

describe("buildCoordinationReceipts", () => {
  it("shows queued jobs with the context pack they will provide to an agent", async () => {
    const demo = await runDecisionHandoffDemo();
    const receipts = buildCoordinationReceipts(demo.snapshot);
    const receipt = receipts.find((candidate) => candidate.jobId === demo.job.id);

    expect(receipt).toMatchObject({
      jobId: demo.job.id,
      agentId: demo.implementer.id,
      proofState: "queued_with_context",
      contextPackId: demo.contextPack.id,
      contextEntryCount: 1,
      primaryCardType: "decision",
      decision: "Keep session signing on the backend for renewal tokens.",
      nextAction: "Use this card before planning the matching part of the request."
    });
    expect(receipt?.contextPreview).toContain("## DECISION");
  });

  it("shows claimed jobs as connector receipt proof with the same context pack", async () => {
    const demo = await runDecisionHandoffDemo();
    await claimDecisionHandoffDemo({
      agentId: demo.implementer.id,
      expectedContextPackId: demo.contextPack.id
    });

    const snapshot = await getSnapshot();
    const receipt = buildCoordinationReceipts(snapshot).find((candidate) => candidate.jobId === demo.job.id);

    expect(receipt).toMatchObject({
      jobId: demo.job.id,
      proofState: "connector_received_context",
      jobStatus: "claimed",
      contextPackId: demo.contextPack.id
    });
    expect(receipt?.claimedAt).toBeTruthy();
  });
});
