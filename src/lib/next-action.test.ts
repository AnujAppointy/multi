import { describe, expect, it } from "vitest";
import { buildNextActionGuidance } from "@/lib/next-action";
import type { Agent, WorkspaceSnapshot } from "@/lib/types";

const agent: Agent = {
  id: "agent-1",
  workspaceId: "workspace",
  ownerId: "user",
  pluginId: "plugin-codex",
  name: "Agent One",
  role: "Implementation",
  branch: "main",
  environment: "local",
  status: "idle",
  connectionStatus: "connected",
  currentTask: "",
  lastSeenAt: "2026-07-02T00:00:00Z",
  commandMode: "owner_approved",
  connectorCommand: "",
  position: { x: 0, y: 0 }
};

function snapshot(input: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    workspace: {
      id: "workspace",
      name: "Workspace",
      repoUrl: "local/repo",
      contextPolicy: "full",
      commandPolicy: "owner_approved",
      adminCanApprove: false,
      createdAt: "2026-07-02T00:00:00Z"
    },
    users: [],
    plugins: [],
    providerConnections: [],
    agents: [agent],
    contexts: [],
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
    workstreams: [],
    ...input
  };
}

describe("buildNextActionGuidance", () => {
  it("asks for setup before work can be routed", () => {
    expect(buildNextActionGuidance(snapshot({ agents: [] })).kind).toBe("setup");
  });

  it("prioritizes pending diff review", () => {
    const guidance = buildNextActionGuidance(snapshot({
      proposedDiffs: [{
        id: "diff-1",
        workspaceId: "workspace",
        agentId: "agent-1",
        jobId: "job-1",
        filePath: "src/app.ts",
        beforeHash: "a",
        beforeContent: "",
        afterContent: "",
        patch: "",
        status: "pending",
        createdAt: "2026-07-02T00:00:00Z"
      }]
    }), "agent-1");
    expect(guidance.kind).toBe("review");
  });

  it("prioritizes open conflicts before running", () => {
    const guidance = buildNextActionGuidance(snapshot({
      conflicts: [{
        id: "conflict-1",
        workspaceId: "workspace",
        agentIds: ["agent-1"],
        files: ["src/app.ts"],
        severity: "high",
        status: "open",
        summary: "Two agents touched src/app.ts",
        createdAt: "2026-07-02T00:00:00Z"
      }]
    }), "agent-1");
    expect(guidance.kind).toBe("resolve_conflict");
  });

  it("waits when the selected agent already has active work", () => {
    const guidance = buildNextActionGuidance(snapshot({
      jobs: [{
        id: "job-1",
        workspaceId: "workspace",
        agentId: "agent-1",
        requesterUserId: "user",
        prompt: "Run tests",
        originalPrompt: "Run tests",
        effectivePrompt: "Run tests",
        writeMode: "direct",
        status: "running",
        executionMode: "generic_shell",
        createdAt: "2026-07-02T00:00:00Z"
      }]
    }), "agent-1");
    expect(guidance.kind).toBe("wait");
  });

  it("returns run when the workspace is clear", () => {
    expect(buildNextActionGuidance(snapshot(), "agent-1").kind).toBe("run");
  });
});
