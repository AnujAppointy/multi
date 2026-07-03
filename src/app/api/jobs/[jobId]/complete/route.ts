import { NextResponse } from "next/server";
import { z } from "zod";
import { completeJob } from "@/lib/repository";

const CompleteSchema = z.object({
  summary: z.string().min(1),
  filesTouched: z.array(z.string()).optional(),
  blockers: z.array(z.string()).optional(),
  status: z.enum(["completed", "failed"]).optional()
});

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const [{ jobId }, parsed] = await Promise.all([params, request.json().then((body) => CompleteSchema.safeParse(body))]);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await completeJob({ jobId, ...parsed.data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Job completion failed." }, { status: 400 });
  }
}
