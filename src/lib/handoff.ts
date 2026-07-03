import type { HandoffPriority } from "@/lib/types";

export type HandoffDraft = {
  summary: string;
  plan: string;
  messageBody: string;
  jobPrompt: string;
  decisions: string[];
};

export function buildHandoffDraft(input: {
  fromAgentName: string;
  toAgentName: string;
  summary: string;
  nextStep: string;
  acceptanceCriteria?: string[];
  blockers?: string[];
  priority?: HandoffPriority;
}): HandoffDraft {
  const priority = input.priority ?? "normal";
  const criteria = cleanList(input.acceptanceCriteria);
  const blockers = cleanList(input.blockers);
  const summary = `Handoff from ${input.fromAgentName} to ${input.toAgentName}: ${input.summary.trim()}`;
  const plan = [
    `Next step: ${input.nextStep.trim()}`,
    criteria.length ? `Acceptance criteria: ${criteria.join("; ")}` : "",
    blockers.length ? `Known blockers: ${blockers.join("; ")}` : "",
    `Priority: ${priority}`
  ].filter(Boolean).join("\n");

  const messageBody = [
    summary,
    "",
    plan
  ].join("\n");

  const jobPrompt = [
    "Continue from this Multigents handoff.",
    "",
    `Previous agent: ${input.fromAgentName}`,
    `Priority: ${priority}`,
    "",
    `Summary: ${input.summary.trim()}`,
    `Next step: ${input.nextStep.trim()}`,
    criteria.length ? `Acceptance criteria:\n${criteria.map((item) => `- ${item}`).join("\n")}` : "",
    blockers.length ? `Known blockers:\n${blockers.map((item) => `- ${item}`).join("\n")}` : "",
    "",
    "Before editing, read the shared context file and use any relevant decision, blocker, or overlap cards."
  ].filter(Boolean).join("\n");

  return {
    summary,
    plan,
    messageBody,
    jobPrompt,
    decisions: [`${input.fromAgentName} handed work to ${input.toAgentName} with ${priority} priority.`]
  };
}

function cleanList(values: string[] | undefined) {
  return (values ?? []).map((value) => value.trim()).filter(Boolean);
}
