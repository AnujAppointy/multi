"use client";

import { useState } from "react";
import { CheckCircle2, KeyRound, PlugZap } from "lucide-react";
import type { ProviderConnection, ProviderPlugin, User } from "@/lib/types";

export function OnboardingForm({
  plugins,
  providerConnections,
  users
}: {
  plugins: ProviderPlugin[];
  providerConnections: ProviderConnection[];
  users: User[];
}) {
  const [result, setResult] = useState<{ tokenPreview: string; agentId: string; connectorCommand: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const connectedPluginIds = new Set(providerConnections.filter((connection) => connection.status === "connected").map((connection) => connection.pluginId));
  const isReady = (plugin: ProviderPlugin) => connectedPluginIds.has(plugin.id) || plugin.authModes.includes("native_codex");
  const defaultPluginId = plugins.find(isReady)?.id ?? plugins[0]?.id;
  const [error, setError] = useState<string | null>(null);

  async function submit(formData: FormData) {
    setIsSubmitting(true);
    setError(null);
    try {
      const response = await fetch("/api/agents/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(formData))
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Registration failed.");
      setResult({ tokenPreview: payload.tokenPreview, agentId: payload.agent.id, connectorCommand: payload.agent.connectorCommand });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Registration failed.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="content-band">
      <div className="section-heading">
        <div>
          <h2>Register the agent identity</h2>
          <p className="muted">After this step, install the connector command inside the actual agent machine, IDE, or CLI workspace.</p>
        </div>
      </div>
      <form action={submit} className="form-grid">
        <div className="field">
          <label htmlFor="name">Agent name</label>
          <input id="name" name="name" defaultValue="Dev 1 Codex" required />
        </div>
        <div className="field">
          <label htmlFor="role">Role</label>
          <input id="role" name="role" defaultValue="Developer" required />
        </div>
        <div className="field">
          <label htmlFor="ownerId">Owner</label>
          <select id="ownerId" name="ownerId" defaultValue={users[0]?.id}>
            {users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="pluginId">Provider plugin</label>
          <select id="pluginId" name="pluginId" defaultValue={defaultPluginId}>
            {plugins.map((plugin) => {
              const ready = isReady(plugin);
              return <option disabled={!ready} key={plugin.id} value={plugin.id}>{plugin.name}{ready ? "" : " - connect first"}</option>;
            })}
          </select>
          <p className="muted">Connect a provider in Plugins first. Codex native auth is verified by the connector on the agent machine.</p>
        </div>
        <div className="field">
          <label htmlFor="environment">Environment</label>
          <input id="environment" name="environment" defaultValue="Developer machine" required />
        </div>
        <div className="field">
          <label htmlFor="branch">Branch</label>
          <input id="branch" name="branch" defaultValue="main" />
        </div>
        <div className="field full">
          <label htmlFor="providerAgentId">Provider agent id</label>
          <input id="providerAgentId" name="providerAgentId" placeholder="Optional provider-side identifier" />
        </div>
        <div className="full" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="button primary" disabled={isSubmitting} type="submit"><PlugZap size={17} /> Register Agent</button>
          {result ? (
            <span className="tag green"><CheckCircle2 size={14} /> {result.agentId} / {result.tokenPreview}</span>
          ) : (
            <span className="tag"><KeyRound size={14} /> scoped owner-approved token</span>
          )}
        </div>
        {error ? (
          <div className="empty-state compact full">
            <strong>Registration failed</strong>
            <p className="muted">{error}</p>
          </div>
        ) : null}
        {result ? (
          <div className="item full">
            <strong>Next step: connect the real agent environment</strong>
            <p className="muted">Run this command where the agent actually works. Until it sends heartbeat/context, Multigents shows it as waiting.</p>
            <code>{result.connectorCommand}</code>
          </div>
        ) : null}
      </form>
    </div>
  );
}
