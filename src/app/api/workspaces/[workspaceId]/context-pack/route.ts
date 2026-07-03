import { NextResponse } from "next/server";
import { getContextPackForAgent } from "@/lib/repository";

export async function GET(request: Request, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const searchParams = new URL(request.url).searchParams;
  const agentId = searchParams.get("agentId");
  const targetIntent = searchParams.get("intent") ?? undefined;

  if (!agentId) {
    return NextResponse.json({ error: "agentId is required." }, { status: 400 });
  }

  try {
    return NextResponse.json(await getContextPackForAgent({ workspaceId, agentId, targetIntent }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Context pack failed." }, { status: 400 });
  }
}
