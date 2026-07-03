"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2, Loader2, PlayCircle } from "lucide-react";

type DemoResult = {
  implementerId: string;
  implementerName: string;
  contextPackId: string;
  decision: string;
  relevance: string;
  nextAction: string;
  contextFile: string;
  contextPreview: string;
  claim?: {
    status: string;
    contextPackId: string;
    sameContextPack: boolean;
    contextPreview: string;
  };
};

export function DecisionHandoffDemoButton({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [claimBusy, setClaimBusy] = useState(false);
  const [result, setResult] = useState<DemoResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runDemo() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/demo/decision-handoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ workspaceId })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Decision handoff demo failed.");
      const decisionEntry = payload.contextPack.entries[0];
      setResult({
        implementerId: payload.implementer.id,
        implementerName: payload.implementer.name,
        contextPackId: payload.contextPack.id,
        decision: decisionEntry.decisions[0] ?? payload.proof.decision,
        relevance: decisionEntry.relevance,
        nextAction: decisionEntry.nextAction,
        contextFile: payload.proof.contextFile,
        contextPreview: payload.proof.contextPreview
      });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Decision handoff demo failed.");
    } finally {
      setBusy(false);
    }
  }

  async function simulateClaim() {
    if (!result) return;
    setClaimBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/demo/decision-handoff/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agentId: result.implementerId,
          expectedContextPackId: result.contextPackId
        })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Decision handoff claim failed.");
      setResult({
        ...result,
        claim: {
          status: payload.proof.status,
          contextPackId: payload.proof.claimedContextPackId,
          sameContextPack: payload.proof.sameContextPack,
          contextPreview: payload.proof.contextPreview
        }
      });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Decision handoff claim failed.");
    } finally {
      setClaimBusy(false);
    }
  }

  return (
    <div className="demo-action">
      <button className="button primary" disabled={busy} onClick={runDemo} type="button">
        {busy ? <Loader2 size={16} /> : <PlayCircle size={16} />}
        {busy ? "Creating Demo" : "Create Demo State"}
      </button>
      {result ? (
        <div className="demo-result">
          <div className="connector-top">
            <div>
              <strong><CheckCircle2 size={14} /> Demo proof created</strong>
              <p>{result.implementerName} was queued with {result.contextPackId}.</p>
            </div>
            <span className="tag green">decision card</span>
          </div>
          <p><strong>Decision:</strong> {result.decision}</p>
          <p><strong>Why this agent got it:</strong> {result.relevance}</p>
          <p><strong>Next action:</strong> {result.nextAction}</p>
          <p className="muted">Connector target: {result.contextFile}</p>
          <button className="button" disabled={claimBusy || Boolean(result.claim)} onClick={simulateClaim} type="button">
            {claimBusy ? <Loader2 size={15} /> : <PlayCircle size={15} />}
            {result.claim ? "Connector Claim Simulated" : "Simulate Connector Claim"}
          </button>
          {result.claim ? (
            <div className="claim-proof">
              <span className={result.claim.sameContextPack ? "tag green" : "tag amber"}>
                {result.claim.sameContextPack ? "same context pack" : "context mismatch"}
              </span>
              <p><strong>Claimed status:</strong> {result.claim.status}</p>
              <p><strong>Connector received:</strong> {result.claim.contextPackId}</p>
            </div>
          ) : null}
          <details className="demo-preview">
            <summary>Preview what Agent B will read</summary>
            <pre>{result.contextPreview}</pre>
          </details>
          {result.claim ? (
            <details className="demo-preview">
              <summary>Preview what connector received after claim</summary>
              <pre>{result.claim.contextPreview}</pre>
            </details>
          ) : null}
        </div>
      ) : null}
      {error ? <span className="tag amber">{error}</span> : null}
    </div>
  );
}
