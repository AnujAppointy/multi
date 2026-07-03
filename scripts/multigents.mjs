#!/usr/bin/env node

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const args = process.argv.slice(2);
const command = args[0];

if (command !== "connect") {
  console.log("Usage: multigents connect --workspace <id> --agent <id> --provider <name> [--url http://localhost:3000] [--repo-path .] [--command-template 'printf %s {{prompt}}'] [--once]");
  process.exit(command ? 1 : 0);
}

const options = parseArgs(args.slice(1));
const agentId = options.agent;
const url = options.url ?? process.env.MULTIGENTS_URL ?? "http://localhost:3000";
const repoPath = path.resolve(options["repo-path"] ?? process.cwd());
const commandTemplate = options["command-template"];
const localShell = options.shell ?? defaultShell();
const writeMode = options["write-mode"] === "proposed" ? "proposed" : "direct";
const contextFilePath = options["context-file"] ?? ".multigents/context.md";
const pollIntervalMs = Number(options["poll-interval-ms"] ?? 2000);
const provider = options.provider;
const runOnce = Boolean(options.once);

if (!options.workspace || !agentId || !provider) {
  console.error("Missing required flags: --workspace, --agent, --provider");
  process.exit(1);
}

let stopped = false;
process.on("SIGINT", () => {
  stopped = true;
});
process.on("SIGTERM", () => {
  stopped = true;
});

async function main() {
  console.log(`Connecting ${agentId} to ${url} (${provider})`);
  console.log(`Repo path: ${repoPath}`);

  if (provider === "codex") {
    await ensureCodexNativeConnection();
  }

  await heartbeat("active", `Connected ${provider} agent and waiting for Workbench jobs.`);
  await syncLatestContextFile("connector start");

  while (!stopped) {
    const claimed = await getJson(`${url}/api/agents/${encodeURIComponent(agentId)}/jobs/next`);
    if (claimed.job) {
      await runJob(claimed.job, claimed.runnerConfig, claimed.contextPack);
      if (runOnce) break;
    } else if (runOnce) {
      console.log("No queued job.");
      break;
    }

    await heartbeat("idle", `Connected ${provider} agent and waiting for Workbench jobs.`);
    await wait(pollIntervalMs);
  }

  await heartbeat("idle", `Connector stopped for ${provider}.`);
  console.log("Connector stopped.");
}

async function runJob(job, runnerConfig, contextPack) {
  console.log(`Running job ${job.id}`);
  await event(job.id, "started", `Running generic shell adapter for ${agentId}.`);
  await heartbeat("active", job.originalPrompt ?? job.prompt);

  await writeContextFile(contextPack?.renderedMarkdown);
  const before = await snapshotFiles(repoPath);
  const template = commandTemplate ?? runnerConfig?.commandTemplate ?? defaultCommandTemplate(provider);
  const shell = localShell;
  const shellCommand = expandTemplate(template, {
    prompt: job.effectivePrompt ?? job.prompt,
    workspace: job.workspaceId,
    agentId,
    jobId: job.id,
    repoPath
  });

  const result = await runShell(shell, shellCommand, repoPath, job.id, runnerConfig);
  const after = await snapshotFiles(repoPath);
  const mode = job.writeMode ?? runnerConfig?.writeMode ?? writeMode;
  const touched = mode === "proposed" ? await proposeAndRevertDiffs(job.id, before, after) : changedFiles(before, after);

  if (result.code === 0) {
    const summary = finalAgentOutput(result.stdout, `Job completed by ${provider}. ${touched.length ? `${touched.length} file change(s) ${mode === "proposed" ? "proposed for approval" : "written locally"}.` : "No file changes were detected."}`);
    await complete(job.id, {
      summary,
      filesTouched: touched
    });
  } else {
    const summary = finalAgentOutput(result.stderr || result.stdout, `Job failed with exit code ${result.code}. Review stderr output for details.`);
    await event(job.id, "failed", `Command exited with code ${result.code}.`);
    await complete(job.id, {
      summary,
      filesTouched: touched,
      blockers: [`Command exited with code ${result.code}.`],
      status: "failed"
    });
  }
}

