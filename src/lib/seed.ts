import type { WorkspaceSnapshot } from "@/lib/types";

const now = new Date("2026-06-13T00:19:00+05:30").toISOString();

export const seedSnapshot: WorkspaceSnapshot = {
  workspace: {
    id: "workspace-local-demo",
    name: "Local Demo Workspace",
    repoUrl: "local/multigents-demo",
    contextPolicy: "full",
    commandPolicy: "owner_approved",
    adminCanApprove: false,
    createdAt: now
  },
  users: [
    { id: "user-dev-1", name: "Developer 1", email: "dev1@local.test", role: "admin" },
    { id: "user-dev-2", name: "Developer 2", email: "dev2@local.test", role: "member" }
  ],
  plugins: [
    {
      id: "plugin-codex",
      name: "Codex",
      authModes: ["native_codex", "cli_key", "api_key"],
      status: "active",
      capabilityFlags: ["context", "message", "command_request", "local_cli"]
    },
    {
      id: "plugin-claude",
      name: "Claude Code",
      authModes: ["api_key", "cli_key"],
      status: "active",
      capabilityFlags: ["context", "message", "command_request", "local_cli"]
    },
    {
      id: "plugin-cursor",
      name: "Cursor",
      authModes: ["oauth", "cli_key", "webhook_secret"],
      status: "active",
      capabilityFlags: ["context", "message", "command_request", "webhook"]
    },
    {
      id: "plugin-generic",
      name: "Generic Agent",
      authModes: ["api_key", "webhook_secret", "manual"],
      status: "active",
      capabilityFlags: ["context", "message", "webhook"]
    }
  ],
  providerConnections: [],
  agents: [],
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
  workstreams: []
};
