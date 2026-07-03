import { NextResponse } from "next/server";
import { z } from "zod";
import { decideCommand } from "@/lib/repository";

const DecideCommandSchema = z.object({
  commandId: z.string(),
  approverUserId: z.string()
});

export async function POST(request: Request) {
  const parsed = DecideCommandSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await decideCommand({ ...parsed.data, decision: "rejected" }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Rejection failed." }, { status: 400 });
  }
}
