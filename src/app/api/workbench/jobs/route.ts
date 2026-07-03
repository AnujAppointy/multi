import { NextResponse } from "next/server";
import { z } from "zod";
import { createWorkbenchJob } from "@/lib/repository";

const JobSchema = z.object({
  workspaceId: z.string().optional(),
  agentId: z.string(),
  prompt: z.string().min(1),
  requesterUserId: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = JobSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await createWorkbenchJob(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Job creation failed." }, { status: 400 });
  }
}
