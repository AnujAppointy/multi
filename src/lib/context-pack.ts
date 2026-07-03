import type { AgentStatus, ContextPack, ContextPackEntry, ContextPackLayer, ContextSnapshot, WorkspaceSnapshot } from "@/lib/types";

const DEFAULT_CONTEXT_LIMIT = 6;
const RECENT_WINDOW_MS = 48 * 60 * 60 * 1000;

export function buildContextPackFromSnapshot(input: {
  snapshot: WorkspaceSnapshot;
  workspaceId: string;
  targetAgentId: string;
  id: string;
  createdAt: string;
  limit?: number;
  targetIntent?: string;
}): ContextPack {
  const { snapshot, workspaceId, targetAgentId, id, createdAt } = input;
  const limit = input.limit ?? DEFAULT_CONTEXT_LIMIT;
  const agents = new Map(snapshot.agents.map((agent) => [agent.id, agent]));
  const latestTargetContext = latestContextForAgent(snapshot.contexts, targetAgentId);
  const targetFiles = new Set(latestTargetContext?.filesTouched ?? []);
  const intentTerms = intentKeywords(input.targetIntent ?? "");
  const cutoff = new Date(createdAt).getTime() - RECENT_WINDOW_MS;

  const latestByAgent = new Map<string, ContextSnapshot>();
  for (const context of [...snapshot.contexts].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (context.agentId === targetAgentId || latestByAgent.has(context.agentId)) continue;
    latestByAgent.set(context.agentId, context);
  }

  const candidates = [...latestByAgent.values()];
  const recent = candidates.filter((context) => new Date(context.createdAt).getTime() >= cutoff);
  const pool = recent.length ? recent : candidates;
  const entries = uniqueMeaningfulContexts(pool)
    .map((context) => {
      const matches = matchedIntentTerms(context, intentTerms);
      return {
        context,
        matches,
        score: scoreContext(context, agents.get(context.agentId)?.status, targetFiles, matches)
      };
    })
    .sort((a, b) => b.score - a.score || b.context.createdAt.localeCompare(a.context.createdAt))
    .slice(0, limit)
    .map(({ context, matches }) => contextPackEntry(context, agents, targetFiles, matches));

  const pack: ContextPack = {
    id,
    workspaceId,
    targetAgentId,
    targetIntent: input.targetIntent?.trim() || undefined,
    entries,
    layers: buildContextLayers(entries),
    renderedMarkdown: "",
    createdAt
  };
  pack.renderedMarkdown = renderContextPack(pack);
  return pack;
}

export function renderContextPack(pack: ContextPack) {
  const lines = [
    "# Multigents Shared Context",
    "",
    `Generated: ${pack.createdAt}`,
    `Target agent: ${pack.targetAgentId}`,
    pack.targetIntent ? `Target intent: ${pack.targetIntent}` : "",
    ""
  ].filter((line) => line !== "");

  if (!pack.entries.length) {
    lines.push("No shared context has been published by other agents yet.", "");
    return lines.join("\n");
  }

  if (pack.layers.length) {
    lines.push("## Context Layers", "");
    for (const layer of pack.layers) {
      lines.push(`### ${layer.title}`);
      for (const entry of layer.entries.slice(0, 3)) {
        lines.push(`- ${entry.agentName}: ${layerSummary(entry, layer.kind)}`);
      }
      lines.push("");
    }
  }

  for (const entry of pack.entries) {
    lines.push(`## ${entry.cardType.toUpperCase()}: ${entry.agentName} (${entry.role})`, "");
    lines.push(`Status: ${entry.status}`);
    if (entry.currentTask) lines.push(`Current task: ${entry.currentTask}`);
    lines.push(`Why this matters: ${entry.relevance}`);
    lines.push(`Next action: ${entry.nextAction}`);
    if (entry.intentMatches.length) lines.push(`Intent match: ${entry.intentMatches.join(", ")}`);
    lines.push(`Updated: ${entry.createdAt}`, "");
    lines.push(`Summary: ${entry.summary || "No summary."}`);
    if (entry.plan) lines.push(`Plan: ${entry.plan}`);
    if (entry.decisions.length) lines.push(`Decisions: ${entry.decisions.join("; ")}`);
    if (entry.blockers.length) lines.push(`Blockers: ${entry.blockers.join("; ")}`);
    lines.push("");
  }

  return lines.join("\n");
}

function buildContextLayers(entries: ContextPackEntry[]): ContextPackLayer[] {
  const layerSpecs: Array<Pick<ContextPackLayer, "kind" | "title" | "priority"> & { filter: (entry: ContextPackEntry) => boolean }> = [
    { kind: "blocker_warning", title: "Blockers And Warnings", priority: 100, filter: (entry) => entry.cardType === "blocker" },
    { kind: "run_hint", title: "Run-Specific Hints", priority: 90, filter: (entry) => entry.intentScore > 0 },
    { kind: "durable_decision", title: "Durable Decisions", priority: 80, filter: (entry) => entry.cardType === "decision" },
    { kind: "handoff", title: "Handoffs", priority: 70, filter: (entry) => entry.cardType === "handoff" },
    { kind: "active_task", title: "Active Task Memory", priority: 60, filter: (entry) => Boolean(entry.currentTask || entry.plan) },
    { kind: "finding", title: "Recent Findings", priority: 50, filter: (entry) => entry.cardType === "finding" }
  ];

  return layerSpecs
    .map((spec) => ({
      kind: spec.kind,
      title: spec.title,
      priority: spec.priority,
      entries: entries.filter(spec.filter)
    }))
    .filter((layer) => layer.entries.length > 0)
    .sort((a, b) => b.priority - a.priority);
}

