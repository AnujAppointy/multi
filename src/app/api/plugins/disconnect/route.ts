import { NextResponse } from "next/server";
import { z } from "zod";
import { disconnectProvider } from "@/lib/repository";

const DisconnectSchema = z.object({
  workspaceId: z.string().optional(),
  connectionId: z.string()
});

export async function POST(request: Request) {
  const parsed = DisconnectSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await disconnectProvider(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Provider disconnect failed." }, { status: 400 });
  }
}
