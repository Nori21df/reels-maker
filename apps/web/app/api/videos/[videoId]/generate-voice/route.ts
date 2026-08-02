import { NextResponse } from "next/server";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../lib/auth";
import { voiceGenerationService } from "../../../../../lib/generation";

export async function POST(_: Request, context: { params: Promise<{ videoId: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try { return NextResponse.json({ video: await voiceGenerationService.start(user.id, (await context.params).videoId) }, { status: 202 }); }
  catch (error) { return NextResponse.json({ error: error instanceof DomainError ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Narration generation failed" }, { status: error instanceof DomainError ? 400 : 500 }); }
}
