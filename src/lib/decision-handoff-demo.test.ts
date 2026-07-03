import { describe, expect, it } from "vitest";
import { claimDecisionHandoffDemo, runDecisionHandoffDemo } from "@/lib/decision-handoff-demo";

describe("runDecisionHandoffDemo", () => {
  it("creates a visible two-agent demo with a queued implementer context pack", async () => {
    const demo = await runDecisionHandoffDemo();

    expect(demo.planner.name).toContain("Demo Planner");
    expect(demo.implementer.name).toContain("Demo Implementer");
    expect(demo.publishedContext.decisions).toContain("Keep session signing on the backend for renewal tokens.");
    expect(demo.job.agentId).toBe(demo.implementer.id);
    expect(demo.job.status).toBe("queued");
    expect(demo.contextPack.entries[0]).toMatchObject({
      agentId: demo.planner.id,
      cardType: "decision",
      decisions: ["Keep session signing on the backend for renewal tokens."]
    });
    expect(demo.contextPack.renderedMarkdown).toContain("## DECISION");
    expect(demo.contextPack.renderedMarkdown).toContain("Keep session signing on the backend for renewal tokens.");
    expect(demo.proof.contextFile).toBe(".multigents/context.md");
    expect(demo.proof.relevance).toContain("Matches this run's intent");
    expect(demo.proof.nextAction).toBe("Use this card before planning the matching part of the request.");
    expect(demo.proof.contextPreview).toContain("## DECISION");
    expect(demo.proof.contextPreview).toContain("Keep session signing on the backend for renewal tokens.");
    expect(demo.proof.contextPreview.split("\n").length).toBeLessThanOrEqual(28);
    expect(demo.proof.command).toContain("/api/connectors/cli");
    expect(demo.proof.command).toContain("--provider 'generic'");
  });

  it("simulates connector claim with the same context pack created at queue time", async () => {
    const demo = await runDecisionHandoffDemo();
    const claimed = await claimDecisionHandoffDemo({
      agentId: demo.implementer.id,
      expectedContextPackId: demo.contextPack.id
    });

    expect(claimed.job.id).toBe(demo.job.id);
    expect(claimed.job.status).toBe("claimed");
    expect(claimed.proof.status).toBe("claimed");
    expect(claimed.proof.sameContextPack).toBe(true);
    expect(claimed.proof.claimedContextPackId).toBe(demo.contextPack.id);
    expect(claimed.proof.contextPreview).toContain("Keep session signing on the backend for renewal tokens.");
  });
});
