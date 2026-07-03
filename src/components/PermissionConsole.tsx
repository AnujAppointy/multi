"use client";

import { useState } from "react";
import { Check, Save, ShieldCheck, X } from "lucide-react";
import type { WorkspaceSnapshot } from "@/lib/types";

export function PermissionConsole({ initialSnapshot }: { initialSnapshot: WorkspaceSnapshot }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [busy, setBusy] = useState<string | null>(null);
  const [policy, setPolicy] = useState({
    contextPolicy: initialSnapshot.workspace.contextPolicy,
    commandPolicy: initialSnapshot.workspace.commandPolicy,
    adminCanApprove: initialSnapshot.workspace.adminCanApprove
  });

  async function decide(commandId: string, targetAgentId: string, decision: "approve" | "reject") {
    const target = snapshot.agents.find((agent) => agent.id === targetAgentId);
    if (!target) return;

    setBusy(commandId);
    try {
      const response = await fetch(`/api/commands/${decision}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ commandId, approverUserId: target.ownerId })
      });
      if (!response.ok) throw new Error(await response.text());
      setSnapshot(await response.json());
    } finally {
      setBusy(null);
    }
  }

  async function savePolicy() {
    setBusy("policy");
    try {
      const response = await fetch("/api/settings/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: snapshot.workspace.id, ...policy })
      });
      if (!response.ok) throw new Error(await response.text());
      setSnapshot(await response.json());
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="content-grid">
      <section className="content-band">
        <h2 className="section-title">Pending Requests</h2>
        <div className="list">
          {snapshot.commands.map((command) => {
            const requester = snapshot.agents.find((agent) => agent.id === command.requesterAgentId);
            const target = snapshot.agents.find((agent) => agent.id === command.targetAgentId);

            return (
              <div className="item" key={command.id}>
                <strong>{command.requestedAction}</strong>
                <p className="muted">{requester?.name} requests access to {target?.name}: {command.reason}</p>
                <div className="tag-row">
                  <span className="tag">{command.status}</span>
                  <span className="tag green"><ShieldCheck size={13} /> owner approved mode</span>
                </div>
                {command.status === "pending" ? (
                  <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                    <button className="button primary" disabled={busy === command.id} onClick={() => decide(command.id, command.targetAgentId, "approve")}><Check size={16} /> Approve</button>
                    <button className="button danger" disabled={busy === command.id} onClick={() => decide(command.id, command.targetAgentId, "reject")}><X size={16} /> Reject</button>
                  </div>
                ) : null}
              </div>
            );
          })}
          {snapshot.commands.length === 0 ? (
            <div className="empty-state compact">
              <strong>No permission requests yet</strong>
              <p className="muted">When one agent asks to command another owner&apos;s agent, that request will appear here.</p>
            </div>
          ) : null}
        </div>
      </section>
      <section className="content-band">
        <div className="section-heading">
          <div>
            <h2>Policy Editor</h2>
            <p className="muted">This controls what agents can see and whether they can ask for commands.</p>
          </div>
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="contextPolicy">Shared context</label>
            <select
              id="contextPolicy"
              value={policy.contextPolicy}
              onChange={(event) => setPolicy((current) => ({ ...current, contextPolicy: event.target.value as typeof current.contextPolicy }))}
            >
              <option value="full">Full working context</option>
              <option value="scoped">Scoped metadata</option>
              <option value="presence">Presence only</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="commandPolicy">Command policy</label>
            <select
              id="commandPolicy"
              value={policy.commandPolicy}
              onChange={(event) => setPolicy((current) => ({ ...current, commandPolicy: event.target.value as typeof current.commandPolicy }))}
            >
              <option value="owner_approved">Owner approved</option>
              <option value="per_request">Per request only</option>
              <option value="disabled">No commands</option>
            </select>
          </div>
          <label className="toggle-row full">
            <input
              type="checkbox"
              checked={policy.adminCanApprove}
              onChange={(event) => setPolicy((current) => ({ ...current, adminCanApprove: event.target.checked }))}
            />
            <span>
              <strong>Allow workspace admins to approve requests</strong>
              <small>Agent owners still remain the primary permission boundary.</small>
            </span>
          </label>
          <div className="full">
            <button className="button primary" disabled={busy === "policy"} onClick={savePolicy} type="button"><Save size={16} /> Save Policy</button>
          </div>
        </div>
      </section>
    </div>
  );
}
