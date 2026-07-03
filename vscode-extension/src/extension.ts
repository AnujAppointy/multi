import * as path from "node:path";
import * as vscode from "vscode";

type WriteMode = "direct" | "proposed";

type Settings = {
  serverUrl: string;
  workspaceId: string;
  agentId: string;
  provider: string;
  commandTemplate: string;
  writeMode: WriteMode;
  contextFilePath: string;
};

type Agent = {
  id: string;
  name: string;
  role: string;
  status: string;
  connectionStatus?: string;
  currentTask: string;
  lastSeenAt?: string;
  environment?: string;
};

type ContextSnapshot = {
  id: string;
  agentId: string;
  summary: string;
  plan?: string;
  filesTouched: string[];
  decisions: string[];
  blockers: string[];
  createdAt: string;
};

type SharedContextEntry = {
  agentId: string;
  agentName: string;
  role: string;
  cardType?: "decision" | "blocker" | "handoff" | "finding" | "status";
  relevance?: string;
  nextAction?: string;
  intentScore?: number;
  intentMatches?: string[];
  summary: string;
  plan?: string;
  filesTouched: string[];
  decisions: string[];
  blockers: string[];
  createdAt: string;
};

type ContextPack = {
  id: string;
  entries: SharedContextEntry[];
  layers?: Array<{
    kind: "durable_decision" | "active_task" | "blocker_warning" | "handoff" | "finding" | "run_hint";
    title: string;
    priority: number;
    entries: SharedContextEntry[];
  }>;
  targetIntent?: string;
  renderedMarkdown: string;
};

type AgentJob = {
  id: string;
  agentId: string;
  prompt: string;
  originalPrompt?: string;
  contextPackId?: string;
  workstreamId?: string;
  status: string;
  writeMode: WriteMode;
  claimedAt?: string;
  startedAt?: string;
  completedAt?: string;
  failedReason?: string;
  createdAt: string;
};

type AgentJobEvent = {
  id: string;
  jobId: string;
  agentId: string;
  type: "queued" | "claimed" | "started" | "stdout" | "stderr" | "file_snapshot" | "diff_proposed" | "completed" | "failed";
  body: string;
  createdAt: string;
};

type ProposedDiff = {
  id: string;
  agentId: string;
  jobId: string;
  filePath: string;
  beforeContent: string;
  afterContent: string;
  patch: string;
  status: "pending" | "approved" | "rejected" | "applied";
  createdAt: string;
};

type AgentHandoff = {
  id: string;
  fromAgentId: string;
  toAgentId: string;
  summary: string;
  nextStep: string;
  priority: "low" | "normal" | "high";
  status: "pending" | "accepted" | "completed" | "failed";
  workstreamId?: string;
  jobId?: string;
  acceptedAt?: string;
  completedAt?: string;
  createdAt: string;
};

type Workstream = {
  id: string;
  title: string;
  intent: string;
  status: "active" | "completed" | "blocked" | "archived";
  ownerAgentId?: string;
  createdFrom: "job" | "handoff" | "manual";
  updatedAt: string;
};

type ConflictSignal = {
  agentIds: string[];
  files: string[];
  severity: string;
  status: string;
  summary: string;
};

type WorkspaceSnapshot = {
  agents: Agent[];
  contexts: ContextSnapshot[];
  conflicts: ConflictSignal[];
  contextPacks: ContextPack[];
  jobs: AgentJob[];
  jobEvents: AgentJobEvent[];
  proposedDiffs: ProposedDiff[];
  handoffs?: AgentHandoff[];
  workstreams?: Workstream[];
};

type ChatMessage = {
  id: string;
  role: "user" | "agent" | "system";
  body: string;
  createdAt: string;
  status?: "sent" | "waiting" | "done" | "error";
  jobId?: string;
};

type RunReceiptItem = {
  jobId: string;
  agentName: string;
  status: string;
  proofState: "queued_with_context" | "connector_received_context" | "missing_context";
  contextPackId?: string;
  contextEntryCount: number;
  decision?: string;
  relevance?: string;
  nextAction?: string;
  queuedAt: string;
  claimedAt?: string;
  workstream: string;
  conflictRisk: "none" | "open";
  conflictSummary?: string;
  outputSummary?: string;
};

type DashboardState = {
  settings: Settings;
  agent?: Agent;
  connected: boolean;
  connectorStarted: boolean;
  lastRefreshAt?: string;
  lastError?: string;
  stats: {
    teamAgents: number;
    activeJobs: number;
    contextEntries: number;
    pendingDiffs: number;
    openConflicts: number;
  };
  readiness: {
    title: string;
    detail: string;
    tone: "ready" | "warning" | "danger" | "muted";
    primaryCommand: string;
    primaryLabel: string;
    primaryDetail: string;
    steps: Array<{
      label: string;
      detail: string;
      status: "done" | "current" | "pending" | "blocked";
      command: string;
      actionLabel: string;
    }>;
  };
  nextAction: {
    kind: "setup" | "review" | "resolve_conflict" | "wait" | "handoff" | "run" | "start" | "refresh";
    title: string;
    detail: string;
    command: string;
    label: string;
    tone: "ready" | "warning" | "danger" | "muted";
  };
  contextEntries: ContextPack["entries"];
  contextLayers: NonNullable<ContextPack["layers"]>;
  agentAwareness: Array<{ id: string; name: string; role: string; status: string; currentTask: string; lastSeenAt?: string; connectionStatus?: string; environment?: string }>;
  conflictWarnings: Array<{ summary: string; severity: string; files: string[]; agents: string[] }>;
  handoffs: Array<{ id: string; title: string; detail: string; status: string; priority: string; group: string; fromAgent: string; toAgent: string; workstream: string; createdAt: string; updatedAt: string; jobId?: string; jobStatus?: string }>;
  runReceipts: RunReceiptItem[];
  workstreams: Array<{ id: string; title: string; detail: string; status: string; owner: string; ownerAgentId?: string; updatedAt: string }>;
  chat: {
    messages: ChatMessage[];
    waiting: boolean;
    waitingJobId?: string;
    enabled: boolean;
    disabledReason?: string;
    actionCommand?: string;
    actionLabel?: string;
  };
  timeline: Array<{ kind: "job" | "context"; title: string; subtitle: string; body: string }>;
  pendingDiffs: Array<{ id: string; filePath: string; agentId: string; jobId: string; createdAt: string }>;
  warnings: string[];
};

const output = vscode.window.createOutputChannel("Multigents");
let statusBar: vscode.StatusBarItem;
let dashboardProvider: MultigentsDashboardProvider;
let connectorTerminal: vscode.Terminal | undefined;
let connectorStarted = false;
let latestSnapshot: WorkspaceSnapshot | undefined;
let latestContextPack: ContextPack | undefined;
let lastRefreshAt: string | undefined;
let lastError: string | undefined;
let chatMessages: ChatMessage[] = [];
let activeChatJobId: string | undefined;

export function activate(context: vscode.ExtensionContext) {
  dashboardProvider = new MultigentsDashboardProvider(context.extensionUri);
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 80);
  statusBar.command = "multigents.openDashboard";
  statusBar.show();

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("multigents.dashboard", dashboardProvider),
    vscode.commands.registerCommand("multigents.openDashboard", openDashboard),
    vscode.commands.registerCommand("multigents.quickActions", quickActions),
    vscode.commands.registerCommand("multigents.setupWorkspace", setupWorkspace),
    vscode.commands.registerCommand("multigents.startLocalAgent", startLocalAgent),
    vscode.commands.registerCommand("multigents.runAgentWithTeamContext", runWithSharedContext),
    vscode.commands.registerCommand("multigents.connectWorkspace", connectWorkspace),
    vscode.commands.registerCommand("multigents.registerAgent", registerAgent),
    vscode.commands.registerCommand("multigents.publishContext", addManualTeamNote),
    vscode.commands.registerCommand("multigents.createHandoff", createHandoff),
    vscode.commands.registerCommand("multigents.runWithSharedContext", runWithSharedContext),
    vscode.commands.registerCommand("multigents.runAgentTask", runWithSharedContext),
    vscode.commands.registerCommand("multigents.refreshSharedContext", refreshSharedContext),
    vscode.commands.registerCommand("multigents.openContextFile", openContextFile),
    vscode.commands.registerCommand("multigents.showTeamTimeline", showTeamTimeline),
    vscode.commands.registerCommand("multigents.reviewProposedDiffs", reviewProposedDiffs),
    vscode.window.onDidCloseTerminal((terminal) => {
      if (terminal === connectorTerminal) {
        connectorTerminal = undefined;
        connectorStarted = false;
        void refreshDashboardData();
      }
    }),
    statusBar,
    output
  );

  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => updateStatusBar()));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("multigents")) void refreshDashboardData();
  }));
  context.subscriptions.push({
    dispose: () => clearInterval(pollTimer)
  });

  const pollTimer = setInterval(() => {
    if (dashboardProvider.visible) void refreshDashboardData(false);
  }, 10_000);

  updateStatusBar();
  void refreshDashboardData(false);
}

export function deactivate() {}

class MultigentsDashboardProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;

  constructor(private readonly extensionUri: vscode.Uri) {}

  get visible() {
    return Boolean(this.view?.visible);
  }

  resolveWebviewView(webviewView: vscode.WebviewView) {
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this.html(webviewView.webview);
    webviewView.webview.onDidReceiveMessage((message: { command?: string; diffId?: string; workstreamId?: string; handoffId?: string; jobId?: string; prompt?: string }) => {
      void this.handleMessage(message);
    });
    void refreshDashboardData();
  }

  postState() {
    this.view?.webview.postMessage({ type: "state", state: buildDashboardState() });
  }

  private async handleMessage(message: { command?: string; diffId?: string; workstreamId?: string; handoffId?: string; jobId?: string; prompt?: string }) {
    try {
      switch (message.command) {
        case "setup":
          await setupWorkspace();
          break;
        case "start":
          await startLocalAgent();
          break;
        case "run":
          await runWithSharedContext();
          break;
        case "chatRun":
          await runChatPrompt(String(message.prompt ?? ""));
          break;
        case "openContext":
          await openContextFile();
          break;
        case "publish":
          await addManualTeamNote();
          break;
        case "handoff":
          await createHandoff();
          break;
        case "inspectHandoff":
          if (message.handoffId) await inspectHandoff(message.handoffId);
          break;
        case "openRunReceipt":
          if (message.jobId) await openRunReceipt(message.jobId);
          break;
        case "refreshContext":
          await refreshSharedContext();
          break;
        case "refresh":
          await refreshDashboardData();
          break;
        case "timeline":
          await showTeamTimeline();
          break;
        case "review":
          await reviewProposedDiffs();
          break;
        case "openDiff":
          if (message.diffId) await openDiffById(message.diffId);
          break;
        case "approveDiff":
          if (message.diffId) await decideDiffById(message.diffId, "approve");
          break;
        case "rejectDiff":
          if (message.diffId) await decideDiffById(message.diffId, "reject");
          break;
        case "renameWorkstream":
          if (message.workstreamId) await updateWorkstreamFromDashboard(message.workstreamId, "rename");
          break;
        case "assignWorkstream":
          if (message.workstreamId) await updateWorkstreamFromDashboard(message.workstreamId, "assign");
          break;
        case "completeWorkstream":
          if (message.workstreamId) await updateWorkstreamFromDashboard(message.workstreamId, "completed");
          break;
        case "blockWorkstream":
          if (message.workstreamId) await updateWorkstreamFromDashboard(message.workstreamId, "blocked");
          break;
        case "archiveWorkstream":
          if (message.workstreamId) await updateWorkstreamFromDashboard(message.workstreamId, "archived");
          break;
        case "reopenWorkstream":
          if (message.workstreamId) await updateWorkstreamFromDashboard(message.workstreamId, "active");
          break;
      }
    } catch (error) {
      const messageText = errorMessage(error);
      output.appendLine(messageText);
      vscode.window.showErrorMessage(messageText);
    }
    await refreshDashboardData();
  }

  private html(webview: vscode.Webview) {
    const nonce = String(Date.now());
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Multigents</title>
  <style>
    :root {
      color-scheme: light dark;
      --panel: var(--vscode-sideBar-background);
      --surface: var(--vscode-editorWidget-background, var(--vscode-sideBar-background));
      --surface-2: var(--vscode-list-hoverBackground, rgba(127,127,127,.08));
      --text: var(--vscode-foreground);
      --muted: var(--vscode-descriptionForeground);
      --border: var(--vscode-sideBar-border, rgba(128,128,128,.35));
      --button: var(--vscode-button-background);
      --buttonText: var(--vscode-button-foreground);
      --secondary: var(--vscode-button-secondaryBackground);
      --secondaryText: var(--vscode-button-secondaryForeground);
      --focus: var(--vscode-focusBorder);
      --input: var(--vscode-input-background);
      --good: var(--vscode-testing-iconPassed, #3fb950);
      --danger: var(--vscode-errorForeground);
      --warning: var(--vscode-editorWarning-foreground);
    }
    * { box-sizing: border-box; }
    body {
      background: var(--panel);
      color: var(--text);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      margin: 0;
      min-width: 260px;
    }
    .shell { display: flex; flex-direction: column; gap: 12px; min-height: 100vh; padding: 12px; }
    .topbar {
      align-items: center;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
      display: flex;
      gap: 10px;
      justify-content: space-between;
      margin: -12px -12px 0;
      padding: 10px 12px;
      position: sticky;
      top: 0;
      z-index: 2;
    }
    .brand { align-items: center; display: flex; gap: 8px; min-width: 0; }
    .mark {
      align-items: center;
      background: var(--button);
      border-radius: 6px;
      color: var(--buttonText);
      display: inline-flex;
      flex: 0 0 28px;
      font-weight: 700;
      height: 28px;
      justify-content: center;
      width: 28px;
    }
    h1, h2, h3, p { margin: 0; }
    h1 { font-size: 15px; line-height: 1.2; }
    h2 { font-size: 13px; line-height: 1.35; }
    h3 {
      color: var(--muted);
      font-size: 11px;
      font-weight: 700;
      line-height: 1.3;
      text-transform: uppercase;
    }
    .subtitle { color: var(--muted); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    button {
      background: var(--button);
      color: var(--buttonText);
      border: none;
      border-radius: 4px;
      font-family: inherit;
      font-size: inherit;
      line-height: 1.25;
      padding: 7px 8px;
      cursor: pointer;
      text-align: left;
    }
    button:hover { filter: brightness(1.08); }
    button:focus-visible { outline: 1px solid var(--focus); outline-offset: 2px; }
    button.secondary { background: var(--secondary); color: var(--secondaryText); }
    button.ghost { background: transparent; border: 1px solid var(--border); color: var(--text); }
    button.compact { flex: 0 0 auto; padding: 4px 8px; text-align: center; }
    .hero {
      background: linear-gradient(180deg, var(--surface), var(--panel));
      border: 1px solid var(--border);
      border-radius: 6px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 12px;
    }
    .status-line { align-items: center; display: flex; gap: 7px; min-width: 0; }
    .pulse { background: var(--muted); border-radius: 50%; flex: 0 0 8px; height: 8px; width: 8px; }
    .tone-ready .pulse { background: var(--good); }
    .tone-warning .pulse { background: var(--warning); }
    .tone-danger .pulse { background: var(--danger); }
    .hero-copy { display: flex; flex-direction: column; gap: 3px; }
    .hero-copy p { color: var(--muted); line-height: 1.4; }
    .primary-action {
      align-items: center;
      display: flex;
      justify-content: space-between;
      gap: 10px;
      min-height: 46px;
      width: 100%;
    }
    .primary-action small, .action small, .step span { color: var(--muted); display: block; font-size: 11px; margin-top: 2px; }
    .section { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 9px; padding-top: 12px; }
    .section-title { align-items: center; display: flex; gap: 8px; justify-content: space-between; }
    .section-title .count { color: var(--muted); font-size: 11px; }
    .setup-guide {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 10px;
    }
    .setup-guide p { color: var(--muted); line-height: 1.4; }
    .setup-actions { display: grid; gap: 7px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .setup-actions .primary-action { min-height: 42px; }
    .mini-button { background: transparent; border: 1px solid var(--border); color: var(--text); padding: 4px 7px; text-align: center; white-space: nowrap; }
    .feed { display: flex; flex-direction: column; gap: 0; }
    .feed-item { border-top: 1px solid var(--border); display: flex; flex-direction: column; gap: 5px; padding: 9px 0; }
    .feed-item:first-child { border-top: none; padding-top: 0; }
    .feed-item:last-child { padding-bottom: 0; }
    .feed-head { align-items: baseline; display: flex; gap: 6px; justify-content: space-between; min-width: 0; }
    .feed-title { font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .feed-time { color: var(--muted); flex: 0 0 auto; font-size: 11px; }
    .feed-body { color: var(--muted); line-height: 1.4; overflow-wrap: anywhere; }
    .chips { display: flex; flex-wrap: wrap; gap: 4px; }
    .chip { border: 1px solid var(--border); border-radius: 999px; color: var(--muted); font-size: 11px; line-height: 1.2; padding: 2px 6px; }
    .diff-actions { display: flex; flex-wrap: wrap; gap: 5px; }
    .diff-actions button { flex: 1 1 58px; text-align: center; }
    .alert { border-left: 3px solid var(--warning); color: var(--text); line-height: 1.4; padding: 6px 0 6px 8px; }
    .alert.danger { border-left-color: var(--danger); }
    .muted { color: var(--muted); }
    .warning { color: var(--warning); }
    .danger { color: var(--danger); }
    .empty {
      border: 1px dashed var(--border);
      border-radius: 6px;
      color: var(--muted);
      line-height: 1.4;
      padding: 10px;
    }
    details.panel {
      border-top: 1px solid var(--border);
      padding-top: 4px;
    }
    details.panel > summary {
      align-items: center;
      cursor: pointer;
      display: grid;
      gap: 8px;
      grid-template-columns: 14px minmax(0, 1fr) auto;
      list-style: none;
      min-height: 34px;
      outline: none;
    }
    details.panel > summary::-webkit-details-marker { display: none; }
    details.panel > summary::before {
      color: var(--muted);
      content: '>';
      font-size: 11px;
      transition: transform 160ms ease;
    }
    details.panel[open] > summary::before { transform: rotate(90deg); }
    details.panel .panel-body { display: flex; flex-direction: column; gap: 9px; padding-top: 8px; }
    .chat {
      background: linear-gradient(180deg, var(--surface), var(--panel));
      border: 1px solid var(--border);
      border-radius: 6px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding: 10px;
    }
    .chat-log {
      display: flex;
      flex-direction: column;
      gap: 8px;
      max-height: 320px;
      min-height: 80px;
      overflow: auto;
      padding-right: 2px;
    }
    .chat-disabled {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 6px;
      color: var(--muted);
      display: flex;
      flex-direction: column;
      gap: 8px;
      line-height: 1.4;
      padding: 10px;
    }
    .chat-disabled button { width: 100%; text-align: center; }
    .bubble {
      border: 1px solid var(--border);
      border-radius: 6px;
      line-height: 1.45;
      overflow-wrap: anywhere;
      padding: 8px;
      white-space: pre-wrap;
    }
    .bubble.user {
      align-self: flex-end;
      background: var(--button);
      color: var(--buttonText);
      max-width: 92%;
    }
    .bubble.agent, .bubble.system {
      align-self: flex-start;
      background: var(--surface-2);
      color: var(--text);
      max-width: 96%;
    }
    .bubble.error { border-color: var(--danger); }
    .bubble-meta { color: var(--muted); font-size: 11px; margin-top: 5px; }
    .chat-form { display: flex; flex-direction: column; gap: 7px; }
    textarea {
      background: var(--input);
      border: 1px solid var(--border);
      border-radius: 4px;
      color: var(--text);
      font-family: inherit;
      font-size: inherit;
      line-height: 1.4;
      min-height: 74px;
      padding: 8px;
      resize: vertical;
      width: 100%;
    }
    textarea:focus { border-color: var(--focus); outline: none; }
    textarea:disabled, button:disabled { cursor: not-allowed; opacity: .55; }
    .chat-actions { align-items: center; display: flex; gap: 8px; justify-content: space-between; }
    .chat-actions .hint { color: var(--muted); font-size: 11px; line-height: 1.3; }
    .send-button { flex: 0 0 auto; min-width: 88px; text-align: center; }
    .typing {
      align-items: center;
      display: inline-flex;
      gap: 3px;
      margin-left: 2px;
    }
    .typing span {
      animation: typingDot 1.1s infinite ease-in-out;
      background: var(--muted);
      border-radius: 50%;
      display: inline-block;
      height: 4px;
      width: 4px;
    }
    .typing span:nth-child(2) { animation-delay: .14s; }
    .typing span:nth-child(3) { animation-delay: .28s; }
    @keyframes typingDot {
      0%, 80%, 100% { opacity: .35; transform: translateY(0); }
      40% { opacity: 1; transform: translateY(-3px); }
    }
    @media (prefers-reduced-motion: reduce) {
      details.panel > summary::before, .typing span { animation: none; transition: none; }
    }
    code { background: var(--input); border-radius: 3px; padding: 1px 4px; }
  </style>
</head>
<body>
  <div class="shell">
    <div class="topbar">
      <div class="brand">
        <span class="mark">M</span>
        <div>
          <h1>Multigents</h1>
          <div class="subtitle">Shared agent awareness</div>
        </div>
      </div>
      <button class="compact secondary" data-command="refresh" title="Refresh awareness">Refresh</button>
    </div>
    <div id="root"><div class="empty">Loading workspace state...</div></div>
  </div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const root = document.getElementById('root');
    let chatDraft = '';
    let chatWasFocused = false;
    const openPanelState = {};
    document.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-command]');
      if (!button) return;
      if (button.dataset.command === 'focusChat') {
        const input = document.getElementById('chatPrompt');
        if (input) input.focus();
        return;
      }
      vscode.postMessage({ command: button.dataset.command, diffId: button.dataset.diffId, workstreamId: button.dataset.workstreamId, handoffId: button.dataset.handoffId, jobId: button.dataset.jobId });
    });
    document.addEventListener('submit', (event) => {
      const form = event.target.closest('form[data-chat-form]');
      if (!form) return;
      event.preventDefault();
      const input = form.querySelector('textarea[name="prompt"]');
      const prompt = String(input && input.value ? input.value : '').trim();
      if (!prompt) return;
      vscode.postMessage({ command: 'chatRun', prompt });
      chatDraft = '';
      input.value = '';
      input.focus();
    });
    window.addEventListener('message', (event) => {
      if (event.data.type === 'state') render(event.data.state);
    });
    function escapeHtml(value) {
      return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[char]));
    }
    function render(state) {
      captureLocalUiState();
      const agentName = (state.agent && state.agent.name) || (state.settings.agentId ? state.settings.agentId : 'No local agent yet');
      root.innerHTML = [
        heroSection(state, agentName),
        setupGuideSection(state),
        awarenessSection(state),
        alertsSection(state),
        nextActionSection(state.nextAction),
        collapsiblePanel('Ask Local Agent', state.chat.waiting ? 'running' : state.chat.enabled ? 'ready' : 'off', chatSection(state), state.chat.waiting, 'chat'),
        collapsiblePanel('Review Queue', String(state.pendingDiffs.length), diffsSection(state.pendingDiffs), state.pendingDiffs.length > 0, 'review'),
        collapsiblePanel('Handoffs', String(state.handoffs.length), handoffsSection(state.handoffs), state.handoffs.some((handoff) => handoff.status === 'pending' || handoff.status === 'accepted'), 'handoffs'),
        collapsiblePanel('Run Receipts', String(state.runReceipts.length), runReceiptsSection(state.runReceipts), state.runReceipts.some((receipt) => receipt.proofState !== 'connector_received_context' || receipt.conflictRisk === 'open'), 'run-receipts'),
        collapsiblePanel('Workstreams', String(state.workstreams.length), workstreamsSection(state.workstreams), false, 'workstreams'),
        collapsiblePanel('Context Details', String(state.contextLayers.length), contextLayersSection(state.contextLayers), false, 'context-layers'),
        collapsiblePanel('Shared Context', String(state.contextEntries.length), contextSection(state.contextEntries), false, 'context'),
        collapsiblePanel('Activity', String(state.timeline.length), timelineSection(state.timeline), false, 'activity')
      ].join('');
      restoreLocalUiState();
    }
    function heroSection(state, agentName) {
      const command = state.readiness.primaryCommand === 'run' ? 'focusChat' : state.readiness.primaryCommand;
      return '<section class="hero tone-' + escapeHtml(state.readiness.tone) + '">' +
        '<div class="status-line"><span class="pulse"></span><strong>' + escapeHtml(state.readiness.title) + '</strong><span class="muted">/</span><span class="subtitle">' + escapeHtml(state.settings.workspaceId) + '</span></div>' +
        '<div class="hero-copy"><h2>' + escapeHtml(agentName) + '</h2><p>' + escapeHtml(state.readiness.detail) + '</p></div>' +
        '<button class="primary-action" data-command="' + escapeHtml(command) + '"><span><strong>' + escapeHtml(state.readiness.primaryLabel) + '</strong><small>' + escapeHtml(state.readiness.primaryDetail) + '</small></span><span>Go</span></button>' +
        metaRow(state) +
        '</section>';
    }
    function setupGuideSection(state) {
      if (state.settings.agentId && state.connectorStarted) return '';
      const firstAction = state.settings.agentId ? ['start', 'Start Local Agent', 'Launch the connector for this repo'] : ['setup', 'Setup Workspace', 'Register this repo and agent'];
      const secondAction = state.settings.agentId ? ['setup', 'Edit Setup', 'Workspace, provider, and write mode'] : ['refresh', 'Check Server', state.settings.serverUrl];
      return '<section class="setup-guide"><div class="section-title"><h3>Start Here</h3><span class="count">' + (state.settings.agentId ? 'agent offline' : 'setup needed') + '</span></div>' +
        '<p>' + escapeHtml(state.chat.disabledReason || 'Finish setup before chatting with the agent.') + '</p>' +
        '<div class="setup-actions">' +
        setupButton(firstAction[0], firstAction[1], firstAction[2], 'primary-action') +
        setupButton(secondAction[0], secondAction[1], secondAction[2], 'primary-action secondary') +
        '</div></section>';
    }
    function setupButton(command, label, detail, className) {
      return '<button class="' + escapeHtml(className) + '" data-command="' + escapeHtml(command) + '"><span><strong>' + escapeHtml(label) + '</strong><small>' + escapeHtml(detail) + '</small></span><span>Go</span></button>';
    }
    function chatSection(state) {
      const disabled = state.chat.enabled ? '' : ' disabled';
      const placeholder = state.chat.enabled ? 'Ask the agent what to do in this repo...' : 'Start the local agent to enable chat...';
      return '<section class="chat"><div class="section-title"><h3>Ask Local Agent</h3><span class="count">' + (state.chat.waiting ? 'running' : state.chat.enabled ? 'ready' : 'not connected') + '</span></div>' +
        '<div class="chat-log" id="chatLog">' + chatMessages(state) + '</div>' +
        chatDisabledBlock(state) +
        '<form class="chat-form" data-chat-form><textarea id="chatPrompt" name="prompt" placeholder="' + escapeHtml(placeholder) + '"' + disabled + '></textarea>' +
        '<div class="chat-actions"><span class="hint">Shared context is attached automatically.</span><button class="send-button" type="submit"' + disabled + '>Send</button></div></form></section>';
    }
    function chatDisabledBlock(state) {
      if (state.chat.enabled || state.chat.waiting) return '';
      const action = state.chat.actionCommand && state.chat.actionLabel
        ? '<button data-command="' + escapeHtml(state.chat.actionCommand) + '">' + escapeHtml(state.chat.actionLabel) + '</button>'
        : '';
      return '<div class="chat-disabled"><strong>Agent not connected</strong><span>' + escapeHtml(state.chat.disabledReason || 'Start the local agent before sending prompts.') + '</span>' + action + '</div>';
    }
    function chatMessages(state) {
      if (!state.chat.messages.length) {
        return '<div class="empty">Send a prompt when you need the local agent. Multigents attaches relevant team context automatically.</div>';
      }
      return state.chat.messages.map((message) => {
        const statusClass = message.status === 'error' ? ' error' : '';
        const body = message.status === 'waiting'
          ? escapeHtml(message.body) + ' ' + typingDots()
          : escapeHtml(message.body);
        return '<article class="bubble ' + escapeHtml(message.role) + statusClass + '">' + body + '<div class="bubble-meta">' + escapeHtml(message.role === 'user' ? 'You' : 'Agent') + ' / ' + timeAgo(message.createdAt) + (message.jobId ? ' / ' + escapeHtml(message.jobId) : '') + '</div></article>';
      }).join('');
    }
    function typingDots() {
      return '<span class="typing" aria-label="Working"><span></span><span></span><span></span></span>';
    }
    function collapsiblePanel(title, count, body, open, id) {
      return '<details class="panel" data-panel="' + escapeHtml(id) + '"' + (open ? ' open' : '') + '><summary><h3>' + escapeHtml(title) + '</h3><span class="count">' + escapeHtml(count) + '</span></summary><div class="panel-body">' + body + '</div></details>';
    }
    function metaRow(state) {
      const backend = state.lastError ? '<span class="danger">Offline</span>' : '<span>Ready</span>';
      const connector = state.connectorStarted ? '<span>Connector running</span>' : '<span class="muted">Connector idle</span>';
      const updated = state.lastRefreshAt ? escapeHtml(new Date(state.lastRefreshAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) : 'not synced';
      return '<div class="chips"><span class="chip">' + backend + '</span><span class="chip">' + connector + '</span><span class="chip">' + escapeHtml(state.settings.provider) + '</span><span class="chip">Updated ' + updated + '</span></div>';
    }
    function awarenessSection(state) {
      const activeRuns = state.runReceipts.filter((receipt) => ['queued', 'claimed', 'running', 'needs_approval'].includes(receipt.status));
      const riskyRuns = state.runReceipts.filter((receipt) => receipt.conflictRisk === 'open');
      const failedRuns = state.runReceipts.filter((receipt) => receipt.status === 'failed');
      const pendingHandoffs = state.handoffs.filter((handoff) => handoff.status === 'pending' || handoff.status === 'accepted');
      const updates = state.contextEntries.slice(0, 3);
      const visibleAgents = state.agentAwareness.slice(0, 4);
      return '<section class="setup-guide"><div class="section-title"><h3>Team Awareness</h3><span class="count">' + awarenessCountLabel(state, activeRuns, riskyRuns) + '</span></div>' +
        '<div class="chips"><span class="chip">' + escapeHtml(state.stats.teamAgents) + ' agents</span><span class="chip">' + escapeHtml(activeRuns.length) + ' active runs</span><span class="chip">' + escapeHtml(state.stats.contextEntries) + ' context cards</span><span class="chip">' + escapeHtml(state.stats.openConflicts) + ' open overlaps</span></div>' +
        awarenessAgents(visibleAgents) +
        awarenessAttention(state, riskyRuns, failedRuns, pendingHandoffs) +
        awarenessRuns(activeRuns, state.runReceipts) +
        awarenessUpdates(updates) +
        '</section>';
    }
    function awarenessCountLabel(state, activeRuns, riskyRuns) {
      if (state.lastError) return 'offline';
      if (state.conflictWarnings.length) return state.conflictWarnings.length + ' overlap' + (state.conflictWarnings.length === 1 ? '' : 's');
      if (riskyRuns.length) return riskyRuns.length + ' overlap' + (riskyRuns.length === 1 ? '' : 's');
      if (activeRuns.length) return activeRuns.length + ' active';
      return 'quiet';
    }
    function awarenessAgents(agents) {
      if (!agents.length) return '<div class="empty">No connected agents yet. Connect this repo once to start sharing awareness.</div>';
      return '<div class="feed">' + agents.map((agent) => {
        const seen = agent.lastSeenAt ? timeAgo(agent.lastSeenAt) : 'not seen';
        const connection = agent.connectionStatus && agent.connectionStatus !== 'connected' ? ' / ' + agent.connectionStatus.replace(/_/g, ' ') : '';
        const task = agent.currentTask || (agent.status === 'idle' ? 'Waiting for work' : 'No current task reported');
        return '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(agent.name) + '</span><span class="feed-time">' + escapeHtml(seen) + '</span></div>' +
          '<p class="feed-body">' + escapeHtml(agent.status + connection + ' / ' + task) + '</p>' +
          '<p class="feed-body muted">' + escapeHtml(agent.role + (agent.environment ? ' / ' + agent.environment : '')) + '</p></article>';
      }).join('') + '</div>';
    }
    function awarenessAttention(state, riskyRuns, failedRuns, pendingHandoffs) {
      if (state.lastError) return '<div class="alert danger"><strong>Cannot sync awareness</strong><div class="muted">' + escapeHtml(state.lastError) + '</div></div>';
      if (state.conflictWarnings.length) {
        const conflict = state.conflictWarnings[0];
        const files = conflict.files.length ? ' Files: ' + conflict.files.slice(0, 3).join(', ') + '.' : '';
        const agents = conflict.agents.length ? ' Agents: ' + conflict.agents.join(', ') + '.' : '';
        return '<div class="alert"><strong>Possible overlap</strong><div class="muted">' + escapeHtml(conflict.summary + files + agents) + '</div></div>';
      }
      if (riskyRuns.length) {
        const run = riskyRuns[0];
        return '<div class="alert"><strong>Possible overlap</strong><div class="muted">' + escapeHtml(run.conflictSummary || run.agentName + ' is touching related work.') + '</div></div>';
      }
      if (failedRuns.length) {
        const run = failedRuns[0];
        return '<div class="alert"><strong>Agent run failed</strong><div class="muted">' + escapeHtml(run.agentName + ': ' + (run.outputSummary || run.decision || 'Check the run receipt for details.')) + '</div></div>';
      }
      if (state.pendingDiffs.length) return '<div class="alert"><strong>Review needed</strong><div class="muted">' + escapeHtml(state.pendingDiffs.length) + ' proposed diff' + (state.pendingDiffs.length === 1 ? '' : 's') + ' waiting.</div></div>';
      if (pendingHandoffs.length) return '<div class="alert"><strong>Handoff waiting</strong><div class="muted">' + escapeHtml(pendingHandoffs[0].title) + ': ' + escapeHtml(pendingHandoffs[0].detail) + '</div></div>';
      return '<p>No conflicts or blockers need your attention right now.</p>';
    }
    function awarenessRuns(activeRuns, receipts) {
      const runs = activeRuns.length ? activeRuns.slice(0, 3) : receipts.slice(0, 2);
      if (!runs.length) return '<div class="empty">No agent runs yet. Start an agent when you want shared context attached automatically.</div>';
      return '<div class="feed">' + runs.map((run) => {
        const status = ['queued', 'claimed', 'running', 'needs_approval'].includes(run.status) ? run.status : 'last ' + run.status;
        return '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(run.agentName) + '</span><span class="feed-time">' + timeAgo(run.queuedAt) + '</span></div>' +
          '<p class="feed-body">' + escapeHtml(status + ' / ' + run.workstream) + '</p>' +
          '<p class="feed-body muted">' + escapeHtml(run.decision || run.outputSummary || run.relevance || 'Context attached for this run.') + '</p></article>';
      }).join('') + '</div>';
    }
    function awarenessUpdates(entries) {
      if (!entries.length) return '';
      return '<div class="feed">' + entries.map((entry) =>
        '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(entry.agentName) + '</span><span class="feed-time">' + timeAgo(entry.createdAt) + '</span></div>' +
        '<p class="feed-body">' + escapeHtml(entry.summary) + '</p>' +
        (entry.nextAction ? '<p class="feed-body muted">Next: ' + escapeHtml(entry.nextAction) + '</p>' : '') + '</article>'
      ).join('') + '</div>';
    }
    function alertsSection(state) {
      const alerts = [];
      if (state.lastError) alerts.push('<div class="alert danger"><strong>Backend offline</strong><div class="muted">' + escapeHtml(state.lastError) + '</div></div>');
      state.warnings.forEach((warning) => alerts.push('<div class="alert"><strong>Needs attention</strong><div class="muted">' + escapeHtml(warning) + '</div></div>'));
      return alerts.length ? '<section class="section"><div class="section-title"><h3>Attention</h3><span class="count">' + alerts.length + '</span></div>' + alerts.join('') + '</section>' : '';
    }
    function nextActionSection(nextAction) {
      return '<section class="setup-guide tone-' + escapeHtml(nextAction.tone) + '"><div class="section-title"><h3>Suggested Next Step</h3><span class="count">' + escapeHtml(nextAction.kind.replace(/_/g, ' ')) + '</span></div>' +
        '<p><strong>' + escapeHtml(nextAction.title) + '</strong></p><p>' + escapeHtml(nextAction.detail) + '</p>' +
        '<div class="setup-actions"><button class="primary-action" data-command="' + escapeHtml(nextAction.command) + '"><span><strong>' + escapeHtml(nextAction.label) + '</strong><small>' + escapeHtml(nextAction.kind.replace(/_/g, ' ')) + '</small></span><span>Go</span></button></div></section>';
    }
    function contextSection(entries) {
      return '' +
        '<div class="setup-actions"><button class="primary-action secondary" data-command="handoff"><span><strong>Create Handoff</strong><small>Pass the next step to another agent</small></span><span>Go</span></button></div>' +
        (entries.length ? '<div class="feed">' + entries.slice(0, 5).map(contextItem).join('') + '</div>' : '<div class="empty">No shared context from other agents yet. When another agent publishes work, it appears here before your next run.</div>') +
        '';
    }
    function contextLayersSection(layers) {
      return layers.length ? '<div class="feed">' + layers.map((layer) =>
        '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(layer.title) + '</span><span class="feed-time">' + escapeHtml(layer.entries.length) + '</span></div>' +
        '<div class="chips"><span class="chip">' + escapeHtml(layer.kind.replace(/_/g, ' ')) + '</span><span class="chip">priority ' + escapeHtml(layer.priority) + '</span></div>' +
        layer.entries.slice(0, 3).map((entry) => '<p class="feed-body">' + escapeHtml(entry.agentName) + ': ' + escapeHtml(layerEntrySummary(entry, layer.kind)) + '</p>').join('') +
        '</article>'
      ).join('') + '</div>' : '<div class="empty">No layered context is ready yet.</div>';
    }
    function layerEntrySummary(entry, kind) {
      if (kind === 'blocker_warning' && entry.blockers && entry.blockers.length) return 'Blocked by ' + entry.blockers.join('; ');
      if (kind === 'durable_decision' && entry.decisions && entry.decisions.length) return entry.decisions.join('; ');
      if (kind === 'run_hint' && entry.intentMatches && entry.intentMatches.length) return 'Matches ' + entry.intentMatches.join(', ') + '. ' + (entry.nextAction || '');
      if (kind === 'active_task' && entry.plan) return entry.plan;
      return entry.summary || entry.nextAction || 'Context available.';
    }
    function contextItem(entry) {
      const cardType = entry.cardType || contextCardType(entry);
      return '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(cardType.toUpperCase()) + ': ' + escapeHtml(entry.agentName) + '</span><span class="feed-time">' + timeAgo(entry.createdAt) + '</span></div>' +
        '<div class="chips"><span class="chip">' + escapeHtml(entry.role) + '</span><span class="chip">' + escapeHtml(cardType) + '</span></div>' +
        '<p class="feed-body">' + escapeHtml(entry.summary) + '</p>' +
        '<p class="feed-body muted">Why: ' + escapeHtml(entry.relevance || contextRelevance(entry, cardType)) + '</p>' +
        '<p class="feed-body muted">Next: ' + escapeHtml(entry.nextAction || contextNextAction(entry, cardType)) + '</p>' +
        detailList('Decision', entry.decisions) +
        detailList('Blocker', entry.blockers) +
        '</article>';
    }
    function detailList(label, values) {
      if (!values || !values.length) return '';
      return '<div class="chips">' + values.slice(0, 2).map((value) => '<span class="chip">' + escapeHtml(label) + ': ' + escapeHtml(value) + '</span>').join('') + '</div>';
    }
    function contextCardType(entry) {
      if (entry.blockers && entry.blockers.length) return 'blocker';
      if (entry.decisions && entry.decisions.length) return 'decision';
      if (entry.filesTouched && entry.filesTouched.length) return 'finding';
      return 'status';
    }
    function contextRelevance(entry, cardType) {
      if (cardType === 'blocker') return 'A teammate is blocked; avoid building on unresolved assumptions.';
      if (cardType === 'decision') return 'A teammate made a decision that should shape follow-up work.';
      if (cardType === 'finding') return 'A teammate touched related implementation work recently.';
      return 'Recent teammate status may help avoid duplicated work.';
    }
    function contextNextAction(entry, cardType) {
      if (cardType === 'blocker') return 'Resolve or route around the blocker before depending on this work.';
      if (cardType === 'decision') return 'Follow this decision unless the developer asks to revisit it.';
      if (cardType === 'finding') return 'Check for overlap before editing the same area.';
      return 'Use as background only; prioritize the developer request.';
    }
    function diffsSection(diffs) {
      return '' +
        (diffs.length ? '<div class="feed">' + diffs.slice(0, 5).map((diff) =>
          '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(diff.filePath) + '</span><span class="feed-time">' + timeAgo(diff.createdAt) + '</span></div><p class="feed-body">Job ' + escapeHtml(diff.jobId) + '</p>' +
          '<div class="diff-actions"><button class="secondary" data-command="openDiff" data-diff-id="' + escapeHtml(diff.id) + '">Open</button><button data-command="approveDiff" data-diff-id="' + escapeHtml(diff.id) + '">Approve</button><button class="secondary" data-command="rejectDiff" data-diff-id="' + escapeHtml(diff.id) + '">Reject</button></div></article>'
        ).join('') + '</div>' : '<div class="empty">No proposed diffs are waiting for review.</div>') +
        '';
    }
    function handoffsSection(handoffs) {
      const needsAttention = handoffs.filter((handoff) => handoff.group === 'needs_attention').length;
      const inProgress = handoffs.filter((handoff) => handoff.group === 'in_progress').length;
      return '<div class="setup-actions"><button class="primary-action secondary" data-command="handoff"><span><strong>Create Handoff</strong><small>Pass work to a teammate agent</small></span><span>Go</span></button></div>' +
        '<div class="chips"><span class="chip">' + needsAttention + ' pending</span><span class="chip">' + inProgress + ' in progress</span></div>' +
        (handoffs.length ? '<div class="feed">' + handoffs.slice(0, 6).map((handoff) =>
          '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(handoff.title) + '</span><span class="feed-time">' + timeAgo(handoff.createdAt) + '</span></div>' +
          '<div class="chips"><span class="chip">' + escapeHtml(handoff.status) + '</span><span class="chip">' + escapeHtml(handoff.priority) + '</span><span class="chip">' + escapeHtml(handoff.group.replace(/_/g, ' ')) + '</span>' + (handoff.jobStatus ? '<span class="chip">job ' + escapeHtml(handoff.jobStatus) + '</span>' : '') + '</div>' +
          '<p class="feed-body">' + escapeHtml(handoff.detail) + '</p>' +
          '<p class="feed-body muted">Workstream: ' + escapeHtml(handoff.workstream) + '</p>' +
          '<div class="diff-actions"><button data-command="inspectHandoff" data-handoff-id="' + escapeHtml(handoff.id) + '">Inspect</button>' + (handoff.jobId ? '<button class="secondary" data-command="inspectHandoff" data-handoff-id="' + escapeHtml(handoff.id) + '">Job ' + escapeHtml(handoff.jobId) + '</button>' : '') + '</div></article>'
        ).join('') + '</div>' : '<div class="empty">No handoffs yet. Create one when another agent should continue the next step.</div>');
    }
    function runReceiptsSection(receipts) {
      return receipts.length ? '<div class="feed">' + receipts.slice(0, 6).map((receipt) => {
        const proofLabel = receipt.proofState === 'connector_received_context'
          ? 'connector received context'
          : receipt.proofState === 'queued_with_context'
            ? 'queued with context'
            : 'missing context';
        const conflict = receipt.conflictRisk === 'open'
          ? '<span class="chip danger">open overlap</span>'
          : '<span class="chip">no active overlap</span>';
        return '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(receipt.agentName) + ': ' + escapeHtml(receipt.status) + '</span><span class="feed-time">' + timeAgo(receipt.queuedAt) + '</span></div>' +
          '<div class="chips"><span class="chip">' + escapeHtml(proofLabel) + '</span><span class="chip">' + escapeHtml(receipt.contextEntryCount) + ' cards</span>' + conflict + '<span class="chip">' + escapeHtml(receipt.workstream) + '</span></div>' +
          '<p class="feed-body">' + escapeHtml(receipt.decision || receipt.outputSummary || receipt.relevance || 'No run output yet.') + '</p>' +
          '<p class="feed-body muted">Context: ' + escapeHtml(receipt.contextPackId || 'not attached') + '</p>' +
          (receipt.nextAction ? '<p class="feed-body muted">Next: ' + escapeHtml(receipt.nextAction) + '</p>' : '') +
          (receipt.conflictSummary ? '<p class="feed-body muted">Overlap: ' + escapeHtml(receipt.conflictSummary) + '</p>' : '') +
          '<div class="diff-actions"><button data-command="openRunReceipt" data-job-id="' + escapeHtml(receipt.jobId) + '">Open Receipt</button></div></article>';
      }).join('') + '</div>' : '<div class="empty">No run receipts yet. Run an agent task to see the context proof trail here.</div>';
    }
    function workstreamsSection(workstreams) {
      return workstreams.length ? '<div class="feed">' + workstreams.slice(0, 6).map((workstream) =>
        '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(workstream.title) + '</span><span class="feed-time">' + timeAgo(workstream.updatedAt) + '</span></div>' +
        '<div class="chips"><span class="chip">' + escapeHtml(workstream.status) + '</span><span class="chip">' + escapeHtml(workstream.owner) + '</span></div>' +
        '<p class="feed-body">' + escapeHtml(workstream.detail) + '</p>' +
        '<div class="diff-actions">' + workstreamActions(workstream) + '</div></article>'
      ).join('') + '</div>' : '<div class="empty">No workstreams yet. Run or hand off work to create one.</div>';
    }
    function workstreamActions(workstream) {
      const archiveAction = workstream.status === 'archived'
        ? ''
        : '<button class="secondary" data-command="archiveWorkstream" data-workstream-id="' + escapeHtml(workstream.id) + '">Archive</button>';
      const stateAction = workstream.status === 'active'
        ? '<button class="secondary" data-command="blockWorkstream" data-workstream-id="' + escapeHtml(workstream.id) + '">Block</button><button data-command="completeWorkstream" data-workstream-id="' + escapeHtml(workstream.id) + '">Complete</button>'
        : '<button data-command="reopenWorkstream" data-workstream-id="' + escapeHtml(workstream.id) + '">Reopen</button>';
      return '<button class="secondary" data-command="renameWorkstream" data-workstream-id="' + escapeHtml(workstream.id) + '">Rename</button>' +
        '<button class="secondary" data-command="assignWorkstream" data-workstream-id="' + escapeHtml(workstream.id) + '">Assign</button>' +
        stateAction + archiveAction;
    }
    function timelineSection(timeline) {
      return '<button class="mini-button" data-command="timeline">Open Full Timeline</button>' +
        (timeline.length ? '<div class="feed">' + timeline.slice(0, 6).map((item) =>
          '<article class="feed-item"><div class="feed-head"><span class="feed-title">' + escapeHtml(item.title) + '</span><span class="feed-time">' + escapeHtml(item.subtitle) + '</span></div><p class="feed-body">' + escapeHtml(item.body) + '</p></article>'
        ).join('') + '</div>' : '<div class="empty">No team activity yet.</div>') +
        '';
    }
    function timeAgo(value) {
      const date = new Date(value);
      if (!value || Number.isNaN(date.getTime())) return '';
      const seconds = Math.max(1, Math.floor((Date.now() - date.getTime()) / 1000));
      if (seconds < 60) return 'now';
      const minutes = Math.floor(seconds / 60);
      if (minutes < 60) return minutes + 'm ago';
      const hours = Math.floor(minutes / 60);
      if (hours < 24) return hours + 'h ago';
      return date.toLocaleDateString();
    }
    function captureLocalUiState() {
      const input = document.getElementById('chatPrompt');
      if (input) chatDraft = input.value;
      chatWasFocused = document.activeElement && document.activeElement.id === 'chatPrompt';
      document.querySelectorAll('details.panel[data-panel]').forEach((panel) => {
        openPanelState[panel.dataset.panel] = panel.open;
      });
    }
    function restoreLocalUiState() {
      const input = document.getElementById('chatPrompt');
      if (input && !input.disabled) {
        input.value = chatDraft;
        if (chatWasFocused) input.focus();
      }
      document.querySelectorAll('details.panel[data-panel]').forEach((panel) => {
        if (Object.prototype.hasOwnProperty.call(openPanelState, panel.dataset.panel)) {
          panel.open = openPanelState[panel.dataset.panel];
        }
      });
      const log = document.getElementById('chatLog');
      if (log) log.scrollTop = log.scrollHeight;
    }
    vscode.postMessage({ command: 'refresh' });
  </script>
</body>
</html>`;
  }
}

async function openDashboard() {
  await vscode.commands.executeCommand("workbench.view.extension.multigents");
}

async function quickActions() {
  const current = settings();
  const actions = [
    { label: "Run Agent With Team Context", fn: runWithSharedContext },
    { label: "Create Agent Handoff", fn: createHandoff },
    { label: "Start Local Agent", fn: startLocalAgent },
    { label: "Open Context File", fn: openContextFile },
    { label: "Show Team Timeline", fn: showTeamTimeline },
    { label: "Review Proposed Diffs", fn: reviewProposedDiffs },
    { label: current.agentId ? "Setup Workspace Again" : "Setup Workspace", fn: setupWorkspace }
  ];
  const selected = await vscode.window.showQuickPick(actions, { title: "Multigents" });
  if (selected) await selected.fn();
}

async function setupWorkspace() {
  const current = settings();
  const serverUrl = await vscode.window.showInputBox({ title: "Multigents server URL", value: current.serverUrl, ignoreFocusOut: true });
  if (!serverUrl) return;
  const workspaceId = await vscode.window.showInputBox({ title: "Workspace ID", value: current.workspaceId, ignoreFocusOut: true });
  if (!workspaceId) return;
  const provider = await vscode.window.showQuickPick(["codex", "claude", "cursor", "generic"], { title: "Agent provider" });
  if (!provider) return;
  const agentName = await vscode.window.showInputBox({ title: "Agent name", value: defaultAgentName(provider), ignoreFocusOut: true });
  if (!agentName) return;
  const role = await vscode.window.showInputBox({ title: "Agent role", value: "Implementation", ignoreFocusOut: true });
  if (!role) return;
  const writeMode = await vscode.window.showQuickPick(["direct", "proposed"] satisfies WriteMode[], { title: "Write mode" });
  if (!writeMode) return;

  await updateConfig("serverUrl", serverUrl);
  await updateConfig("workspaceId", workspaceId);
  await updateConfig("provider", provider);
  await updateConfig("writeMode", writeMode);
  await updateConfig("commandTemplate", providerCommandTemplate(provider));

  const response = await post<{ agent: Agent }>(`${serverUrl}/api/agents/register`, {
    workspaceId,
    ownerId: "user-dev-1",
    pluginId: `plugin-${provider}`,
    name: agentName,
    role,
    environment: vscode.env.machineId,
    branch: "main"
  });
  await updateConfig("agentId", response.agent.id);
  await post<WorkspaceSnapshot>(`${serverUrl}/api/runner-config`, {
    agentId: response.agent.id,
    repoPath: workspaceRoot(),
    commandTemplate: providerCommandTemplate(provider),
    writeMode,
    contextFilePath: current.contextFilePath
  });
  await refreshSharedContext();
  vscode.window.showInformationMessage(`Multigents setup complete for ${response.agent.name}.`);
  await refreshDashboardData();
}

async function startLocalAgent() {
  let current = settings();
  if (!current.agentId) {
    const setup = await vscode.window.showInformationMessage("Set up Multigents before starting the local agent.", "Setup Workspace", "Cancel");
    if (setup !== "Setup Workspace") return;
    await setupWorkspace();
    current = settings();
    if (!current.agentId) return;
  }

  const root = workspaceRoot();
  if (!root) {
    vscode.window.showErrorMessage("Open a workspace folder before starting the Multigents agent.");
    return;
  }

  if (connectorStarted && connectorTerminal && !connectorTerminal.exitStatus) {
    connectorTerminal.show();
    vscode.window.showInformationMessage("Multigents local agent connector is already running.");
    return;
  }

  if (!connectorTerminal || connectorTerminal.exitStatus) {
    connectorTerminal = vscode.window.createTerminal({ name: "Multigents Agent", cwd: root });
  }
  connectorStarted = true;
  connectorTerminal.show();
  connectorTerminal.sendText(connectorCommand(current, root));
  vscode.window.showInformationMessage("Multigents local agent connector started.");
  await refreshDashboardData();
}

async function connectWorkspace() {
  const current = settings();
  const serverUrl = await vscode.window.showInputBox({ title: "Multigents server URL", value: current.serverUrl });
  if (!serverUrl) return;
  const workspaceId = await vscode.window.showInputBox({ title: "Workspace ID", value: current.workspaceId });
  if (!workspaceId) return;
  await updateConfig("serverUrl", serverUrl);
  await updateConfig("workspaceId", workspaceId);
  vscode.window.showInformationMessage("Multigents workspace connected.");
  await refreshDashboardData();
}

async function registerAgent() {
  const current = settings();
  const name = await vscode.window.showInputBox({ title: "Agent name", value: "VS Code Agent" });
  if (!name) return;
  const role = await vscode.window.showInputBox({ title: "Agent role", value: "Implementation" });
  if (!role) return;
  const pluginId = `plugin-${current.provider}`;
  const response = await post<{ agent: Agent }>(`${current.serverUrl}/api/agents/register`, {
    workspaceId: current.workspaceId,
    ownerId: "user-dev-1",
    pluginId,
    name,
    role,
    environment: vscode.env.machineId,
    branch: "main"
  });
  await updateConfig("agentId", response.agent.id);
  vscode.window.showInformationMessage(`Registered ${response.agent.name}.`);
  await refreshDashboardData();
}

async function addManualTeamNote() {
  const current = settings();
  if (!ensureAgent(current)) return;

  const summary = await vscode.window.showInputBox({
    title: "Add Manual Team Note",
    prompt: "Share only important context that was not captured by an agent run.",
    ignoreFocusOut: true
  });
  if (!summary) return;

  const filesTouched = splitList(await vscode.window.showInputBox({
    title: "Related files",
    prompt: "Optional comma or newline separated paths",
    ignoreFocusOut: true
  }));

  await post<WorkspaceSnapshot>(`${current.serverUrl}/api/agents/context`, {
    agentId: current.agentId,
    summary,
    plan: "Manual team note. Prefer automatic run context for normal work updates.",
    filesTouched,
    decisions: [],
    blockers: [],
    transcriptExcerpt: summary
  });
  await refreshSharedContext();
  vscode.window.showInformationMessage("Manual team note shared.");
  await refreshDashboardData();
}

async function createHandoff() {
  const current = settings();
  if (!ensureAgent(current)) return;

  const snapshot = await getSnapshot(current);
  const currentAgent = snapshot.agents.find((agent) => agent.id === current.agentId);
  const targetOptions = snapshot.agents
    .filter((agent) => agent.id !== current.agentId)
    .map((agent) => ({
      label: agent.name,
      description: agent.role,
      detail: `${agent.status}${agent.currentTask ? ` / ${agent.currentTask}` : ""}`,
      agent
    }));
  if (!currentAgent) {
    vscode.window.showErrorMessage("The current Multigents agent was not found in this workspace.");
    return;
  }
  if (!targetOptions.length) {
    vscode.window.showInformationMessage("Register another agent before creating a handoff.");
    return;
  }

  const target = await vscode.window.showQuickPick(targetOptions, {
    title: "Handoff target agent",
    placeHolder: "Choose the agent that should continue this work",
    ignoreFocusOut: true
  });
  if (!target) return;

  const summary = await vscode.window.showInputBox({
    title: "Handoff summary",
    prompt: "What has been done or decided so far?",
    ignoreFocusOut: true
  });
  if (!summary) return;

  const nextStep = await vscode.window.showInputBox({
    title: "Target agent next step",
    prompt: "What should the target agent do next?",
    ignoreFocusOut: true
  });
  if (!nextStep) return;

  const acceptanceCriteria = splitList(await vscode.window.showInputBox({
    title: "Acceptance criteria",
    prompt: "Comma, semicolon, or newline separated checks for the target agent",
    ignoreFocusOut: true
  }));
  const blockers = splitList(await vscode.window.showInputBox({
    title: "Known blockers",
    prompt: "Comma, semicolon, or newline separated risks or blockers",
    ignoreFocusOut: true
  }));
  const priority = await vscode.window.showQuickPick(["normal", "high", "low"] as const, {
    title: "Handoff priority",
    ignoreFocusOut: true
  });
  if (!priority) return;

  const result = await post<{ handoff: { jobId?: string }; snapshot: WorkspaceSnapshot }>(`${current.serverUrl}/api/handoffs`, {
    workspaceId: current.workspaceId,
    fromAgentId: current.agentId,
    toAgentId: target.agent.id,
    summary,
    nextStep,
    acceptanceCriteria,
    blockers,
    priority
  });
  latestSnapshot = result.snapshot;
  await refreshSharedContext();
  vscode.window.showInformationMessage(`Handoff queued for ${target.agent.name}${result.handoff.jobId ? ` (${result.handoff.jobId})` : ""}.`);
  await refreshDashboardData();
}

async function inspectHandoff(handoffId: string) {
  const snapshot = latestSnapshot ?? await getSnapshot(settings());
  const handoff = snapshot.handoffs?.find((candidate) => candidate.id === handoffId);
  if (!handoff) {
    vscode.window.showWarningMessage("Refresh Multigents before inspecting this handoff.");
    return;
  }
  const agents = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  const job = handoff.jobId ? snapshot.jobs.find((candidate) => candidate.id === handoff.jobId) : undefined;
  const from = agents.get(handoff.fromAgentId)?.name ?? handoff.fromAgentId;
  const to = agents.get(handoff.toAgentId)?.name ?? handoff.toAgentId;
  const action = await vscode.window.showInformationMessage(
    `${from} -> ${to}: ${handoff.nextStep}${job ? ` (${job.status})` : ""}`,
    { modal: true, detail: `${handoff.summary}\n\nPriority: ${handoff.priority}\nStatus: ${handoff.status}${handoff.jobId ? `\nJob: ${handoff.jobId}` : ""}` },
    "Switch To Target",
    "Copy Job ID",
    "Refresh"
  );
  if (action === "Switch To Target") {
    await updateConfig("agentId", handoff.toAgentId);
    await refreshSharedContext();
    vscode.window.showInformationMessage(`Awareness switched to ${to}.`);
  } else if (action === "Copy Job ID" && handoff.jobId) {
    await vscode.env.clipboard.writeText(handoff.jobId);
    vscode.window.showInformationMessage(`Copied ${handoff.jobId}.`);
  } else if (action === "Refresh") {
    await refreshDashboardData();
  }
}

async function openRunReceipt(jobId: string) {
  const current = settings();
  const baseUrl = current.serverUrl.replace(/\/+$/, "");
  await vscode.env.openExternal(vscode.Uri.parse(`${baseUrl}/runs/${encodeURIComponent(jobId)}`));
}

async function updateWorkstreamFromDashboard(
  workstreamId: string,
  action: "rename" | "assign" | "active" | "completed" | "blocked" | "archived"
) {
  const current = settings();
  const workstream = latestSnapshot?.workstreams?.find((candidate) => candidate.id === workstreamId);
  if (!workstream) {
    vscode.window.showWarningMessage("Refresh Multigents before updating this workstream.");
    return;
  }

  const payload: {
    workspaceId: string;
    title?: string;
    status?: Workstream["status"];
    ownerAgentId?: string | null;
    actorAgentId?: string;
  } = {
    workspaceId: current.workspaceId,
    actorAgentId: current.agentId || undefined
  };

  if (action === "rename") {
    const title = await vscode.window.showInputBox({
      title: "Rename Workstream",
      value: workstream.title,
      prompt: "Give this line of work a clear, outcome-based name",
      ignoreFocusOut: true
    });
    if (!title) return;
    payload.title = title;
  } else if (action === "assign") {
    const agents = latestSnapshot?.agents ?? [];
    const selected = await vscode.window.showQuickPick([
      { label: "Unassigned", description: "Clear the owner", agentId: null },
      ...agents.map((agent) => ({
        label: agent.name,
        description: agent.role,
        detail: agent.currentTask,
        agentId: agent.id
      }))
    ], {
      title: "Assign Workstream Owner",
      placeHolder: "Choose the agent accountable for this workstream",
      ignoreFocusOut: true
    });
    if (!selected) return;
    payload.ownerAgentId = selected.agentId;
  } else {
    payload.status = action;
  }

  latestSnapshot = await post<WorkspaceSnapshot>(`${current.serverUrl}/api/workstreams/${encodeURIComponent(workstreamId)}`, payload);
  vscode.window.showInformationMessage(`Workstream updated: ${payload.title ?? payload.status ?? "owner changed"}.`);
  await refreshDashboardData();
}

async function runWithSharedContext() {
  let current = settings();
  if (!current.agentId) {
    const setup = await vscode.window.showInformationMessage("Set up Multigents before running an agent.", "Setup Workspace", "Cancel");
    if (setup !== "Setup Workspace") return;
    await setupWorkspace();
    current = settings();
    if (!current.agentId) return;
  }

  const prompt = await vscode.window.showInputBox({
    title: "Run Agent With Team Context",
    prompt: "What should this agent do?",
    ignoreFocusOut: true
  });
  if (!prompt) return;

  try {
    const queued = await queueSharedContextJob(prompt, { askToStartConnector: true });

    output.show(true);
    vscode.window.showInformationMessage(`Queued with ${queued.contextEntries} shared context entr${queued.contextEntries === 1 ? "y" : "ies"}.`);
    await refreshDashboardData();
  } catch (error) {
    lastError = errorMessage(error);
    updateStatusBar();
    dashboardProvider.postState();
    vscode.window.showErrorMessage(lastError);
  }
}

async function runChatPrompt(prompt: string) {
  const trimmed = prompt.trim();
  if (!trimmed) return;
  const current = settings();
  if (!current.agentId) {
    appendChatMessage({
      role: "system",
      body: "Set up this workspace before chatting with the agent. Use Setup Workspace to register the repo and local agent.",
      status: "error"
    });
    dashboardProvider.postState();
    return;
  }
  if (!connectorStarted) {
    appendChatMessage({
      role: "system",
      body: "The local agent is not connected yet. Start Local Agent first, then send the prompt again from chat.",
      status: "error"
    });
    dashboardProvider.postState();
    return;
  }

  const userMessage = appendChatMessage({
    role: "user",
    body: trimmed,
    status: "done"
  });
  const waitingMessage = appendChatMessage({
    role: "agent",
    body: "Working on it",
    status: "waiting"
  });
  dashboardProvider.postState();

  try {
    const queued = await queueSharedContextJob(trimmed, { askToStartConnector: false });
    activeChatJobId = queued.job?.id;
    waitingMessage.jobId = queued.job?.id;
    waitingMessage.body = `Queued ${queued.job?.id ?? "job"} with ${queued.contextEntries} shared context entr${queued.contextEntries === 1 ? "y" : "ies"}.`;
    dashboardProvider.postState();
    void waitForChatJobCompletion(queued.job?.id, waitingMessage.id);
  } catch (error) {
    waitingMessage.status = "error";
    waitingMessage.body = errorMessage(error);
    activeChatJobId = undefined;
    if (!userMessage.jobId) userMessage.jobId = waitingMessage.jobId;
    dashboardProvider.postState();
    vscode.window.showErrorMessage(waitingMessage.body);
  }
}

async function queueSharedContextJob(prompt: string, options?: { askToStartConnector?: boolean }) {
  let current = settings();
  if (!current.agentId) {
    const setup = await vscode.window.showInformationMessage("Set up Multigents before running an agent.", "Setup Workspace", "Cancel");
    if (setup !== "Setup Workspace") throw new Error("Multigents setup is required before running an agent.");
    await setupWorkspace();
    current = settings();
    if (!current.agentId) throw new Error("Multigents setup did not finish.");
  }

  await publishHeartbeat("active", `Preparing shared-context run: ${prompt}`);
  const snapshot = await getSnapshot(current);
  const shouldContinue = await confirmPreRunWarnings(current, snapshot);
  if (!shouldContinue) throw new Error("Run cancelled before queueing.");

  if (!connectorStarted && options?.askToStartConnector) {
    const start = await vscode.window.showInformationMessage("The local Multigents agent is not started in this VS Code session.", "Start Agent", "Queue Anyway", "Cancel");
    if (start === "Start Agent") await startLocalAgent();
    if (start === "Cancel" || !start) throw new Error("Run cancelled before queueing.");
  }

  const pack = await refreshSharedContext();
  const jobResult = await post<WorkspaceSnapshot>(`${current.serverUrl}/api/workbench/jobs`, {
    workspaceId: current.workspaceId,
    agentId: current.agentId,
    prompt
  });
  const job = latestJobForAgent(jobResult, current.agentId);
  if (!job) throw new Error("Multigents queued the prompt, but the job id was not returned.");

  output.appendLine(`Queued ${job?.id ?? "job"} for ${current.agentId}.`);
  output.appendLine(`Injected ${pack.entries.length} context entr${pack.entries.length === 1 ? "y" : "ies"} into ${current.contextFilePath}.`);
  await refreshDashboardData();
  return { job, contextEntries: pack.entries.length };
}

async function waitForChatJobCompletion(jobId: string | undefined, messageId: string) {
  if (!jobId) return;
  for (let attempt = 0; attempt < 240; attempt += 1) {
    await delay(2500);
    await refreshDashboardData(false);
    const final = finalJobEvent(jobId);
    if (final) {
      completeChatMessage(messageId, final.body, final.type === "failed" ? "error" : "done", jobId);
      activeChatJobId = undefined;
      dashboardProvider.postState();
      return;
    }
    const job = latestSnapshot?.jobs.find((candidate) => candidate.id === jobId);
    if (job?.status === "failed") {
      completeChatMessage(messageId, job.failedReason ?? "The agent run failed.", "error", jobId);
      activeChatJobId = undefined;
      dashboardProvider.postState();
      return;
    }
  }
  completeChatMessage(messageId, "The job is still running in the background. Refresh awareness to check again.", "waiting", jobId);
}

async function refreshSharedContext(): Promise<ContextPack> {
  const current = settings();
  if (!ensureAgent(current)) {
    throw new Error("Set multigents.agentId or run Multigents: Register Agent first.");
  }
  const pack = await getJson<ContextPack>(`${current.serverUrl}/api/workspaces/${encodeURIComponent(current.workspaceId)}/context-pack?agentId=${encodeURIComponent(current.agentId)}`);
  latestContextPack = pack;
  await writeWorkspaceFile(current.contextFilePath, `${pack.renderedMarkdown}\n`);
  output.appendLine(`Updated ${current.contextFilePath} with ${pack.entries.length} context entr${pack.entries.length === 1 ? "y" : "ies"}.`);
  return pack;
}

async function openContextFile() {
  const current = settings();
  const uri = workspaceUri(current.contextFilePath);
  if (!uri) return;
  await refreshSharedContext();
  const document = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(document, { preview: false });
}

async function showTeamTimeline() {
  const current = settings();
  const snapshot = latestSnapshot ?? await getSnapshot(current);
  const agents = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  const items = [
    ...snapshot.jobs.map((job) => ({
      label: `$(play) ${agents.get(job.agentId)?.name ?? job.agentId}: ${job.status}`,
      description: shortDate(job.createdAt),
      detail: job.prompt,
      markdown: jobMarkdown(job, agents.get(job.agentId))
    })),
    ...snapshot.contexts.map((context) => ({
      label: `$(note) ${agents.get(context.agentId)?.name ?? context.agentId}: context`,
      description: shortDate(context.createdAt),
      detail: context.summary,
      markdown: contextMarkdown(context, agents.get(context.agentId))
    }))
  ].sort((a, b) => String(b.description).localeCompare(String(a.description))).slice(0, 40);

  if (!items.length) {
    vscode.window.showInformationMessage("No Multigents team timeline entries yet.");
    return;
  }

  const selected = await vscode.window.showQuickPick(items, {
    title: "Multigents Team Timeline",
    placeHolder: "Pick an agent event to inspect"
  });
  if (!selected) return;
  await openMarkdown(selected.markdown);
}

async function reviewProposedDiffs() {
  const current = settings();
  if (!ensureAgent(current)) return;

  const snapshot = latestSnapshot ?? await getSnapshot(current);
  const pending = pendingDiffs(snapshot, current.agentId);
  if (!pending.length) {
    vscode.window.showInformationMessage("No proposed Multigents diffs are waiting for review.");
    return;
  }

  const selected = await vscode.window.showQuickPick(pending.map((diff) => ({
    label: diff.filePath,
    description: diff.agentId === current.agentId ? "this agent" : diff.agentId,
    detail: `Job ${diff.jobId} / ${shortDate(diff.createdAt)}`,
    diff
  })), {
    title: "Review Proposed Multigents Diffs",
    placeHolder: "Pick a proposed file change"
  });
  if (!selected) return;

  await openDiff(selected.diff);
  const decision = await vscode.window.showQuickPick(["Approve", "Reject", "Skip"], {
    title: selected.diff.filePath,
    placeHolder: "Apply this proposed change?"
  });
  if (!decision || decision === "Skip") return;

  const route = decision === "Approve" ? "approve" : "reject";
  await post<WorkspaceSnapshot>(`${current.serverUrl}/api/diffs/${encodeURIComponent(selected.diff.id)}/${route}`, {});
  vscode.window.showInformationMessage(`${decision}d ${selected.diff.filePath}.`);
  await refreshDashboardData();
}

async function openDiffById(diffId: string) {
  const snapshot = latestSnapshot ?? await getSnapshot(settings());
  const diff = snapshot.proposedDiffs.find((candidate) => candidate.id === diffId);
  if (diff) await openDiff(diff);
}

async function decideDiffById(diffId: string, decision: "approve" | "reject") {
  const current = settings();
  await post<WorkspaceSnapshot>(`${current.serverUrl}/api/diffs/${encodeURIComponent(diffId)}/${decision}`, {});
  vscode.window.showInformationMessage(`${decision === "approve" ? "Approved" : "Rejected"} proposed diff.`);
}

async function refreshDashboardData(showErrors = true) {
  const current = settings();
  try {
    latestSnapshot = await getSnapshot(current);
    if (current.agentId) {
      latestContextPack = await getJson<ContextPack>(`${current.serverUrl}/api/workspaces/${encodeURIComponent(current.workspaceId)}/context-pack?agentId=${encodeURIComponent(current.agentId)}`);
    }
    reconcileActiveChatJob();
    lastRefreshAt = new Date().toISOString();
    lastError = undefined;
  } catch (error) {
    lastError = errorMessage(error);
    if (showErrors) output.appendLine(lastError);
  }
  updateStatusBar();
  dashboardProvider.postState();
}

async function confirmPreRunWarnings(current: Settings, snapshot: WorkspaceSnapshot) {
  const warnings = buildPreRunWarnings(current.agentId, snapshot);
  if (!warnings.length) return true;

  const choice = await vscode.window.showWarningMessage(
    warnings.slice(0, 3).join(" "),
    "Continue",
    "Review Proposed Diffs",
    "Open Timeline",
    "Cancel"
  );
  if (choice === "Continue") return true;
  if (choice === "Review Proposed Diffs") await reviewProposedDiffs();
  if (choice === "Open Timeline") await showTeamTimeline();
  return false;
}

function buildPreRunWarnings(agentId: string, snapshot: WorkspaceSnapshot) {
  const warnings: string[] = [];
  const openConflicts = snapshot.conflicts.filter((conflict) => conflict.status === "open" && conflict.agentIds.includes(agentId));
  if (openConflicts.length) {
    warnings.push(`Open overlap: ${openConflicts[0].summary}`);
  }
  const currentDiffs = snapshot.proposedDiffs.filter((diff) => diff.status === "pending" && diff.agentId === agentId);
  if (currentDiffs.length) {
    warnings.push(`${currentDiffs.length} proposed diff${currentDiffs.length === 1 ? "" : "s"} still need review.`);
  }
  const latestOwn = latestContextForAgent(snapshot.contexts, agentId);
  const ownFiles = new Set(latestOwn?.filesTouched ?? []);
  if (ownFiles.size) {
    const overlap = snapshot.contexts.find((context) => context.agentId !== agentId && context.filesTouched.some((file) => ownFiles.has(file)));
    if (overlap) warnings.push(`Recent agent context also touched ${overlap.filesTouched.filter((file) => ownFiles.has(file)).join(", ")}.`);
  }
  return warnings;
}

async function publishHeartbeat(status: string, currentTask: string) {
  const current = settings();
  await post<WorkspaceSnapshot>(`${current.serverUrl}/api/agents/heartbeat`, {
    agentId: current.agentId,
    status,
    currentTask,
    environment: vscode.env.machineId,
    repoPath: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
    commandTemplate: current.commandTemplate,
    writeMode: current.writeMode,
    contextFilePath: current.contextFilePath
  });
}

function buildDashboardState(): DashboardState {
  const current = settings();
  const agents = new Map((latestSnapshot?.agents ?? []).map((agent) => [agent.id, agent]));
  const agent = current.agentId ? agents.get(current.agentId) : undefined;
  const contextEntries = latestContextPack?.entries ?? [];
  const contextLayers = latestContextPack?.layers ?? [];
  const agentAwareness = latestSnapshot ? agentAwarenessItems(latestSnapshot, current.agentId) : [];
  const conflictWarnings = latestSnapshot ? conflictWarningItems(latestSnapshot, agents) : [];
  const diffs = latestSnapshot ? pendingDiffs(latestSnapshot, current.agentId) : [];
  const warnings = latestSnapshot && current.agentId ? buildPreRunWarnings(current.agentId, latestSnapshot) : [];
  const handoffs = latestSnapshot ? handoffItems(latestSnapshot, agents) : [];
  const runReceipts = latestSnapshot ? runReceiptItems(latestSnapshot, agents) : [];
  const workstreams = latestSnapshot ? workstreamItems(latestSnapshot, agents) : [];
  const openConflicts = latestSnapshot?.conflicts.filter((conflict) => conflict.status === "open").length ?? 0;
  const activeJobs = latestSnapshot?.jobs.filter((job) => isActiveJob(job.status)).length ?? 0;
  const nextAction = buildNextAction(current, latestSnapshot, diffs, warnings);
  return {
    settings: current,
    agent,
    connected: Boolean(latestSnapshot && !lastError),
    connectorStarted,
    lastRefreshAt,
    lastError,
    stats: {
      teamAgents: latestSnapshot?.agents.length ?? 0,
      activeJobs,
      contextEntries: contextEntries.length,
      pendingDiffs: diffs.length,
      openConflicts
    },
    readiness: buildReadiness(current, agent, contextEntries.length, diffs.length, warnings.length),
    nextAction,
    contextEntries,
    contextLayers,
    agentAwareness,
    conflictWarnings,
    handoffs,
    runReceipts,
    workstreams,
    chat: {
      messages: chatMessages.slice(-20),
      waiting: Boolean(activeChatJobId),
      waitingJobId: activeChatJobId,
      enabled: Boolean(current.agentId && connectorStarted && !activeChatJobId),
      disabledReason: chatDisabledReason(current),
      actionCommand: !current.agentId ? "setup" : !connectorStarted ? "start" : undefined,
      actionLabel: !current.agentId ? "Setup Workspace" : !connectorStarted ? "Start Local Agent" : undefined
    },
    timeline: latestSnapshot ? timelineItems(latestSnapshot, agents).slice(0, 8) : [],
    pendingDiffs: diffs.map((diff) => ({
      id: diff.id,
      filePath: diff.filePath,
      agentId: diff.agentId,
      jobId: diff.jobId,
      createdAt: diff.createdAt
    })),
    warnings
  };
}

function buildNextAction(
  current: Settings,
  snapshot: WorkspaceSnapshot | undefined,
  diffs: ProposedDiff[],
  warnings: string[]
): DashboardState["nextAction"] {
  if (!current.agentId) {
    return {
      kind: "setup",
      title: "Connect this repo first",
      detail: "Register a local agent before routing work with shared context.",
      command: "setup",
      label: "Setup Workspace",
      tone: "muted"
    };
  }
  if (lastError || !snapshot) {
    return {
      kind: "refresh",
      title: "Refresh the backend connection",
      detail: lastError ?? "Awareness needs a fresh workspace snapshot before it can guide the next step.",
      command: "refresh",
      label: "Refresh Awareness",
      tone: "danger"
    };
  }
  if (diffs.length) {
    return {
      kind: "review",
      title: "Review proposed diffs",
      detail: `${diffs.length} proposed diff${diffs.length === 1 ? "" : "s"} should be approved or rejected before queueing more work.`,
      command: "review",
      label: "Review Diffs",
      tone: "warning"
    };
  }
  if (warnings.length) {
    return {
      kind: "resolve_conflict",
      title: "Resolve overlap before running",
      detail: warnings[0],
      command: "timeline",
      label: "Open Timeline",
      tone: "danger"
    };
  }
  const activeJob = snapshot.jobs.find((job) => job.agentId === current.agentId && isActiveJob(job.status));
  if (activeJob) {
    return {
      kind: "wait",
      title: "Wait for the current job",
      detail: `${activeJob.status}: ${activeJob.prompt}`,
      command: "refresh",
      label: "Refresh",
      tone: "muted"
    };
  }
  const pendingHandoff = snapshot.handoffs?.find((handoff) => handoff.status === "pending" && (handoff.fromAgentId === current.agentId || handoff.toAgentId === current.agentId));
  if (pendingHandoff) {
    return {
      kind: "handoff",
      title: "Continue the pending handoff",
      detail: pendingHandoff.nextStep,
      command: "handoff",
      label: "Create Handoff",
      tone: "warning"
    };
  }
  if (!connectorStarted) {
    return {
      kind: "start",
      title: "Start the local connector",
      detail: "The agent is registered; start the connector so queued work can execute.",
      command: "start",
      label: "Start Agent",
      tone: "muted"
    };
  }
  return {
    kind: "run",
    title: "Run with shared context",
    detail: "The path is clear to queue the next agent task.",
    command: "focusChat",
    label: "Write Prompt",
    tone: "ready"
  };
}

function buildReadiness(current: Settings, agent: Agent | undefined, contextCount: number, pendingDiffCount: number, warningCount: number): DashboardState["readiness"] {
  const hasAgent = Boolean(current.agentId);
  const serverReady = Boolean(latestSnapshot && !lastError);
  const setupStatus = hasAgent && serverReady ? "done" : hasAgent && lastError ? "blocked" : "current";
  const startStatus = !hasAgent ? "pending" : connectorStarted ? "done" : "current";
  const runStatus = !hasAgent || !connectorStarted ? "pending" : pendingDiffCount || warningCount ? "blocked" : "current";
  const steps: DashboardState["readiness"]["steps"] = [
    {
      label: "Setup workspace",
      detail: hasAgent ? `${current.workspaceId} is linked` : "Connect the repo, provider, and local agent",
      status: setupStatus,
      command: "setup",
      actionLabel: hasAgent ? "Edit" : "Setup"
    },
    {
      label: "Start local agent",
      detail: connectorStarted ? "Connector terminal is listening for jobs" : "Launch the connector in this repo",
      status: startStatus,
      command: "start",
      actionLabel: connectorStarted ? "Show" : "Start"
    },
    {
      label: "Run with team context",
      detail: `${contextCount} shared context entr${contextCount === 1 ? "y" : "ies"} will be injected`,
      status: runStatus,
      command: pendingDiffCount ? "review" : "run",
      actionLabel: pendingDiffCount ? "Review" : "Run"
    }
  ];

  if (!hasAgent) {
    return {
      title: "Ready to onboard",
      detail: "Set up this workspace once, then run agents from here with shared context already attached.",
      tone: "muted",
      primaryCommand: "setup",
      primaryLabel: "Setup Workspace",
      primaryDetail: "Create the local agent and save VS Code settings.",
      steps
    };
  }
  if (lastError) {
    return {
      title: "Server needs attention",
      detail: `Multigents could not reach ${current.serverUrl}. Refresh after the backend is running.`,
      tone: "danger",
      primaryCommand: "refresh",
      primaryLabel: "Refresh Awareness",
      primaryDetail: "Retry the workspace snapshot and context pack.",
      steps
    };
  }
  if (pendingDiffCount) {
    return {
      title: "Review is waiting",
      detail: `${pendingDiffCount} proposed diff${pendingDiffCount === 1 ? "" : "s"} can be opened, approved, or rejected here.`,
      tone: "warning",
      primaryCommand: "review",
      primaryLabel: "Review Proposed Diffs",
      primaryDetail: "Clear the queue before the next handoff.",
      steps
    };
  }
  if (warningCount) {
    return {
      title: "Overlap detected",
      detail: "Recent team activity touches the same area. Review the warning before queueing more work.",
      tone: "warning",
      primaryCommand: "timeline",
      primaryLabel: "Open Timeline",
      primaryDetail: "Inspect the recent team activity first.",
      steps
    };
  }
  if (!connectorStarted) {
    return {
      title: "Connected, agent idle",
      detail: `${agent?.name ?? current.agentId} is registered. Start the local connector when you want queued work to execute.`,
      tone: "muted",
      primaryCommand: "start",
      primaryLabel: "Start Local Agent",
      primaryDetail: "Open the Multigents connector terminal.",
      steps
    };
  }
  return {
    title: "Ready for team-context runs",
    detail: `${agent?.name ?? current.agentId} can run with ${contextCount} shared context entr${contextCount === 1 ? "y" : "ies"} injected automatically.`,
    tone: "ready",
    primaryCommand: "run",
    primaryLabel: "Run Agent",
    primaryDetail: "Queue work with the current shared context.",
    steps
  };
}

function isActiveJob(status: string) {
  return ["active", "queued", "running", "processing"].includes(status.toLowerCase());
}

function chatDisabledReason(current: Settings) {
  if (!current.agentId) return "Set up this workspace before sending prompts.";
  if (!connectorStarted) return "Start the local agent connector before chatting.";
  if (activeChatJobId) return "The agent is working on the current prompt.";
  return undefined;
}

function appendChatMessage(input: Omit<ChatMessage, "id" | "createdAt">) {
  const message: ChatMessage = {
    id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    ...input
  };
  chatMessages = [...chatMessages, message].slice(-30);
  return message;
}

function completeChatMessage(messageId: string, body: string, status: ChatMessage["status"], jobId?: string) {
  chatMessages = chatMessages.map((message) => message.id === messageId ? {
    ...message,
    body,
    status,
    jobId,
    createdAt: new Date().toISOString()
  } : message);
}

function reconcileActiveChatJob() {
  if (!activeChatJobId) return;
  const waiting = chatMessages.find((message) => message.jobId === activeChatJobId && message.status === "waiting");
  if (!waiting) return;
  const final = finalJobEvent(activeChatJobId);
  if (final) {
    completeChatMessage(waiting.id, final.body, final.type === "failed" ? "error" : "done", activeChatJobId);
    activeChatJobId = undefined;
  }
}

function finalJobEvent(jobId: string) {
  return latestSnapshot?.jobEvents
    .filter((event) => event.jobId === jobId && (event.type === "completed" || event.type === "failed"))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

function delay(milliseconds: number) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function handoffItems(snapshot: WorkspaceSnapshot, agents: Map<string, Agent>) {
  const jobs = new Map(snapshot.jobs.map((job) => [job.id, job]));
  const workstreams = new Map((snapshot.workstreams ?? []).map((workstream) => [workstream.id, workstream.title]));
  return (snapshot.handoffs ?? []).map((handoff) => {
    const from = agents.get(handoff.fromAgentId)?.name ?? handoff.fromAgentId;
    const to = agents.get(handoff.toAgentId)?.name ?? handoff.toAgentId;
    const job = handoff.jobId ? jobs.get(handoff.jobId) : undefined;
    return {
      id: handoff.id,
      title: `${from} -> ${to}`,
      detail: `${handoff.summary} Next: ${handoff.nextStep}`,
      status: handoff.status,
      priority: handoff.priority,
      group: handoff.status === "pending" ? "needs_attention" : handoff.status === "accepted" ? "in_progress" : "done",
      fromAgent: from,
      toAgent: to,
      workstream: handoff.workstreamId ? workstreams.get(handoff.workstreamId) ?? handoff.workstreamId : "No workstream",
      createdAt: handoff.createdAt,
      updatedAt: handoff.completedAt ?? handoff.acceptedAt ?? handoff.createdAt,
      jobId: handoff.jobId,
      jobStatus: job?.status
    };
  }).sort((a, b) => handoffGroupRank(a.group) - handoffGroupRank(b.group) || handoffPriorityRank(b.priority) - handoffPriorityRank(a.priority) || b.updatedAt.localeCompare(a.updatedAt));
}

function handoffGroupRank(group: string) {
  if (group === "needs_attention") return 0;
  if (group === "in_progress") return 1;
  return 2;
}

function handoffPriorityRank(priority: string) {
  if (priority === "high") return 3;
  if (priority === "normal") return 2;
  return 1;
}

function agentAwarenessItems(snapshot: WorkspaceSnapshot, localAgentId: string): DashboardState["agentAwareness"] {
  return [...snapshot.agents]
    .sort((a, b) => agentAwarenessRank(a, localAgentId) - agentAwarenessRank(b, localAgentId) || dateValue(b.lastSeenAt) - dateValue(a.lastSeenAt))
    .map((agent) => ({
      id: agent.id,
      name: agent.name,
      role: agent.role,
      status: agent.status,
      currentTask: agent.currentTask,
      lastSeenAt: agent.lastSeenAt,
      connectionStatus: agent.connectionStatus,
      environment: agent.environment
    }));
}

function agentAwarenessRank(agent: Agent, localAgentId: string) {
  if (agent.status === "active" || agent.status === "blocked") return 0;
  if (agent.id === localAgentId) return 1;
  if (agent.connectionStatus && agent.connectionStatus !== "connected") return 3;
  return 2;
}

function conflictWarningItems(snapshot: WorkspaceSnapshot, agents: Map<string, Agent>): DashboardState["conflictWarnings"] {
  return snapshot.conflicts
    .filter((conflict) => conflict.status === "open")
    .map((conflict) => ({
      summary: conflict.summary,
      severity: conflict.severity,
      files: conflict.files,
      agents: conflict.agentIds.map((agentId) => agents.get(agentId)?.name ?? agentId)
    }))
    .sort((a, b) => conflictSeverityRank(b.severity) - conflictSeverityRank(a.severity) || b.files.length - a.files.length);
}

function conflictSeverityRank(severity: string) {
  if (severity === "high") return 3;
  if (severity === "medium") return 2;
  if (severity === "low") return 1;
  return 0;
}

function runReceiptItems(snapshot: WorkspaceSnapshot, agents: Map<string, Agent>): RunReceiptItem[] {
  const contextPacks = snapshot.contextPacks ?? [];
  const workstreams = new Map((snapshot.workstreams ?? []).map((workstream) => [workstream.id, workstream.title]));

  return [...snapshot.jobs]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6)
    .map((job) => {
      const contextPack = job.contextPackId ? contextPacks.find((candidate) => candidate.id === job.contextPackId) : undefined;
      const primaryEntry = contextPack?.entries[0];
      const queuedAt = snapshot.jobEvents.find((event) => event.jobId === job.id && event.type === "queued")?.createdAt ?? job.createdAt;
      const claimedAt = job.claimedAt ?? snapshot.jobEvents.find((event) => event.jobId === job.id && event.type === "claimed")?.createdAt;
      const completedEvent = snapshot.jobEvents.find((event) => event.jobId === job.id && event.type === "completed");
      const completionContext = completedEvent
        ? snapshot.contexts.find((context) => context.agentId === job.agentId && context.summary === completedEvent.body)
        : undefined;
      const contextFiles = contextPack?.entries.flatMap((entry) => entry.filesTouched) ?? [];
      const relevantFiles = new Set([...(completionContext?.filesTouched ?? []), ...contextFiles]);
      const conflicts = snapshot.conflicts.filter((conflict) => {
        if (conflict.status !== "open") return false;
        if (conflict.agentIds.includes(job.agentId)) return true;
        return conflict.files.some((file) => relevantFiles.has(file));
      });
      const proofState = !contextPack
        ? "missing_context"
        : claimedAt || ["claimed", "running", "completed", "failed", "needs_approval"].includes(job.status)
          ? "connector_received_context"
          : "queued_with_context";

      return {
        jobId: job.id,
        agentName: agents.get(job.agentId)?.name ?? job.agentId,
        status: job.status,
        proofState,
        contextPackId: job.contextPackId,
        contextEntryCount: contextPack?.entries.length ?? 0,
        decision: primaryEntry?.decisions[0],
        relevance: primaryEntry?.relevance,
        nextAction: primaryEntry?.nextAction,
        queuedAt,
        claimedAt,
        workstream: job.workstreamId ? workstreams.get(job.workstreamId) ?? job.workstreamId : "No workstream",
        conflictRisk: conflicts.length ? "open" : "none",
        conflictSummary: conflicts[0]?.summary,
        outputSummary: completedEvent?.body
      };
    });
}

function workstreamItems(snapshot: WorkspaceSnapshot, agents: Map<string, Agent>) {
  return (snapshot.workstreams ?? []).map((workstream) => ({
    id: workstream.id,
    title: workstream.title,
    detail: workstream.intent,
    status: workstream.status,
    owner: workstream.ownerAgentId ? agents.get(workstream.ownerAgentId)?.name ?? workstream.ownerAgentId : "unowned",
    ownerAgentId: workstream.ownerAgentId,
    updatedAt: workstream.updatedAt
  }));
}

function timelineItems(snapshot: WorkspaceSnapshot, agents: Map<string, Agent>) {
  return [
    ...snapshot.jobs.map((job) => ({
      kind: "job" as const,
      title: `${agents.get(job.agentId)?.name ?? job.agentId}: ${job.status}`,
      subtitle: shortDate(job.createdAt),
      body: job.prompt
    })),
    ...snapshot.contexts.map((context) => ({
      kind: "context" as const,
      title: `${agents.get(context.agentId)?.name ?? context.agentId}: context`,
      subtitle: shortDate(context.createdAt),
      body: context.summary
    }))
  ].sort((a, b) => b.subtitle.localeCompare(a.subtitle));
}

function pendingDiffs(snapshot: WorkspaceSnapshot, agentId: string) {
  const allPending = snapshot.proposedDiffs.filter((diff) => diff.status === "pending");
  const ownPending = allPending.filter((diff) => diff.agentId === agentId);
  return ownPending.length ? ownPending : allPending;
}

function updateStatusBar() {
  const current = settings();
  const pendingCount = latestSnapshot ? pendingDiffs(latestSnapshot, current.agentId).length : 0;
  const hasConflict = latestSnapshot && current.agentId
    ? latestSnapshot.conflicts.some((conflict) => conflict.status === "open" && conflict.agentIds.includes(current.agentId))
    : false;

  if (!current.agentId) {
    statusBar.text = "$(plug) Multigents: Setup Needed";
  } else if (lastError) {
    statusBar.text = "$(warning) Multigents: Offline";
  } else if (pendingCount) {
    statusBar.text = `$(diff) Multigents: ${pendingCount} Diff${pendingCount === 1 ? "" : "s"} Pending`;
  } else if (hasConflict) {
    statusBar.text = "$(warning) Multigents: Conflict";
  } else if (connectorStarted) {
    statusBar.text = "$(radio-tower) Multigents: Agent Running";
  } else {
    statusBar.text = "$(hubot) Multigents: Connected";
  }
  statusBar.tooltip = "Open Multigents";
}

function settings(): Settings {
  const config = vscode.workspace.getConfiguration("multigents");
  return {
    serverUrl: config.get("serverUrl", "http://localhost:3000"),
    workspaceId: config.get("workspaceId", "workspace-local-demo"),
    agentId: config.get("agentId", ""),
    provider: config.get("provider", "codex"),
    commandTemplate: config.get("commandTemplate", "codex exec --skip-git-repo-check {{prompt}}"),
    writeMode: config.get<WriteMode>("writeMode", "direct"),
    contextFilePath: config.get("contextFilePath", ".multigents/context.md")
  };
}

async function updateConfig(key: keyof Settings, value: string) {
  const target = vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
  await vscode.workspace.getConfiguration("multigents").update(key, value, target);
}

async function getSnapshot(current: Settings) {
  return getJson<WorkspaceSnapshot>(`${current.serverUrl}/api/workspaces/${encodeURIComponent(current.workspaceId)}/snapshot`);
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(await response.text());
  return response.json() as Promise<T>;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json() as Promise<T>;
}

async function writeWorkspaceFile(relativePath: string, content: string) {
  const uri = workspaceUri(relativePath);
  if (!uri) throw new Error("Open a workspace folder before using Multigents.");
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(uri.fsPath)));
  await vscode.workspace.fs.writeFile(uri, Buffer.from(content, "utf8"));
}

function workspaceUri(relativePath: string) {
  const root = vscode.workspace.workspaceFolders?.[0]?.uri;
  if (!root) return undefined;
  return vscode.Uri.joinPath(root, ...relativePath.split(/[\\/]/).filter(Boolean));
}

function workspaceRoot() {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
}

function ensureAgent(current: Settings) {
  if (current.agentId) return true;
  vscode.window.showErrorMessage("Set multigents.agentId or run Multigents: Setup Workspace first.");
  return false;
}

function splitList(value?: string) {
  return String(value ?? "")
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function latestJobForAgent(snapshot: WorkspaceSnapshot, agentId: string) {
  return snapshot.jobs
    .filter((job) => job.agentId === agentId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

function latestContextForAgent(contexts: ContextSnapshot[], agentId: string) {
  return contexts
    .filter((context) => context.agentId === agentId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

function shortDate(value: string) {
  return value ? new Date(value).toLocaleString() : "";
}

function dateValue(value?: string) {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function jobMarkdown(job?: AgentJob, agent?: Agent) {
  if (!job) return "# Multigents\n\nNo job selected.";
  return [
    `# ${agent?.name ?? job.agentId}`,
    "",
    `Status: ${job.status}`,
    `Write mode: ${job.writeMode}`,
    `Created: ${job.createdAt}`,
    "",
    "## Prompt",
    job.prompt
  ].join("\n");
}

