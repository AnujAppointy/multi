"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  BackgroundVariant,
  ConnectionLineType,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Bot, Box, Braces, Check, Clipboard, Code2, GitBranch, Radio, ShieldCheck, X } from "lucide-react";
import type { Agent, CommandRequest, ContextSnapshot, ProviderPlugin, User, WorkspaceSnapshot } from "@/lib/types";

type AgentNodeData = {
  agent: Agent;
  owner?: User;
  plugin?: ProviderPlugin;
  hasConflict: boolean;
};

const providerIcons: Record<string, React.ComponentType<{ size?: number }>> = {
  "plugin-codex": Bot,
  "plugin-claude": Braces,
  "plugin-cursor": Code2,
  "plugin-generic": Box
};

function AgentNode({ data }: NodeProps<Node<AgentNodeData>>) {
  const Icon = providerIcons[data.agent.pluginId] ?? Bot;

  return (
    <div className={`agent-node ${data.agent.status}`}>
      <Handle type="target" position={Position.Top} style={{ opacity: 0 }} />
      <span className="agent-icon">
        <Icon size={25} />
      </span>
      <span>
        <p className="agent-name">{data.agent.name}</p>
        <span className="agent-provider">
          <span className="dot" />
          {data.plugin?.name ?? data.agent.pluginId}
        </span>
        {data.hasConflict ? <span className="tag amber" style={{ marginTop: 8 }}>Conflict</span> : null}
      </span>
      <Handle type="source" position={Position.Bottom} style={{ opacity: 0 }} />
    </div>
  );
}

const nodeTypes = { agent: AgentNode };

