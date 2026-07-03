import { NextResponse } from "next/server";
import { z } from "zod";
import { claimDecisionHandoffDemo } from "@/lib/decision-handoff-demo";

const ClaimSchema = z.object({
  agentId: z.string().min(1),
  expectedContextPackId: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = ClaimSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await claimDecisionHandoffDemo(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Decision handoff claim failed." }, { status: 400 });
  }
}
