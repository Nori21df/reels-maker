import { db } from "@faceless/db";
import { createConfiguredStorage } from "@faceless/pipeline";
import { getApiUser } from "../../../../lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const storage = createConfiguredStorage();

export async function GET(request: Request, context: { params: Promise<{ assetId: string }> }) {
  const user = await getApiUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const asset = await db.asset.findFirst({ where: { id: (await context.params).assetId, videoProject: { series: { userId: user.id } } } });
  if (!asset) return new Response("Not found", { status: 404 });
  const body = await storage.getObject(asset.objectKey).catch(() => null);
  if (!body) return new Response("Object not found", { status: 404 });
  const download = new URL(request.url).searchParams.get("download") === "1";
  const common = { "Content-Type": asset.mimeType, ETag: `"${asset.hash}"`, "Cache-Control": "private, max-age=300", "Accept-Ranges": "bytes", ...(download ? { "Content-Disposition": `attachment; filename="${asset.type === "final-video" ? "faceless-video.mp4" : "faceless-asset"}"` } : {}) };
  const range = (asset.mimeType.startsWith("audio/") || asset.mimeType.startsWith("video/")) ? request.headers.get("range")?.match(/^bytes=(\d+)-(\d*)$/) : null;
  if (range) {
    const start = Number(range[1]);
    const requestedEnd = range[2] ? Number(range[2]) : body.byteLength - 1;
    const end = Math.min(requestedEnd, body.byteLength - 1);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= body.byteLength) return new Response(null, { status: 416, headers: { ...common, "Content-Range": `bytes */${body.byteLength}` } });
    const slice = body.subarray(start, end + 1);
    return new Response(Uint8Array.from(slice).buffer, { status: 206, headers: { ...common, "Content-Length": String(slice.byteLength), "Content-Range": `bytes ${start}-${end}/${body.byteLength}` } });
  }
  return new Response(Uint8Array.from(body).buffer, { headers: { ...common, "Content-Length": String(body.byteLength) } });
}