function runShell(shell, shellCommand, cwd, jobId, runnerConfig) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(shell, shellArgs(shell, shellCommand), {
      cwd,
      env: buildEnv(cwd, runnerConfig?.envAllowlist),
      stdio: ["ignore", "pipe", "pipe"]
    });

    child.stdout.on("data", (chunk) => {
      const body = chunk.toString();
      stdout += body;
      process.stdout.write(body);
      void event(jobId, "stdout", body);
    });
    child.stderr.on("data", (chunk) => {
      const body = chunk.toString();
      stderr += body;
      process.stderr.write(body);
      void event(jobId, "stderr", body);
    });
    child.on("error", (error) => {
      const body = `Failed to start shell "${shell}": ${error.message}`;
      process.stderr.write(`${body}\n`);
      void event(jobId, "stderr", body);
      resolve({ code: 1, stdout, stderr: `${stderr}${body}` });
    });
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function finalAgentOutput(output, fallback) {
  const cleaned = String(output ?? "").trim();
  if (!cleaned) return fallback;
  const maxLength = 6000;
  return cleaned.length > maxLength ? cleaned.slice(-maxLength) : cleaned;
}

function defaultShell() {
  if (process.platform === "win32") {
    return process.env.PWSH ?? "powershell.exe";
  }
  return process.env.SHELL ?? "/bin/sh";
}

function shellArgs(shell, shellCommand) {
  const basename = path.basename(shell).toLowerCase();
  if (process.platform === "win32" || basename === "powershell.exe" || basename === "pwsh.exe") {
    if (basename === "cmd.exe") return ["/d", "/s", "/c", shellCommand];
    return ["-NoProfile", "-Command", shellCommand];
  }
  return ["-lc", shellCommand];
}

async function proposeAndRevertDiffs(jobId, before, after) {
  const touched = changedFiles(before, after);
  for (const filePath of touched) {
    const beforeContent = before.get(filePath) ?? "";
    const afterContent = after.get(filePath) ?? "";
    await post(`${url}/api/jobs/${encodeURIComponent(jobId)}/diffs`, {
      filePath,
      beforeContent,
      afterContent
    });

    const absolutePath = path.join(repoPath, filePath);
    if (before.has(filePath)) {
      await fs.writeFile(absolutePath, beforeContent, "utf8");
    } else {
      await fs.rm(absolutePath, { force: true });
    }
  }

  return touched;
}

function changedFiles(before, after) {
  const touched = [];
  const paths = new Set([...before.keys(), ...after.keys()]);
  for (const filePath of paths) {
    const beforeContent = before.get(filePath) ?? "";
    const afterContent = after.get(filePath) ?? "";
    if (sha256(beforeContent) !== sha256(afterContent)) touched.push(filePath);
  }
  return touched;
}

async function snapshotFiles(root) {
  const files = new Map();
  const paths = await listFiles(root, root);
  for (const filePath of paths) {
    try {
      const absolutePath = path.join(root, filePath);
      const stat = await fs.stat(absolutePath);
      if (stat.size > 256 * 1024) continue;
      files.set(filePath, await fs.readFile(absolutePath, "utf8"));
    } catch {
      // Ignore files that change while the command is running.
    }
  }
  return files;
}

