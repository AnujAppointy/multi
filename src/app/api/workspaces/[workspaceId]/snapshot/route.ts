import { NextResponse } from "next/server";
import { getSnapshot } from "@/lib/repository";

export async function GET(_: Request, { params }: { params: Promise<{ workspaceId: string }> }) {
  try {
    const { workspaceId } = await params;
    return NextResponse.json(await getSnapshot(workspaceId));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Snapshot failed." }, { status: 404 });
  }
}
