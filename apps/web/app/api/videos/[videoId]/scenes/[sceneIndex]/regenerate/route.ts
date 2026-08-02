import { NextResponse } from "next/server";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../../../lib/auth";
import { generationService } from "../../../../../../../lib/generation";

export async function POST(_: Request, context: { params: Promise<{ videoId: string; sceneIndex: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const { videoId, sceneIndex } = await context.params;
  const index = Number(sceneIndex);
  if (!Number.isInteger(index) || index < 0) return NextResponse.json({ error: "INVALID_SCENE_INDEX" }, { status: 400 });
  try { return NextResponse.json({ video: await generationService.regenerateScene(user.id, videoId, index) }, { status: 202 }); }
  catch (error) { return NextResponse.json({ error: error instanceof DomainError ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Generation failed" }, { status: error instanceof DomainError ? 400 : 500 }); }
}
