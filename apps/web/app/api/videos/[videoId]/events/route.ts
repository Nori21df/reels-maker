import { db, PrismaPipelineEventStore } from "@faceless/db";
import { redisSubscriberConnection } from "@faceless/queue";
import { getApiUser } from "../../../../../lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ videoId: string }> }) {
  const { videoId } = await context.params;
  const user = await getApiUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const owned = await db.videoProject.count({ where: { id: videoId, series: { userId: user.id } } });
  if (!owned) return new Response("Not found", { status: 404 });
  const store = new PrismaPipelineEventStore();
  const encoder = new TextEncoder();
  const subscriber = redisSubscriberConnection();
  const stream = new ReadableStream({
    async start(controller) {
      const snapshot = await store.list(videoId);
      controller.enqueue(encoder.encode(`event: snapshot\ndata: ${JSON.stringify({ type: "snapshot", videoProjectId: videoId, events: snapshot })}\n\n`));
      await subscriber.subscribe(`video:${videoId}:events`);
      subscriber.on("message", (_, message) => controller.enqueue(encoder.encode(`event: pipeline\ndata: ${message}\n\n`)));
      request.signal.addEventListener("abort", () => { subscriber.disconnect(); try { controller.close(); } catch {} }, { once: true });
    },
    cancel() { subscriber.disconnect(); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
