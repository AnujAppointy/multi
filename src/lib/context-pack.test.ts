import { describe, expect, it } from "vitest";
import { buildContextPackFromSnapshot } from "@/lib/context-pack";
import type { Agent, ContextSnapshot, WorkspaceSnapshot } from "@/lib/types";

const baseAgent = {
  workspaceId: "workspace",
  ownerId: "user",
  pluginId: "plugin-codex",
  role: "Implementation",
  branch: "main",
  environment: "local",
  status: "idle",
  connectionStatus: "connected",
  currentTask: "",
  lastSeenAt: "2026-06-13T00:00:00Z",
  commandMode: "owner_approved",
  connectorCommand: "",
  position: { x: 0, y: 0 }
} satisfies Omit<Agent, "id" | "name">;

function agent(id: string, name: string, status: Agent["status"] = "idle"): Agent {
  return { ...baseAgent, id, name, status };
}

function context(input: Partial<ContextSnapshot> & Pick<ContextSnapshot, "id" | "agentId" | "createdAt">): ContextSnapshot {
  return {
    summary: "Summary",
    plan: "",
    filesTouched: [],
    decisions: [],
    blockers: [],
    redactions: [],
    transcriptExcerpt: "",
    ...input
  };
}

function snapshot(contexts: ContextSnapshot[]): WorkspaceSnapshot {
  return {
    workspace: {
      id: "workspace",
      name: "Workspace",
      repoUrl: "local/repo",
      contextPolicy: "full",
      commandPolicy: "owner_approved",
      adminCanApprove: false,
      createdAt: "2026-06-13T00:00:00Z"
    },
    users: [],
    plugins: [],
    providerConnections: [],
    agents: [agent("target", "Target"), agent("planner", "Planner"), agent("reviewer", "Reviewer", "active")],
    contexts,
    messages: [],
    commands: [],
    conflicts: [],
    auditEvents: [],
    workbenchMessages: [],
    runnerConfigs: [],
    contextPacks: [],
    jobs: [],
    jobEvents: [],
    proposedDiffs: [],
    handoffs: [],
    workstreams: []
  };
}