function contextMarkdown(context: ContextSnapshot, agent?: Agent) {
  return [
    `# ${agent?.name ?? context.agentId}`,
    "",
    `Published: ${context.createdAt}`,
    "",
    "## Summary",
    context.summary,
    "",
    context.plan ? `## Plan\n${context.plan}\n` : "",
    context.filesTouched.length ? `## Files Touched\n${context.filesTouched.map((file) => `- ${file}`).join("\n")}\n` : "",
    context.decisions.length ? `## Decisions\n${context.decisions.map((decision) => `- ${decision}`).join("\n")}\n` : "",
    context.blockers.length ? `## Blockers\n${context.blockers.map((blocker) => `- ${blocker}`).join("\n")}` : ""
  ].filter(Boolean).join("\n");
}

async function openMarkdown(content: string) {
  const document = await vscode.workspace.openTextDocument({ content, language: "markdown" });
  await vscode.window.showTextDocument(document, { preview: true });
}

async function openDiff(diff: ProposedDiff) {
  const before = await vscode.workspace.openTextDocument({ content: diff.beforeContent, language: languageForPath(diff.filePath) });
  const after = await vscode.workspace.openTextDocument({ content: diff.afterContent, language: languageForPath(diff.filePath) });
  await vscode.commands.executeCommand("vscode.diff", before.uri, after.uri, `Multigents: ${diff.filePath}`);
}

