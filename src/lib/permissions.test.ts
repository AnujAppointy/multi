import { describe, expect, it } from "vitest";
import { canApproveCommand, commandIsExecutable } from "@/lib/permissions";
import type { Agent, CommandRequest, User } from "@/lib/types";

const targetAgent: Agent = {
  id: "agent-1",
  workspaceId: "workspace-1",
  ownerId: "user-owner",
  pluginId: "plugin-codex",
  name: "Backend Eng",
  role: "Backend",
  branch: "main",
  environment: "Remote",
  status: "active",
  connectionStatus: "connected",
  currentTask: "API work",
  lastSeenAt: new Date().toISOString(),
  commandMode: "owner_approved",
  connectorCommand: "npx multigents connect --workspace workspace-1 --agent agent-1 --provider codex",
  position: { x: 0, y: 0 }
};

describe("permissions", () => {
  it("allows the target agent owner to approve command access", () => {
    const user: User = { id: "user-owner", name: "Owner", email: "owner@example.com", role: "member" };
    expect(canApproveCommand(user, targetAgent)).toBe(true);
  });

  it("blocks unrelated members from approving command access", () => {
    const user: User = { id: "user-other", name: "Other", email: "other@example.com", role: "member" };
    expect(canApproveCommand(user, targetAgent)).toBe(false);
    expect(canApproveCommand({ ...user, role: "admin" }, targetAgent, true)).toBe(true);
  });

  it("executes only approved and unexpired commands", () => {
    const command: CommandRequest = {
      id: "command-1",
      workspaceId: "workspace-1",
      requesterAgentId: "agent-2",
      targetAgentId: "agent-1",
      requestedAction: "Add renewalDate",
      reason: "Frontend contract",
      status: "approved",
      scope: {},
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      createdAt: new Date().toISOString()
    };

    expect(commandIsExecutable(command)).toBe(true);
    expect(commandIsExecutable({ ...command, status: "pending" })).toBe(false);
  });
});
