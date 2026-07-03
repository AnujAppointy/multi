import { NextResponse } from "next/server";
import { z } from "zod";
import { requestCommand } from "@/lib/repository";

const CommandRequestSchema = z.object({
  requesterAgentId: z.string(),
  targetAgentId: z.string(),
  requestedAction: z.string().min(1),
  reason: z.string().min(1),
  scope: z
    .object({
      files: z.array(z.string()).optional(),
      task: z.string().optional(),
      durationMinutes: z.number().int().positive().max(1440).optional()
    })
    .optional()
});

export async function POST(request: Request) {
  const parsed = CommandRequestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await requestCommand(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Command request failed." }, { status: 400 });
  }
}
