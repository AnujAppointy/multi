import { describe, expect, it } from "vitest";
import { detectConflicts } from "@/lib/conflicts";
import type { Agent, ContextSnapshot } from "@/lib/types";

const agents: Agent[] = [
  {
    id: "agent-a",
    workspaceId: "workspace",
    ownerId: "user-a",
    pluginId: "plugin-codex",
    name: "A",
    role: "Frontend",
    branch: "a",
    environment: "local",
    status: "active",
    connectionStatus: "connected",
    currentTask: "UI",
    lastSeenAt: "2026-06-13T00:00:00Z",
    commandMode: "owner_approved",
    connectorCommand: "npx multigents connect --workspace workspace --agent agent-a --provider codex",
    position: { x: 0, y: 0 }
  },
  {
    id: "agent-b",
    workspaceId: "workspace",
    ownerId: "user-b",
    pluginId: "plugin-claude",
    name: "B",
    role: "Backend",
    branch: "b",
    environment: "remote",
    status: "active",
    connectionStatus: "connected",
    currentTask: "API",
    lastSeenAt: "2026-06-13T00:00:00Z",
    commandMode: "owner_approved",
    connectorCommand: "npx multigents connect --workspace workspace --agent agent-b --provider claude",
    position: { x: 0, y: 0 }
  }
];

const contexts: ContextSnapshot[] = [
  {
    id: "context-a",
    agentId: "agent-a",
    summary: "Working",
    plan: "Plan",
    filesTouched: [".env.example"],
    decisions: [],
    blockers: [],
    redactions: [],
    transcriptExcerpt: "",
    createdAt: "2026-06-13T00:00:00Z"
  },
  {
    id: "context-b",
    agentId: "agent-b",
    summary: "Working",
    plan: "Plan",
    filesTouched: [".env.example"],
    decisions: [],
    blockers: [],
    redactions: [],
    transcriptExcerpt: "",
    createdAt: "2026-06-13T00:00:01Z"
  }
];

describe("detectConflicts", () => {
  it("flags active agents touching the same file", () => {
    const conflicts = detectConflicts("workspace", agents, contexts);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].severity).toBe("high");
  });
});
