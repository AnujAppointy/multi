import { describe, expect, it } from "vitest";
import { compileContext } from "@/lib/context-compiler";

describe("compileContext", () => {
  it("extracts decisions, blockers, next steps, and file paths from raw output", () => {
    const compiled = compileContext({
      summary: [
        "Implemented auth renewal guard.",
        "Decision: Keep session signing on the backend.",
        "Blocker: Waiting on OAuth refresh token fixture.",
        "Next: Add browser regression coverage.",
        "Files: src/auth/session.ts, src/auth/session.test.ts"
      ].join("\n")
    });

    expect(compiled.summary).toBe("Implemented auth renewal guard.");
    expect(compiled.decisions).toEqual(["Keep session signing on the backend."]);
    expect(compiled.blockers).toEqual(["Waiting on OAuth refresh token fixture."]);
    expect(compiled.plan).toBe("Add browser regression coverage.");
    expect(compiled.filesTouched).toEqual(["src/auth/session.ts", "src/auth/session.test.ts"]);
  });

  it("merges explicit context with inferred context without duplicates", () => {
    const compiled = compileContext({
      summary: "Decision: Use the existing context route.\nChanged src/app/api/context/route.ts.",
      filesTouched: ["src/app/api/context/route.ts"],
      decisions: ["Use the existing context route."]
    });

    expect(compiled.filesTouched).toEqual(["src/app/api/context/route.ts"]);
    expect(compiled.decisions).toEqual(["Use the existing context route."]);
  });
});
