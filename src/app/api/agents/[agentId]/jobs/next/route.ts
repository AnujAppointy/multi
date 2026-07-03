import { NextResponse } from "next/server";
import { claimNextJob } from "@/lib/repository";

export async function GET(_: Request, { params }: { params: Promise<{ agentId: string }> }) {
  const { agentId } = await params;

  try {
    return NextResponse.json(await claimNextJob({ agentId }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Job claim failed." }, { status: 400 });
  }
}
