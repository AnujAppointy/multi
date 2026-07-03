import { NextResponse } from "next/server";
import { z } from "zod";
import { appendJobEvent } from "@/lib/repository";

const EventSchema = z.object({
  type: z.enum(["queued", "claimed", "started", "stdout", "stderr", "file_snapshot", "diff_proposed", "completed", "failed"]),
  body: z.string()
});

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const [{ jobId }, parsed] = await Promise.all([params, request.json().then((body) => EventSchema.safeParse(body))]);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await appendJobEvent({ jobId, ...parsed.data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Job event failed." }, { status: 400 });
  }
}