export function LiveAgentMap({ initialSnapshot }: { initialSnapshot: WorkspaceSnapshot }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [selectedAgentId, setSelectedAgentId] = useState(initialSnapshot.agents[0]?.id);
  const [isDeciding, setIsDeciding] = useState(false);

  useEffect(() => {
    let mounted = true;
    const source = new EventSource(`/api/workspaces/${initialSnapshot.workspace.id}/events`);
    source.addEventListener("snapshot", (event) => {
      if (mounted) {
        setSnapshot(JSON.parse((event as MessageEvent).data));
      }
    });
    return () => {
      mounted = false;
      source.close();
    };
  }, [initialSnapshot.workspace.id]);

  const selectedAgent = snapshot.agents.find((agent) => agent.id === selectedAgentId) ?? snapshot.agents[0];
  const selectedContext = latestContextFor(snapshot.contexts, selectedAgent?.id);
  const nodes = useMemo<Node<AgentNodeData>[]>(() => {
    return snapshot.agents.map((agent) => ({
      id: agent.id,
      type: "agent",
      position: agent.position,
      data: {
        agent,
        owner: snapshot.users.find((user) => user.id === agent.ownerId),
        plugin: snapshot.plugins.find((plugin) => plugin.id === agent.pluginId),
        hasConflict: snapshot.conflicts.some((conflict) => conflict.agentIds.includes(agent.id))
      },
      selected: agent.id === selectedAgentId
    }));
  }, [selectedAgentId, snapshot]);

  const edges = useMemo<Edge[]>(() => {
    const platform = snapshot.agents.find((agent) => agent.role === "Platform")?.id;
    if (!platform) return [];

    return snapshot.agents
      .filter((agent) => agent.id !== platform)
      .map((agent) => ({
        id: `${platform}-${agent.id}`,
        source: platform,
        target: agent.id,
        type: "smoothstep",
        animated: agent.status === "active",
        markerEnd: { type: MarkerType.ArrowClosed, color: "#4a4339" },
        style: { stroke: agent.status === "active" ? "#28d66f" : "#35302a", strokeWidth: 2 }
      }));
  }, [snapshot.agents]);

  const decide = useCallback(async (command: CommandRequest, decision: "approve" | "reject") => {
    const target = snapshot.agents.find((agent) => agent.id === command.targetAgentId);
    if (!target) return;

    setIsDeciding(true);
    try {
      const response = await fetch(`/api/commands/${decision}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commandId: command.id, approverUserId: target.ownerId })
      });
      if (!response.ok) throw new Error(await response.text());
      setSnapshot(await response.json());
    } finally {
      setIsDeciding(false);
    }
  }, [snapshot.agents]);

  return (
    <div className="workspace-grid">
      <section className="map-surface" aria-label="Live agent map">
        {nodes.length ? (
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            nodesDraggable={false}
            nodesConnectable={false}
            connectionLineType={ConnectionLineType.SmoothStep}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            onNodeClick={(_, node) => setSelectedAgentId(node.id)}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#35302a" variant={BackgroundVariant.Dots} gap={26} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        ) : (
          <div className="empty-map">
            <strong>No agents on the map yet</strong>
            <p className="muted">Register two agents and start their connectors. They will appear here as soon as heartbeat events arrive.</p>
          </div>
        )}
      </section>

      <aside className="side-panel">
        {selectedAgent ? (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
              <div>
                <p className="eyebrow">{snapshot.workspace.name}</p>
                <h2 className="page-title">{selectedAgent.name}</h2>
              </div>
              <span className={`status-pill ${selectedAgent.status}`}>
                <Radio size={14} />
                {selectedAgent.status}
              </span>
            </div>

            <section className="panel-section">
              <h3 className="section-title">Current Work</h3>
              <div className="meta-row"><span>Owner</span><strong>{snapshot.users.find((user) => user.id === selectedAgent.ownerId)?.name}</strong></div>
              <div className="meta-row"><span>Provider</span><strong>{snapshot.plugins.find((plugin) => plugin.id === selectedAgent.pluginId)?.name}</strong></div>
              <div className="meta-row"><span>Branch</span><strong>{selectedAgent.branch}</strong></div>
              <div className="meta-row"><span>Machine</span><strong>{selectedAgent.environment}</strong></div>
              <div className="meta-row"><span>Task</span><strong>{selectedAgent.currentTask}</strong></div>
            </section>

            <section className="panel-section">
              <h3 className="section-title">Shared Context</h3>
              {selectedContext ? (
                <div className="list">
                  <div className="item">
                    <strong>{selectedContext.summary}</strong>
                    <p className="muted">{selectedContext.plan}</p>
                  </div>
                  <div className="tag-row">
                    {selectedContext.filesTouched.map((file) => <span className="tag" key={file}>{file}</span>)}
                  </div>
                </div>
              ) : <p className="muted">No context published yet.</p>}
            </section>

            <section className="panel-section">
              <h3 className="section-title">Command Requests</h3>
              <div className="list">
                {snapshot.commands.filter((command) => command.targetAgentId === selectedAgent.id).map((command) => (
                  <CommandItem key={command.id} command={command} snapshot={snapshot} decide={decide} disabled={isDeciding} />
                ))}
                {!snapshot.commands.some((command) => command.targetAgentId === selectedAgent.id) ? <p className="muted">No requests for this agent.</p> : null}
              </div>
            </section>

            <section className="panel-section">
              <h3 className="section-title">Signals</h3>
              <div className="list">
                {snapshot.conflicts.filter((conflict) => conflict.agentIds.includes(selectedAgent.id)).map((conflict) => (
                  <div className="item" key={conflict.id}>
                    <strong>{conflict.severity} conflict</strong>
                    <p className="muted">{conflict.summary}</p>
                    <div className="tag-row">{conflict.files.map((file) => <span className="tag amber" key={file}>{file}</span>)}</div>
                  </div>
                ))}
                {!snapshot.conflicts.some((conflict) => conflict.agentIds.includes(selectedAgent.id)) ? <p className="muted">No active overlap.</p> : null}
              </div>
            </section>
          </>
        ) : (
          <div className="empty-state">
            <strong>Waiting for agents</strong>
            <p className="muted">The side panel will show owner, provider, current work, shared context, requests, and conflict signals after an agent is registered.</p>
          </div>
        )}
      </aside>
    </div>
  );
}

function CommandItem({
  command,
  snapshot,
  decide,
  disabled
}: {
  command: CommandRequest;
  snapshot: WorkspaceSnapshot;
  decide: (command: CommandRequest, decision: "approve" | "reject") => Promise<void>;
  disabled: boolean;
}) {
  const requester = snapshot.agents.find((agent) => agent.id === command.requesterAgentId);

  return (
    <div className="item">
      <strong>{command.requestedAction}</strong>
      <p className="muted">{command.reason}</p>
      <div className="tag-row">
        <span className="tag green"><GitBranch size={13} /> {requester?.name ?? "Agent"}</span>
        <span className="tag">{command.status}</span>
        {command.scope.files?.map((file) => <span className="tag" key={file}>{file}</span>)}
      </div>
      {command.status === "pending" ? (
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button className="button primary" disabled={disabled} onClick={() => decide(command, "approve")}><Check size={16} /> Approve</button>
          <button className="button danger" disabled={disabled} onClick={() => decide(command, "reject")}><X size={16} /> Reject</button>
        </div>
      ) : null}
    </div>
  );
}

function latestContextFor(contexts: ContextSnapshot[], agentId?: string) {
  return contexts
    .filter((context) => context.agentId === agentId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}
