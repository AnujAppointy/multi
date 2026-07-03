import { NextResponse } from "next/server";
import { z } from "zod";
import { updateWorkspacePolicy } from "@/lib/repository";

const PolicySchema = z.object({
  workspaceId: z.string().optional(),
  contextPolicy: z.enum(["full", "scoped", "presence"]),
  commandPolicy: z.enum(["owner_approved", "per_request", "disabled"]),
  adminCanApprove: z.boolean()
});

export async function POST(request: Request) {
  const parsed = PolicySchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await updateWorkspacePolicy(parsed.data));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Policy update failed." }, { status: 400 });
  }
}
