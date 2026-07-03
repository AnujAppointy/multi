import { NextResponse } from "next/server";
import { createOAuthState, getSnapshot } from "@/lib/repository";
import { missingOAuthConfig, oauthConfig } from "@/lib/provider-oauth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const pluginId = url.searchParams.get("pluginId");
  const workspaceId = url.searchParams.get("workspaceId") ?? undefined;
  if (!pluginId) return NextResponse.json({ error: "pluginId is required." }, { status: 400 });

  const snapshot = await getSnapshot(workspaceId);
  const plugin = snapshot.plugins.find((candidate) => candidate.id === pluginId);
  if (!plugin) return NextResponse.json({ error: "Provider plugin was not found." }, { status: 404 });
  if (!plugin.authModes.includes("oauth")) return NextResponse.json({ error: `${plugin.name} does not support OAuth.` }, { status: 400 });

  const origin = url.origin;
  const config = oauthConfig(pluginId, origin);
  const missing = missingOAuthConfig(config);
  if (missing.length) {
    return NextResponse.json({ error: "OAuth is not configured for this provider.", missing }, { status: 400 });
  }

  const state = createOAuthState({ workspaceId: workspaceId ?? snapshot.workspace.id, pluginId });
  const redirect = new URL(config.authorizeUrl!);
  redirect.searchParams.set("response_type", "code");
  redirect.searchParams.set("client_id", config.clientId!);
  redirect.searchParams.set("redirect_uri", config.callbackUrl);
  redirect.searchParams.set("state", state);
  if (config.scopes) redirect.searchParams.set("scope", config.scopes);

  return NextResponse.redirect(redirect);
}
