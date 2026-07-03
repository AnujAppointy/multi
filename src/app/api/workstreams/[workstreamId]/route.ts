import { NextResponse } from "next/server";
import { z } from "zod";
import { updateWorkstream } from "@/lib/repository";

const WorkstreamUpdateSchema = z.object({
  workspaceId: z.string().optional(),
  title: z.string().optional(),
  intent: z.string().optional(),
  status: z.enum(["active", "completed", "blocked", "archived"]).optional(),
  ownerAgentId: z.string().nullable().optional(),
  actorAgentId: z.string().optional(),
  actorUserId: z.string().optional()
});

export async function POST(request: Request, { params }: { params: Promise<{ workstreamId: string }> }) {
  const [{ workstreamId }, parsed] = await Promise.all([params, request.json().then((body) => WorkstreamUpdateSchema.safeParse(body))]);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    return NextResponse.json(await updateWorkstream({ workstreamId, ...parsed.data }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Workstream update failed." }, { status: 400 });
  }
}
