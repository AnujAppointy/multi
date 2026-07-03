import { NextResponse } from "next/server";
import { z } from "zod";
import { sendWorkbenchMessage } from "@/lib/repository";

const WorkbenchMessageSchema = z.object({
  workspaceId: z.string().optional(),
  agentId: z.string(),
  body: z.string().min(1)
});

export async function POST(request: Request) {
  const parsed = WorkbenchMessageSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await sendWorkbenchMessage(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Workbench message failed." }, { status: 400 });
  }
}
