import { NextResponse } from "next/server";
import { z } from "zod";
import { connectProvider } from "@/lib/repository";

const ConnectSchema = z.object({
  workspaceId: z.string().optional(),
  pluginId: z.string(),
  authMode: z.enum(["native_codex", "api_key", "cli_key", "webhook_secret", "manual"]),
  label: z.string().optional(),
  secret: z.string().optional(),
  scopes: z.string().optional(),
  metadata: z.record(z.string(), z.string()).optional()
});

export async function POST(request: Request) {
  const parsed = ConnectSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const { scopes, ...input } = parsed.data;
    return NextResponse.json(await connectProvider({
      ...input,
      scopes: scopes?.split(/[,\s]+/).filter(Boolean)
    }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Provider connection failed." }, { status: 400 });
  }
}
