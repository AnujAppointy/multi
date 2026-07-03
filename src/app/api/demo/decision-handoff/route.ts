import { NextResponse } from "next/server";
import { z } from "zod";
import { runDecisionHandoffDemo } from "@/lib/decision-handoff-demo";

const DemoSchema = z.object({
  workspaceId: z.string().optional(),
  requesterUserId: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = DemoSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await runDecisionHandoffDemo(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Decision handoff demo failed." }, { status: 400 });
  }
}
