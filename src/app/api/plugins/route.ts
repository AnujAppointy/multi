import { NextResponse } from "next/server";
import { getSnapshot } from "@/lib/repository";

export async function GET() {
  const snapshot = await getSnapshot();
  return NextResponse.json({ plugins: snapshot.plugins, connections: snapshot.providerConnections });
}
