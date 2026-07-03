import { AppShell } from "@/components/AppShell";
import { WorkspaceControlRoom } from "@/components/WorkspaceControlRoom";
import { getSnapshot } from "@/lib/repository";
import type { RunGraphFocus } from "@/lib/run-graph";

const allowedRunFocus = new Set(["all", "risky", "waiting", "claimed", "completed", "active"]);

export default async function Home({ searchParams }: { searchParams: Promise<{ runFocus?: string; runAgent?: string; runWorkstream?: string }> }) {
  const [snapshot, params] = await Promise.all([getSnapshot(), searchParams]);
  const runFocus = allowedRunFocus.has(params.runFocus ?? "") ? params.runFocus as RunGraphFocus : "all";

  return (
    <AppShell>
      <WorkspaceControlRoom
        runAgentId={params.runAgent}
        runFocus={runFocus}
        runWorkstreamId={params.runWorkstream}
        snapshot={snapshot}
      />
    </AppShell>
  );
}
