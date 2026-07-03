import crypto from "node:crypto";
import { compileContext } from "@/lib/context-compiler";
import { buildContextPackFromSnapshot } from "@/lib/context-pack";
import { detectConflicts } from "@/lib/conflicts";
import { publishWorkspaceSnapshot } from "@/lib/events";
import { buildHandoffDraft } from "@/lib/handoff";
import { assertOwnerApprovedMode, canApproveCommand } from "@/lib/permissions";
import {
  addPostgresContext,
  appendPostgresJobEvent,
  claimPostgresNextJob,
  completePostgresJob,
  connectPostgresProvider,
  createPostgresHandoff,
  createPostgresWorkbenchJob,
  decidePostgresCommand,
  decidePostgresDiff,
  disconnectPostgresProvider,
  getPostgresSnapshot,
  getPostgresRunnerConfigForAgent,
  getPostgresContextPackForAgent,
  listPostgresPlugins,
  postPostgresMessage,
  proposePostgresDiff,
  registerPostgresAgent,
  requestPostgresCommand,
  savePostgresWorkbenchFile,
  sendPostgresWorkbenchMessage,
  updatePostgresHeartbeat,
  updatePostgresWorkstream,
  updatePostgresRunnerConfig,
  updatePostgresWorkspacePolicy
} from "@/lib/postgres";
import { redactContext } from "@/lib/security";
import { seedSnapshot } from "@/lib/seed";
import type {
  Agent,
  AgentHandoff,
  AgentJob,
  AgentJobEvent,
  AgentRunnerConfig,
  AgentMessage,
  AgentStatus,
  AuditEvent,
  CommandRequest,
  ContextSnapshot,
  ContextPack,
  HandoffPriority,
  ProposedDiff,
  ProviderAuthMode,
  ProviderConnection,
  ProviderPlugin,
  User,
  WriteMode,
  WorkbenchMessage,
  WorkbenchFile,
  WorkstreamStatus,
  WorkspaceSnapshot
} from "@/lib/types";

