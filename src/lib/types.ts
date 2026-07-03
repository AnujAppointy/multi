export type AgentStatus = "active" | "idle" | "blocked" | "offline" | "error";
export type CommandStatus = "pending" | "approved" | "rejected" | "expired";
export type PluginStatus = "active" | "needs_setup" | "disabled";
export type UserRole = "owner" | "admin" | "member";
export type WriteMode = "direct" | "proposed";
export type ProviderAuthMode = "native_codex" | "oauth" | "api_key" | "cli_key" | "webhook_secret" | "manual";
export type HandoffPriority = "low" | "normal" | "high";
export type HandoffStatus = "pending" | "accepted" | "completed" | "failed";
export type WorkstreamStatus = "active" | "completed" | "blocked" | "archived";

export type User = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
};

export type Workspace = {
  id: string;
  name: string;
  repoUrl: string;
  contextPolicy: "full" | "scoped" | "presence";
  commandPolicy: "owner_approved" | "per_request" | "disabled";
  adminCanApprove: boolean;
  createdAt: string;
};

export type ProviderPlugin = {
  id: string;
  name: string;
  authModes: ProviderAuthMode[];
  status: PluginStatus;
  capabilityFlags: Array<"context" | "message" | "command_request" | "webhook" | "local_cli">;
};

