"use client";

import { useEffect, useMemo, useState } from "react";
import { Bot, Check, ChevronDown, ChevronRight, Files, PanelRight, Save, Send, X } from "lucide-react";
import type { AgentJobEvent, AgentRunnerConfig, ProposedDiff, WorkbenchFile, WorkspaceSnapshot, WriteMode } from "@/lib/types";

export function AgentWorkbench({
  initialSnapshot,
  initialAgentId,
  initialFiles,
  initialFileWarning,
  initialRunnerOpen = false
}: {
  initialSnapshot: WorkspaceSnapshot;
  initialAgentId?: string;
  initialFiles: WorkbenchFile[];
  initialFileWarning?: string;
  initialRunnerOpen?: boolean;
}) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [selectedAgentId, setSelectedAgentId] = useState(initialAgentId ?? initialSnapshot.agents[0]?.id);
  const [body, setBody] = useState("Use the shared context and continue the next useful task.");
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<WorkbenchFile[]>(initialFiles);
  const [currentPath, setCurrentPath] = useState(".");
  const [fileWarning, setFileWarning] = useState<string | undefined>(initialFileWarning);
  const [openFile, setOpenFile] = useState<WorkbenchFile | null>(null);
  const [editorValue, setEditorValue] = useState("");
  const [openPanels, setOpenPanels] = useState({
    agents: true,
    files: true,
    context: true,
    runner: initialRunnerOpen,
    output: true,
    diffs: false
  });
  const [drawerOpen, setDrawerOpen] = useState(true);

  const selectedAgent = snapshot.agents.find((agent) => agent.id === selectedAgentId) ?? snapshot.agents[0];
  const runnerConfig = snapshot.runnerConfigs.find((config) => config.agentId === selectedAgent?.id);
  const runnerNeedsCommand = selectedAgent?.pluginId === "plugin-generic" && (!runnerConfig?.commandTemplate || runnerConfig.commandTemplate.includes("generic-agent-prompt.md"));
  const activeJob = snapshot.jobs.find((job) => job.agentId === selectedAgent?.id && ["queued", "claimed", "running", "needs_approval"].includes(job.status));
  const selectedContextPack = snapshot.contextPacks
    .filter((pack) => pack.targetAgentId === selectedAgent?.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const thread = useMemo(() => {
    return snapshot.workbenchMessages
      .filter((message) => message.agentId === selectedAgent?.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [selectedAgent?.id, snapshot.workbenchMessages]);
  const events = useMemo(() => {
    return snapshot.jobEvents
      .filter((event) => event.agentId === selectedAgent?.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [selectedAgent?.id, snapshot.jobEvents]);
  const diffs = snapshot.proposedDiffs.filter((diff) => diff.agentId === selectedAgent?.id);
  const vscodeHref = runnerConfig?.repoPath ? `vscode://file/${runnerConfig.repoPath.replaceAll("\\", "/")}` : undefined;

  useEffect(() => {
    const source = new EventSource(`/api/workspaces/${initialSnapshot.workspace.id}/events`);
    source.addEventListener("snapshot", (event) => {
      setSnapshot(JSON.parse((event as MessageEvent).data));
    });
    return () => source.close();
  }, [initialSnapshot.workspace.id]);

  if (!selectedAgent) {
    return (
      <div className="content-band">
        <div className="empty-state">
          <strong>No agents registered yet</strong>
          <p className="muted">Go to Onboarding, create two agents, run their connector commands, then return here to send work to either agent.</p>
        </div>
      </div>
    );
  }

  async function loadFiles(path = ".", agentId = selectedAgent?.id) {
    if (!agentId) return;
    const response = await fetch(`/api/workbench/files?agentId=${encodeURIComponent(agentId)}&path=${encodeURIComponent(path)}`);
    const payload = await response.json();
    if (!response.ok) {
      setFiles([]);
      setFileWarning(payload.error ?? "Could not load files.");
      return;
    }
    setFiles(payload.files);
    setCurrentPath(payload.path);
    setFileWarning(payload.unavailableReason);
  }

  async function openWorkbenchFile(file: WorkbenchFile) {
    if (!selectedAgent) return;
    if (file.kind === "directory") {
      await loadFiles(file.path);
      return;
    }
    const response = await fetch(`/api/workbench/files?mode=read&agentId=${encodeURIComponent(selectedAgent.id)}&path=${encodeURIComponent(file.path)}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "Could not open file.");
    setOpenFile(payload);
    setEditorValue(payload.content ?? "");
  }

  async function saveFile() {
    if (!selectedAgent || !openFile) return;
    const response = await fetch("/api/workbench/files/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentId: selectedAgent.id, path: openFile.path, content: editorValue })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "Could not save file.");
    setSnapshot(payload);
  }

  async function sendJob() {
    if (!selectedAgent || !body.trim()) return;
    if (runnerNeedsCommand) {
      setDrawerOpen(true);
      setOpenPanels((current) => ({ ...current, runner: true }));
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/workbench/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: snapshot.workspace.id, agentId: selectedAgent.id, prompt: body })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Job failed.");
      setSnapshot(payload);
      setBody("");
    } finally {
      setBusy(false);
    }
  }

  function parentPath(value: string) {
    if (!value || value === ".") return ".";
    const parts = value.split("/").filter(Boolean);
    parts.pop();
    return parts.length ? parts.join("/") : ".";
  }

  async function decideDiff(diff: ProposedDiff, decision: "approve" | "reject") {
    const response = await fetch(`/api/diffs/${diff.id}/${decision}`, { method: "POST" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "Diff decision failed.");
    setSnapshot(payload);
    if (openFile?.path === diff.filePath) {
      await openWorkbenchFile(openFile);
    }
  }

  function togglePanel(panel: keyof typeof openPanels) {
    setOpenPanels((current) => ({ ...current, [panel]: !current[panel] }));
  }

  return (
    <div className={`product-workbench ${drawerOpen ? "" : "drawer-closed"}`}>
      <aside className="product-rail">
        <div className="rail-header">
          <strong>Workspace</strong>
          <span>{snapshot.agents.length} agents</span>
        </div>
        <SoftPanel title="Agents" open={openPanels.agents} onToggle={() => togglePanel("agents")}>
          <div className="agent-list">
            {snapshot.agents.map((agent) => (
              <button
                className={`agent-list-item soft ${agent.id === selectedAgent?.id ? "selected" : ""}`}
                key={agent.id}
                onClick={() => {
                  setSelectedAgentId(agent.id);
                  setOpenFile(null);
                  setEditorValue("");
                  void loadFiles(".", agent.id);
                }}
                type="button"
              >
                <Bot size={16} />
                <span>
                  <strong>{agent.name}</strong>
                  <small>{agent.status} / {agent.branch}</small>
                </span>
              </button>
            ))}
          </div>
        </SoftPanel>
        <SoftPanel title="Files" open={openPanels.files} onToggle={() => togglePanel("files")}>
          <div className="explorer-actions">
            <button className="mini-button" onClick={() => loadFiles(parentPath(currentPath))} type="button">Up</button>
            {vscodeHref ? <a className="mini-button" href={vscodeHref}>Open in VS Code</a> : null}
          </div>
          {fileWarning ? <p className="muted">{fileWarning}</p> : null}
          <div className="file-list">
            {files.map((file) => (
              <button key={file.path} className="file-row" onClick={() => openWorkbenchFile(file)} type="button">
                <Files size={14} />
                <span>{file.name}</span>
              </button>
            ))}
          </div>
        </SoftPanel>
      </aside>

      <main className="chat-workspace">
        <header className="chat-agent-header">
          <div>
            <p className="eyebrow">{selectedAgent.environment}</p>
            <h2>{selectedAgent.name}</h2>
            <div className="agent-chip-row">
              <span className="tag green">{selectedAgent.connectionStatus.replaceAll("_", " ")}</span>
              <span className="tag">{runnerConfig?.writeMode ?? "direct"} writes</span>
              <span className="tag">{selectedContextPack?.entries.length ?? 0} context entries</span>
              <span className="tag">{selectedContextPack?.layers.length ?? 0} context layers</span>
            </div>
          </div>
          <button className="icon-button" onClick={() => setDrawerOpen((value) => !value)} title="Toggle context drawer" type="button">
            <PanelRight size={18} />
          </button>
        </header>

        <section className="conversation-panel">
          <div className="conversation-scroll">
            {runnerNeedsCommand ? (
              <div className="notice">
                Generic is connected, but it is only saving prompts. Add a real command template in Runner, for example <code>gemini -p {"{{prompt}}"}</code>, then run again.
              </div>
            ) : null}
            {!thread.length ? (
              <div className="welcome-chat">
                <Bot size={28} />
                <strong>Start a coordinated agent run</strong>
                <p>Prompts here are combined with shared context from other agents before the connector runs.</p>
              </div>
            ) : null}
            {thread.map((message) => (
              <div className={`chat-bubble ${message.author}`} key={message.id}>
                <span>{message.author === "developer" ? "You" : selectedAgent?.name}</span>
                <p>{message.body}</p>
              </div>
            ))}
          </div>
          <div className="composer">
            <textarea value={body} onChange={(event) => setBody(event.target.value)} />
            <button className="button primary" disabled={busy || runnerNeedsCommand} onClick={sendJob} type="button"><Send size={16} /> Run</button>
          </div>
        </section>

        {openFile ? (
          <section className="inline-editor">
            <div className="inline-editor-head">
              <span>{openFile.path}</span>
              <button className="mini-button" onClick={saveFile} type="button"><Save size={14} /> Save</button>
            </div>
            <textarea className="code-editor" value={editorValue} onChange={(event) => setEditorValue(event.target.value)} />
          </section>
        ) : null}
      </main>

      {drawerOpen ? (
      <aside className="context-drawer">
        <SoftPanel title="Shared Context" open={openPanels.context} onToggle={() => togglePanel("context")}>
          <div className="context-summary">
            <strong>{selectedContextPack?.entries.length ?? 0} entries ready</strong>
            <p className="muted">{selectedContextPack?.layers.length ?? 0} layers injected before each run and written to {runnerConfig?.contextFilePath ?? ".multigents/context.md"}.</p>
          </div>
          {selectedContextPack?.layers.length ? (
            <div className="list">
              {selectedContextPack.layers.map((layer) => (
                <div className="item compact" key={`${selectedContextPack.id}-${layer.kind}`}>
                  <strong>{layer.title}</strong>
                  <p className="muted">{layer.entries.length} entr{layer.entries.length === 1 ? "y" : "ies"} / priority {layer.priority}</p>
                  {layer.entries.slice(0, 2).map((entry) => (
                    <p className="muted" key={`${layer.kind}-${entry.agentId}`}>{entry.agentName}: {entry.summary || entry.nextAction}</p>
                  ))}
                </div>
              ))}
            </div>
          ) : null}
          {selectedContextPack?.entries.length ? (
            <div className="list">
              {selectedContextPack.entries.slice(0, 4).map((entry) => (
                <div className="item compact" key={`${selectedContextPack.id}-${entry.agentId}`}>
                  <strong>{entry.cardType.toUpperCase()}: {entry.agentName}</strong>
                  <p className="muted">{entry.summary}</p>
                  <p className="muted">Why: {entry.relevance}</p>
                  <p className="muted">Next: {entry.nextAction}</p>
                  <div className="tag-row">
                    <span className="tag">{entry.role}</span>
                    <span className="tag">{entry.cardType}</span>
                    {entry.blockers.length ? <span className="tag amber">{entry.blockers.length} blockers</span> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="muted">No context from other agents yet. It will be injected automatically when this agent runs.</p>}
        </SoftPanel>
        <SoftPanel title="Runner" open={openPanels.runner} onToggle={() => togglePanel("runner")}>
          <RunnerSettings
            key={selectedAgent.id}
            agentId={selectedAgent.id}
            isGeneric={selectedAgent.pluginId === "plugin-generic"}
            runnerConfig={runnerConfig}
            onSnapshot={setSnapshot}
          />
          {vscodeHref ? <a className="button" href={vscodeHref}><PanelRight size={15} /> Open Real VS Code</a> : null}
          <code>{selectedAgent?.connectorCommand}</code>
        </SoftPanel>
        <SoftPanel title="Active Job" open={Boolean(activeJob)} onToggle={() => {}}>
          <p className="muted">{activeJob ? `${activeJob.status}: ${activeJob.prompt}` : "No active job."}</p>
        </SoftPanel>
        <SoftPanel title="Live Output" open={openPanels.output} onToggle={() => togglePanel("output")}>
          <div className="terminal-log">
            {events.slice(-40).map((event) => <EventLine event={event} key={event.id} />)}
          </div>
        </SoftPanel>
        <SoftPanel title="Proposed Diffs" open={openPanels.diffs} onToggle={() => togglePanel("diffs")}>
          <div className="diff-list">
            {diffs.map((diff) => (
              <div className="diff-card" key={diff.id}>
                <div className="connector-top">
                  <span>{diff.filePath}</span>
                  <span className="tag">{diff.status}</span>
                </div>
                <pre>{diff.patch.slice(0, 1200)}</pre>
                {diff.status === "pending" ? (
                  <div className="connector-actions">
                    <button className="button primary" onClick={() => decideDiff(diff, "approve")} type="button"><Check size={15} /> Approve</button>
                    <button className="button danger" onClick={() => decideDiff(diff, "reject")} type="button"><X size={15} /> Reject</button>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </SoftPanel>
      </aside>
      ) : null}
    </div>
  );
}

function SoftPanel({ title, open, onToggle, children }: { title: string; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section className="soft-panel">
      <button className="soft-panel-title" onClick={onToggle} type="button">
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        {title}
      </button>
      {open ? <div className="soft-panel-body">{children}</div> : null}
    </section>
  );
}

function RunnerSettings({
  agentId,
  isGeneric,
  runnerConfig,
  onSnapshot
}: {
  agentId: string;
  isGeneric: boolean;
  runnerConfig?: AgentRunnerConfig;
  onSnapshot: (snapshot: WorkspaceSnapshot) => void;
}) {
  const initialCommandTemplate = isGeneric && isFallbackCommandTemplate(runnerConfig?.commandTemplate)
    ? "gemini -p {{prompt}}"
    : runnerConfig?.commandTemplate ?? "";
  const [draft, setDraft] = useState({
    repoPath: runnerConfig?.repoPath ?? "",
    commandTemplate: initialCommandTemplate,
    shell: runnerConfig?.shell ?? "",
    writeMode: runnerConfig?.writeMode ?? "direct",
    contextFilePath: runnerConfig?.contextFilePath ?? ".multigents/context.md"
  });
  const [notice, setNotice] = useState<string | null>(null);

  async function saveRunnerConfig() {
    setNotice(null);
    const response = await fetch("/api/runner-config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agentId,
        repoPath: draft.repoPath,
        commandTemplate: draft.commandTemplate,
        shell: draft.shell,
        writeMode: draft.writeMode,
        contextFilePath: draft.contextFilePath
      })
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error ?? "Runner config update failed.");
    onSnapshot(payload);
    setNotice("Runner saved. Restart old connectors that were launched from an older command.");
  }

  return (
    <div className="runner-config-form">
      {notice ? <div className="notice">{notice}</div> : null}
      <label className="field">
        <span>Command template</span>
        <textarea
          value={draft.commandTemplate}
          onChange={(event) => setDraft((current) => ({ ...current, commandTemplate: event.target.value }))}
          placeholder="agent-cli {{prompt}}"
        />
      </label>
      <div className="runner-presets">
        <button className="mini-button" onClick={() => setDraft((current) => ({ ...current, commandTemplate: "gemini -p {{prompt}}" }))} type="button">Gemini</button>
        <button className="mini-button" onClick={() => setDraft((current) => ({ ...current, commandTemplate: "claude -p {{prompt}}" }))} type="button">Claude</button>
        <button className="mini-button" onClick={() => setDraft((current) => ({ ...current, commandTemplate: "codex exec --skip-git-repo-check {{prompt}}" }))} type="button">Codex</button>
      </div>
      <label className="field">
        <span>Repo path</span>
        <input value={draft.repoPath} onChange={(event) => setDraft((current) => ({ ...current, repoPath: event.target.value }))} />
      </label>
      <label className="field">
        <span>Shell</span>
        <input value={draft.shell} onChange={(event) => setDraft((current) => ({ ...current, shell: event.target.value }))} />
      </label>
      <label className="field">
        <span>Write mode</span>
        <select value={draft.writeMode} onChange={(event) => setDraft((current) => ({ ...current, writeMode: event.target.value as WriteMode }))}>
          <option value="direct">Direct</option>
          <option value="proposed">Proposed</option>
        </select>
      </label>
      <label className="field">
        <span>Context file</span>
        <input value={draft.contextFilePath} onChange={(event) => setDraft((current) => ({ ...current, contextFilePath: event.target.value }))} />
      </label>
      <button className="button primary" onClick={saveRunnerConfig} type="button"><Save size={15} /> Save Runner</button>
    </div>
  );
}

function isFallbackCommandTemplate(commandTemplate?: string) {
  return !commandTemplate || commandTemplate.includes("generic-agent-prompt.md") || commandTemplate === "printf '%s\\n' \"{{prompt}}\"";
}

function EventLine({ event }: { event: AgentJobEvent }) {
  return (
    <p className={`event-line ${event.type}`}>
      <span>{event.type}</span>
      {event.body}
    </p>
  );
}

const path = {
  dirname(value: string) {
    if (!value || value === ".") return ".";
    const parts = value.split("/").filter(Boolean);
    parts.pop();
    return parts.join("/") || ".";
  }
};
