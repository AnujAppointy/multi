import { describe, expect, it } from "vitest";
import { redactContext } from "@/lib/security";

describe("redactContext", () => {
  it("removes common token and secret patterns", () => {
    const result = redactContext("OPENAI_API_KEY=sk-1234567890abcdefghijklmnop and Bearer abc.def.ghi");

    expect(result.value).toContain("[redacted:");
    expect(result.value).not.toContain("sk-1234567890abcdefghijklmnop");
    expect(result.value).not.toContain("Bearer abc.def.ghi");
    expect(result.redactions.length).toBeGreaterThan(0);
  });
});
