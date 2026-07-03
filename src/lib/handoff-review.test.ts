import { describe, expect, it } from "vitest";
import { buildHandoffReviewItems } from "@/lib/handoff-review";
import type { Agent, AgentHandoff, AgentJob, WorkspaceSnapshot, Workstream } from "@/lib/types";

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
  lastSeenAt: "2026-07-02T00:00:00Z",
  commandMode: "owner_approved",
  connectorCommand: "",
  position: { x: 0, y: 0 }
} satisfies Omit<Agent, "id" | "name">;

function agent(id: string, name: string): Agent {
  return { ...baseAgent, id, name };
}

function handoff(input: Partial<AgentHandoff> & Pick<AgentHandoff, "id" | "fromAgentId" | "toAgentId" | "status" | "priority">): AgentHandoff {
  return {
    workspaceId: "workspace",
    summary: "Summary",
    nextStep: "Continue the work",
    acceptanceCriteria: [],
    blockers: [],
    createdAt: "2026-07-02T00:00:00Z",
    ...input
  };
}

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
    agents: [agent("agent-a", "Agent A"), agent("agent-b", "Agent B")],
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

describe("buildHandoffReviewItems", () => {
  it("groups pending handoffs before accepted and done handoffs", () => {
    const items = buildHandoffReviewItems(snapshot({
      handoffs: [
        handoff({ id: "done", fromAgentId: "agent-a", toAgentId: "agent-b", status: "completed", priority: "high" }),
        handoff({ id: "accepted", fromAgentId: "agent-a", toAgentId: "agent-b", status: "accepted", priority: "normal" }),
        handoff({ id: "pending", fromAgentId: "agent-a", toAgentId: "agent-b", status: "pending", priority: "low" })
      ]
    }));

    expect(items.map((item) => item.id)).toEqual(["pending", "accepted", "done"]);
    expect(items.map((item) => item.group)).toEqual(["needs_attention", "in_progress", "done"]);
  });

  it("adds job, workstream, and target-agent jump metadata", () => {
    const job: AgentJob = {
      id: "job-1",
      workspaceId: "workspace",
      agentId: "agent-b",
      requesterUserId: "user",
      prompt: "Continue handoff",
      originalPrompt: "Continue handoff",
      effectivePrompt: "Continue handoff",
      writeMode: "direct",
      status: "queued",
      executionMode: "generic_shell",
      createdAt: "2026-07-02T00:00:00Z"
    };
    const workstream: Workstream = {
      id: "workstream-1",
      workspaceId: "workspace",
      title: "Checkout reliability",
      intent: "Fix checkout reliability",
      status: "active",
      ownerAgentId: "agent-b",
      createdFrom: "handoff",
      createdAt: "2026-07-02T00:00:00Z",
      updatedAt: "2026-07-02T00:00:00Z"
    };

    const [item] = buildHandoffReviewItems(snapshot({
      jobs: [job],
      workstreams: [workstream],
      handoffs: [handoff({ id: "handoff-1", fromAgentId: "agent-a", toAgentId: "agent-b", status: "pending", priority: "high", jobId: job.id, workstreamId: workstream.id })]
    }), "agent-b");

    expect(item).toMatchObject({
      title: "Agent A -> Agent B",
      workstream: "Checkout reliability",
      jobId: "job-1",
      jobStatus: "queued",
      href: "/workbench?agent=agent-b&job=job-1"
    });
  });
});
