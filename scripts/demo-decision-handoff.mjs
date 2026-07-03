#!/usr/bin/env node

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const options = parseArgs(process.argv.slice(2));
const appUrl = options.url ?? process.env.MULTIGENTS_URL ?? "http://localhost:3000";
const workspaceId = options.workspace ?? "workspace-local-demo";
const keepRepo = Boolean(options.keep);

async function main() {
  await assertServerReady();

  const demoId = Date.now().toString(36);
  const repoPath = await fs.mkdtemp(path.join(os.tmpdir(), "multigents-decision-handoff-"));
  await fs.writeFile(path.join(repoPath, "README.md"), "# Multigents Decision Handoff Demo\n", "utf8");

  console.log("Multigents Agent Decision Handoff Demo");
  console.log(`Server: ${appUrl}`);
  console.log(`Demo repo: ${repoPath}`);

  await post("/api/plugins/connect", {
    workspaceId,
    pluginId: "plugin-generic",
    authMode: "manual",
    label: "Local decision handoff demo"
  });

  const planner = await registerAgent({
    name: `Demo Planner ${demoId}`,
    role: "Planning"
  });
  const implementer = await registerAgent({
    name: `Demo Implementer ${demoId}`,
    role: "Implementation"
  });

  await post("/api/agents/context", {
    agentId: planner.agent.id,
    summary: "Session renewal planning is complete.",
    plan: "Next: implement backend regression coverage for session renewal.",
    decisions: ["Keep session signing on the backend for renewal tokens."],
    filesTouched: ["src/auth/session.ts"]
  });
  console.log("1. Agent A published a durable auth decision.");

  const queued = await post("/api/workbench/jobs", {
    workspaceId,
    agentId: implementer.agent.id,
    requesterUserId: "user-dev-1",
    prompt: "Implement backend session renewal regression test and cite the auth decision."
  });
  const job = queued.jobs.find((candidate) => candidate.agentId === implementer.agent.id && candidate.prompt.includes("session renewal"));
  if (!job) throw new Error("Demo job was not queued for the implementer agent.");
  console.log(`2. Agent B job queued with context pack ${job.contextPackId}.`);

  await runConnectorOnce({ repoPath, agentId: implementer.agent.id });
  console.log("3. Connector claimed Agent B's job and wrote .multigents/context.md.");

  const contextPath = path.join(repoPath, ".multigents", "context.md");
  const promptPath = path.join(repoPath, "agent-b-effective-prompt.txt");
  const copiedContextPath = path.join(repoPath, "agent-b-shared-context.md");
  const context = await fs.readFile(contextPath, "utf8");
  const prompt = await fs.readFile(promptPath, "utf8");
  const copiedContext = await fs.readFile(copiedContextPath, "utf8");

  assertIncludes(context, "Keep session signing on the backend for renewal tokens.", contextPath);
  assertIncludes(copiedContext, "## DECISION", copiedContextPath);
  assertIncludes(prompt, "Before acting, read .multigents/context.md", promptPath);

  console.log("4. Verified Agent B received Agent A's decision before acting.");
  console.log("");
  console.log("Generated proof files:");
  console.log(`- ${contextPath}`);
  console.log(`- ${promptPath}`);
  console.log(`- ${copiedContextPath}`);

  if (!keepRepo) {
    console.log("");
    console.log("Tip: rerun with --keep to inspect the temporary demo repo after the command exits.");
  }
}

async function assertServerReady() {
  try {
    await get("/api/plugins");
  } catch (error) {
    throw new Error(`Multigents server is not reachable at ${appUrl}. Start it with "npm run dev", then rerun this demo.`);
  }
}

async function registerAgent(input) {
  return post("/api/agents/register", {
    workspaceId,
    ownerId: "user-dev-1",
    pluginId: "plugin-generic",
    environment: "local-demo",
    ...input
  });
}

async function runConnectorOnce({ repoPath, agentId }) {
  const commandTemplate = [
    "node",
    "-e",
    JSON.stringify("const fs=require('fs'); fs.writeFileSync('agent-b-effective-prompt.txt', process.argv[1]); fs.copyFileSync('.multigents/context.md', 'agent-b-shared-context.md');"),
    "{{prompt}}"
  ].join(" ");
  const child = spawn(process.execPath, [
    path.join(rootDir, "scripts", "multigents.mjs"),
    "connect",
    "--workspace",
    workspaceId,
    "--agent",
    agentId,
    "--provider",
    "generic",
    "--url",
    appUrl,
    "--repo-path",
    repoPath,
    "--command-template",
    commandTemplate,
    "--once"
  ], {
    cwd: rootDir,
    stdio: "inherit"
  });

  const code = await new Promise((resolve) => child.on("close", resolve));
  if (code !== 0) throw new Error(`Connector demo run failed with exit code ${code}.`);
}

async function get(route) {
  const response = await fetch(new URL(route, appUrl));
  if (!response.ok) throw new Error(`${route} failed with ${response.status}: ${await response.text()}`);
  return response.json();
}

async function post(route, body) {
  const response = await fetch(new URL(route, appUrl), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error(`${route} failed with ${response.status}: ${await response.text()}`);
  return response.json();
}

function assertIncludes(value, expected, source) {
  if (!value.includes(expected)) {
    throw new Error(`Expected ${source} to include "${expected}".`);
  }
}

function parseArgs(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = args[index + 1];
    if (!next || next.startsWith("--")) {
      parsed[key] = true;
    } else {
      parsed[key] = next;
      index += 1;
    }
  }
  return parsed;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
