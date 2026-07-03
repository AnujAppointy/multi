import { workspaceEvents } from "@/lib/events";
import { getSnapshot } from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify(event)}\n\n`));
        } catch {
          cleanup();
        }
      };

      const listener = (snapshot: unknown) => send(snapshot);
      workspaceEvents.on(`workspace:${workspaceId}`, listener);
      getSnapshot(workspaceId).then(send).catch(() => cleanup());

      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode("event: ping\ndata: {}\n\n"));
        } catch {
          cleanup();
        }
      }, 15000);

      cleanup = () => {
        clearInterval(heartbeat);
        workspaceEvents.off(`workspace:${workspaceId}`, listener);
      };
    },
    cancel() {
      cleanup();
    }
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive"
    }
  });
}
