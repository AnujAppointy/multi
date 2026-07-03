import { NextResponse } from "next/server";
import { listWorkbenchFiles, readWorkbenchFile } from "@/lib/repository";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const agentId = url.searchParams.get("agentId");
  const filePath = url.searchParams.get("path") ?? ".";
  const mode = url.searchParams.get("mode") ?? "list";

  if (!agentId) {
    return NextResponse.json({ error: "agentId is required." }, { status: 400 });
  }

  try {
    if (mode === "read") {
      return NextResponse.json(await readWorkbenchFile({ agentId, path: filePath }));
    }
    return NextResponse.json(await listWorkbenchFiles({ agentId, path: filePath }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "File request failed." }, { status: 400 });
  }
}
