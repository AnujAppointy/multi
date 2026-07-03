"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Bot, Cable, CheckCircle2, KeyRound, Loader2, PlugZap, Power, Webhook } from "lucide-react";
import type { ProviderAuthMode, ProviderConnection, ProviderPlugin, WorkspaceSnapshot } from "@/lib/types";

export function ProviderPluginsConsole({ initialSnapshot }: { initialSnapshot: WorkspaceSnapshot }) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const connectionsByPlugin = useMemo(() => {
    return new Map(snapshot.plugins.map((plugin) => [
      plugin.id,
      snapshot.providerConnections.filter((connection) => connection.pluginId === plugin.id)
    ]));
  }, [snapshot.plugins, snapshot.providerConnections]);

  async function connect(formData: FormData) {
    const pluginId = String(formData.get("pluginId"));
    const authMode = String(formData.get("authMode")) as ProviderAuthMode;
    setBusy(`${pluginId}:${authMode}`);
    setMessage(null);
    try {
      const response = await fetch("/api/plugins/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId: snapshot.workspace.id,
          pluginId,
          authMode,
          label: String(formData.get("label") ?? ""),
          secret: String(formData.get("secret") ?? ""),
          scopes: String(formData.get("scopes") ?? ""),
          metadata: {
            command: String(formData.get("command") ?? ""),
            baseUrl: String(formData.get("baseUrl") ?? "")
          }
        })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Provider connection failed.");
      setSnapshot(payload);
      setMessage("Provider connected.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Provider connection failed.");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(connection: ProviderConnection) {
    setBusy(connection.id);
    setMessage(null);
    try {
      const response = await fetch("/api/plugins/disconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId: snapshot.workspace.id, connectionId: connection.id })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Provider disconnect failed.");
      setSnapshot(payload);
      setMessage("Provider disconnected.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Provider disconnect failed.");
    } finally {
      setBusy(null);
    }
  }

  async function startOAuth(plugin: ProviderPlugin) {
    setBusy(`${plugin.id}:oauth`);
    setMessage(null);
    const response = await fetch(`/api/plugins/oauth/start?pluginId=${encodeURIComponent(plugin.id)}&workspaceId=${encodeURIComponent(snapshot.workspace.id)}`, {
      redirect: "manual"
    });
    if (response.type === "opaqueredirect" || response.status === 0) {
      window.location.href = `/api/plugins/oauth/start?pluginId=${encodeURIComponent(plugin.id)}&workspaceId=${encodeURIComponent(snapshot.workspace.id)}`;
      return;
    }
    if (response.redirected) {
      window.location.href = response.url;
      return;
    }
    const payload = await response.json().catch(() => ({}));
    setMessage(payload.missing ? `OAuth config missing: ${payload.missing.join(", ")}` : payload.error ?? "OAuth could not start.");
    setBusy(null);
  }

  return (
    <div className="plugins-shell">
      {message ? <div className="notice">{message}</div> : null}
      <div className="notice plugins-runner-notice">
        <span>Command templates are edited per agent in Workbench Runner settings.</span>
        <Link className="button primary" href="/workbench?runner=1">Open Runner Settings</Link>
      </div>
      <section className="content-grid">
        {snapshot.plugins.map((plugin) => {
          const connections = connectionsByPlugin.get(plugin.id) ?? [];
          const connected = connections.some((connection) => connection.status === "connected");
          return (
            <article className="content-band provider-card" key={plugin.id}>
              <div className="provider-head">
                <div>
                  <h2>{plugin.name}</h2>
                  <div className="tag-row">
                    <span className={connected ? "tag green" : "tag amber"}><CheckCircle2 size={13} /> {connected ? "connected" : "not connected"}</span>
                    <span className="tag"><Bot size={13} /> {plugin.id.replace("plugin-", "")}</span>
                  </div>
                </div>
                <span className="agent-icon"><Cable size={22} /></span>
              </div>

              <div className="panel-section">
                <h3 className="section-title">Connections</h3>
                <div className="list">
                  {connections.map((connection) => (
                    <div className="item provider-connection" key={connection.id}>
                      <div>
                        <strong>{connection.label}</strong>
                        <p className="muted">{connection.authMode} {connection.tokenPreview ? `/ ${connection.tokenPreview}` : ""}</p>
                      </div>
                      <button className="button danger" disabled={busy === connection.id} onClick={() => disconnect(connection)} type="button">
                        <Power size={15} /> Disconnect
                      </button>
                    </div>
                  ))}
                  {connections.length === 0 ? <p className="muted">Connect one auth mode before onboarding agents for this provider.</p> : null}
                </div>
              </div>

              <div className="panel-section">
                <h3 className="section-title">Auth Modes</h3>
                <div className="provider-auth-grid">
                  {plugin.authModes.map((mode) => (
                    <ProviderAuthForm
                      busy={busy === `${plugin.id}:${mode}`}
                      connect={connect}
                      key={mode}
                      mode={mode}
                      plugin={plugin}
                      startOAuth={startOAuth}
                    />
                  ))}
                </div>
              </div>

              <div className="panel-section">
                <h3 className="section-title">Capabilities</h3>
                <div className="tag-row">{plugin.capabilityFlags.map((flag) => <span className="tag" key={flag}><Webhook size={13} /> {flag}</span>)}</div>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}

function ProviderAuthForm({
  busy,
  connect,
  mode,
  plugin,
  startOAuth
}: {
  busy: boolean;
  connect: (formData: FormData) => void;
  mode: ProviderAuthMode;
  plugin: ProviderPlugin;
  startOAuth: (plugin: ProviderPlugin) => void;
}) {
  if (mode === "oauth") {
    return (
      <div className="provider-auth-card">
        <strong><PlugZap size={15} /> OAuth</strong>
        <p className="muted">Redirect through this provider&apos;s configured OAuth app.</p>
        <button className="button primary" disabled={busy} onClick={() => startOAuth(plugin)} type="button">
          {busy ? <Loader2 size={15} /> : <PlugZap size={15} />} Connect OAuth
        </button>
      </div>
    );
  }

  if (mode === "native_codex") {
    return (
      <div className="provider-auth-card">
        <strong><PlugZap size={15} /> Native Codex</strong>
        <p className="muted">Verified by the connector on the machine where Codex runs. Start a Codex connector and it will call Codex App Server account login/read locally.</p>
        <span className="tag green">connector verified</span>
      </div>
    );
  }

  return (
    <form action={connect} className="provider-auth-card">
      <input name="pluginId" type="hidden" value={plugin.id} />
      <input name="authMode" type="hidden" value={mode} />
      <strong><KeyRound size={15} /> {mode.replaceAll("_", " ")}</strong>
      <label>
        <span>Label</span>
        <input name="label" placeholder={`${plugin.name} ${mode}`} />
      </label>
      {mode !== "manual" ? (
        <label>
          <span>{mode === "cli_key" ? "CLI key or local auth note" : mode === "webhook_secret" ? "Webhook secret" : "API key"}</span>
          <input name="secret" placeholder={mode === "api_key" ? "sk-..." : "Secret value"} type="password" />
        </label>
      ) : null}
      {mode === "cli_key" ? (
        <label>
          <span>Command</span>
          <input name="command" placeholder={plugin.id === "plugin-codex" ? "codex exec --skip-git-repo-check {{prompt}}" : "provider-cli {{prompt}}"} />
        </label>
      ) : null}
      {mode === "api_key" || mode === "webhook_secret" ? (
        <label>
          <span>Base URL</span>
          <input name="baseUrl" placeholder="https://api.provider.com" />
        </label>
      ) : null}
      <label>
        <span>Scopes</span>
        <input name="scopes" placeholder="context message local_cli" />
      </label>
      <button className="button primary" disabled={busy} type="submit">
        {busy ? <Loader2 size={15} /> : <CheckCircle2 size={15} />} Save Connection
      </button>
    </form>
  );
}
