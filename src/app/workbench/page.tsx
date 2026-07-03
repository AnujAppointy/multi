import { AppShell } from "@/components/AppShell";
import { AgentWorkbench } from "@/components/AgentWorkbench";
import { getSnapshot, listWorkbenchFiles } from "@/lib/repository";

export default async function WorkbenchPage({ searchParams }: { searchParams: Promise<{ agent?: string; runner?: string }> }) {
  const [snapshot, params] = await Promise.all([getSnapshot(), searchParams]);
  const agentId = params.agent ?? snapshot.agents[0]?.id;
  const initialFileResult = agentId ? await listWorkbenchFiles({ agentId }) : { files: [], unavailableReason: undefined };
  const initialFileWarning = "unavailableReason" in initialFileResult ? initialFileResult.unavailableReason : undefined;

  return (
    <AppShell>
      <header className="topbar">
        <div>
          <p className="eyebrow">VS Code-style workspace</p>
          <h1 className="page-title">Agent IDE</h1>
        </div>
      </header>
      <AgentWorkbench
        initialSnapshot={snapshot}
        initialAgentId={agentId}
        initialFiles={initialFileResult.files}
        initialFileWarning={initialFileWarning}
        initialRunnerOpen={params.runner === "1"}
      />
    </AppShell>
  );
}
