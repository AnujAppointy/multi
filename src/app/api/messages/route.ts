import { NextResponse } from "next/server";
import { z } from "zod";
import { postMessage } from "@/lib/repository";

const MessageSchema = z.object({
  workspaceId: z.string().optional(),
  fromAgentId: z.string(),
  toAgentId: z.string(),
  kind: z.enum(["question", "answer", "notice"]),
  body: z.string().min(1)
});

export async function POST(request: Request) {
  const parsed = MessageSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await postMessage(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Message failed." }, { status: 400 });
  }
}
