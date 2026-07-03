import { describe, expect, it } from "vitest";
import { completeJob, createWorkbenchJob, getSnapshot, registerAgent, updateWorkstream } from "@/lib/repository";

describe("workstream lifecycle", () => {
  it("groups related jobs under one workstream and completes it with the job", async () => {
    const registered = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Workstream Test Agent",
      role: "Implementation",
      environment: "test"
    });

    const first = await createWorkbenchJob({
      agentId: registered.agent.id,
      prompt: "Implement session renewal regression test"
    });
    const firstJob = first.jobs.find((job) => job.agentId === registered.agent.id);
    expect(firstJob?.workstreamId).toBeTruthy();

    const second = await createWorkbenchJob({
      agentId: registered.agent.id,
      prompt: "Continue session renewal backend coverage"
    });
    const secondJob = second.jobs.find((job) => job.prompt.includes("Continue session renewal"));
    expect(secondJob?.workstreamId).toBe(firstJob?.workstreamId);

    await completeJob({
      jobId: firstJob!.id,
      summary: "Session renewal regression test is implemented."
    });

    const snapshot = await getSnapshot();
    expect(snapshot.workstreams.find((workstream) => workstream.id === firstJob?.workstreamId)).toMatchObject({
      status: "completed"
    });
    expect(snapshot.agents.find((agent) => agent.id === registered.agent.id)).toMatchObject({
      status: "idle",
      currentTask: "Waiting for work"
    });
  });

  it("allows workstreams to be renamed, reassigned, archived, and reopened", async () => {
    const owner = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Workstream Owner Agent",
      role: "Owner",
      environment: "test"
    });
    const backup = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Workstream Backup Agent",
      role: "Reviewer",
      environment: "test"
    });

    const queued = await createWorkbenchJob({
      agentId: owner.agent.id,
      prompt: "Build dashboard ownership controls"
    });
    const job = queued.jobs.find((candidate) => candidate.agentId === owner.agent.id && candidate.prompt.includes("dashboard ownership"));
    expect(job?.workstreamId).toBeTruthy();

    await updateWorkstream({
      workstreamId: job!.workstreamId!,
      title: "Dashboard ownership controls",
      ownerAgentId: backup.agent.id,
      status: "archived",
      actorAgentId: owner.agent.id
    });
    await updateWorkstream({
      workstreamId: job!.workstreamId!,
      status: "active",
      actorAgentId: backup.agent.id
    });

    const snapshot = await getSnapshot();
    expect(snapshot.workstreams.find((workstream) => workstream.id === job?.workstreamId)).toMatchObject({
      title: "Dashboard ownership controls",
      ownerAgentId: backup.agent.id,
      status: "active"
    });
    expect(snapshot.auditEvents.some((event) => event.eventType === "workstream.updated" && event.payload.workstreamId === job?.workstreamId)).toBe(true);
  });

  it("compiles raw job output into structured shared context", async () => {
    const registered = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Compiler Test Agent",
      role: "Implementation",
      environment: "test"
    });
    const queued = await createWorkbenchJob({
      agentId: registered.agent.id,
      prompt: "Implement compiler extraction"
    });
    const job = queued.jobs.find((candidate) => candidate.agentId === registered.agent.id && candidate.prompt.includes("compiler extraction"));
    expect(job).toBeTruthy();

    await completeJob({
      jobId: job!.id,
      summary: [
        "Implemented context compiler extraction.",
        "Decision: Compile run output before sharing context.",
        "Next: Add dashboard guidance for safe next actions.",
        "Files: src/lib/context-compiler.ts"
      ].join("\n")
    });

    const snapshot = await getSnapshot();
    const compiledContext = snapshot.contexts.find((context) => context.agentId === registered.agent.id && context.summary === "Implemented context compiler extraction.");
    expect(compiledContext).toMatchObject({
      filesTouched: ["src/lib/context-compiler.ts"],
      decisions: ["Generic shell adapter completed a Workbench job.", "Compile run output before sharing context."],
      plan: "Add dashboard guidance for safe next actions."
    });
  });

  it("keeps failed runs truthful while still publishing useful context", async () => {
    const registered = await registerAgent({
      ownerId: "user-dev-1",
      pluginId: "plugin-codex",
      name: "Failed Run Agent",
      role: "Implementation",
      environment: "test"
    });
    const queued = await createWorkbenchJob({
      agentId: registered.agent.id,
      prompt: "Run failing migration check"
    });
    const job = queued.jobs.find((candidate) => candidate.agentId === registered.agent.id && candidate.prompt.includes("failing migration"));
    expect(job).toBeTruthy();

    await completeJob({
      jobId: job!.id,
      summary: [
        "Migration check failed on duplicate index.",
        "Files: db/migrations/20260703_add_agent_runs.sql"
      ].join("\n"),
      blockers: ["Command exited with code 1."],
      status: "failed"
    });

    const snapshot = await getSnapshot();
    const failedJob = snapshot.jobs.find((candidate) => candidate.id === job!.id);
    const failedContext = snapshot.contexts.find((context) => context.agentId === registered.agent.id && context.summary === "Migration check failed on duplicate index.");

    expect(failedJob).toMatchObject({
      status: "failed",
      failedReason: "Migration check failed on duplicate index."
    });
    expect(snapshot.agents.find((agent) => agent.id === registered.agent.id)?.status).toBe("blocked");
    expect(snapshot.agents.find((agent) => agent.id === registered.agent.id)?.currentTask).toBe("Blocked: Migration check failed on duplicate index.");
    expect(snapshot.jobEvents.find((event) => event.jobId === job!.id && event.type === "failed")).toMatchObject({
      body: "Migration check failed on duplicate index."
    });
    expect(failedContext).toMatchObject({
      filesTouched: ["db/migrations/20260703_add_agent_runs.sql"],
      decisions: ["Generic shell adapter failed a Workbench job."],
      blockers: expect.arrayContaining(["Command exited with code 1."])
    });
  });
});
