import { NextResponse } from "next/server";
import { z } from "zod";
import { registerAgent } from "@/lib/repository";
import { hashTokenForDisplay } from "@/lib/security";

const RegisterAgentSchema = z.object({
  workspaceId: z.string().optional(),
  ownerId: z.string(),
  pluginId: z.string(),
  name: z.string().min(2),
  role: z.string().min(2),
  environment: z.string().min(2),
  branch: z.string().optional(),
  providerAgentId: z.string().optional()
});

export async function POST(request: Request) {
  const parsed = RegisterAgentSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await registerAgent({
      ...parsed.data,
      appUrl: request.headers.get("origin") ?? new URL(request.url).origin
    });
    return NextResponse.json({
      agent: result.agent,
      token: result.token,
      tokenPreview: hashTokenForDisplay(result.token)
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Registration failed." }, { status: 400 });
  }
}