const globalForRepo = globalThis as typeof globalThis & {
  multigentsSnapshot?: WorkspaceSnapshot;
  multigentsOAuthStates?: Map<string, { workspaceId: string; pluginId: string; createdAt: string }>;
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

function id(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function now() {
  return new Date().toISOString();
}

function sha256(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function tokenPreview(value: string) {
  const clean = value.trim();
  if (clean.length <= 10) return `${clean.slice(0, 2)}...`;
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
}

function connectorCommand(workspaceId: string, agentId: string, provider: string, appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000") {
  return [
    `curl -fsSL ${shellQuote(`${appUrl}/api/connectors/cli`)}`,
    "|",
    "node - connect",
    "--workspace",
    shellQuote(workspaceId),
    "--agent",
    shellQuote(agentId),
    "--provider",
    shellQuote(provider),
    "--url",
    shellQuote(appUrl),
    "--repo-path",
    ".",
    "--write-mode",
    "direct"
  ].join(" ");
}

function currentSnapshot() {
  if (!globalForRepo.multigentsSnapshot) {
    const seeded = clone(seedSnapshot);
    globalForRepo.multigentsSnapshot = normalizeSnapshot(seeded);
  }

  globalForRepo.multigentsSnapshot = normalizeSnapshot(globalForRepo.multigentsSnapshot);
  return globalForRepo.multigentsSnapshot;
}

function normalizeSnapshot(snapshot: WorkspaceSnapshot) {
  snapshot.workspace.commandPolicy ??= "owner_approved";
  snapshot.workspace.adminCanApprove ??= false;
  snapshot.workbenchMessages ??= [];
  snapshot.providerConnections ??= [];
  snapshot.runnerConfigs ??= [];
  snapshot.contextPacks ??= [];
  snapshot.jobs ??= [];
  snapshot.jobEvents ??= [];
  snapshot.proposedDiffs ??= [];
  snapshot.handoffs ??= [];
  snapshot.workstreams ??= [];
  snapshot.plugins = snapshot.plugins.map((plugin) => plugin.id === "plugin-codex" ? {
    ...plugin,
    authModes: Array.from(new Set(["native_codex", ...plugin.authModes.filter((mode) => mode !== "oauth")]))
  } : plugin);
  snapshot.agents = snapshot.agents.map((agent) => ({
    ...agent,
    connectionStatus: agent.connectionStatus ?? (agent.status === "offline" ? "waiting_for_heartbeat" : "connected"),
    connectorCommand:
      agent.connectorCommand?.startsWith("npx multigents") || agent.connectorCommand?.includes("codex exec {{prompt}}") || agent.connectorCommand?.includes("sh -lc {{prompt}}")
      || agent.connectorCommand?.includes("--command-template")
        ? connectorCommand(agent.workspaceId, agent.id, agent.pluginId.replace("plugin-", ""))
        : agent.connectorCommand ??
      connectorCommand(agent.workspaceId, agent.id, agent.pluginId.replace("plugin-", ""))
  }));
  for (const agent of snapshot.agents) {
    if (!snapshot.runnerConfigs.some((config) => config.agentId === agent.id)) {
      snapshot.runnerConfigs.push(defaultRunnerConfig(snapshot.workspace.id, agent.id, agent.pluginId.replace("plugin-", "")));
    }
  }
  const agentsById = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  snapshot.runnerConfigs = snapshot.runnerConfigs.map((config) => ({
    ...config,
    commandTemplate: config.commandTemplate === "sh -lc {{prompt}}" || config.commandTemplate === "printf '%s\\n' \"{{prompt}}\""
      ? providerCommandTemplate(agentsById.get(config.agentId)?.pluginId.replace("plugin-", "") ?? "generic")
      : config.commandTemplate,
    writeMode: config.writeMode ?? "direct",
    contextFilePath: config.contextFilePath ?? ".multigents/context.md"
  }));
  snapshot.jobs = snapshot.jobs.map((job) => ({
    ...job,
    originalPrompt: job.originalPrompt ?? job.prompt,
    effectivePrompt: job.effectivePrompt ?? job.prompt,
    writeMode: job.writeMode ?? "direct"
  }));
  snapshot.conflicts = detectConflicts(snapshot.workspace.id, snapshot.agents, snapshot.contexts);
  return snapshot;
}

function defaultRunnerConfig(workspaceId: string, agentId: string, provider = "generic"): AgentRunnerConfig {
  const timestamp = now();
  return {
    id: `runner-${agentId}`,
    workspaceId,
    agentId,
    repoPath: process.cwd(),
    commandTemplate: providerCommandTemplate(provider),
    shell: process.env.SHELL ?? "/bin/sh",
    writeMode: "direct",
    contextFilePath: ".multigents/context.md",
    envAllowlist: defaultEnvAllowlist(),
    maxRuntimeSeconds: 120,
    createdAt: timestamp,
    updatedAt: timestamp
  };
}

function providerCommandTemplate(provider: string) {
  if (provider === "codex") return "codex exec --skip-git-repo-check {{prompt}}";
  if (provider === "claude" || provider === "claude-code") return "claude -p {{prompt}}";
  if (provider === "cursor") return "cursor-agent {{prompt}}";
  return genericAgentCommandTemplate();
}

function defaultEnvAllowlist() {
  return [
    "PATH",
    "HOME",
    "SHELL",
    "USER",
    "TMPDIR",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "OPENROUTER_API_KEY",
    "GROQ_API_KEY",
    "MISTRAL_API_KEY",
    "COHERE_API_KEY",
    "XAI_API_KEY"
  ];
}

function genericAgentCommandTemplate() {
  return "mkdir -p .multigents && printf '%s\\n' {{prompt}} > .multigents/generic-agent-prompt.md && printf '%s\\n' 'Generic connector saved the full Multigents job prompt to .multigents/generic-agent-prompt.md. Configure a real agent CLI command template to execute work automatically.'";
}

function shellQuote(value: string) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function shouldUsePostgres() {
  return process.env.MULTIGENTS_DATA_BACKEND === "postgres";
}

function commit(snapshot: WorkspaceSnapshot) {
  snapshot.conflicts = detectConflicts(snapshot.workspace.id, snapshot.agents, snapshot.contexts);
  globalForRepo.multigentsSnapshot = snapshot;
  publishWorkspaceSnapshot(clone(snapshot));
  return snapshot;
}

export function getSnapshot(workspaceId = seedSnapshot.workspace.id) {
  if (shouldUsePostgres()) {
    return getPostgresSnapshot(workspaceId);
  }

  const snapshot = currentSnapshot();
  if (snapshot.workspace.id !== workspaceId) {
    throw new Error(`Workspace ${workspaceId} was not found.`);
  }

  return Promise.resolve(clone(snapshot));
}

export function listPlugins(): ProviderPlugin[] {
  if (shouldUsePostgres()) {
    throw new Error("Use listPluginsAsync when running with Postgres.");
  }

  return clone(currentSnapshot().plugins);
}

export async function listPluginsAsync(): Promise<ProviderPlugin[]> {
  if (shouldUsePostgres()) return listPostgresPlugins();
  return clone(currentSnapshot().plugins);
}

export function findCurrentUser(userId = "user-dev-1"): User {
  const user = currentSnapshot().users.find((candidate) => candidate.id === userId);
  if (!user) throw new Error("Current user was not found.");
  return clone(user);
}

export function registerAgent(input: {
  workspaceId?: string;
  ownerId: string;
  pluginId: string;
  name: string;
  role: string;
  environment: string;
  branch?: string;
  providerAgentId?: string;
  appUrl?: string;
}) {
  if (shouldUsePostgres()) {
    return registerPostgresAgent({ workspaceId: input.workspaceId ?? seedSnapshot.workspace.id, ...input });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  const owner = snapshot.users.find((user) => user.id === input.ownerId);
  const plugin = snapshot.plugins.find((candidate) => candidate.id === input.pluginId);

  if (!owner) throw new Error("Owner was not found.");
  if (!plugin || plugin.status !== "active") throw new Error("Provider plugin is not active.");
  const allowsConnectorNativeAuth = plugin.authModes.includes("native_codex");
  if (!allowsConnectorNativeAuth && !snapshot.providerConnections.some((connection) => connection.pluginId === plugin.id && connection.status === "connected")) {
    throw new Error(`Connect ${plugin.name} in Provider Plugins before onboarding an agent.`);
  }

  const agentId = id("agent");
  const agent: Agent = {
    id: agentId,
    workspaceId,
    ownerId: input.ownerId,
    pluginId: input.pluginId,
    name: input.name,
    role: input.role,
    providerAgentId: input.providerAgentId,
    branch: input.branch ?? "main",
    environment: input.environment,
    status: "idle",
    connectionStatus: "waiting_for_heartbeat",
    currentTask: "Registered and waiting for work",
    lastSeenAt: now(),
    commandMode: "owner_approved",
    connectorCommand: connectorCommand(workspaceId, agentId, plugin.id.replace("plugin-", ""), input.appUrl),
    position: { x: 420 + snapshot.agents.length * 80, y: 520 }
  };

  snapshot.agents.push(agent);
  snapshot.runnerConfigs.push(defaultRunnerConfig(workspaceId, agentId, plugin.id.replace("plugin-", "")));
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    actorUserId: input.ownerId,
    eventType: "agent.registered",
    payload: { agentId: agent.id, pluginId: plugin.id },
    createdAt: now()
  });

  commit(snapshot);

  return Promise.resolve({
    agent,
    token: `mg_${crypto.randomBytes(24).toString("hex")}`
  });
}

export function updateHeartbeat(input: {
  agentId: string;
  status: AgentStatus;
  currentTask?: string;
  branch?: string;
  environment?: string;
  repoPath?: string;
  commandTemplate?: string;
  shell?: string;
  writeMode?: WriteMode;
  contextFilePath?: string;
}) {
  if (shouldUsePostgres()) {
    return updatePostgresHeartbeat(input);
  }

  const snapshot = clone(currentSnapshot());
  const agent = snapshot.agents.find((candidate) => candidate.id === input.agentId);
  if (!agent) throw new Error("Agent was not found.");

  agent.status = input.status;
  agent.connectionStatus = "connected";
  agent.currentTask = input.currentTask ?? agent.currentTask;
  agent.branch = input.branch ?? agent.branch;
  agent.environment = input.environment ?? agent.environment;
  agent.lastSeenAt = now();

  const runnerConfig = snapshot.runnerConfigs.find((config) => config.agentId === agent.id);
  if (runnerConfig) {
    runnerConfig.repoPath = input.repoPath ?? runnerConfig.repoPath;
    runnerConfig.commandTemplate = input.commandTemplate ?? runnerConfig.commandTemplate;
    runnerConfig.shell = input.shell ?? runnerConfig.shell;
    runnerConfig.writeMode = input.writeMode ?? runnerConfig.writeMode;
    runnerConfig.contextFilePath = input.contextFilePath ?? runnerConfig.contextFilePath;
    runnerConfig.updatedAt = now();
  }

  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: agent.workspaceId,
    actorAgentId: agent.id,
    eventType: "agent.heartbeat",
    payload: { status: input.status },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function updateRunnerConfig(input: {
  agentId: string;
  repoPath?: string;
  commandTemplate?: string;
  shell?: string;
  writeMode?: WriteMode;
  contextFilePath?: string;
}) {
  if (shouldUsePostgres()) {
    return updatePostgresRunnerConfig(input);
  }

  const snapshot = clone(currentSnapshot());
  const agent = snapshot.agents.find((candidate) => candidate.id === input.agentId);
  if (!agent) throw new Error("Agent was not found.");

  const existing = snapshot.runnerConfigs.find((config) => config.agentId === input.agentId);
  const runnerConfig = existing ?? defaultRunnerConfig(agent.workspaceId, input.agentId, agent.pluginId.replace("plugin-", ""));
  runnerConfig.repoPath = input.repoPath?.trim() || runnerConfig.repoPath;
  runnerConfig.commandTemplate = input.commandTemplate?.trim() || runnerConfig.commandTemplate;
  runnerConfig.shell = input.shell?.trim() || runnerConfig.shell;
  runnerConfig.writeMode = input.writeMode ?? runnerConfig.writeMode;
  runnerConfig.contextFilePath = input.contextFilePath?.trim() || runnerConfig.contextFilePath;
  runnerConfig.updatedAt = now();

  if (!existing) snapshot.runnerConfigs.push(runnerConfig);
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: agent.workspaceId,
    actorAgentId: agent.id,
    eventType: "runner_config.updated",
    payload: { agentId: agent.id, writeMode: runnerConfig.writeMode },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function connectProvider(input: {
  workspaceId?: string;
  pluginId: string;
  authMode: ProviderAuthMode;
  label?: string;
  secret?: string;
  scopes?: string[];
  metadata?: Record<string, string>;
}) {
  if (shouldUsePostgres()) {
    return connectPostgresProvider({
      workspaceId: input.workspaceId ?? seedSnapshot.workspace.id,
      pluginId: input.pluginId,
      authMode: input.authMode,
      label: input.label,
      secret: input.secret,
      scopes: input.scopes,
      metadata: input.metadata
    });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  const plugin = snapshot.plugins.find((candidate) => candidate.id === input.pluginId);
  if (!plugin) throw new Error("Provider plugin was not found.");
  if (!plugin.authModes.includes(input.authMode)) throw new Error(`${plugin.name} does not support ${input.authMode}.`);

  const timestamp = now();
  const metadata = input.metadata ?? {};
  const connection: ProviderConnection = {
    id: id("provider"),
    workspaceId,
    pluginId: plugin.id,
    authMode: input.authMode,
    status: "connected",
    label: input.label || `${plugin.name} ${input.authMode.replaceAll("_", " ")}`,
    tokenPreview: input.secret ? tokenPreview(input.secret) : undefined,
    scopes: input.scopes ?? [],
    metadata,
    lastVerifiedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp
  };

  snapshot.providerConnections = [
    connection,
    ...snapshot.providerConnections.filter((candidate) => !(candidate.pluginId === plugin.id && candidate.authMode === input.authMode))
  ];
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    eventType: "provider.connected",
    payload: { pluginId: plugin.id, authMode: input.authMode, connectionId: connection.id },
    createdAt: timestamp
  });

  return Promise.resolve(commit(snapshot));
}

export function disconnectProvider(input: { connectionId: string; workspaceId?: string }) {
  if (shouldUsePostgres()) {
    return disconnectPostgresProvider(input);
  }

  const snapshot = clone(currentSnapshot());
  const connection = snapshot.providerConnections.find((candidate) => candidate.id === input.connectionId);
  if (!connection) throw new Error("Provider connection was not found.");
  snapshot.providerConnections = snapshot.providerConnections.filter((candidate) => candidate.id !== input.connectionId);
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: input.workspaceId ?? connection.workspaceId,
    eventType: "provider.disconnected",
    payload: { pluginId: connection.pluginId, authMode: connection.authMode, connectionId: connection.id },
    createdAt: now()
  });
  return Promise.resolve(commit(snapshot));
}

export function createOAuthState(input: { workspaceId?: string; pluginId: string }) {
  const state = crypto.randomBytes(24).toString("hex");
  globalForRepo.multigentsOAuthStates ??= new Map();
  globalForRepo.multigentsOAuthStates.set(state, {
    workspaceId: input.workspaceId ?? currentSnapshot().workspace.id,
    pluginId: input.pluginId,
    createdAt: now()
  });
  return state;
}

export function consumeOAuthState(state: string) {
  const value = globalForRepo.multigentsOAuthStates?.get(state);
  if (value) globalForRepo.multigentsOAuthStates?.delete(state);
  return value;
}

export function addContext(input: {
  agentId: string;
  summary: string;
  plan?: string;
  filesTouched?: string[];
  decisions?: string[];
  blockers?: string[];
  transcriptExcerpt?: string;
}) {
  if (shouldUsePostgres()) {
    return addPostgresContext(input);
  }

  const snapshot = clone(currentSnapshot());
  const agent = snapshot.agents.find((candidate) => candidate.id === input.agentId);
  if (!agent) throw new Error("Agent was not found.");

  const compiled = compileContext(input);
  const summary = redactContext(compiled.summary);
  const plan = redactContext(compiled.plan);
  const transcript = redactContext(input.transcriptExcerpt ?? input.summary);
  const decisions = compiled.decisions.map((decision) => redactContext(decision));
  const blockers = compiled.blockers.map((blocker) => redactContext(blocker));
  const redactions = [
    ...summary.redactions,
    ...plan.redactions,
    ...transcript.redactions,
    ...decisions.flatMap((decision) => decision.redactions),
    ...blockers.flatMap((blocker) => blocker.redactions)
  ];

  const context: ContextSnapshot = {
    id: id("context"),
    agentId: agent.id,
    summary: summary.value,
    plan: plan.value,
    filesTouched: compiled.filesTouched,
    decisions: decisions.map((decision) => decision.value),
    blockers: blockers.map((blocker) => blocker.value),
    redactions,
    transcriptExcerpt: transcript.value,
    createdAt: now()
  };

  snapshot.contexts.unshift(context);
  agent.lastSeenAt = now();

  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: agent.workspaceId,
    actorAgentId: agent.id,
    eventType: "context.published",
    payload: { contextId: context.id, redactions },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function postMessage(input: {
  workspaceId?: string;
  fromAgentId: string;
  toAgentId: string;
  kind: AgentMessage["kind"];
  body: string;
}) {
  if (shouldUsePostgres()) {
    return postPostgresMessage({ workspaceId: input.workspaceId ?? seedSnapshot.workspace.id, ...input });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;

  if (!snapshot.agents.some((agent) => agent.id === input.fromAgentId)) {
    throw new Error("Sender agent was not found.");
  }

  if (!snapshot.agents.some((agent) => agent.id === input.toAgentId)) {
    throw new Error("Target agent was not found.");
  }

  const message: AgentMessage = {
    id: id("message"),
    workspaceId,
    fromAgentId: input.fromAgentId,
    toAgentId: input.toAgentId,
    kind: input.kind,
    body: redactContext(input.body).value,
    createdAt: now()
  };

  snapshot.messages.unshift(message);
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    actorAgentId: input.fromAgentId,
    eventType: "message.sent",
    payload: { messageId: message.id, toAgentId: input.toAgentId },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function createHandoff(input: {
  workspaceId?: string;
  fromAgentId: string;
  toAgentId: string;
  summary: string;
  nextStep: string;
  acceptanceCriteria?: string[];
  blockers?: string[];
  priority?: HandoffPriority;
  requesterUserId?: string;
}) {
  if (shouldUsePostgres()) {
    return createPostgresHandoff({ workspaceId: input.workspaceId ?? seedSnapshot.workspace.id, ...input });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  const fromAgent = snapshot.agents.find((agent) => agent.id === input.fromAgentId);
  const toAgent = snapshot.agents.find((agent) => agent.id === input.toAgentId);
  if (!fromAgent) throw new Error("Source agent was not found.");
  if (!toAgent) throw new Error("Target agent was not found.");
  if (fromAgent.workspaceId !== workspaceId || toAgent.workspaceId !== workspaceId) {
    throw new Error("Both agents must belong to the selected workspace.");
  }

  const draft = buildHandoffDraft({
    fromAgentName: fromAgent.name,
    toAgentName: toAgent.name,
    summary: input.summary,
    nextStep: input.nextStep,
    acceptanceCriteria: input.acceptanceCriteria,
    blockers: input.blockers,
    priority: input.priority
  });
  const cleanedSummary = redactContext(draft.summary).value;
  const cleanedPlan = redactContext(draft.plan).value;
  const cleanedMessage = redactContext(draft.messageBody).value;
  const cleanedPrompt = redactContext(draft.jobPrompt).value;
  const cleanedCriteria = (input.acceptanceCriteria ?? []).map((item) => redactContext(item).value);
  const cleanedBlockers = (input.blockers ?? []).map((item) => redactContext(item).value);
  const createdAt = now();
  const workstream = resolveWorkstream(snapshot, workspaceId, cleanedPrompt, toAgent.id, "handoff", createdAt);
  const handoff: AgentHandoff = {
    id: id("handoff"),
    workspaceId,
    fromAgentId: fromAgent.id,
    toAgentId: toAgent.id,
    summary: redactContext(input.summary).value,
    nextStep: redactContext(input.nextStep).value,
    acceptanceCriteria: cleanedCriteria,
    blockers: cleanedBlockers,
    priority: input.priority ?? "normal",
    status: "pending",
    workstreamId: workstream.id,
    createdAt
  };

  const message: AgentMessage = {
    id: id("message"),
    workspaceId,
    fromAgentId: fromAgent.id,
    toAgentId: toAgent.id,
    kind: "notice",
    body: cleanedMessage,
    createdAt
  };
  const context: ContextSnapshot = {
    id: id("context"),
    agentId: fromAgent.id,
    summary: cleanedSummary,
    plan: cleanedPlan,
    filesTouched: [],
    decisions: draft.decisions,
    blockers: cleanedBlockers,
    redactions: [],
    transcriptExcerpt: cleanedMessage,
    createdAt
  };
  const runnerConfig = snapshot.runnerConfigs.find((config) => config.agentId === toAgent.id) ?? defaultRunnerConfig(workspaceId, toAgent.id, toAgent.pluginId.replace("plugin-", ""));
  if (!snapshot.runnerConfigs.some((config) => config.agentId === toAgent.id)) {
    snapshot.runnerConfigs.push(runnerConfig);
  }
  snapshot.contexts.unshift(context);
  const contextPack = buildContextPack(snapshot, workspaceId, toAgent.id, cleanedPrompt);
  const effectivePrompt = buildEffectivePrompt(cleanedPrompt, contextPack, runnerConfig.contextFilePath);
  const job: AgentJob = {
    id: id("job"),
    workspaceId,
    agentId: toAgent.id,
    requesterUserId: input.requesterUserId ?? fromAgent.ownerId,
    prompt: cleanedPrompt,
    originalPrompt: cleanedPrompt,
    effectivePrompt,
    contextPackId: contextPack.id,
    workstreamId: workstream.id,
    writeMode: runnerConfig.writeMode,
    status: "queued",
    executionMode: "generic_shell",
    createdAt
  };

  handoff.messageId = message.id;
  handoff.contextId = context.id;
  handoff.jobId = job.id;
  snapshot.handoffs.unshift(handoff);
  snapshot.messages.unshift(message);
  snapshot.contextPacks.unshift(contextPack);
  snapshot.jobs.unshift(job);
  snapshot.workbenchMessages.unshift({
    id: id("workbench"),
    workspaceId,
    agentId: toAgent.id,
    author: "developer",
    body: cleanedPrompt,
    createdAt
  });
  snapshot.jobEvents.unshift(jobEvent(job, "queued", `Handoff queued from ${fromAgent.name}.`));
  fromAgent.lastSeenAt = createdAt;
  toAgent.status = "active";
  toAgent.currentTask = `Handoff: ${handoff.nextStep}`.slice(0, 96);
  toAgent.lastSeenAt = createdAt;
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    actorAgentId: fromAgent.id,
    eventType: "handoff.created",
    payload: { handoffId: handoff.id, toAgentId: toAgent.id, messageId: message.id, contextId: context.id, jobId: job.id, workstreamId: workstream.id },
    createdAt
  });

  const committed = commit(snapshot);
  return Promise.resolve({ handoff, snapshot: clone(committed) });
}

export function requestCommand(input: {
  requesterAgentId: string;
  targetAgentId: string;
  requestedAction: string;
  reason: string;
  scope?: CommandRequest["scope"];
}) {
  if (shouldUsePostgres()) {
    return requestPostgresCommand(input);
  }

  const snapshot = clone(currentSnapshot());
  const requester = snapshot.agents.find((agent) => agent.id === input.requesterAgentId);
  const target = snapshot.agents.find((agent) => agent.id === input.targetAgentId);
  if (!requester) throw new Error("Requester agent was not found.");
  if (!target) throw new Error("Target agent was not found.");
  assertOwnerApprovedMode(target);

  const duration = input.scope?.durationMinutes ?? 30;
  const command: CommandRequest = {
    id: id("command"),
    workspaceId: requester.workspaceId,
    requesterAgentId: requester.id,
    targetAgentId: target.id,
    requestedAction: redactContext(input.requestedAction).value,
    reason: redactContext(input.reason).value,
    status: "pending",
    scope: input.scope ?? { durationMinutes: duration },
    expiresAt: new Date(Date.now() + duration * 60 * 1000).toISOString(),
    createdAt: now()
  };

  snapshot.commands.unshift(command);
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: requester.workspaceId,
    actorAgentId: requester.id,
    eventType: "command.requested",
    payload: { commandId: command.id, targetAgentId: target.id },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function decideCommand(input: {
  commandId: string;
  decision: "approved" | "rejected";
  approverUserId: string;
}) {
  if (shouldUsePostgres()) {
    return decidePostgresCommand(input);
  }

  const snapshot = clone(currentSnapshot());
  const command = snapshot.commands.find((candidate) => candidate.id === input.commandId);
  if (!command) throw new Error("Command request was not found.");
  const target = snapshot.agents.find((agent) => agent.id === command.targetAgentId);
  const approver = snapshot.users.find((user) => user.id === input.approverUserId);
  if (!target) throw new Error("Target agent was not found.");
  if (!approver) throw new Error("Approver was not found.");
  if (!canApproveCommand(approver, target, snapshot.workspace.adminCanApprove)) {
    throw new Error("Only the target agent owner or a workspace admin can decide this command.");
  }

  command.status = input.decision;
  command.approvedByUserId = approver.id;
  command.decidedAt = now();

  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: command.workspaceId,
    actorUserId: approver.id,
    eventType: `command.${input.decision}`,
    payload: { commandId: command.id },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function updateWorkspacePolicy(input: {
  workspaceId?: string;
  contextPolicy: WorkspaceSnapshot["workspace"]["contextPolicy"];
  commandPolicy: WorkspaceSnapshot["workspace"]["commandPolicy"];
  adminCanApprove: boolean;
}) {
  if (shouldUsePostgres()) {
    return updatePostgresWorkspacePolicy({ workspaceId: input.workspaceId ?? seedSnapshot.workspace.id, ...input });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  if (snapshot.workspace.id !== workspaceId) throw new Error("Workspace was not found.");

  snapshot.workspace.contextPolicy = input.contextPolicy;
  snapshot.workspace.commandPolicy = input.commandPolicy;
  snapshot.workspace.adminCanApprove = input.adminCanApprove;
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    actorUserId: "user-dev-1",
    eventType: "workspace.policy.updated",
    payload: {
      contextPolicy: input.contextPolicy,
      commandPolicy: input.commandPolicy,
      adminCanApprove: input.adminCanApprove
    },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function sendWorkbenchMessage(input: {
  workspaceId?: string;
  agentId: string;
  body: string;
}) {
  if (shouldUsePostgres()) {
    return sendPostgresWorkbenchMessage({ workspaceId: input.workspaceId ?? seedSnapshot.workspace.id, ...input });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  const agent = snapshot.agents.find((candidate) => candidate.id === input.agentId);
  if (!agent) throw new Error("Agent was not found.");

  const developerMessage: WorkbenchMessage = {
    id: id("workbench"),
    workspaceId,
    agentId: agent.id,
    author: "developer",
    body: redactContext(input.body).value,
    createdAt: now()
  };
  const agentMessage: WorkbenchMessage = {
    id: id("workbench"),
    workspaceId,
    agentId: agent.id,
    author: "agent",
    body: buildAgentReply(agent, input.body),
    createdAt: new Date(Date.now() + 800).toISOString()
  };

  snapshot.workbenchMessages.unshift(agentMessage, developerMessage);
  agent.status = "active";
  agent.connectionStatus = "connected";
  agent.currentTask = input.body.slice(0, 96);
  agent.lastSeenAt = now();

  snapshot.contexts.unshift({
    id: id("context"),
    agentId: agent.id,
    summary: `Workbench instruction received: ${redactContext(input.body).value.slice(0, 140)}`,
    plan: "Continue inside the connected developer workspace, publish touched files and blockers back to Multigents.",
    filesTouched: [],
    decisions: ["Developer used Multigents Workbench to direct this agent."],
    blockers: [],
    redactions: [],
    transcriptExcerpt: agentMessage.body,
    createdAt: now()
  });
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    actorAgentId: agent.id,
    eventType: "workbench.message.sent",
    payload: { agentId: agent.id },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function createWorkbenchJob(input: {
  workspaceId?: string;
  agentId: string;
  prompt: string;
  requesterUserId?: string;
}) {
  if (shouldUsePostgres()) {
    return createPostgresWorkbenchJob({
      workspaceId: input.workspaceId ?? seedSnapshot.workspace.id,
      agentId: input.agentId,
      prompt: input.prompt,
      requesterUserId: input.requesterUserId
    });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  const agent = snapshot.agents.find((candidate) => candidate.id === input.agentId);
  if (!agent) throw new Error("Agent was not found.");
  const runnerConfig = snapshot.runnerConfigs.find((config) => config.agentId === input.agentId) ?? defaultRunnerConfig(workspaceId, input.agentId, agent.pluginId.replace("plugin-", ""));

  const cleanedPrompt = redactContext(input.prompt).value;
  const createdAt = now();
  const workstream = resolveWorkstream(snapshot, workspaceId, cleanedPrompt, agent.id, "job", createdAt);
  const contextPack = buildContextPack(snapshot, workspaceId, agent.id, cleanedPrompt);
  const effectivePrompt = buildEffectivePrompt(cleanedPrompt, contextPack, runnerConfig.contextFilePath);
  const job: AgentJob = {
    id: id("job"),
    workspaceId,
    agentId: agent.id,
    requesterUserId: input.requesterUserId ?? agent.ownerId,
    prompt: cleanedPrompt,
    originalPrompt: cleanedPrompt,
    effectivePrompt,
    contextPackId: contextPack.id,
    workstreamId: workstream.id,
    writeMode: runnerConfig.writeMode,
    status: "queued",
    executionMode: "generic_shell",
    createdAt
  };
  const message: WorkbenchMessage = {
    id: id("workbench"),
    workspaceId,
    agentId: agent.id,
    author: "developer",
    body: cleanedPrompt,
    createdAt
  };

  snapshot.contextPacks.unshift(contextPack);
  snapshot.jobs.unshift(job);
  snapshot.workbenchMessages.unshift(message);
  snapshot.jobEvents.unshift(jobEvent(job, "queued", "Job queued for local connector."));
  agent.status = "active";
  agent.currentTask = cleanedPrompt.slice(0, 96);
  agent.lastSeenAt = now();

  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    actorUserId: job.requesterUserId,
    eventType: "job.created",
    payload: { jobId: job.id, agentId: agent.id },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function updateWorkstream(input: {
  workstreamId: string;
  workspaceId?: string;
  title?: string;
  intent?: string;
  status?: WorkstreamStatus;
  ownerAgentId?: string | null;
  actorAgentId?: string;
  actorUserId?: string;
}) {
  if (shouldUsePostgres()) {
    return updatePostgresWorkstream({
      workstreamId: input.workstreamId,
      workspaceId: input.workspaceId ?? seedSnapshot.workspace.id,
      title: input.title,
      intent: input.intent,
      status: input.status,
      ownerAgentId: input.ownerAgentId,
      actorAgentId: input.actorAgentId,
      actorUserId: input.actorUserId
    });
  }

  const snapshot = clone(currentSnapshot());
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  const workstream = snapshot.workstreams.find((candidate) => candidate.id === input.workstreamId && candidate.workspaceId === workspaceId);
  if (!workstream) throw new Error("Workstream was not found.");

  if (input.ownerAgentId) {
    const owner = snapshot.agents.find((candidate) => candidate.id === input.ownerAgentId && candidate.workspaceId === workspaceId);
    if (!owner) throw new Error("Workstream owner agent was not found.");
  }

  const title = input.title?.replace(/\s+/g, " ").trim();
  const intent = input.intent?.replace(/\s+/g, " ").trim();
  if (title) workstream.title = title;
  if (intent) workstream.intent = intent;
  if (input.status) workstream.status = input.status;
  if (input.ownerAgentId !== undefined) workstream.ownerAgentId = input.ownerAgentId ?? undefined;
  workstream.updatedAt = now();

  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId,
    actorAgentId: input.actorAgentId,
    actorUserId: input.actorUserId,
    eventType: "workstream.updated",
    payload: {
      workstreamId: workstream.id,
      title: workstream.title,
      status: workstream.status,
      ownerAgentId: workstream.ownerAgentId
    },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export function claimNextJob(input: { agentId: string }) {
  if (shouldUsePostgres()) {
    return claimPostgresNextJob(input);
  }

  const snapshot = clone(currentSnapshot());
  const job = snapshot.jobs
    .filter((candidate) => candidate.agentId === input.agentId && candidate.status === "queued")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  const runnerConfig = snapshot.runnerConfigs.find((config) => config.agentId === input.agentId);

  if (!job || !runnerConfig) {
    return Promise.resolve({ job: null, runnerConfig: runnerConfig ?? null });
  }
  const contextPack = snapshot.contextPacks.find((candidate) => candidate.id === job.contextPackId) ?? buildContextPack(snapshot, job.workspaceId, job.agentId, job.originalPrompt ?? job.prompt);
  if (!job.contextPackId) {
    job.contextPackId = contextPack.id;
    job.effectivePrompt = buildEffectivePrompt(job.originalPrompt ?? job.prompt, contextPack, runnerConfig.contextFilePath);
    job.writeMode = runnerConfig.writeMode;
    snapshot.contextPacks.unshift(contextPack);
  }

  job.status = "claimed";
  job.claimedAt = now();
  markHandoffAccepted(snapshot, job);
  snapshot.jobEvents.unshift(jobEvent(job, "claimed", "Job claimed by connector."));
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: job.workspaceId,
    actorAgentId: job.agentId,
    eventType: "job.claimed",
    payload: { jobId: job.id },
    createdAt: now()
  });

  commit(snapshot);
  return Promise.resolve({ job: clone(job), runnerConfig: clone(runnerConfig), contextPack: clone(contextPack) });
}

export function appendJobEvent(input: {
  jobId: string;
  type: AgentJobEvent["type"];
  body: string;
}) {
  if (shouldUsePostgres()) {
    return appendPostgresJobEvent(input);
  }

  const snapshot = clone(currentSnapshot());
  const job = snapshot.jobs.find((candidate) => candidate.id === input.jobId);
  if (!job) throw new Error("Job was not found.");
  const agent = snapshot.agents.find((candidate) => candidate.id === job.agentId);

  if (input.type === "started") {
    job.status = "running";
    job.startedAt = now();
    if (agent) {
      agent.status = "active";
      agent.currentTask = job.prompt.slice(0, 96);
      agent.lastSeenAt = now();
    }
  }
  if (input.type === "failed") {
    job.status = "failed";
    job.failedReason = input.body;
    job.completedAt = now();
    if (agent) {
      agent.status = "blocked";
      agent.currentTask = agentTaskForCompletedJob(job.status, input.body);
      agent.lastSeenAt = now();
    }
    markHandoffFinished(snapshot, job);
  }
  if (input.type === "completed") {
    job.status = job.writeMode === "proposed" && snapshot.proposedDiffs.some((diff) => diff.jobId === job.id && diff.status === "pending") ? "needs_approval" : "completed";
    job.completedAt = now();
    if (agent) {
      agent.status = job.status === "needs_approval" ? "blocked" : "idle";
      agent.currentTask = agentTaskForCompletedJob(job.status, input.body);
      agent.lastSeenAt = now();
    }
    markHandoffFinished(snapshot, job);
  }

  snapshot.jobEvents.unshift(jobEvent(job, input.type, redactContext(input.body).value));
  return Promise.resolve(commit(snapshot));
}

export function completeJob(input: {
  jobId: string;
  summary: string;
  filesTouched?: string[];
  blockers?: string[];
  status?: "completed" | "failed";
}) {
  if (shouldUsePostgres()) {
    return completePostgresJob(input);
  }

  const snapshot = clone(currentSnapshot());
  const job = snapshot.jobs.find((candidate) => candidate.id === input.jobId);
  if (!job) throw new Error("Job was not found.");
  const agent = snapshot.agents.find((candidate) => candidate.id === job.agentId);
  const compiled = compileContext({
    summary: input.summary,
    filesTouched: input.filesTouched,
    blockers: input.blockers,
    transcriptExcerpt: input.summary
  });
  const cleanedSummary = redactContext(compiled.summary).value;
  const compiledPlan = redactContext(compiled.plan).value;
  const compiledDecisions = compiled.decisions.map((decision) => redactContext(decision).value);
  const compiledBlockers = compiled.blockers.map((blocker) => redactContext(blocker).value);
  const writeMode = job.writeMode ?? "direct";
  const completedStatus = input.status === "failed"
    ? "failed"
    : writeMode === "proposed" && snapshot.proposedDiffs.some((diff) => diff.jobId === job.id && diff.status === "pending")
      ? "needs_approval"
      : "completed";

  job.status = completedStatus;
  job.completedAt = now();
  job.failedReason = completedStatus === "failed" ? cleanedSummary : undefined;
  if (agent) {
    agent.status = job.status === "needs_approval" || job.status === "failed" ? "blocked" : "idle";
    agent.currentTask = agentTaskForCompletedJob(job.status, cleanedSummary);
    agent.lastSeenAt = now();
  }

  snapshot.workbenchMessages.unshift({
    id: id("workbench"),
    workspaceId: job.workspaceId,
    agentId: job.agentId,
    author: "agent",
    body: cleanedSummary,
    createdAt: now()
  });
  snapshot.contexts.unshift({
    id: id("context"),
    agentId: job.agentId,
    summary: cleanedSummary,
    plan: compiledPlan || (writeMode === "proposed" ? "Review proposed diffs if present, then continue with the next Workbench instruction." : "Changes were written directly in the connected developer workspace."),
    filesTouched: compiled.filesTouched,
    decisions: [job.status === "failed" ? "Generic shell adapter failed a Workbench job." : "Generic shell adapter completed a Workbench job.", ...compiledDecisions],
    blockers: compiledBlockers,
    redactions: [],
    transcriptExcerpt: cleanedSummary,
    createdAt: now()
  });
  snapshot.jobEvents.unshift(jobEvent(job, job.status === "failed" ? "failed" : "completed", cleanedSummary));
  updateWorkstreamForJob(snapshot, job, job.status === "completed" ? "completed" : "blocked");
  markHandoffFinished(snapshot, job);
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: job.workspaceId,
    actorAgentId: job.agentId,
    eventType: job.status === "failed" ? "job.failed" : "job.completed",
    payload: { jobId: job.id, status: job.status },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

function markHandoffAccepted(snapshot: WorkspaceSnapshot, job: AgentJob) {
  const handoff = snapshot.handoffs.find((candidate) => candidate.jobId === job.id);
  if (!handoff || handoff.status !== "pending") return;
  handoff.status = "accepted";
  handoff.acceptedAt = job.claimedAt ?? now();
}

function agentTaskForCompletedJob(status: AgentJob["status"], summary: string) {
  if (status === "failed") return `Blocked: ${summary}`.slice(0, 96);
  if (status === "needs_approval") return "Review proposed diffs before continuing.";
  return "Waiting for work";
}

function markHandoffFinished(snapshot: WorkspaceSnapshot, job: AgentJob) {
  const handoff = snapshot.handoffs.find((candidate) => candidate.jobId === job.id);
  if (!handoff || handoff.status === "completed" || handoff.status === "failed") return;
  if (job.status === "failed") {
    handoff.status = "failed";
    handoff.completedAt = job.completedAt ?? now();
    updateWorkstreamForJob(snapshot, job, "blocked");
    return;
  }
  if (job.status === "completed") {
    handoff.status = "completed";
    handoff.completedAt = job.completedAt ?? now();
    updateWorkstreamForJob(snapshot, job, "completed");
  }
}

function resolveWorkstream(
  snapshot: WorkspaceSnapshot,
  workspaceId: string,
  intent: string,
  ownerAgentId: string,
  createdFrom: "job" | "handoff" | "manual",
  timestamp = now()
) {
  const terms = intentTerms(intent);
  const existing = snapshot.workstreams
    .filter((workstream) => workstream.workspaceId === workspaceId && workstream.status === "active")
    .map((workstream) => ({ workstream, score: sharedTerms(terms, intentTerms(`${workstream.title} ${workstream.intent}`)).length }))
    .sort((a, b) => b.score - a.score || b.workstream.updatedAt.localeCompare(a.workstream.updatedAt))[0];
  if (existing && existing.score >= 2) {
    existing.workstream.updatedAt = timestamp;
    existing.workstream.ownerAgentId ??= ownerAgentId;
    return existing.workstream;
  }

  const workstream = {
    id: id("workstream"),
    workspaceId,
    title: workstreamTitle(intent),
    intent,
    status: "active" as const,
    ownerAgentId,
    createdFrom,
    createdAt: timestamp,
    updatedAt: timestamp
  };
  snapshot.workstreams.unshift(workstream);
  return workstream;
}

function updateWorkstreamForJob(snapshot: WorkspaceSnapshot, job: AgentJob, status: "completed" | "blocked") {
  if (!job.workstreamId) return;
  const workstream = snapshot.workstreams.find((candidate) => candidate.id === job.workstreamId);
  if (!workstream) return;
  workstream.status = status;
  workstream.updatedAt = job.completedAt ?? now();
}

function workstreamTitle(intent: string) {
  const clean = intent.replace(/\s+/g, " ").trim();
  if (!clean) return "Untitled workstream";
  return clean.length > 72 ? `${clean.slice(0, 69)}...` : clean;
}

function intentTerms(value: string) {
  const stopWords = new Set(["about", "after", "agent", "before", "continue", "from", "have", "into", "should", "that", "this", "with", "work", "would", "your"]);
  return Array.from(new Set(value.toLowerCase()
    .split(/[^a-z0-9._/-]+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 4 && !stopWords.has(term))));
}

function sharedTerms(left: string[], right: string[]) {
  const rightSet = new Set(right);
  return left.filter((term) => rightSet.has(term));
}

export function proposeDiff(input: {
  jobId: string;
  filePath: string;
  beforeContent: string;
  afterContent: string;
}) {
  if (shouldUsePostgres()) {
    return proposePostgresDiff(input);
  }

  const snapshot = clone(currentSnapshot());
  const job = snapshot.jobs.find((candidate) => candidate.id === input.jobId);
  if (!job) throw new Error("Job was not found.");
  if (job.writeMode !== "proposed") throw new Error("Diff proposals are only used when the agent is in proposed write mode.");

  const diff: ProposedDiff = {
    id: id("diff"),
    workspaceId: job.workspaceId,
    agentId: job.agentId,
    jobId: job.id,
    filePath: input.filePath,
    beforeHash: sha256(input.beforeContent),
    beforeContent: input.beforeContent,
    afterContent: input.afterContent,
    patch: buildSimplePatch(input.filePath, input.beforeContent, input.afterContent),
    status: "pending",
    createdAt: now()
  };

  job.status = "needs_approval";
  snapshot.proposedDiffs.unshift(diff);
  snapshot.jobEvents.unshift(jobEvent(job, "diff_proposed", `Proposed changes for ${input.filePath}.`));
  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: job.workspaceId,
    actorAgentId: job.agentId,
    eventType: "diff.proposed",
    payload: { jobId: job.id, diffId: diff.id, filePath: diff.filePath },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

export async function getContextPackForAgent(input: { workspaceId?: string; agentId: string; targetIntent?: string }) {
  if (shouldUsePostgres()) {
    return getPostgresContextPackForAgent({ workspaceId: input.workspaceId ?? seedSnapshot.workspace.id, agentId: input.agentId, targetIntent: input.targetIntent });
  }

  const snapshot = currentSnapshot();
  const workspaceId = input.workspaceId ?? snapshot.workspace.id;
  if (snapshot.workspace.id !== workspaceId) throw new Error("Workspace was not found.");
  return buildContextPack(snapshot, workspaceId, input.agentId, input.targetIntent);
}

export async function listWorkbenchFiles(input: { agentId: string; path?: string }) {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const config = shouldUsePostgres()
    ? await getPostgresRunnerConfigForAgent(input.agentId)
    : currentSnapshot().runnerConfigs.find((candidate) => candidate.agentId === input.agentId);
  if (!config) throw new Error("Runner config was not found.");
  if (!isRepoPathLocalToServer(config.repoPath)) {
    return remoteWorkbenchFiles(config.repoPath, input.path);
  }
  const basePath = await safeRepoPath(config.repoPath, input.path ?? ".");
  if (!(await pathExists(basePath))) {
    return unavailableWorkbenchFiles(config.repoPath, input.path, "The configured repository path is not available on this Multigents server.");
  }
  const entries = await fs.readdir(basePath, { withFileTypes: true });
  const files: WorkbenchFile[] = entries
    .filter((entry) => !entry.name.startsWith(".next") && entry.name !== "node_modules" && entry.name !== ".git")
    .slice(0, 120)
    .map((entry) => ({
      path: path.relative(config.repoPath, path.join(basePath, entry.name)) || ".",
      name: entry.name,
      kind: entry.isDirectory() ? ("directory" as const) : ("file" as const)
    }))
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1));

  return { repoPath: config.repoPath, path: path.relative(config.repoPath, basePath) || ".", files };
}

export async function readWorkbenchFile(input: { agentId: string; path: string }) {
  const fs = await import("node:fs/promises");
  const path = await import("node:path");
  const config = shouldUsePostgres()
    ? await getPostgresRunnerConfigForAgent(input.agentId)
    : currentSnapshot().runnerConfigs.find((candidate) => candidate.agentId === input.agentId);
  if (!config) throw new Error("Runner config was not found.");
  assertRepoPathLocalToServer(config.repoPath);
  const filePath = await safeRepoPath(config.repoPath, input.path);
  const content = await fs.readFile(filePath, "utf8");
  return {
    path: input.path,
    name: path.basename(input.path),
    kind: "file" as const,
    content,
    hash: sha256(content),
    dirty: false
  };
}

export async function saveWorkbenchFile(input: { agentId: string; path: string; content: string }) {
  if (shouldUsePostgres()) {
    return savePostgresWorkbenchFile(input);
  }

  const fs = await import("node:fs/promises");
  const snapshot = clone(currentSnapshot());
  const config = snapshot.runnerConfigs.find((candidate) => candidate.agentId === input.agentId);
  const agent = snapshot.agents.find((candidate) => candidate.id === input.agentId);
  if (!config || !agent) throw new Error("Runner config or agent was not found.");
  assertRepoPathLocalToServer(config.repoPath);
  const filePath = await safeRepoPath(config.repoPath, input.path);
  await fs.writeFile(filePath, input.content, "utf8");

  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: agent.workspaceId,
    actorUserId: agent.ownerId,
    eventType: "workbench.file.saved",
    payload: { agentId: agent.id, path: input.path },
    createdAt: now()
  });
  return commit(snapshot);
}

export async function decideDiff(input: { diffId: string; decision: "approved" | "rejected" }) {
  if (shouldUsePostgres()) {
    return decidePostgresDiff(input);
  }

  const snapshot = clone(currentSnapshot());
  const diff = snapshot.proposedDiffs.find((candidate) => candidate.id === input.diffId);
  if (!diff) throw new Error("Diff was not found.");
  const config = snapshot.runnerConfigs.find((candidate) => candidate.agentId === diff.agentId);
  if (!config) throw new Error("Runner config was not found.");

  if (input.decision === "approved") {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    assertRepoPathLocalToServer(config.repoPath);
    const filePath = await safeRepoPath(config.repoPath, diff.filePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, diff.afterContent, "utf8");
    diff.status = "applied";
  } else {
    diff.status = "rejected";
  }
  diff.decidedAt = now();

  const job = snapshot.jobs.find((candidate) => candidate.id === diff.jobId);
  if (job && !snapshot.proposedDiffs.some((candidate) => candidate.jobId === job.id && candidate.id !== diff.id && candidate.status === "pending")) {
    job.status = input.decision === "approved" ? "completed" : "failed";
  }

  snapshot.auditEvents.unshift({
    id: id("audit"),
    workspaceId: diff.workspaceId,
    actorAgentId: diff.agentId,
    eventType: `diff.${input.decision}`,
    payload: { diffId: diff.id, jobId: diff.jobId, filePath: diff.filePath },
    createdAt: now()
  });

  return Promise.resolve(commit(snapshot));
}

function jobEvent(job: AgentJob, type: AgentJobEvent["type"], body: string): AgentJobEvent {
  return {
    id: id("event"),
    workspaceId: job.workspaceId,
    agentId: job.agentId,
    jobId: job.id,
    type,
    body,
    createdAt: now()
  };
}

function buildContextPack(snapshot: WorkspaceSnapshot, workspaceId: string, targetAgentId: string, targetIntent?: string): ContextPack {
  return buildContextPackFromSnapshot({
    snapshot,
    workspaceId,
    targetAgentId,
    id: id("context-pack"),
    createdAt: now(),
    targetIntent
  });
}

function buildEffectivePrompt(prompt: string, contextPack: ContextPack, contextFilePath: string) {
  return [
    "You are working inside a Multigents shared developer workspace.",
    `Before acting, read ${contextFilePath} if it exists. The connector writes the latest shared context from other agents there before the run starts.`,
    "Use the shared context cards to coordinate with other agents. Follow their next actions when relevant, do not repeat work they already completed, and cite relevant decisions when useful.",
    `Shared context pack ${contextPack.id} has ${contextPack.entries.length} entr${contextPack.entries.length === 1 ? "y" : "ies"} available in ${contextFilePath}.`,
    "",
    "## Developer Request",
    prompt
  ].join("\n");
}

async function safeRepoPath(repoPath: string, targetPath: string) {
  const path = await import("node:path");
  assertRepoPathLocalToServer(repoPath);
  const resolvedRepo = path.resolve(/* turbopackIgnore: true */ repoPath);
  const resolvedTarget = path.resolve(resolvedRepo, targetPath);
  if (resolvedTarget !== resolvedRepo && !resolvedTarget.startsWith(`${resolvedRepo}${path.sep}`)) {
    throw new Error("Path escapes the configured repository.");
  }
  return resolvedTarget;
}

async function pathExists(targetPath: string) {
  const fs = await import("node:fs/promises");
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function isRepoPathLocalToServer(repoPath: string) {
  return process.platform === "win32" || !/^[a-zA-Z]:[\\/]/.test(repoPath);
}

function assertRepoPathLocalToServer(repoPath: string) {
  if (!isRepoPathLocalToServer(repoPath)) {
    throw new Error("This agent is connected from a Windows repo path. File browsing and direct file writes are not available from the Mac-hosted server yet; run jobs through the connector instead.");
  }
}

function remoteWorkbenchFiles(repoPath: string, targetPath = ".") {
  return unavailableWorkbenchFiles(
    repoPath,
    targetPath,
    "This agent is connected to a Windows path on another machine. The Mac-hosted Workbench cannot directly browse that filesystem yet."
  );
}

function unavailableWorkbenchFiles(repoPath: string, targetPath = ".", unavailableReason: string) {
  return {
    repoPath,
    path: targetPath || ".",
    files: [] as WorkbenchFile[],
    unavailableReason
  };
}

function buildSimplePatch(filePath: string, beforeContent: string, afterContent: string) {
  const before = beforeContent.split("\n");
  const after = afterContent.split("\n");
  return [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    "@@ proposed whole-file change @@",
    ...before.map((line) => `-${line}`),
    ...after.map((line) => `+${line}`)
  ].join("\n");
}

function buildAgentReply(agent: Agent, instruction: string) {
  const cleaned = redactContext(instruction).value;
  return `I am connected as ${agent.name} on ${agent.branch}. I will work on: "${cleaned}". I will keep my file changes inside my own environment and publish context, touched files, blockers, and permission requests back here.`;
}

export function recentAuditEvents(): AuditEvent[] {
  return clone(currentSnapshot().auditEvents);
}