function defaultAgentName(provider: string) {
  const folder = vscode.workspace.workspaceFolders?.[0]?.name ?? "Workspace";
  return `${folder} ${provider} agent`;
}

function providerCommandTemplate(provider: string) {
  if (provider === "codex") return "codex exec --skip-git-repo-check {{prompt}}";
  if (provider === "claude") return "claude -p {{prompt}}";
  if (provider === "cursor") return "cursor-agent {{prompt}}";
  return "mkdir -p .multigents && printf '%s\\n' {{prompt}} > .multigents/generic-agent-prompt.md";
}

function connectorCommand(current: Settings, root: string) {
  const connectorUrl = `${current.serverUrl.replace(/\/$/, "")}/api/connectors/cli`;
  return [
    `curl -fsSL ${shellQuote(connectorUrl)}`,
    "|",
    "node - connect",
    "--workspace",
    shellQuote(current.workspaceId),
    "--agent",
    shellQuote(current.agentId),
    "--provider",
    shellQuote(current.provider),
    "--url",
    shellQuote(current.serverUrl),
    "--repo-path",
    shellQuote(root),
    "--write-mode",
    shellQuote(current.writeMode),
    "--command-template",
    shellQuote(current.commandTemplate)
  ].join(" ");
}

function shellQuote(value: string) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function languageForPath(filePath: string) {
  const extension = path.extname(filePath).slice(1);
  const map: Record<string, string> = {
    js: "javascript",
    jsx: "javascriptreact",
    ts: "typescript",
    tsx: "typescriptreact",
    md: "markdown",
    json: "json",
    css: "css",
    html: "html",
    go: "go",
    py: "python",
    rs: "rust"
  };
  return map[extension] ?? "plaintext";
}