describe("buildContextPackFromSnapshot", () => {
  it("excludes the target agent from its own shared context", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "target-context", agentId: "target", summary: "My own work", createdAt: "2026-06-13T00:00:00Z" }),
        context({ id: "planner-context", agentId: "planner", summary: "Planner work", createdAt: "2026-06-13T00:00:01Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:10:00Z"
    });

    expect(pack.entries.map((entry) => entry.agentId)).toEqual(["planner"]);
    expect(pack.renderedMarkdown).toContain("Planner work");
    expect(pack.renderedMarkdown).not.toContain("My own work");
  });

  it("uses recent entries when available instead of stale agent updates", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "stale", agentId: "planner", summary: "Old planning", createdAt: "2026-06-09T00:00:00Z" }),
        context({ id: "fresh", agentId: "reviewer", summary: "Fresh review", createdAt: "2026-06-12T23:00:00Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:00:00Z"
    });

    expect(pack.entries.map((entry) => entry.summary)).toEqual(["Fresh review"]);
  });

  it("boosts contexts that overlap the target agent's latest touched files", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "target-context", agentId: "target", filesTouched: ["src/auth.ts"], createdAt: "2026-06-12T23:50:00Z" }),
        context({ id: "newer", agentId: "planner", summary: "Recent unrelated work", filesTouched: ["src/ui.ts"], createdAt: "2026-06-12T23:59:00Z" }),
        context({ id: "overlap", agentId: "reviewer", summary: "Auth decision", filesTouched: ["src/auth.ts"], createdAt: "2026-06-12T23:30:00Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:00:00Z"
    });

    expect(pack.entries[0].summary).toBe("Auth decision");
  });

  it("deduplicates repeated context with the same meaningful content", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "duplicate-new", agentId: "planner", summary: "Same decision", plan: "Keep the API stable.", decisions: ["Use the existing route."], filesTouched: ["src/api.ts"], createdAt: "2026-06-12T23:59:00Z" }),
        context({ id: "duplicate-old", agentId: "reviewer", summary: "Same decision", plan: "Keep the API stable.", decisions: ["Use the existing route."], filesTouched: ["src/ui.ts"], createdAt: "2026-06-12T23:58:00Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:00:00Z"
    });

    expect(pack.entries).toHaveLength(1);
    expect(pack.entries[0].summary).toBe("Same decision");
  });

  it("renders agent-facing context without raw touched-file lists", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "planner-context", agentId: "planner", summary: "Use the auth middleware.", filesTouched: ["src/auth.ts", "src/generated/client.ts"], createdAt: "2026-06-13T00:00:01Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:10:00Z"
    });

    expect(pack.renderedMarkdown).toContain("Use the auth middleware.");
    expect(pack.renderedMarkdown).not.toContain("Files touched:");
    expect(pack.renderedMarkdown).not.toContain("src/generated/client.ts");
  });

  it("turns decisions into actionable coordination cards", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "decision", agentId: "planner", summary: "Auth should stay server-owned.", decisions: ["Keep session signing on the backend."], createdAt: "2026-06-13T00:00:01Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:10:00Z"
    });

    expect(pack.entries[0]).toMatchObject({
      cardType: "decision",
      relevance: "A teammate made a decision that should shape follow-up work.",
      nextAction: "Follow this decision unless the developer asks to revisit it."
    });
    expect(pack.renderedMarkdown).toContain("## DECISION: Planner");
    expect(pack.renderedMarkdown).toContain("Next action: Follow this decision unless the developer asks to revisit it.");
  });

  it("turns overlapping files into coordination warnings without exposing the file list body", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "target-context", agentId: "target", filesTouched: ["src/auth.ts"], createdAt: "2026-06-13T00:00:00Z" }),
        context({ id: "reviewer-context", agentId: "reviewer", summary: "Review found auth edge cases.", filesTouched: ["src/auth.ts", "src/session.ts"], createdAt: "2026-06-13T00:00:01Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:10:00Z"
    });

    expect(pack.entries[0]).toMatchObject({
      cardType: "finding",
      relevance: "Overlaps this agent's recent work area (src/auth.ts).",
      nextAction: "Check for overlap before editing the same area."
    });
    expect(pack.renderedMarkdown).toContain("Why this matters: Overlaps this agent's recent work area (src/auth.ts).");
    expect(pack.renderedMarkdown).not.toContain("Files touched:");
  });

  it("prioritizes context that matches the target run intent over newer unrelated context", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "newer", agentId: "planner", summary: "Recent UI polish notes", createdAt: "2026-06-13T00:09:00Z" }),
        context({ id: "matching", agentId: "reviewer", summary: "Session renewal needs backend regression coverage", plan: "Keep auth renewal server-owned.", createdAt: "2026-06-13T00:01:00Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:10:00Z",
      targetIntent: "Implement session renewal regression test"
    });

    expect(pack.targetIntent).toBe("Implement session renewal regression test");
    expect(pack.entries[0]).toMatchObject({
      summary: "Session renewal needs backend regression coverage",
      intentMatches: ["session", "renewal", "regression"],
      intentScore: 3,
      relevance: "Matches this run's intent (session, renewal, regression).",
      nextAction: "Use this card before planning the matching part of the request."
    });
    expect(pack.renderedMarkdown).toContain("Target intent: Implement session renewal regression test");
    expect(pack.renderedMarkdown).toContain("Intent match: session, renewal, regression");
  });

  it("groups context entries into durable layers for agent consumption", () => {
    const pack = buildContextPackFromSnapshot({
      snapshot: snapshot([
        context({ id: "decision", agentId: "planner", summary: "Auth should stay server-owned.", decisions: ["Keep session signing on the backend."], createdAt: "2026-06-13T00:01:00Z" }),
        context({ id: "blocker", agentId: "reviewer", summary: "Checkout flow is blocked.", blockers: ["Waiting on provider token refresh."], createdAt: "2026-06-13T00:02:00Z" })
      ]),
      workspaceId: "workspace",
      targetAgentId: "target",
      id: "pack",
      createdAt: "2026-06-13T00:10:00Z",
      targetIntent: "Fix provider token refresh"
    });

    expect(pack.layers.map((layer) => layer.kind)).toEqual(["blocker_warning", "run_hint", "durable_decision"]);
    expect(pack.layers.find((layer) => layer.kind === "blocker_warning")?.entries[0].blockers).toEqual(["Waiting on provider token refresh."]);
    expect(pack.layers.find((layer) => layer.kind === "durable_decision")?.entries[0].decisions).toEqual(["Keep session signing on the backend."]);
    expect(pack.layers.find((layer) => layer.kind === "run_hint")?.entries[0].intentMatches).toContain("provider");
    expect(pack.renderedMarkdown).toContain("## Context Layers");
    expect(pack.renderedMarkdown).toContain("### Blockers And Warnings");
    expect(pack.renderedMarkdown).toContain("### Durable Decisions");
  });
});
