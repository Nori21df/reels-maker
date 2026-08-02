import { NextResponse } from "next/server";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../../../lib/auth";
import { visualGenerationService } from "../../../../../../../lib/generation";

export const runtime = "nodejs";

export async function POST(request: Request, context: { params: Promise<{ videoId: string; sceneIndex: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const { videoId, sceneIndex } = await context.params;
  const index = Number(sceneIndex);
  if (!Number.isInteger(index) || index < 0) return NextResponse.json({ error: "INVALID_SCENE_INDEX" }, { status: 400 });
  const form = await request.formData().catch(() => null);
  const file = form?.get("image");
  if (!(file instanceof File)) return NextResponse.json({ error: "IMAGE_REQUIRED", message: "Choose an image to upload" }, { status: 400 });
  try {
    const asset = await visualGenerationService.upload(user.id, videoId, index, Buffer.from(await file.arrayBuffer()), file.type);
    return NextResponse.json({ asset }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof DomainError ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Upload failed" }, { status: error instanceof DomainError ? 400 : 500 });
  }
}
