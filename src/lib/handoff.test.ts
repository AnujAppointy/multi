import { describe, expect, it } from "vitest";
import { buildHandoffDraft } from "@/lib/handoff";

describe("buildHandoffDraft", () => {
  it("builds an actionable handoff prompt for the target agent", () => {
    const draft = buildHandoffDraft({
      fromAgentName: "Planner",
      toAgentName: "Implementer",
      summary: "Auth flow is planned and ready for implementation.",
      nextStep: "Implement the server-owned session renewal path.",
      acceptanceCriteria: ["Session renewal has a regression test", "The dashboard still loads after login"],
      blockers: ["Do not change token storage without review"],
      priority: "high"
    });

    expect(draft.summary).toBe("Handoff from Planner to Implementer: Auth flow is planned and ready for implementation.");
    expect(draft.plan).toContain("Next step: Implement the server-owned session renewal path.");
    expect(draft.plan).toContain("Acceptance criteria: Session renewal has a regression test; The dashboard still loads after login");
    expect(draft.plan).toContain("Known blockers: Do not change token storage without review");
    expect(draft.plan).toContain("Priority: high");
    expect(draft.jobPrompt).toContain("Continue from this Multigents handoff.");
    expect(draft.jobPrompt).toContain("- Session renewal has a regression test");
    expect(draft.decisions).toEqual(["Planner handed work to Implementer with high priority."]);
  });
});