export type ProviderConnection = {
  id: string;
  workspaceId: string;
  pluginId: string;
  authMode: ProviderAuthMode;
  status: "connected" | "needs_action" | "failed";
  label: string;
  tokenPreview?: string;
  scopes: string[];
  metadata: Record<string, string>;
  lastVerifiedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type Agent = {
  id: string;
  workspaceId: string;
  ownerId: string;
  pluginId: string;
  name: string;
  role: string;
  providerAgentId?: string;
  branch: string;
  environment: string;
  status: AgentStatus;
  connectionStatus: "connected" | "waiting_for_heartbeat" | "token_not_installed";
  currentTask: string;
  lastSeenAt: string;
  commandMode: "owner_approved" | "disabled";
  connectorCommand: string;
  position: { x: number; y: number };
};

export type ContextSnapshot = {
  id: string;
  agentId: string;
  summary: string;
  plan: string;
  filesTouched: string[];
  decisions: string[];
  blockers: string[];
  redactions: Array<{ kind: string; count: number }>;
  transcriptExcerpt: string;
  createdAt: string;
};

export type ContextPackEntry = {
  agentId: string;
  agentName: string;
  role: string;
  status: AgentStatus;
  cardType: "decision" | "blocker" | "handoff" | "finding" | "status";
  relevance: string;
  nextAction: string;
  intentScore: number;
  intentMatches: string[];
  currentTask: string;
  summary: string;
  plan: string;
  filesTouched: string[];
  decisions: string[];
  blockers: string[];
  createdAt: string;
};

export type ContextPackLayer = {
  kind: "durable_decision" | "active_task" | "blocker_warning" | "handoff" | "finding" | "run_hint";
  title: string;
  priority: number;
  entries: ContextPackEntry[];
};

export type ContextPack = {
  id: string;
  workspaceId: string;
  targetAgentId: string;
  targetIntent?: string;
  entries: ContextPackEntry[];
  layers: ContextPackLayer[];
  renderedMarkdown: string;
  createdAt: string;
};

export type AgentMessage = {
  id: string;
  workspaceId: string;
  fromAgentId: string;
  toAgentId: string;
  kind: "question" | "answer" | "notice";
  body: string;
  createdAt: string;
};

export type CommandRequest = {
  id: string;
  workspaceId: string;
  requesterAgentId: string;
  targetAgentId: string;
  requestedAction: string;
  reason: string;
  status: CommandStatus;
  scope: {
    files?: string[];
    task?: string;
    durationMinutes?: number;
  };
  expiresAt: string;
  approvedByUserId?: string;
  decidedAt?: string;
  createdAt: string;
};

export type ConflictSignal = {
  id: string;
  workspaceId: string;
  agentIds: string[];
  files: string[];
  severity: "low" | "medium" | "high";
  status: "open" | "resolved";
  summary: string;
  createdAt: string;
};

export type AuditEvent = {
  id: string;
  workspaceId: string;
  actorUserId?: string;
  actorAgentId?: string;
  eventType: string;
  payload: Record<string, unknown>;
  createdAt: string;
};

export type WorkbenchMessage = {
  id: string;
  workspaceId: string;
  agentId: string;
  author: "developer" | "agent";
  body: string;
  createdAt: string;
};

export type AgentRunnerConfig = {
  id: string;
  workspaceId: string;
  agentId: string;
  repoPath: string;
  commandTemplate: string;
  shell: string;
  writeMode: WriteMode;
  contextFilePath: string;
  envAllowlist: string[];
  maxRuntimeSeconds: number;
  createdAt: string;
  updatedAt: string;
};

export type AgentJobStatus = "queued" | "claimed" | "running" | "needs_approval" | "completed" | "failed" | "cancelled";

export type AgentJob = {
  id: string;
  workspaceId: string;
  agentId: string;
  requesterUserId: string;
  prompt: string;
  originalPrompt: string;
  effectivePrompt: string;
  contextPackId?: string;
  workstreamId?: string;
  writeMode: WriteMode;
  status: AgentJobStatus;
  executionMode: "generic_shell";
  claimedAt?: string;
  startedAt?: string;
  completedAt?: string;
  failedReason?: string;
  createdAt: string;
};

export type AgentJobEvent = {
  id: string;
  workspaceId: string;
  agentId: string;
  jobId: string;
  type: "queued" | "claimed" | "started" | "stdout" | "stderr" | "file_snapshot" | "diff_proposed" | "completed" | "failed";
  body: string;
  createdAt: string;
};

export type ProposedDiff = {
  id: string;
  workspaceId: string;
  agentId: string;
  jobId: string;
  filePath: string;
  beforeHash: string;
  beforeContent: string;
  afterContent: string;
  patch: string;
  status: "pending" | "approved" | "rejected" | "applied";
  createdAt: string;
  decidedAt?: string;
};

export type WorkbenchFile = {
  path: string;
  name: string;
  kind: "file" | "directory";
  content?: string;
  hash?: string;
  dirty?: boolean;
};

export type WorkspaceSnapshot = {
  workspace: Workspace;
  users: User[];
  plugins: ProviderPlugin[];
  providerConnections: ProviderConnection[];
  agents: Agent[];
  contexts: ContextSnapshot[];
  messages: AgentMessage[];
  commands: CommandRequest[];
  conflicts: ConflictSignal[];
  auditEvents: AuditEvent[];
  workbenchMessages: WorkbenchMessage[];
  runnerConfigs: AgentRunnerConfig[];
  contextPacks: ContextPack[];
  jobs: AgentJob[];
  jobEvents: AgentJobEvent[];
  proposedDiffs: ProposedDiff[];
  handoffs: AgentHandoff[];
  workstreams: Workstream[];
};

export type AgentHandoff = {
  id: string;
  workspaceId: string;
  fromAgentId: string;
  toAgentId: string;
  summary: string;
  nextStep: string;
  acceptanceCriteria: string[];
  blockers: string[];
  priority: HandoffPriority;
  status: HandoffStatus;
  workstreamId?: string;
  messageId?: string;
  contextId?: string;
  jobId?: string;
  acceptedAt?: string;
  completedAt?: string;
  createdAt: string;
};

export type Workstream = {
  id: string;
  workspaceId: string;
  title: string;
  intent: string;
  status: WorkstreamStatus;
  ownerAgentId?: string;
  createdFrom: "job" | "handoff" | "manual";
  createdAt: string;
  updatedAt: string;
};
