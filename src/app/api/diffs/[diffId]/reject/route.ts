import { NextResponse } from "next/server";
import { decideDiff } from "@/lib/repository";

export async function POST(_: Request, { params }: { params: Promise<{ diffId: string }> }) {
  const { diffId } = await params;

  try {
    return NextResponse.json(await decideDiff({ diffId, decision: "rejected" }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Diff rejection failed." }, { status: 400 });
  }
}
