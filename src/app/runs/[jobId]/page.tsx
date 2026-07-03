import Link from "next/link";
import { ArrowLeft, FileText, GitBranch, MessageSquareText, Radio } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { getSnapshot } from "@/lib/repository";
import { getRunGraphItem } from "@/lib/run-graph";

export default async function RunDetailPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const snapshot = await getSnapshot();
  const run = getRunGraphItem(snapshot, jobId);
  const job = snapshot.jobs.find((candidate) => candidate.id === jobId);

  if (!run || !job) {
    return (
      <AppShell>
        <section className="content-band">
          <h1 className="page-title">Run not found</h1>
          <p className="muted">This run is not present in the current workspace snapshot.</p>
          <div className="connector-actions">
            <Link className="button" href="/"><ArrowLeft size={17} /> Back to Awareness</Link>
          </div>
        </section>
      </AppShell>
    );
  }

  const agent = snapshot.agents.find((candidate) => candidate.id === run.agentId);
  const workstream = run.workstreamId ? snapshot.workstreams.find((candidate) => candidate.id === run.workstreamId) : undefined;
  const handoff = snapshot.handoffs.find((candidate) => candidate.jobId === run.jobId);
  const events = snapshot.jobEvents.filter((event) => event.jobId === run.jobId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return (
    <AppShell>
      <header className="topbar">
        <div>
          <p className="eyebrow">{agent?.name ?? run.agentName} / {workstream?.title ?? "No workstream"}</p>
          <h1 className="page-title">Run receipt</h1>
        </div>
        <Link className="button" href="/"><ArrowLeft size={17} /> Awareness</Link>
      </header>

      <section className="content-grid">
        <article className="content-band">
          <h2 className="section-title">Run</h2>
          <div className="meta-row"><span>Status</span><strong><Radio size={14} /> {run.status}</strong></div>
          <div className="meta-row"><span>Agent</span><strong>{run.agentName}</strong></div>
          <div className="meta-row"><span>Workstream</span><strong><GitBranch size={14} /> {workstream?.title ?? "No workstream"}</strong></div>
          <div className="meta-row"><span>Context</span><strong><FileText size={14} /> {run.contextPackId ?? "Missing"}</strong></div>
        </article>

        <article className="content-band">
          <h2 className="section-title">Prompt</h2>
          <p>{job.originalPrompt || job.prompt}</p>
          <div className="tag-row">
            <span className={`tag ${run.contextProof === "missing_context" ? "amber" : "green"}`}>{run.contextProof.replaceAll("_", " ")}</span>
            <span className={`tag ${run.conflictRisk === "open" ? "amber" : "green"}`}>{run.conflictRisk === "open" ? "conflict risk" : "no overlap"}</span>
          </div>
        </article>

        <article className="content-band full">
          <h2 className="section-title">Lifecycle</h2>
          <div className="run-steps">
            {run.steps.map((step) => (
              <div className={step.done ? "run-step done" : "run-step"} key={step.kind}>
                <span>{step.done ? "✓" : "•"}</span>
                <div>
                  <strong>{step.label}</strong>
                  <p>{step.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </article>

        <article className="content-band">
          <h2 className="section-title">Context Proof</h2>
          {run.contextDecision ? <p><strong>Decision:</strong> {run.contextDecision}</p> : <p className="muted">No decision card was attached.</p>}
          {run.contextPreview ? (
            <details className="demo-preview" open>
              <summary>Context pack preview</summary>
              <pre>{run.contextPreview}</pre>
            </details>
          ) : null}
        </article>

        <article className="content-band">
          <h2 className="section-title">Risk And Output</h2>
          {run.conflictSummaries.length ? (
            <div className="conflict-callout">
              <strong>Conflict risk</strong>
              {run.conflictSummaries.map((summary) => <p key={summary}>{summary}</p>)}
              <div className="tag-row">{run.conflictFiles.map((file) => <span className="tag amber" key={file}>{file}</span>)}</div>
            </div>
          ) : <p className="muted">No active overlap detected for this run.</p>}
          {run.outputSummary ? <p><strong>Output:</strong> {run.outputSummary}</p> : null}
          {run.filesTouched.length ? <div className="tag-row">{run.filesTouched.map((file) => <span className="tag" key={file}>{file}</span>)}</div> : null}
        </article>

        {handoff ? (
          <article className="content-band">
            <h2 className="section-title">Handoff</h2>
            <p><strong>{handoff.status}</strong>: {handoff.summary}</p>
            <p className="muted">{handoff.nextStep}</p>
          </article>
        ) : null}

        <article className="content-band full">
          <h2 className="section-title">Events</h2>
          <div className="list">
            {events.map((event) => (
              <div className="item" key={event.id}>
                <strong>{event.type}</strong>
                <p className="muted">{event.createdAt}</p>
                <p>{event.body}</p>
              </div>
            ))}
          </div>
        </article>
      </section>

      <div className="connector-actions">
        <Link className="button" href={`/workbench?agent=${run.agentId}`}><MessageSquareText size={16} /> Open Agent Workbench</Link>
      </div>
    </AppShell>
  );
}