async function listFiles(root, current) {
  const entries = await fs.readdir(current, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if ([".git", ".next", ".multigents", "node_modules", "dist", "coverage"].includes(entry.name)) continue;
    const absolutePath = path.join(current, entry.name);
    const relativePath = path.relative(root, absolutePath);
    if (entry.isDirectory()) {
      files.push(...await listFiles(root, absolutePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
    if (files.length > 500) break;
  }
  return files;
}

async function writeContextFile(renderedContext) {
  const targetPath = path.join(repoPath, contextFilePath);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, `${renderedContext || "# Multigents Shared Context\n\nNo shared context has been published yet."}\n`, "utf8");
  const readmePath = path.join(repoPath, ".multigents", "README.md");
  await fs.writeFile(readmePath, "# Multigents\n\nFiles in this directory are generated by Multigents to share context between connected developer agents.\n", "utf8");
}

async function syncLatestContextFile(reason) {
  try {
    const contextPack = await getJson(`${url}/api/workspaces/${encodeURIComponent(options.workspace)}/context-pack?agentId=${encodeURIComponent(agentId)}`);
    await writeContextFile(contextPack?.renderedMarkdown);
    const entries = Array.isArray(contextPack?.entries) ? contextPack.entries.length : 0;
    console.log(`Synced ${entries} shared context card${entries === 1 ? "" : "s"} to ${contextFilePath} (${reason}).`);
  } catch (error) {
    console.warn(`Could not sync shared context on ${reason}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function expandTemplate(template, variables) {
  return template.replace(/\{\{(prompt|workspace|agentId|jobId|repoPath)\}\}/g, (_, key) => shellEscape(variables[key] ?? ""));
}

function shellEscape(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

function buildEnv(cwd, extraAllowlist = []) {
  const envFiles = [".env", ".env.local"].map((fileName) => path.join(cwd, fileName));
  const fileEnv = Object.assign({}, ...envFiles.map(readEnvFile));
  const allowed = new Set([
    "PATH",
    "HOME",
    "SHELL",
    "USER",
    "TMPDIR",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "OPENROUTER_API_KEY",
    "GROQ_API_KEY",
    "MISTRAL_API_KEY",
    "COHERE_API_KEY",
    "XAI_API_KEY",
    ...String(process.env.MULTIGENTS_ENV_ALLOWLIST ?? "").split(/[,\s]+/).filter(Boolean),
    ...extraAllowlist
  ]);
  const merged = { ...fileEnv, ...process.env };
  return Object.fromEntries([...allowed].filter((key) => merged[key]).map((key) => [key, merged[key]]));
}

function readEnvFile(filePath) {
  if (!fsSync.existsSync(filePath)) return {};
  const values = {};
  const body = fsSync.readFileSync(filePath, "utf8");
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const separator = trimmed.indexOf("=");
    const key = trimmed.slice(0, separator).trim().replace(/^export\s+/, "");
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (/^[A-Z_][A-Z0-9_]*$/.test(key)) values[key] = value;
  }
  return values;
}

function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith("--")) continue;
    if (values[index + 1]?.startsWith("--") || values[index + 1] === undefined) {
      parsed[value.slice(2)] = true;
      continue;
    }
    parsed[value.slice(2)] = values[index + 1];
    index += 1;
  }
  return parsed;
}

async function heartbeat(status, currentTask) {
  const body = {
    agentId,
    status,
    currentTask,
    environment: process.env.MULTIGENTS_ENVIRONMENT ?? "Local connector",
    repoPath,
    shell: localShell,
    writeMode,
    contextFilePath
  };
  if (commandTemplate) body.commandTemplate = commandTemplate;
  await post(`${url}/api/agents/heartbeat`, body);
}

async function event(jobId, type, body) {
  await post(`${url}/api/jobs/${encodeURIComponent(jobId)}/events`, { type, body });
}

async function complete(jobId, body) {
  await post(`${url}/api/jobs/${encodeURIComponent(jobId)}/complete`, body);
}

async function getJson(endpoint) {
  const response = await fetch(endpoint);
  if (!response.ok) throw new Error(`${endpoint} failed: ${await response.text()}`);
  return response.json();
}

async function post(endpoint, body) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw new Error(`${endpoint} failed: ${await response.text()}`);
  }
  return response.json();
}

async function ensureCodexNativeConnection() {
  try {
    const client = await CodexAppServerClient.start();
    try {
      let account = await client.readAccount();
      if (!account) {
        const login = await client.loginStart();
        if (login?.authUrl) {
          console.log("\nCodex login required. Opening auth URL:");
          console.log(login.authUrl);
          await openUrl(login.authUrl);
          const completed = await client.waitForLoginCompleted(login.loginId, 180000);
          if (!completed?.success) {
            throw new Error(completed?.error ?? "Codex login did not complete.");
          }
          account = await client.readAccount(true);
        }
      }

      if (!account) throw new Error("Codex account was not available after login.");
      await post(`${url}/api/plugins/connect`, {
        workspaceId: options.workspace,
        pluginId: "plugin-codex",
        authMode: "native_codex",
        label: `Codex native on ${os.hostname()}`,
        scopes: "local_cli context message",
        metadata: {
          machine: os.hostname(),
          accountType: account.type ?? "unknown",
          email: account.email ?? "",
          planType: account.planType ?? "",
          repoPath
        }
      });
      console.log(`Codex native account verified${account.email ? ` as ${account.email}` : ""}.`);
    } finally {
      client.close();
    }
  } catch (error) {
    console.error(`Codex native login check failed: ${error instanceof Error ? error.message : String(error)}`);
    console.error("Run `codex login` manually or keep this connector running and retry after login.");
  }
}

class CodexAppServerClient {
  constructor(child) {
    this.child = child;
    this.nextId = 1;
    this.pending = new Map();
    this.notifications = [];
    this.buffer = "";
    child.stdout.on("data", (chunk) => this.handleStdout(chunk.toString()));
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      if (!text.includes("ignoring interface.defaultPrompt")) process.stderr.write(text);
    });
    child.on("exit", () => {
      for (const { reject } of this.pending.values()) reject(new Error("Codex app-server exited."));
      this.pending.clear();
    });
  }

  static async start() {
    const child = spawn("codex", ["app-server", "--listen", "stdio://"], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    const client = new CodexAppServerClient(child);
    await client.request("initialize", {
      clientInfo: { name: "multigents", title: "Multigents", version: "0.1.0" },
      capabilities: null
    });
    client.notify("initialized");
    return client;
  }

  readAccount(refreshToken = false) {
    return this.request("account/read", { refreshToken }).then((result) => result?.account ?? null);
  }

  loginStart() {
    return this.request("account/login/start", { type: "chatgpt", codexStreamlinedLogin: true });
  }

  waitForLoginCompleted(loginId, timeoutMs) {
    return new Promise((resolve, reject) => {
      const deadline = Date.now() + timeoutMs;
      const check = () => {
        const index = this.notifications.findIndex((notification) => notification.method === "account/login/completed" && (!loginId || notification.params?.loginId === loginId));
        if (index >= 0) {
          const [notification] = this.notifications.splice(index, 1);
          resolve(notification.params);
          return;
        }
        if (Date.now() > deadline) {
          reject(new Error("Timed out waiting for Codex login completion."));
          return;
        }
        setTimeout(check, 500);
      };
      check();
    });
  }

  request(method, params) {
    const id = this.nextId++;
    const message = { jsonrpc: "2.0", id, method, params };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(`${JSON.stringify(message)}\n`);
    });
  }

  notify(method, params) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  handleStdout(text) {
    this.buffer += text;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const message = JSON.parse(line);
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message ?? JSON.stringify(message.error)));
        else pending.resolve(message.result);
      } else if (message.method) {
        this.notifications.push(message);
      }
    }
  }

  close() {
    this.child.kill();
  }
}

function openUrl(authUrl) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", authUrl] : [authUrl];
  return new Promise((resolve) => {
    const child = spawn(opener, args, { stdio: "ignore", detached: true });
    child.on("error", () => resolve());
    child.on("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultCommandTemplate(providerName) {
  if (providerName === "codex") return "codex exec --skip-git-repo-check {{prompt}}";
  if (providerName === "claude" || providerName === "claude-code") return "claude -p {{prompt}}";
  if (providerName === "cursor") return "cursor-agent {{prompt}}";
  return "mkdir -p .multigents && printf '%s\\n' {{prompt}} > .multigents/generic-agent-prompt.md && printf '%s\\n' 'Generic connector saved the full Multigents job prompt to .multigents/generic-agent-prompt.md. Configure a real agent CLI command template to execute work automatically.'";
}

await main();
