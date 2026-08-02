import { db } from "@faceless/db";
import { createConfiguredStorage } from "@faceless/pipeline";
import { getApiUser } from "../../../../lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const storage = createConfiguredStorage();

export async function GET(_: Request, context: { params: Promise<{ assetId: string }> }) {
  const user = await getApiUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const asset = await db.asset.findFirst({ where: { id: (await context.params).assetId, videoProject: { series: { userId: user.id } } } });
  if (!asset) return new Response("Not found", { status: 404 });
  const body = await storage.getObject(asset.objectKey).catch(() => null);
  if (!body) return new Response("Object not found", { status: 404 });
  return new Response(Uint8Array.from(body).buffer, { headers: { "Content-Type": asset.mimeType, "Content-Length": String(body.byteLength), ETag: `"${asset.hash}"`, "Cache-Control": "private, max-age=300" } });
}
