import crypto from "node:crypto";
import pg from "pg";
import { compileContext } from "@/lib/context-compiler";
import { buildContextPackFromSnapshot } from "@/lib/context-pack";
import { detectConflicts } from "@/lib/conflicts";
import { publishWorkspaceSnapshot } from "@/lib/events";
import { buildHandoffDraft } from "@/lib/handoff";
import { assertOwnerApprovedMode, canApproveCommand } from "@/lib/permissions";
import { redactContext } from "@/lib/security";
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
  HandoffStatus,
  ProposedDiff,
  ProviderAuthMode,
  ProviderConnection,
  ProviderPlugin,
  User,
  WriteMode,
  WorkbenchMessage,
  Workspace,
  Workstream,
  WorkstreamStatus,
  WorkspaceSnapshot
} from "@/lib/types";

const { Pool } = pg;

let pool: pg.Pool | undefined;

function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is required when MULTIGENTS_DATA_BACKEND=postgres.");
  }

  pool ??= new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}

function id(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function now() {
  return new Date().toISOString();
}

function tokenHash(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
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

function defaultRunnerConfig(workspaceId: string, agentId: string, provider = "generic"): AgentRunnerConfig {
  const timestamp = now();
  return {
    id: `runner-${agentId}`,
    workspaceId,
    agentId,
    repoPath: process.env.MULTIGENTS_DEFAULT_REPO_PATH ?? process.cwd(),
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

export async function getPostgresSnapshot(workspaceId: string): Promise<WorkspaceSnapshot> {
  const db = getPool();
  const [workspaceResult, usersResult, pluginsResult, providerConnectionsResult, agentsResult] = await Promise.all([
    db.query("SELECT * FROM workspaces WHERE id = $1", [workspaceId]),
    db.query("SELECT * FROM users ORDER BY created_at ASC"),
    db.query("SELECT * FROM provider_plugins ORDER BY created_at ASC"),
    db.query("SELECT * FROM provider_connections WHERE workspace_id = $1 ORDER BY created_at DESC", [workspaceId]).catch(() => ({ rows: [] })),
    db.query("SELECT * FROM agents WHERE workspace_id = $1 ORDER BY created_at ASC", [workspaceId])
  ]);

  if (!workspaceResult.rows[0]) throw new Error(`Workspace ${workspaceId} was not found.`);

  const agentIds = agentsResult.rows.map((row) => row.id);
  const [contextsResult, messagesResult, commandsResult, auditResult, workbenchResult, runnerResult, packsResult, jobsResult, jobEventsResult, diffsResult, handoffsResult, workstreamsResult] = await Promise.all([
    agentIds.length
      ? db.query("SELECT * FROM context_snapshots WHERE agent_id = ANY($1::text[]) ORDER BY created_at DESC", [agentIds])
      : Promise.resolve({ rows: [] }),
    db.query("SELECT * FROM messages WHERE workspace_id = $1 ORDER BY created_at DESC", [workspaceId]),
    db.query("SELECT * FROM command_requests WHERE workspace_id = $1 ORDER BY created_at DESC", [workspaceId]),
    db.query("SELECT * FROM audit_events WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100", [workspaceId]),
    db.query("SELECT * FROM workbench_messages WHERE workspace_id = $1 ORDER BY created_at DESC", [workspaceId]),
    db.query("SELECT * FROM agent_runner_configs WHERE workspace_id = $1 ORDER BY created_at ASC", [workspaceId]),
    db.query("SELECT * FROM context_packs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100", [workspaceId]).catch(() => ({ rows: [] })),
    db.query("SELECT * FROM agent_jobs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100", [workspaceId]),
    db.query("SELECT * FROM agent_job_events WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 300", [workspaceId]),
    db.query("SELECT * FROM proposed_diffs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100", [workspaceId]),
    db.query("SELECT * FROM handoffs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100", [workspaceId]).catch(() => ({ rows: [] })),
    db.query("SELECT * FROM workstreams WHERE workspace_id = $1 ORDER BY updated_at DESC LIMIT 100", [workspaceId]).catch(() => ({ rows: [] }))
  ]);

  const workspace = mapWorkspace(workspaceResult.rows[0]);
  const users = usersResult.rows.map(mapUser);
  const plugins = pluginsResult.rows.map(mapPlugin);
  const agents = agentsResult.rows.map((row, index) => mapAgent(row, index));
  const contexts = contextsResult.rows.map(mapContext);

  const runnerConfigs = runnerResult.rows.map(mapRunnerConfig);
  for (const agent of agents) {
    if (!runnerConfigs.some((config) => config.agentId === agent.id)) {
      runnerConfigs.push(defaultRunnerConfig(workspace.id, agent.id, agent.pluginId.replace("plugin-", "")));
    }
  }

  return {
    workspace,
    users,
    plugins,
    providerConnections: providerConnectionsResult.rows.map(mapProviderConnection),
    agents,
    contexts,
    messages: messagesResult.rows.map(mapMessage),
    commands: commandsResult.rows.map(mapCommand),
    conflicts: detectConflicts(workspace.id, agents, contexts),
    auditEvents: auditResult.rows.map(mapAudit),
    workbenchMessages: workbenchResult.rows.map(mapWorkbenchMessage),
    runnerConfigs,
    contextPacks: packsResult.rows.map(mapContextPack),
    jobs: jobsResult.rows.map(mapJob),
    jobEvents: jobEventsResult.rows.map(mapJobEvent),
    proposedDiffs: diffsResult.rows.map(mapProposedDiff),
    handoffs: handoffsResult.rows.map(mapHandoff),
    workstreams: workstreamsResult.rows.map(mapWorkstream)
  };
}

export async function listPostgresPlugins(): Promise<ProviderPlugin[]> {
  const result = await getPool().query("SELECT * FROM provider_plugins ORDER BY created_at ASC");
  return result.rows.map(mapPlugin);
}

export async function connectPostgresProvider(input: {
  workspaceId: string;
  pluginId: string;
  authMode: ProviderAuthMode;
  label?: string;
  secret?: string;
  scopes?: string[];
  metadata?: Record<string, string>;
}) {
  const db = getPool();
  const pluginResult = await db.query("SELECT * FROM provider_plugins WHERE id = $1", [input.pluginId]);
  const plugin = pluginResult.rows[0] ? mapPlugin(pluginResult.rows[0]) : null;
  if (!plugin) throw new Error("Provider plugin was not found.");
  if (!plugin.authModes.includes(input.authMode)) throw new Error(`${plugin.name} does not support ${input.authMode}.`);

  const connectionId = id("provider");
  await db.query(
    `INSERT INTO provider_connections
     (id, workspace_id, plugin_id, auth_mode, status, label, token_preview, secret_hash, scopes, metadata, last_verified_at)
     VALUES ($1,$2,$3,$4,'connected',$5,$6,$7,$8,$9,now())`,
    [
      connectionId,
      input.workspaceId,
      input.pluginId,
      input.authMode,
      input.label || `${plugin.name} ${input.authMode.replaceAll("_", " ")}`,
      input.secret ? tokenPreview(input.secret) : null,
      input.secret ? sha256(input.secret) : null,
      input.scopes ?? [],
      JSON.stringify(input.metadata ?? {})
    ]
  );
  await insertAudit(input.workspaceId, {
    eventType: "provider.connected",
    payload: { pluginId: input.pluginId, authMode: input.authMode, connectionId }
  });
  return snapshotAndPublish(input.workspaceId);
}

export async function disconnectPostgresProvider(input: { workspaceId?: string; connectionId: string }) {
  const db = getPool();
  const result = await db.query("DELETE FROM provider_connections WHERE id = $1 RETURNING *", [input.connectionId]);
  const connection = result.rows[0];
  if (!connection) throw new Error("Provider connection was not found.");
  await insertAudit(input.workspaceId ?? connection.workspace_id, {
    eventType: "provider.disconnected",
    payload: { pluginId: connection.plugin_id, authMode: connection.auth_mode, connectionId: input.connectionId }
  });
  return snapshotAndPublish(input.workspaceId ?? connection.workspace_id);
}

export async function registerPostgresAgent(input: {
  workspaceId: string;
  ownerId: string;
  pluginId: string;
  name: string;
  role: string;
  environment: string;
  branch?: string;
  providerAgentId?: string;
  appUrl?: string;
}) {
  const db = getPool();
  const plugin = await db.query("SELECT * FROM provider_plugins WHERE id = $1 AND status = 'active'", [input.pluginId]);
  const owner = await db.query("SELECT * FROM users WHERE id = $1", [input.ownerId]);
  if (!plugin.rows[0]) throw new Error("Provider plugin is not active.");
  if (!owner.rows[0]) throw new Error("Owner was not found.");
  const pluginValue = mapPlugin(plugin.rows[0]);
  const connection = await db.query("SELECT 1 FROM provider_connections WHERE workspace_id = $1 AND plugin_id = $2 AND status = 'connected' LIMIT 1", [input.workspaceId, input.pluginId]);
  if (!pluginValue.authModes.includes("native_codex") && !connection.rows[0]) throw new Error("Connect this provider in Provider Plugins before onboarding an agent.");

  const agent: Agent = {
    id: id("agent"),
    workspaceId: input.workspaceId,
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
    connectorCommand: "",
    position: { x: 420, y: 520 }
  };
  agent.connectorCommand = connectorCommand(agent.workspaceId, agent.id, agent.pluginId.replace("plugin-", ""), input.appUrl);
  const token = `mg_${crypto.randomBytes(24).toString("hex")}`;

  await db.query("BEGIN");
  try {
    await db.query(
      `INSERT INTO agents
       (id, workspace_id, owner_id, plugin_id, name, role, provider_agent_id, branch, environment, status, connection_status, current_task, last_seen_at, command_mode, connector_command)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        agent.id,
        agent.workspaceId,
        agent.ownerId,
        agent.pluginId,
        agent.name,
        agent.role,
        agent.providerAgentId,
        agent.branch,
        agent.environment,
        agent.status,
        agent.connectionStatus,
        agent.currentTask,
        agent.lastSeenAt,
        agent.commandMode,
        agent.connectorCommand
      ]
    );
    await db.query(
      "INSERT INTO agent_sessions (id, agent_id, token_hash, scopes) VALUES ($1,$2,$3,$4)",
      [id("session"), agent.id, tokenHash(token), ["heartbeat", "context", "message", "command_request"]]
    );
    await upsertRunnerConfig(agent.workspaceId, agent.id, {
      commandTemplate: providerCommandTemplate(agent.pluginId.replace("plugin-", ""))
    });
    await insertAudit(input.workspaceId, { actorUserId: input.ownerId, eventType: "agent.registered", payload: { agentId: agent.id, pluginId: agent.pluginId } });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return { agent, token };
}

export async function updatePostgresHeartbeat(input: {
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
  const db = getPool();
  const agentResult = await db.query("SELECT * FROM agents WHERE id = $1", [input.agentId]);
  const agent = agentResult.rows[0];
  if (!agent) throw new Error("Agent was not found.");

  await db.query(
    `UPDATE agents
     SET status = $2,
         current_task = COALESCE($3, current_task),
         branch = COALESCE($4, branch),
         environment = COALESCE($5, environment),
         last_seen_at = now(),
         connection_status = 'connected'
     WHERE id = $1`,
    [input.agentId, input.status, input.currentTask, input.branch, input.environment]
  );
  if (input.repoPath || input.commandTemplate || input.shell || input.writeMode || input.contextFilePath) {
    await upsertRunnerConfig(agent.workspace_id, input.agentId, {
      repoPath: input.repoPath,
      commandTemplate: input.commandTemplate,
      shell: input.shell,
      writeMode: input.writeMode,
      contextFilePath: input.contextFilePath
    });
  }
  await insertAudit(agent.workspace_id, { actorAgentId: input.agentId, eventType: "agent.heartbeat", payload: { status: input.status } });
  return getPostgresSnapshot(agent.workspace_id);
}

export async function updatePostgresRunnerConfig(input: {
  agentId: string;
  repoPath?: string;
  commandTemplate?: string;
  shell?: string;
  writeMode?: WriteMode;
  contextFilePath?: string;
}) {
  const agentResult = await getPool().query("SELECT * FROM agents WHERE id = $1", [input.agentId]);
  const agent = agentResult.rows[0];
  if (!agent) throw new Error("Agent was not found.");

  await upsertRunnerConfig(agent.workspace_id, input.agentId, {
    repoPath: input.repoPath?.trim() || undefined,
    commandTemplate: input.commandTemplate?.trim() || undefined,
    shell: input.shell?.trim() || undefined,
    writeMode: input.writeMode,
    contextFilePath: input.contextFilePath?.trim() || undefined
  });
  await insertAudit(agent.workspace_id, {
    actorAgentId: input.agentId,
    eventType: "runner_config.updated",
    payload: { agentId: input.agentId, writeMode: input.writeMode }
  });
  return getPostgresSnapshot(agent.workspace_id);
}

export async function addPostgresContext(input: {
  agentId: string;
  summary: string;
  plan?: string;
  filesTouched?: string[];
  decisions?: string[];
  blockers?: string[];
  transcriptExcerpt?: string;
}) {
  const db = getPool();
  const agentResult = await db.query("SELECT * FROM agents WHERE id = $1", [input.agentId]);
  const agent = agentResult.rows[0];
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
  const contextId = id("context");

  await db.query(
    `INSERT INTO context_snapshots
     (id, agent_id, summary, plan, files_touched, decisions, blockers, redactions, transcript_excerpt)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      contextId,
      input.agentId,
      summary.value,
      plan.value,
      compiled.filesTouched,
      decisions.map((decision) => decision.value),
      blockers.map((blocker) => blocker.value),
      JSON.stringify(redactions),
      transcript.value
    ]
  );
  await insertAudit(agent.workspace_id, { actorAgentId: input.agentId, eventType: "context.published", payload: { contextId, redactions } });
  return getPostgresSnapshot(agent.workspace_id);
}

export async function postPostgresMessage(input: {
  workspaceId: string;
  fromAgentId: string;
  toAgentId: string;
  kind: AgentMessage["kind"];
  body: string;
}) {
  const db = getPool();
  const messageId = id("message");
  await db.query(
    "INSERT INTO messages (id, workspace_id, from_agent_id, to_agent_id, kind, body) VALUES ($1,$2,$3,$4,$5,$6)",
    [messageId, input.workspaceId, input.fromAgentId, input.toAgentId, input.kind, redactContext(input.body).value]
  );
  await insertAudit(input.workspaceId, {
    actorAgentId: input.fromAgentId,
    eventType: "message.sent",
    payload: { messageId, toAgentId: input.toAgentId }
  });
  return getPostgresSnapshot(input.workspaceId);
}

export async function createPostgresHandoff(input: {
  workspaceId: string;
  fromAgentId: string;
  toAgentId: string;
  summary: string;
  nextStep: string;
  acceptanceCriteria?: string[];
  blockers?: string[];
  priority?: HandoffPriority;
  requesterUserId?: string;
}): Promise<{ handoff: AgentHandoff; snapshot: WorkspaceSnapshot }> {
  const db = getPool();
  const snapshot = await getSnapshotForAgents(input.fromAgentId, input.toAgentId);
  const fromAgent = snapshot.agents.find((agent) => agent.id === input.fromAgentId);
  const toAgent = snapshot.agents.find((agent) => agent.id === input.toAgentId);
  if (!fromAgent) throw new Error("Source agent was not found.");
  if (!toAgent) throw new Error("Target agent was not found.");
  if (fromAgent.workspaceId !== input.workspaceId || toAgent.workspaceId !== input.workspaceId) {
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
  const messageId = id("message");
  const contextId = id("context");
  const jobId = id("job");
  const handoff: AgentHandoff = {
    id: id("handoff"),
    workspaceId: input.workspaceId,
    fromAgentId: fromAgent.id,
    toAgentId: toAgent.id,
    summary: redactContext(input.summary).value,
    nextStep: redactContext(input.nextStep).value,
    acceptanceCriteria: (input.acceptanceCriteria ?? []).map((item) => redactContext(item).value),
    blockers: (input.blockers ?? []).map((item) => redactContext(item).value),
    priority: input.priority ?? "normal",
    status: "pending",
    messageId,
    contextId,
    jobId,
    createdAt: now()
  };
  const cleanedSummary = redactContext(draft.summary).value;
  const cleanedPlan = redactContext(draft.plan).value;
  const cleanedMessage = redactContext(draft.messageBody).value;
  const cleanedPrompt = redactContext(draft.jobPrompt).value;
  const cleanedBlockers = (input.blockers ?? []).map((item) => redactContext(item).value);
  const workstream = await resolvePostgresWorkstream(input.workspaceId, cleanedPrompt, toAgent.id, "handoff");
  handoff.workstreamId = workstream.id;

  await db.query(
    "INSERT INTO messages (id, workspace_id, from_agent_id, to_agent_id, kind, body) VALUES ($1,$2,$3,$4,'notice',$5)",
    [messageId, input.workspaceId, fromAgent.id, toAgent.id, cleanedMessage]
  );
  await db.query(
    `INSERT INTO context_snapshots
     (id, agent_id, summary, plan, files_touched, decisions, blockers, redactions, transcript_excerpt)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [
      contextId,
      fromAgent.id,
      cleanedSummary,
      cleanedPlan,
      [],
      draft.decisions,
      cleanedBlockers,
      JSON.stringify([]),
      cleanedMessage
    ]
  );

  const runnerConfig = await upsertRunnerConfig(input.workspaceId, toAgent.id);
  const contextPack = await createPostgresContextPack(input.workspaceId, toAgent.id, cleanedPrompt);
  const effectivePrompt = buildEffectivePrompt(cleanedPrompt, contextPack, runnerConfig.contextFilePath);
  await db.query(
    `INSERT INTO agent_jobs
     (id, workspace_id, agent_id, requester_user_id, prompt, original_prompt, effective_prompt, context_pack_id, workstream_id, write_mode, status, execution_mode)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'queued','generic_shell')`,
    [jobId, input.workspaceId, toAgent.id, input.requesterUserId ?? fromAgent.ownerId, cleanedPrompt, cleanedPrompt, effectivePrompt, contextPack.id, workstream.id, runnerConfig.writeMode]
  );
  await db.query(
    `INSERT INTO handoffs
     (id, workspace_id, from_agent_id, to_agent_id, summary, next_step, acceptance_criteria, blockers, priority, status, workstream_id, message_id, context_id, job_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11,$12,$13)`,
    [
      handoff.id,
      input.workspaceId,
      fromAgent.id,
      toAgent.id,
      handoff.summary,
      handoff.nextStep,
      handoff.acceptanceCriteria,
      handoff.blockers,
      handoff.priority,
      workstream.id,
      messageId,
      contextId,
      jobId
    ]
  );
  await db.query(
    "INSERT INTO workbench_messages (id, workspace_id, agent_id, author, body) VALUES ($1,$2,$3,'developer',$4)",
    [id("workbench"), input.workspaceId, toAgent.id, cleanedPrompt]
  );
  await insertPostgresJobEvent(jobId, input.workspaceId, toAgent.id, "queued", `Handoff queued from ${fromAgent.name}.`);
  await db.query(
    "UPDATE agents SET last_seen_at = now() WHERE id = $1",
    [fromAgent.id]
  );
  await db.query(
    "UPDATE agents SET status = 'active', current_task = $2, last_seen_at = now() WHERE id = $1",
    [toAgent.id, `Handoff: ${handoff.nextStep}`.slice(0, 96)]
  );
  await insertAudit(input.workspaceId, {
    actorAgentId: fromAgent.id,
    eventType: "handoff.created",
    payload: { handoffId: handoff.id, toAgentId: toAgent.id, messageId, contextId, jobId }
  });

  return { handoff, snapshot: await snapshotAndPublish(input.workspaceId) };
}

export async function requestPostgresCommand(input: {
  requesterAgentId: string;
  targetAgentId: string;
  requestedAction: string;
  reason: string;
  scope?: CommandRequest["scope"];
}) {
  const snapshot = await getSnapshotForAgents(input.requesterAgentId, input.targetAgentId);
  const requester = snapshot.agents.find((agent) => agent.id === input.requesterAgentId);
  const target = snapshot.agents.find((agent) => agent.id === input.targetAgentId);
  if (!requester || !target) throw new Error("Requester or target agent was not found.");
  assertOwnerApprovedMode(target);

  const duration = input.scope?.durationMinutes ?? 30;
  const commandId = id("command");
  await getPool().query(
    `INSERT INTO command_requests
     (id, workspace_id, requester_agent_id, target_agent_id, requested_action, reason, scope, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      commandId,
      requester.workspaceId,
      requester.id,
      target.id,
      redactContext(input.requestedAction).value,
      redactContext(input.reason).value,
      JSON.stringify(input.scope ?? { durationMinutes: duration }),
      new Date(Date.now() + duration * 60 * 1000).toISOString()
    ]
  );
  await insertAudit(requester.workspaceId, { actorAgentId: requester.id, eventType: "command.requested", payload: { commandId, targetAgentId: target.id } });
  return getPostgresSnapshot(requester.workspaceId);
}

export async function decidePostgresCommand(input: {
  commandId: string;
  decision: "approved" | "rejected";
  approverUserId: string;
}) {
  const db = getPool();
  const commandResult = await db.query("SELECT * FROM command_requests WHERE id = $1", [input.commandId]);
  const command = commandResult.rows[0];
  if (!command) throw new Error("Command request was not found.");

  const snapshot = await getPostgresSnapshot(command.workspace_id);
  const target = snapshot.agents.find((agent) => agent.id === command.target_agent_id);
  const approver = snapshot.users.find((user) => user.id === input.approverUserId);
  if (!target || !approver) throw new Error("Target agent or approver was not found.");
  if (!canApproveCommand(approver, target, snapshot.workspace.adminCanApprove)) {
    throw new Error("Only the target agent owner or a workspace admin can decide this command.");
  }

  await db.query(
    "UPDATE command_requests SET status = $2, approved_by_user_id = $3, decided_at = now() WHERE id = $1",
    [input.commandId, input.decision, input.approverUserId]
  );
  await insertAudit(command.workspace_id, { actorUserId: input.approverUserId, eventType: `command.${input.decision}`, payload: { commandId: input.commandId } });
  return getPostgresSnapshot(command.workspace_id);
}

export async function updatePostgresWorkspacePolicy(input: {
  workspaceId: string;
  contextPolicy: Workspace["contextPolicy"];
  commandPolicy: Workspace["commandPolicy"];
  adminCanApprove: boolean;
}) {
  const db = getPool();
  await db.query(
    "UPDATE workspaces SET context_policy = $2, command_policy = $3, admin_can_approve = $4 WHERE id = $1",
    [input.workspaceId, input.contextPolicy, input.commandPolicy, input.adminCanApprove]
  );
  await insertAudit(input.workspaceId, {
    eventType: "workspace.policy.updated",
    payload: {
      contextPolicy: input.contextPolicy,
      commandPolicy: input.commandPolicy,
      adminCanApprove: input.adminCanApprove
    }
  });
  return getPostgresSnapshot(input.workspaceId);
}

export async function sendPostgresWorkbenchMessage(input: {
  workspaceId: string;
  agentId: string;
  body: string;
}) {
  const db = getPool();
  const agentResult = await db.query("SELECT * FROM agents WHERE id = $1", [input.agentId]);
  const agentRow = agentResult.rows[0];
  if (!agentRow) throw new Error("Agent was not found.");
  const agent = mapAgent(agentRow);
  const developerBody = redactContext(input.body).value;
  const agentBody = `I am connected as ${agent.name} on ${agent.branch}. I will work on: "${developerBody}". I will keep my file changes inside my own environment and publish context, touched files, blockers, and permission requests back here.`;
  const developerMessageId = id("workbench");
  const agentMessageId = id("workbench");

  await db.query("BEGIN");
  try {
    await db.query(
      "INSERT INTO workbench_messages (id, workspace_id, agent_id, author, body) VALUES ($1,$2,$3,$4,$5), ($6,$2,$3,$7,$8)",
      [developerMessageId, input.workspaceId, input.agentId, "developer", developerBody, agentMessageId, "agent", agentBody]
    );
    await db.query(
      "UPDATE agents SET status = 'active', connection_status = 'connected', current_task = $2, last_seen_at = now() WHERE id = $1",
      [input.agentId, developerBody.slice(0, 96)]
    );
    await db.query(
      `INSERT INTO context_snapshots
       (id, agent_id, summary, plan, files_touched, decisions, blockers, redactions, transcript_excerpt)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id("context"),
        input.agentId,
        `Workbench instruction received: ${developerBody.slice(0, 140)}`,
        "Continue inside the connected developer workspace, publish touched files and blockers back to Multigents.",
        [],
        ["Developer used Multigents Workbench to direct this agent."],
        [],
        JSON.stringify([]),
        agentBody
      ]
    );
    await insertAudit(input.workspaceId, { actorAgentId: input.agentId, eventType: "workbench.message.sent", payload: { agentId: input.agentId } });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return getPostgresSnapshot(input.workspaceId);
}

export async function createPostgresWorkbenchJob(input: {
  workspaceId: string;
  agentId: string;
  prompt: string;
  requesterUserId?: string;
}) {
  const db = getPool();
  const agentResult = await db.query("SELECT * FROM agents WHERE id = $1", [input.agentId]);
  const agent = agentResult.rows[0];
  if (!agent) throw new Error("Agent was not found.");

  const cleanedPrompt = redactContext(input.prompt).value;
  const runnerConfig = await upsertRunnerConfig(input.workspaceId, input.agentId);
  const workstream = await resolvePostgresWorkstream(input.workspaceId, cleanedPrompt, input.agentId, "job");
  const contextPack = await createPostgresContextPack(input.workspaceId, input.agentId, cleanedPrompt);
  const effectivePrompt = buildEffectivePrompt(cleanedPrompt, contextPack, runnerConfig.contextFilePath);
  const jobId = id("job");
  await db.query("BEGIN");
  try {
    await db.query(
      `INSERT INTO agent_jobs
       (id, workspace_id, agent_id, requester_user_id, prompt, original_prompt, effective_prompt, context_pack_id, workstream_id, write_mode, status, execution_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'queued','generic_shell')`,
      [jobId, input.workspaceId, input.agentId, input.requesterUserId ?? agent.owner_id, cleanedPrompt, cleanedPrompt, effectivePrompt, contextPack.id, workstream.id, runnerConfig.writeMode]
    );
    await db.query(
      "INSERT INTO workbench_messages (id, workspace_id, agent_id, author, body) VALUES ($1,$2,$3,'developer',$4)",
      [id("workbench"), input.workspaceId, input.agentId, cleanedPrompt]
    );
    await insertPostgresJobEvent(jobId, input.workspaceId, input.agentId, "queued", "Job queued for local connector.");
    await db.query(
      "UPDATE agents SET status = 'active', current_task = $2, last_seen_at = now() WHERE id = $1",
      [input.agentId, cleanedPrompt.slice(0, 96)]
    );
    await insertAudit(input.workspaceId, {
      actorUserId: input.requesterUserId ?? agent.owner_id,
      eventType: "job.created",
      payload: { jobId, agentId: input.agentId, workstreamId: workstream.id }
    });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return snapshotAndPublish(input.workspaceId);
}

export async function updatePostgresWorkstream(input: {
  workstreamId: string;
  workspaceId: string;
  title?: string;
  intent?: string;
  status?: WorkstreamStatus;
  ownerAgentId?: string | null;
  actorAgentId?: string;
  actorUserId?: string;
}) {
  const db = getPool();
  const existing = await db.query("SELECT * FROM workstreams WHERE id = $1 AND workspace_id = $2", [input.workstreamId, input.workspaceId]);
  if (!existing.rows[0]) throw new Error("Workstream was not found.");

  if (input.ownerAgentId) {
    const owner = await db.query("SELECT id FROM agents WHERE id = $1 AND workspace_id = $2", [input.ownerAgentId, input.workspaceId]);
    if (!owner.rows[0]) throw new Error("Workstream owner agent was not found.");
  }

  const current = mapWorkstream(existing.rows[0]);
  const title = input.title?.replace(/\s+/g, " ").trim() || current.title;
  const intent = input.intent?.replace(/\s+/g, " ").trim() || current.intent;
  const status = input.status ?? current.status;
  const ownerAgentId = input.ownerAgentId === undefined ? current.ownerAgentId ?? null : input.ownerAgentId;

  await db.query("BEGIN");
  try {
    await db.query(
      `UPDATE workstreams
       SET title = $3, intent = $4, status = $5, owner_agent_id = $6, updated_at = now()
       WHERE id = $1 AND workspace_id = $2`,
      [input.workstreamId, input.workspaceId, title, intent, status, ownerAgentId]
    );
    await insertAudit(input.workspaceId, {
      actorAgentId: input.actorAgentId,
      actorUserId: input.actorUserId,
      eventType: "workstream.updated",
      payload: { workstreamId: input.workstreamId, title, status, ownerAgentId }
    });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return snapshotAndPublish(input.workspaceId);
}

export async function claimPostgresNextJob(input: { agentId: string }) {
  const db = getPool();
  const agentResult = await db.query("SELECT * FROM agents WHERE id = $1", [input.agentId]);
  const agent = agentResult.rows[0];
  if (!agent) throw new Error("Agent was not found.");
  const runnerConfig = await upsertRunnerConfig(agent.workspace_id, input.agentId);
  let contextPack: ContextPack | null = null;

  let claimedJob: AgentJob | null = null;
  await db.query("BEGIN");
  try {
    const jobResult = await db.query(
      `SELECT * FROM agent_jobs
       WHERE agent_id = $1 AND status = 'queued'
       ORDER BY created_at ASC
       LIMIT 1
       FOR UPDATE`,
      [input.agentId]
    );
    const job = jobResult.rows[0];
    if (job) {
      const originalPrompt = (job.original_prompt as string | null) ?? (job.prompt as string);
      contextPack = job.context_pack_id ? await getPostgresContextPackById(job.context_pack_id) : await createPostgresContextPack(agent.workspace_id, input.agentId, originalPrompt);
      const effectivePrompt = (job.effective_prompt as string | null) ?? buildEffectivePrompt(originalPrompt, contextPack, runnerConfig.contextFilePath);
      const updateResult = await db.query(
        "UPDATE agent_jobs SET status = 'claimed', claimed_at = now(), original_prompt = COALESCE(original_prompt, $2), effective_prompt = COALESCE(effective_prompt, $3), context_pack_id = COALESCE(context_pack_id, $4), write_mode = COALESCE(write_mode, $5) WHERE id = $1 RETURNING *",
        [job.id, originalPrompt, effectivePrompt, contextPack.id, runnerConfig.writeMode]
      );
      claimedJob = mapJob(updateResult.rows[0]);
      await db.query("UPDATE handoffs SET status = 'accepted', accepted_at = COALESCE(accepted_at, now()) WHERE job_id = $1 AND status = 'pending'", [claimedJob.id]);
      await insertPostgresJobEvent(claimedJob.id, claimedJob.workspaceId, claimedJob.agentId, "claimed", "Job claimed by connector.");
      await insertAudit(claimedJob.workspaceId, {
        actorAgentId: claimedJob.agentId,
        eventType: "job.claimed",
        payload: { jobId: claimedJob.id }
      });
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  if (claimedJob) {
    await snapshotAndPublish(claimedJob.workspaceId);
  }
  return { job: claimedJob, runnerConfig, contextPack };
}

export async function appendPostgresJobEvent(input: {
  jobId: string;
  type: AgentJobEvent["type"];
  body: string;
}) {
  const db = getPool();
  const jobResult = await db.query("SELECT * FROM agent_jobs WHERE id = $1", [input.jobId]);
  const job = jobResult.rows[0];
  if (!job) throw new Error("Job was not found.");

  const body = redactContext(input.body).value;
  await db.query("BEGIN");
  try {
    if (input.type === "started") {
      await db.query("UPDATE agent_jobs SET status = 'running', started_at = now() WHERE id = $1", [input.jobId]);
      await db.query(
        "UPDATE agents SET status = 'active', current_task = $2, last_seen_at = now() WHERE id = $1",
        [job.agent_id, job.prompt.slice(0, 96)]
      );
    }
    if (input.type === "failed") {
      await db.query("UPDATE agent_jobs SET status = 'failed', failed_reason = $2, completed_at = now() WHERE id = $1", [input.jobId, body]);
      await db.query("UPDATE handoffs SET status = 'failed', completed_at = COALESCE(completed_at, now()) WHERE job_id = $1 AND status NOT IN ('completed','failed')", [input.jobId]);
      await updatePostgresWorkstreamForJob(job, "blocked");
      await db.query("UPDATE agents SET status = 'blocked', current_task = $2, last_seen_at = now() WHERE id = $1", [job.agent_id, agentTaskForCompletedJob("failed", body)]);
    }
    if (input.type === "completed") {
      const writeMode = ((job.write_mode as WriteMode | null) ?? "direct");
      const status = writeMode === "proposed" && await jobHasPendingDiff(input.jobId) ? "needs_approval" : "completed";
      await db.query("UPDATE agent_jobs SET status = $2, completed_at = now() WHERE id = $1", [input.jobId, status]);
      if (status === "completed") {
        await db.query("UPDATE handoffs SET status = 'completed', completed_at = COALESCE(completed_at, now()) WHERE job_id = $1 AND status NOT IN ('completed','failed')", [input.jobId]);
        await updatePostgresWorkstreamForJob(job, "completed");
      }
      await db.query("UPDATE agents SET status = $2, current_task = $3, last_seen_at = now() WHERE id = $1", [
        job.agent_id,
        status === "needs_approval" ? "blocked" : "idle",
        agentTaskForCompletedJob(status, body)
      ]);
    }
    await insertPostgresJobEvent(input.jobId, job.workspace_id, job.agent_id, input.type, body);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return snapshotAndPublish(job.workspace_id);
}

export async function completePostgresJob(input: {
  jobId: string;
  summary: string;
  filesTouched?: string[];
  blockers?: string[];
  status?: "completed" | "failed";
}) {
  const db = getPool();
  const jobResult = await db.query("SELECT * FROM agent_jobs WHERE id = $1", [input.jobId]);
  const job = jobResult.rows[0];
  if (!job) throw new Error("Job was not found.");

  const compiled = compileContext({
    summary: input.summary,
    filesTouched: input.filesTouched,
    blockers: input.blockers,
    transcriptExcerpt: input.summary
  });
  const summary = redactContext(compiled.summary).value;
  const plan = redactContext(compiled.plan).value;
  const decisions = compiled.decisions.map((decision) => redactContext(decision).value);
  const blockers = compiled.blockers.map((blocker) => redactContext(blocker).value);
  const writeMode = ((job.write_mode as WriteMode | null) ?? "direct");
  const status = input.status === "failed"
    ? "failed"
    : writeMode === "proposed" && await jobHasPendingDiff(input.jobId)
      ? "needs_approval"
      : "completed";
  await db.query("BEGIN");
  try {
    await db.query("UPDATE agent_jobs SET status = $2, failed_reason = $3, completed_at = now() WHERE id = $1", [input.jobId, status, status === "failed" ? summary : null]);
    if (status === "completed") {
      await db.query("UPDATE handoffs SET status = 'completed', completed_at = COALESCE(completed_at, now()) WHERE job_id = $1 AND status NOT IN ('completed','failed')", [input.jobId]);
      await updatePostgresWorkstreamForJob(job, "completed");
    } else if (status === "failed") {
      await db.query("UPDATE handoffs SET status = 'failed', completed_at = COALESCE(completed_at, now()) WHERE job_id = $1 AND status NOT IN ('completed','failed')", [input.jobId]);
      await updatePostgresWorkstreamForJob(job, "blocked");
    }
    await db.query("UPDATE agents SET status = $2, current_task = $3, last_seen_at = now() WHERE id = $1", [
      job.agent_id,
      status === "needs_approval" || status === "failed" ? "blocked" : "idle",
      agentTaskForCompletedJob(status, summary)
    ]);
    await db.query(
      "INSERT INTO workbench_messages (id, workspace_id, agent_id, author, body) VALUES ($1,$2,$3,'agent',$4)",
      [id("workbench"), job.workspace_id, job.agent_id, summary]
    );
    await db.query(
      `INSERT INTO context_snapshots
       (id, agent_id, summary, plan, files_touched, decisions, blockers, redactions, transcript_excerpt)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id("context"),
        job.agent_id,
        summary,
        plan || (writeMode === "proposed" ? "Review proposed diffs if present, then continue with the next Workbench instruction." : "Changes were written directly in the connected developer workspace."),
        compiled.filesTouched,
        [status === "failed" ? "Generic shell adapter failed a Workbench job." : "Generic shell adapter completed a Workbench job.", ...decisions],
        blockers,
        JSON.stringify([]),
        summary
      ]
    );
    await insertPostgresJobEvent(input.jobId, job.workspace_id, job.agent_id, status === "failed" ? "failed" : "completed", summary);
    await insertAudit(job.workspace_id, {
      actorAgentId: job.agent_id,
      eventType: status === "failed" ? "job.failed" : "job.completed",
      payload: { jobId: input.jobId, status }
    });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return snapshotAndPublish(job.workspace_id);
}

function agentTaskForCompletedJob(status: AgentJob["status"], summary: string) {
  if (status === "failed") return `Blocked: ${summary}`.slice(0, 96);
  if (status === "needs_approval") return "Review proposed diffs before continuing.";
  return "Waiting for work";
}

export async function proposePostgresDiff(input: {
  jobId: string;
  filePath: string;
  beforeContent: string;
  afterContent: string;
}) {
  const db = getPool();
  const jobResult = await db.query("SELECT * FROM agent_jobs WHERE id = $1", [input.jobId]);
  const job = jobResult.rows[0];
  if (!job) throw new Error("Job was not found.");
  if (((job.write_mode as WriteMode | null) ?? "direct") !== "proposed") throw new Error("Diff proposals are only used when the agent is in proposed write mode.");

  const diffId = id("diff");
  await db.query("BEGIN");
  try {
    await db.query(
      `INSERT INTO proposed_diffs
       (id, workspace_id, agent_id, job_id, file_path, before_hash, before_content, after_content, patch, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending')`,
      [
        diffId,
        job.workspace_id,
        job.agent_id,
        input.jobId,
        input.filePath,
        sha256(input.beforeContent),
        input.beforeContent,
        input.afterContent,
        buildSimplePatch(input.filePath, input.beforeContent, input.afterContent)
      ]
    );
    await db.query("UPDATE agent_jobs SET status = 'needs_approval' WHERE id = $1", [input.jobId]);
    await insertPostgresJobEvent(input.jobId, job.workspace_id, job.agent_id, "diff_proposed", `Proposed changes for ${input.filePath}.`);
    await insertAudit(job.workspace_id, {
      actorAgentId: job.agent_id,
      eventType: "diff.proposed",
      payload: { jobId: input.jobId, diffId, filePath: input.filePath }
    });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return snapshotAndPublish(job.workspace_id);
}

export async function decidePostgresDiff(input: { diffId: string; decision: "approved" | "rejected" }) {
  const db = getPool();
  const diffResult = await db.query("SELECT * FROM proposed_diffs WHERE id = $1", [input.diffId]);
  const diff = diffResult.rows[0];
  if (!diff) throw new Error("Diff was not found.");
  const runnerConfig = await upsertRunnerConfig(diff.workspace_id, diff.agent_id);

  if (input.decision === "approved") {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    assertRepoPathLocalToServer(runnerConfig.repoPath);
    const filePath = await safeRepoPath(runnerConfig.repoPath, diff.file_path);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, diff.after_content, "utf8");
  }

  await db.query("BEGIN");
  try {
    await db.query("UPDATE proposed_diffs SET status = $2, decided_at = now() WHERE id = $1", [
      input.diffId,
      input.decision === "approved" ? "applied" : "rejected"
    ]);
    const pending = await db.query(
      "SELECT 1 FROM proposed_diffs WHERE job_id = $1 AND id <> $2 AND status = 'pending' LIMIT 1",
      [diff.job_id, input.diffId]
    );
    if (!pending.rows[0]) {
      await db.query("UPDATE agent_jobs SET status = $2, completed_at = COALESCE(completed_at, now()) WHERE id = $1", [
        diff.job_id,
        input.decision === "approved" ? "completed" : "failed"
      ]);
    }
    await insertAudit(diff.workspace_id, {
      actorAgentId: diff.agent_id,
      eventType: `diff.${input.decision}`,
      payload: { diffId: input.diffId, jobId: diff.job_id, filePath: diff.file_path }
    });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }

  return snapshotAndPublish(diff.workspace_id);
}

export async function getPostgresRunnerConfigForAgent(agentId: string) {
  const agentResult = await getPool().query("SELECT workspace_id FROM agents WHERE id = $1", [agentId]);
  const agent = agentResult.rows[0];
  if (!agent) throw new Error("Agent was not found.");
  return upsertRunnerConfig(agent.workspace_id, agentId);
}

export async function savePostgresWorkbenchFile(input: { agentId: string; path: string; content: string }) {
  const db = getPool();
  const agentResult = await db.query("SELECT * FROM agents WHERE id = $1", [input.agentId]);
  const agent = agentResult.rows[0];
  if (!agent) throw new Error("Agent was not found.");
  const config = await upsertRunnerConfig(agent.workspace_id, input.agentId);
  const fs = await import("node:fs/promises");
  assertRepoPathLocalToServer(config.repoPath);
  const filePath = await safeRepoPath(config.repoPath, input.path);
  await fs.writeFile(filePath, input.content, "utf8");
  await insertAudit(agent.workspace_id, {
    actorUserId: agent.owner_id,
    eventType: "workbench.file.saved",
    payload: { agentId: input.agentId, path: input.path }
  });
  return snapshotAndPublish(agent.workspace_id);
}

async function getSnapshotForAgents(firstAgentId: string, secondAgentId: string) {
  const result = await getPool().query("SELECT workspace_id FROM agents WHERE id = $1 OR id = $2 LIMIT 1", [firstAgentId, secondAgentId]);
  if (!result.rows[0]) throw new Error("Workspace was not found for agents.");
  return getPostgresSnapshot(result.rows[0].workspace_id);
}

async function snapshotAndPublish(workspaceId: string) {
  const snapshot = await getPostgresSnapshot(workspaceId);
  publishWorkspaceSnapshot(snapshot);
  return snapshot;
}

async function upsertRunnerConfig(
  workspaceId: string,
  agentId: string,
  override: { repoPath?: string; commandTemplate?: string; shell?: string; writeMode?: WriteMode; contextFilePath?: string } = {}
) {
  const db = getPool();
  const agentResult = await db.query("SELECT plugin_id FROM agents WHERE id = $1", [agentId]);
  const provider = String(agentResult.rows[0]?.plugin_id ?? "plugin-generic").replace("plugin-", "");
  const config = defaultRunnerConfig(workspaceId, agentId, provider);
  const existing = await db.query("SELECT * FROM agent_runner_configs WHERE id = $1", [config.id]);
  const cleaned = {
    repoPath: override.repoPath?.trim() || undefined,
    commandTemplate: override.commandTemplate?.trim() || undefined,
    shell: override.shell?.trim() || undefined,
    writeMode: override.writeMode,
    contextFilePath: override.contextFilePath?.trim() || undefined
  };

  if (existing.rows[0]) {
    if (!Object.values(cleaned).some(Boolean)) return mapRunnerConfig(existing.rows[0]);
    const result = await db.query(
      `UPDATE agent_runner_configs
       SET repo_path = COALESCE($2, repo_path),
           command_template = COALESCE($3, command_template),
           shell = COALESCE($4, shell),
           write_mode = COALESCE($5, write_mode),
           context_file_path = COALESCE($6, context_file_path),
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [config.id, cleaned.repoPath, cleaned.commandTemplate, cleaned.shell, cleaned.writeMode, cleaned.contextFilePath]
    );
    return mapRunnerConfig(result.rows[0]);
  }

  const result = await db.query(
    `INSERT INTO agent_runner_configs
     (id, workspace_id, agent_id, repo_path, command_template, shell, write_mode, context_file_path, env_allowlist, max_runtime_seconds)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING *`,
    [
      config.id,
      workspaceId,
      agentId,
      cleaned.repoPath ?? config.repoPath,
      cleaned.commandTemplate ?? config.commandTemplate,
      cleaned.shell ?? config.shell,
      cleaned.writeMode ?? config.writeMode,
      cleaned.contextFilePath ?? config.contextFilePath,
      config.envAllowlist,
      config.maxRuntimeSeconds
    ]
  );
  return mapRunnerConfig(result.rows[0]);
}

export async function getPostgresContextPackForAgent(input: { workspaceId: string; agentId: string; targetIntent?: string }) {
  return createPostgresContextPack(input.workspaceId, input.agentId, input.targetIntent);
}

async function createPostgresContextPack(workspaceId: string, targetAgentId: string, targetIntent?: string) {
  const snapshot = await getPostgresSnapshot(workspaceId);
  const contextPack = buildContextPack(snapshot, workspaceId, targetAgentId, targetIntent);
  await getPool().query(
    "INSERT INTO context_packs (id, workspace_id, target_agent_id, entries, layers, rendered_markdown, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)",
    [contextPack.id, workspaceId, targetAgentId, JSON.stringify(contextPack.entries), JSON.stringify(contextPack.layers), contextPack.renderedMarkdown, contextPack.createdAt]
  );
  return contextPack;
}

async function getPostgresContextPackById(contextPackId: string) {
  const result = await getPool().query("SELECT * FROM context_packs WHERE id = $1", [contextPackId]);
  if (!result.rows[0]) throw new Error("Context pack was not found.");
  return mapContextPack(result.rows[0]);
}

async function jobHasPendingDiff(jobId: string) {
  const result = await getPool().query("SELECT 1 FROM proposed_diffs WHERE job_id = $1 AND status = 'pending' LIMIT 1", [jobId]);
  return Boolean(result.rows[0]);
}

async function insertPostgresJobEvent(
  jobId: string,
  workspaceId: string,
  agentId: string,
  type: AgentJobEvent["type"],
  body: string
) {
  await getPool().query(
    "INSERT INTO agent_job_events (id, workspace_id, agent_id, job_id, type, body) VALUES ($1,$2,$3,$4,$5,$6)",
    [id("event"), workspaceId, agentId, jobId, type, body]
  );
}

async function insertAudit(
  workspaceId: string,
  input: {
    actorUserId?: string;
    actorAgentId?: string;
    eventType: string;
    payload: Record<string, unknown>;
  }
) {
  await getPool().query(
    "INSERT INTO audit_events (id, workspace_id, actor_user_id, actor_agent_id, event_type, payload) VALUES ($1,$2,$3,$4,$5,$6)",
    [id("audit"), workspaceId, input.actorUserId, input.actorAgentId, input.eventType, JSON.stringify(input.payload)]
  );
}

async function resolvePostgresWorkstream(
  workspaceId: string,
  intent: string,
  ownerAgentId: string,
  createdFrom: "job" | "handoff" | "manual"
): Promise<Workstream> {
  const terms = intentTerms(intent);
  const result = await getPool().query("SELECT * FROM workstreams WHERE workspace_id = $1 AND status = 'active' ORDER BY updated_at DESC LIMIT 100", [workspaceId]);
  const existing = result.rows
    .map(mapWorkstream)
    .map((workstream) => ({ workstream, score: sharedTerms(terms, intentTerms(`${workstream.title} ${workstream.intent}`)).length }))
    .sort((a, b) => b.score - a.score || b.workstream.updatedAt.localeCompare(a.workstream.updatedAt))[0];
  if (existing && existing.score >= 2) {
    await getPool().query(
      "UPDATE workstreams SET updated_at = now(), owner_agent_id = COALESCE(owner_agent_id, $2) WHERE id = $1",
      [existing.workstream.id, ownerAgentId]
    );
    return {
      ...existing.workstream,
      ownerAgentId: existing.workstream.ownerAgentId ?? ownerAgentId,
      updatedAt: now()
    };
  }

  const workstreamId = id("workstream");
  const title = workstreamTitle(intent);
  const created = await getPool().query(
    `INSERT INTO workstreams (id, workspace_id, title, intent, status, owner_agent_id, created_from)
     VALUES ($1,$2,$3,$4,'active',$5,$6)
     RETURNING *`,
    [workstreamId, workspaceId, title, intent, ownerAgentId, createdFrom]
  );
  return mapWorkstream(created.rows[0]);
}

async function updatePostgresWorkstreamForJob(job: Record<string, unknown>, status: "completed" | "blocked") {
  const workstreamId = job.workstream_id as string | null;
  if (!workstreamId) return;
  await getPool().query(
    "UPDATE workstreams SET status = $2, updated_at = now() WHERE id = $1",
    [workstreamId, status]
  );
}

function iso(value: Date | string | null | undefined) {
  if (!value) return now();
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapWorkspace(row: Record<string, unknown>): Workspace {
  return {
    id: row.id as string,
    name: row.name as string,
    repoUrl: (row.repo_url as string | null) ?? "",
    contextPolicy: row.context_policy as Workspace["contextPolicy"],
    commandPolicy: (row.command_policy as Workspace["commandPolicy"] | null) ?? "owner_approved",
    adminCanApprove: Boolean(row.admin_can_approve),
    createdAt: iso(row.created_at as Date)
  };
}

function mapUser(row: Record<string, unknown>): User {
  return {
    id: row.id as string,
    name: row.name as string,
    email: row.email as string,
    role: row.role as User["role"]
  };
}

function mapPlugin(row: Record<string, unknown>): ProviderPlugin {
  return {
    id: row.id as string,
    name: row.name as string,
    authModes: row.auth_modes as ProviderPlugin["authModes"],
    status: row.status as ProviderPlugin["status"],
    capabilityFlags: row.capability_flags as ProviderPlugin["capabilityFlags"]
  };
}

function mapProviderConnection(row: Record<string, unknown>): ProviderConnection {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    pluginId: row.plugin_id as string,
    authMode: row.auth_mode as ProviderAuthMode,
    status: row.status as ProviderConnection["status"],
    label: row.label as string,
    tokenPreview: (row.token_preview as string | null) ?? undefined,
    scopes: (row.scopes as string[] | null) ?? [],
    metadata: (row.metadata as Record<string, string> | null) ?? {},
    lastVerifiedAt: row.last_verified_at ? iso(row.last_verified_at as Date) : undefined,
    createdAt: iso(row.created_at as Date),
    updatedAt: iso(row.updated_at as Date)
  };
}

function mapAgent(row: Record<string, unknown>, index = 0): Agent {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    ownerId: row.owner_id as string,
    pluginId: row.plugin_id as string,
    name: row.name as string,
    role: row.role as string,
    providerAgentId: (row.provider_agent_id as string | null) ?? undefined,
    branch: (row.branch as string | null) ?? "main",
    environment: (row.environment as string | null) ?? "Unknown",
    status: row.status as AgentStatus,
    connectionStatus: (row.connection_status as Agent["connectionStatus"] | null) ?? "waiting_for_heartbeat",
    currentTask: (row.current_task as string | null) ?? "",
    lastSeenAt: iso(row.last_seen_at as Date),
    commandMode: row.command_mode as Agent["commandMode"],
    connectorCommand:
      (row.connector_command as string | null) ??
      connectorCommand(row.workspace_id as string, row.id as string, String(row.plugin_id).replace("plugin-", "")),
    position: { x: 120 + (index % 3) * 300, y: 120 + Math.floor(index / 3) * 230 }
  };
}

function mapContext(row: Record<string, unknown>): ContextSnapshot {
  return {
    id: row.id as string,
    agentId: row.agent_id as string,
    summary: row.summary as string,
    plan: (row.plan as string | null) ?? "",
    filesTouched: (row.files_touched as string[] | null) ?? [],
    decisions: (row.decisions as string[] | null) ?? [],
    blockers: (row.blockers as string[] | null) ?? [],
    redactions: (row.redactions as ContextSnapshot["redactions"]) ?? [],
    transcriptExcerpt: (row.transcript_excerpt as string | null) ?? "",
    createdAt: iso(row.created_at as Date)
  };
}

function mapMessage(row: Record<string, unknown>): AgentMessage {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    fromAgentId: row.from_agent_id as string,
    toAgentId: row.to_agent_id as string,
    kind: row.kind as AgentMessage["kind"],
    body: row.body as string,
    createdAt: iso(row.created_at as Date)
  };
}

function mapCommand(row: Record<string, unknown>): CommandRequest {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    requesterAgentId: row.requester_agent_id as string,
    targetAgentId: row.target_agent_id as string,
    requestedAction: row.requested_action as string,
    reason: row.reason as string,
    status: row.status as CommandRequest["status"],
    scope: row.scope as CommandRequest["scope"],
    expiresAt: iso(row.expires_at as Date),
    approvedByUserId: (row.approved_by_user_id as string | null) ?? undefined,
    decidedAt: row.decided_at ? iso(row.decided_at as Date) : undefined,
    createdAt: iso(row.created_at as Date)
  };
}

function mapAudit(row: Record<string, unknown>): AuditEvent {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    actorUserId: (row.actor_user_id as string | null) ?? undefined,
    actorAgentId: (row.actor_agent_id as string | null) ?? undefined,
    eventType: row.event_type as string,
    payload: (row.payload as Record<string, unknown>) ?? {},
    createdAt: iso(row.created_at as Date)
  };
}

function mapWorkbenchMessage(row: Record<string, unknown>): WorkbenchMessage {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    agentId: row.agent_id as string,
    author: row.author as WorkbenchMessage["author"],
    body: row.body as string,
    createdAt: iso(row.created_at as Date)
  };
}

function mapRunnerConfig(row: Record<string, unknown>): AgentRunnerConfig {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    agentId: row.agent_id as string,
    repoPath: row.repo_path as string,
    commandTemplate: row.command_template as string,
    shell: row.shell as string,
    writeMode: (row.write_mode as WriteMode | null) ?? "direct",
    contextFilePath: (row.context_file_path as string | null) ?? ".multigents/context.md",
    envAllowlist: (row.env_allowlist as string[] | null) ?? [],
    maxRuntimeSeconds: Number(row.max_runtime_seconds ?? 120),
    createdAt: iso(row.created_at as Date),
    updatedAt: iso(row.updated_at as Date)
  };
}

function mapJob(row: Record<string, unknown>): AgentJob {
  const prompt = row.prompt as string;
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    agentId: row.agent_id as string,
    requesterUserId: (row.requester_user_id as string | null) ?? "",
    prompt,
    originalPrompt: (row.original_prompt as string | null) ?? prompt,
    effectivePrompt: (row.effective_prompt as string | null) ?? prompt,
    contextPackId: (row.context_pack_id as string | null) ?? undefined,
    workstreamId: (row.workstream_id as string | null) ?? undefined,
    writeMode: (row.write_mode as WriteMode | null) ?? "direct",
    status: row.status as AgentJob["status"],
    executionMode: "generic_shell",
    claimedAt: row.claimed_at ? iso(row.claimed_at as Date) : undefined,
    startedAt: row.started_at ? iso(row.started_at as Date) : undefined,
    completedAt: row.completed_at ? iso(row.completed_at as Date) : undefined,
    failedReason: (row.failed_reason as string | null) ?? undefined,
    createdAt: iso(row.created_at as Date)
  };
}

function mapContextPack(row: Record<string, unknown>): ContextPack {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    targetAgentId: row.target_agent_id as string,
    entries: (row.entries as ContextPack["entries"] | null) ?? [],
    layers: (row.layers as ContextPack["layers"] | null) ?? [],
    renderedMarkdown: (row.rendered_markdown as string | null) ?? "",
    createdAt: iso(row.created_at as Date)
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

function mapJobEvent(row: Record<string, unknown>): AgentJobEvent {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    agentId: row.agent_id as string,
    jobId: row.job_id as string,
    type: row.type as AgentJobEvent["type"],
    body: row.body as string,
    createdAt: iso(row.created_at as Date)
  };
}

function mapProposedDiff(row: Record<string, unknown>): ProposedDiff {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    agentId: row.agent_id as string,
    jobId: row.job_id as string,
    filePath: row.file_path as string,
    beforeHash: row.before_hash as string,
    beforeContent: row.before_content as string,
    afterContent: row.after_content as string,
    patch: row.patch as string,
    status: row.status as ProposedDiff["status"],
    createdAt: iso(row.created_at as Date),
    decidedAt: row.decided_at ? iso(row.decided_at as Date) : undefined
  };
}

function mapHandoff(row: Record<string, unknown>): AgentHandoff {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    fromAgentId: row.from_agent_id as string,
    toAgentId: row.to_agent_id as string,
    summary: row.summary as string,
    nextStep: row.next_step as string,
    acceptanceCriteria: (row.acceptance_criteria as string[] | null) ?? [],
    blockers: (row.blockers as string[] | null) ?? [],
    priority: row.priority as HandoffPriority,
    status: row.status as HandoffStatus,
    workstreamId: (row.workstream_id as string | null) ?? undefined,
    messageId: (row.message_id as string | null) ?? undefined,
    contextId: (row.context_id as string | null) ?? undefined,
    jobId: (row.job_id as string | null) ?? undefined,
    acceptedAt: row.accepted_at ? iso(row.accepted_at as Date) : undefined,
    completedAt: row.completed_at ? iso(row.completed_at as Date) : undefined,
    createdAt: iso(row.created_at as Date)
  };
}

function mapWorkstream(row: Record<string, unknown>): Workstream {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    title: row.title as string,
    intent: row.intent as string,
    status: row.status as Workstream["status"],
    ownerAgentId: (row.owner_agent_id as string | null) ?? undefined,
    createdFrom: row.created_from as Workstream["createdFrom"],
    createdAt: iso(row.created_at as Date),
    updatedAt: iso(row.updated_at as Date)
  };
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

function isRepoPathLocalToServer(repoPath: string) {
  return process.platform === "win32" || !/^[a-zA-Z]:[\\/]/.test(repoPath);
}

function assertRepoPathLocalToServer(repoPath: string) {
  if (!isRepoPathLocalToServer(repoPath)) {
    throw new Error("This agent is connected from a Windows repo path. File browsing and direct file writes are not available from the Mac-hosted server yet; run jobs through the connector instead.");
  }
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
