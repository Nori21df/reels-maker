import { db } from "@faceless/db";
import { createConfiguredStorage } from "@faceless/pipeline";
import { getApiUser } from "../../../../../lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const storage = createConfiguredStorage();

function invalidRange(size: number, headers: Record<string, string>) { return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } }); }

export async function GET(request: Request, context: { params: Promise<{ trackId: string }> }) {
  const user = await getApiUser(); if (!user) return new Response("Unauthorized", { status: 401 });
  const track = await db.musicTrack.findFirst({ where: { id: (await context.params).trackId, userId: user.id, active: true } });
  if (!track) return new Response("Not found", { status: 404 });
  const body = await storage.getObject(track.objectKey).catch(() => null); if (!body) return new Response("Object not found", { status: 404 });
  const headers = { "Content-Type": track.mimeType, "Cache-Control": "private, max-age=300", "Accept-Ranges": "bytes", "Content-Length": String(body.byteLength) };
  const range = request.headers.get("range"); if (!range) return new Response(Uint8Array.from(body).buffer, { status: 200, headers });
  if (!/^bytes=[^,]+$/u.test(range)) return invalidRange(body.byteLength, headers);
  const match = /^bytes=(\d*)-(\d*)$/u.exec(range); if (!match) return invalidRange(body.byteLength, headers);
  let start: number; let end: number;
  if (!match[1] && match[2]) { const suffix = Number(match[2]); if (!Number.isSafeInteger(suffix) || suffix <= 0) return invalidRange(body.byteLength, headers); start = Math.max(0, body.byteLength - suffix); end = body.byteLength - 1; }
  else if (match[1]) { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), body.byteLength - 1) : body.byteLength - 1; if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return invalidRange(body.byteLength, headers); }
  else return invalidRange(body.byteLength, headers);
  if (start < 0 || start >= body.byteLength || end < start) return invalidRange(body.byteLength, headers);
  const slice = body.subarray(start, end + 1);
  return new Response(Uint8Array.from(slice).buffer, { status: 206, headers: { ...headers, "Content-Length": String(slice.byteLength), "Content-Range": `bytes ${start}-${end}/${body.byteLength}` } });
}