function layerSummary(entry: ContextPackEntry, kind: ContextPackLayer["kind"]) {
  if (kind === "blocker_warning" && entry.blockers.length) return `Blocked by ${entry.blockers.join("; ")}`;
  if (kind === "durable_decision" && entry.decisions.length) return entry.decisions.join("; ");
  if (kind === "run_hint" && entry.intentMatches.length) return `Matches ${entry.intentMatches.join(", ")}. ${entry.nextAction}`;
  if (kind === "active_task" && entry.plan) return entry.plan;
  if (kind === "handoff") return entry.nextAction;
  return entry.summary || entry.nextAction;
}

function latestContextForAgent(contexts: ContextSnapshot[], agentId: string) {
  return contexts
    .filter((context) => context.agentId === agentId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

function scoreContext(context: ContextSnapshot, status: AgentStatus | undefined, targetFiles: Set<string>, intentMatches: string[]) {
  let score = new Date(context.createdAt).getTime() / 1_000_000_000;
  const overlapCount = context.filesTouched.filter((file) => targetFiles.has(file)).length;
  score += overlapCount * 100;
  score += intentMatches.length * 80;
  if (status === "active" || status === "blocked") score += 20;
  if (context.blockers.length) score += 10;
  if (context.decisions.length) score += 5;
  return score;
}

function uniqueMeaningfulContexts(contexts: ContextSnapshot[]) {
  const seen = new Set<string>();
  const unique: ContextSnapshot[] = [];
  for (const context of contexts) {
    const key = [
      normalizeContextText(context.summary),
      normalizeContextText(context.plan),
      ...context.decisions.map(normalizeContextText),
      ...context.blockers.map(normalizeContextText)
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(context);
  }
  return unique;
}

function normalizeContextText(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function contextPackEntry(context: ContextSnapshot, agents: Map<string, WorkspaceSnapshot["agents"][number]>, targetFiles: Set<string>, intentMatches: string[]): ContextPackEntry {
  const agent = agents.get(context.agentId);
  const cardType = classifyContext(context);
  const overlappingFiles = context.filesTouched.filter((file) => targetFiles.has(file));
  return {
    agentId: context.agentId,
    agentName: agent?.name ?? context.agentId,
    role: agent?.role ?? "Agent",
    status: agent?.status ?? "idle",
    cardType,
    relevance: relevanceForContext(context, cardType, overlappingFiles, intentMatches),
    nextAction: nextActionForContext(context, cardType, overlappingFiles, intentMatches),
    intentScore: intentMatches.length,
    intentMatches,
    currentTask: agent?.currentTask ?? "",
    summary: context.summary,
    plan: context.plan,
    filesTouched: context.filesTouched,
    decisions: context.decisions,
    blockers: context.blockers,
    createdAt: context.createdAt
  };
}

function classifyContext(context: ContextSnapshot): ContextPackEntry["cardType"] {
  if (context.blockers.length) return "blocker";
  if (context.decisions.length) return "decision";
  if (handoffPattern.test(`${context.summary} ${context.plan}`)) return "handoff";
  if (context.filesTouched.length) return "finding";
  return "status";
}

function relevanceForContext(context: ContextSnapshot, cardType: ContextPackEntry["cardType"], overlappingFiles: string[], intentMatches: string[]) {
  if (intentMatches.length) {
    return `Matches this run's intent (${intentMatches.slice(0, 4).join(", ")}).`;
  }
  if (overlappingFiles.length) {
    return `Overlaps this agent's recent work area (${formatFileHint(overlappingFiles)}).`;
  }
  if (cardType === "blocker") return "A teammate is blocked; avoid building on unresolved assumptions.";
  if (cardType === "decision") return "A teammate made a decision that should shape follow-up work.";
  if (cardType === "handoff") return "A teammate left a handoff that may define the next useful step.";
  if (context.plan) return "A teammate has an active plan that may affect sequencing.";
  return "Recent teammate status may help avoid duplicated work.";
}

function nextActionForContext(context: ContextSnapshot, cardType: ContextPackEntry["cardType"], overlappingFiles: string[], intentMatches: string[]) {
  if (cardType === "blocker") return "Resolve or route around the blocker before depending on this work.";
  if (intentMatches.length) return "Use this card before planning the matching part of the request.";
  if (overlappingFiles.length) return "Check for overlap before editing the same area.";
  if (cardType === "decision") return "Follow this decision unless the developer asks to revisit it.";
  if (cardType === "handoff") return "Use this handoff as the starting point for the next step.";
  if (context.plan) return "Continue in a compatible direction and avoid repeating the same plan.";
  return "Use as background only; prioritize the developer request.";
}

function formatFileHint(files: string[]) {
  const visible = files.slice(0, 3).join(", ");
  return files.length > 3 ? `${visible}, +${files.length - 3} more` : visible;
}

const handoffPattern = /\b(next|handoff|continue|follow[-\s]?up|remaining|todo)\b/i;

function intentKeywords(intent: string) {
  const stopWords = new Set(["about", "after", "agent", "before", "continue", "from", "have", "into", "should", "that", "this", "with", "work", "would", "your"]);
  return Array.from(new Set(intent.toLowerCase()
    .split(/[^a-z0-9._/-]+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 4 && !stopWords.has(term))));
}

function matchedIntentTerms(context: ContextSnapshot, intentTerms: string[]) {
  if (!intentTerms.length) return [];
  const body = [
    context.summary,
    context.plan,
    ...context.decisions,
    ...context.blockers,
    ...context.filesTouched
  ].join(" ").toLowerCase();
  return intentTerms.filter((term) => body.includes(term)).slice(0, 8);
}
