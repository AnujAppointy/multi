export type CompiledContext = {
  summary: string;
  plan: string;
  filesTouched: string[];
  decisions: string[];
  blockers: string[];
};

const FILE_PATTERN = /(?:^|[\s("'`])([A-Za-z0-9_.@/-]+\.(?:c|cc|cpp|css|go|h|html|js|jsx|json|md|mjs|py|rs|sql|ts|tsx|txt|yaml|yml))(?:$|[\s,.;:)"'`])/g;
const PREFIX_PATTERN = /^\s*(?:[-*]\s*)?(decision|decided|blocker|blocked|error|failed|failure|next|next step|plan|todo|file|files|changed|modified)\s*:\s*(.+)$/i;

export function compileContext(input: {
  summary: string;
  plan?: string;
  filesTouched?: string[];
  decisions?: string[];
  blockers?: string[];
  transcriptExcerpt?: string;
}): CompiledContext {
  const body = [input.summary, input.plan, input.transcriptExcerpt].filter(Boolean).join("\n");
  const inferred = inferContext(body);
  return {
    summary: firstMeaningfulLine(input.summary) || inferred.summary || "Context update published.",
    plan: cleanText(input.plan) || inferred.plan,
    filesTouched: uniqueClean([...(input.filesTouched ?? []), ...inferred.filesTouched]),
    decisions: uniqueClean([...(input.decisions ?? []), ...inferred.decisions]),
    blockers: uniqueClean([...(input.blockers ?? []), ...inferred.blockers])
  };
}

function inferContext(body: string): CompiledContext {
  const decisions: string[] = [];
  const blockers: string[] = [];
  const plans: string[] = [];
  const files: string[] = [];
  const summaryLines: string[] = [];

  for (const rawLine of body.split(/\r?\n/)) {
    const line = cleanText(rawLine.replace(/^\s*(?:[-*]|\d+\.)\s+/, ""));
    if (!line) continue;
    const match = line.match(PREFIX_PATTERN);
    if (match) {
      const kind = match[1].toLowerCase();
      const value = cleanText(match[2]);
      if (!value) continue;
      if (kind === "decision" || kind === "decided") decisions.push(value);
      else if (kind === "blocker" || kind === "blocked" || kind === "error" || kind === "failed" || kind === "failure") blockers.push(value);
      else if (kind === "next" || kind === "next step" || kind === "plan" || kind === "todo") plans.push(value);
      else files.push(...splitList(value));
      continue;
    }
    if (looksLikeBlocker(line)) blockers.push(line);
    else if (looksLikeDecision(line)) decisions.push(stripLeadIn(line));
    else if (looksLikePlan(line)) plans.push(stripLeadIn(line));
    else if (summaryLines.length < 2) summaryLines.push(line);
    files.push(...extractFiles(line));
  }

  return {
    summary: summaryLines.join(" ").slice(0, 240),
    plan: plans[0] ?? "",
    filesTouched: uniqueClean(files),
    decisions: uniqueClean(decisions),
    blockers: uniqueClean(blockers)
  };
}

function firstMeaningfulLine(value: string) {
  return value.split(/\r?\n/).map(cleanText).find(Boolean) ?? "";
}

function looksLikeBlocker(value: string) {
  return /\b(blocked|blocker|cannot|can't|failed|failure|error|missing|waiting on)\b/i.test(value);
}

function looksLikeDecision(value: string) {
  return /\b(decided|decision|we will|we chose|keep|use the existing|server-owned)\b/i.test(value);
}

function looksLikePlan(value: string) {
  return /\b(next|todo|follow[-\s]?up|continue by|remaining)\b/i.test(value);
}

function stripLeadIn(value: string) {
  return value.replace(/^\s*(?:we\s+)?(?:decided|decision|will|chose)\s*:?\s*/i, "").trim();
}

function extractFiles(value: string) {
  const files: string[] = [];
  for (const match of value.matchAll(FILE_PATTERN)) files.push(match[1]);
  return files;
}

function splitList(value: string) {
  return value.split(/[,;]\s*|\s+and\s+/i).flatMap((part) => extractFiles(part).length ? extractFiles(part) : [part]);
}

function uniqueClean(values: string[]) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values.map(cleanText).filter(Boolean)) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result.slice(0, 12);
}

function cleanText(value = "") {
  return value.trim().replace(/\s+/g, " ");
}
