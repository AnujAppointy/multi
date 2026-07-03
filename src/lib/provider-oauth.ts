export function oauthEnvKey(pluginId: string) {
  return pluginId.replace("plugin-", "").replaceAll("-", "_").toUpperCase();
}

export function oauthConfig(pluginId: string, origin: string) {
  const key = oauthEnvKey(pluginId);
  const callbackUrl = `${origin}/api/plugins/oauth/callback`;
  return {
    key,
    clientId: process.env[`MULTIGENTS_${key}_OAUTH_CLIENT_ID`],
    clientSecret: process.env[`MULTIGENTS_${key}_OAUTH_CLIENT_SECRET`],
    authorizeUrl: process.env[`MULTIGENTS_${key}_OAUTH_AUTHORIZE_URL`],
    tokenUrl: process.env[`MULTIGENTS_${key}_OAUTH_TOKEN_URL`],
    scopes: process.env[`MULTIGENTS_${key}_OAUTH_SCOPES`] ?? "",
    callbackUrl
  };
}

export function missingOAuthConfig(config: ReturnType<typeof oauthConfig>) {
  return [
    ["CLIENT_ID", config.clientId],
    ["CLIENT_SECRET", config.clientSecret],
    ["AUTHORIZE_URL", config.authorizeUrl],
    ["TOKEN_URL", config.tokenUrl]
  ].filter(([, value]) => !value).map(([key]) => `MULTIGENTS_${config.key}_OAUTH_${key}`);
}
