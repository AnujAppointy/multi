import { NextResponse } from "next/server";
import { z } from "zod";
import { updateHeartbeat } from "@/lib/repository";

const HeartbeatSchema = z.object({
  agentId: z.string(),
  status: z.enum(["active", "idle", "blocked", "offline", "error"]),
  currentTask: z.string().optional(),
  branch: z.string().optional(),
  environment: z.string().optional(),
  repoPath: z.string().optional(),
  commandTemplate: z.string().optional(),
  shell: z.string().optional(),
  writeMode: z.enum(["direct", "proposed"]).optional(),
  contextFilePath: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = HeartbeatSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await updateHeartbeat(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Heartbeat failed." }, { status: 400 });
  }
}
