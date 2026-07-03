import Link from "next/link";
import { ArrowLeft, GitBranch, Radio } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { getSnapshot } from "@/lib/repository";

export default async function AgentDetailPage({ params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;
  const snapshot = await getSnapshot();
  const agent = snapshot.agents.find((candidate) => candidate.id === agentId) ?? snapshot.agents[0];
  const owner = snapshot.users.find((user) => user.id === agent.ownerId);
  const plugin = snapshot.plugins.find((candidate) => candidate.id === agent.pluginId);
  const contexts = snapshot.contexts.filter((context) => context.agentId === agent.id);
  const audit = snapshot.auditEvents.filter((event) => event.actorAgentId === agent.id || event.payload.agentId === agent.id);

  return (
    <AppShell>
      <header className="topbar">
        <div>
          <p className="eyebrow">{plugin?.name} / {owner?.name}</p>
          <h1 className="page-title">{agent.name}</h1>
        </div>
        <Link className="button" href="/"><ArrowLeft size={17} /> Live Map</Link>
      </header>
      <section className="content-grid">
        <article className="content-band">
          <h2 className="section-title">Agent</h2>
          <div className="meta-row"><span>Status</span><strong><Radio size={14} /> {agent.status}</strong></div>
          <div className="meta-row"><span>Task</span><strong>{agent.currentTask}</strong></div>
          <div className="meta-row"><span>Branch</span><strong><GitBranch size={14} /> {agent.branch}</strong></div>
          <div className="meta-row"><span>Machine</span><strong>{agent.environment}</strong></div>
          <div className="meta-row"><span>Command</span><strong>{agent.commandMode}</strong></div>
        </article>
        <article className="content-band">
          <h2 className="section-title">Context Timeline</h2>
          <div className="list">
            {contexts.map((context) => (
              <div className="item" key={context.id}>
                <strong>{context.summary}</strong>
                <p className="muted">{context.plan}</p>
                <div className="tag-row">{context.filesTouched.map((file) => <span className="tag" key={file}>{file}</span>)}</div>
              </div>
            ))}
          </div>
        </article>
        <article className="content-band full">
          <h2 className="section-title">Audit</h2>
          <div className="list">
            {audit.map((event) => (
              <div className="item" key={event.id}>
                <strong>{event.eventType}</strong>
                <p className="muted">{new Date(event.createdAt).toLocaleString()}</p>
              </div>
            ))}
          </div>
        </article>
      </section>
    </AppShell>
  );
}
