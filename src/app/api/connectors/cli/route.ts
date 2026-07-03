import { readFile } from "node:fs/promises";
import path from "node:path";

export const dynamic = "force-dynamic";

export async function GET() {
  const scriptPath = path.join(process.cwd(), "scripts", "multigents.mjs");
  const body = await readFile(scriptPath, "utf8");

  return new Response(body, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}
