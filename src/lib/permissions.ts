import type { Agent, CommandRequest, User } from "@/lib/types";

export function canApproveCommand(user: User, targetAgent: Agent, adminCanApprove = false) {
  if (targetAgent.ownerId === user.id) return true;
  return adminCanApprove && (user.role === "admin" || user.role === "owner");
}

export function commandIsExecutable(command: CommandRequest, now = new Date()) {
  return command.status === "approved" && new Date(command.expiresAt).getTime() > now.getTime();
}

export function assertOwnerApprovedMode(targetAgent: Agent) {
  if (targetAgent.commandMode !== "owner_approved") {
    throw new Error("Target agent does not accept command requests.");
  }
}
