import { NextResponse } from "next/server";
import { z } from "zod";
import { updateRunnerConfig } from "@/lib/repository";

const RunnerConfigSchema = z.object({
  agentId: z.string(),
  repoPath: z.string().optional(),
  commandTemplate: z.string().optional(),
  shell: z.string().optional(),
  writeMode: z.enum(["direct", "proposed"]).optional(),
  contextFilePath: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = RunnerConfigSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await updateRunnerConfig(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Runner config update failed." }, { status: 400 });
  }
}
