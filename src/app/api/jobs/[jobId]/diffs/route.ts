import { NextResponse } from "next/server";
import { z } from "zod";
import { proposeDiff } from "@/lib/repository";

const DiffSchema = z.object({
  filePath: z.string().min(1),
  beforeContent: z.string(),
  afterContent: z.string()
});

export async function POST(request: Request, { params }: { params: Promise<{ jobId: string }> }) {
  const [{ jobId }, parsed] = await Promise.all([params, request.json().then((body) => DiffSchema.safeParse(body))]);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await proposeDiff({ jobId, ...parsed.data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Diff proposal failed." }, { status: 400 });
  }
}
