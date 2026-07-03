import { NextResponse } from "next/server";
import { z } from "zod";
import { saveWorkbenchFile } from "@/lib/repository";

const SaveSchema = z.object({
  agentId: z.string(),
  path: z.string().min(1),
  content: z.string()
});

export async function POST(request: Request) {
  const parsed = SaveSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await saveWorkbenchFile(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "File save failed." }, { status: 400 });
  }
}
