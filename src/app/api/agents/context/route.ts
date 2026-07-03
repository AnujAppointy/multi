import { NextResponse } from "next/server";
import { z } from "zod";
import { addContext } from "@/lib/repository";

const ContextSchema = z.object({
  agentId: z.string(),
  summary: z.string().min(1),
  plan: z.string().optional(),
  filesTouched: z.array(z.string()).optional(),
  decisions: z.array(z.string()).optional(),
  blockers: z.array(z.string()).optional(),
  transcriptExcerpt: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = ContextSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await addContext(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Context publish failed." }, { status: 400 });
  }
}
