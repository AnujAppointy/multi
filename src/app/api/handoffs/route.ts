import { NextResponse } from "next/server";
import { z } from "zod";
import { createHandoff } from "@/lib/repository";

const HandoffSchema = z.object({
  workspaceId: z.string().optional(),
  fromAgentId: z.string(),
  toAgentId: z.string(),
  summary: z.string().min(1),
  nextStep: z.string().min(1),
  acceptanceCriteria: z.array(z.string()).optional(),
  blockers: z.array(z.string()).optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  requesterUserId: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = HandoffSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await createHandoff(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Handoff creation failed." }, { status: 400 });
  }
}
