import { NextResponse } from "next/server";
import { connectProvider, consumeOAuthState } from "@/lib/repository";
import { missingOAuthConfig, oauthConfig } from "@/lib/provider-oauth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (error) {
    return redirectWithStatus(url.origin, `OAuth failed: ${error}`);
  }
  if (!code || !state) {
    return redirectWithStatus(url.origin, "OAuth callback is missing code or state.");
  }

  const stateValue = consumeOAuthState(state);
  if (!stateValue) {
    return redirectWithStatus(url.origin, "OAuth state expired. Start the connection again.");
  }

  const config = oauthConfig(stateValue.pluginId, url.origin);
  const missing = missingOAuthConfig(config);
  if (missing.length) {
    return redirectWithStatus(url.origin, `OAuth config missing: ${missing.join(", ")}`);
  }

  const tokenResponse = await fetch(config.tokenUrl!, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: config.callbackUrl,
      client_id: config.clientId!,
      client_secret: config.clientSecret!
    })
  });

  const tokenPayload = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok) {
    return redirectWithStatus(url.origin, `Token exchange failed: ${tokenPayload.error_description ?? tokenPayload.error ?? tokenResponse.status}`);
  }

  const accessToken = String(tokenPayload.access_token ?? "");
  if (!accessToken) {
    return redirectWithStatus(url.origin, "Token exchange did not return an access token.");
  }

  await connectProvider({
    workspaceId: stateValue.workspaceId,
    pluginId: stateValue.pluginId,
    authMode: "oauth",
    label: "OAuth connection",
    secret: accessToken,
    scopes: String(tokenPayload.scope ?? config.scopes).split(/[,\s]+/).filter(Boolean),
    metadata: {
      tokenType: String(tokenPayload.token_type ?? "bearer"),
      expiresIn: tokenPayload.expires_in ? String(tokenPayload.expires_in) : ""
    }
  });

  return NextResponse.redirect(`${url.origin}/plugins?connected=oauth`);
}

function redirectWithStatus(origin: string, message: string) {
  return NextResponse.redirect(`${origin}/plugins?error=${encodeURIComponent(message)}`);
}
