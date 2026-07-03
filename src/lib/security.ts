const secretPatterns: Array<{ kind: string; pattern: RegExp }> = [
  { kind: "env_assignment", pattern: /\b[A-Z0-9_]*(?:TOKEN|SECRET|KEY|PASSWORD)[A-Z0-9_]*\s*=\s*['"]?[^'"\s]+/gi },
  { kind: "bearer_token", pattern: /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi },
  { kind: "openai_key", pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "github_token", pattern: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { kind: "private_path", pattern: /\/Users\/[^/\s]+\/[^\s'")]+/g }
];

export function redactContext(input: string) {
  const redactions = new Map<string, number>();
  let value = input;

  for (const { kind, pattern } of secretPatterns) {
    value = value.replace(pattern, () => {
      redactions.set(kind, (redactions.get(kind) ?? 0) + 1);
      return `[redacted:${kind}]`;
    });
  }

  return {
    value,
    redactions: Array.from(redactions.entries()).map(([kind, count]) => ({ kind, count }))
  };
}

export function hashTokenForDisplay(token: string) {
  if (token.length <= 10) return "token-hidden";
  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}
