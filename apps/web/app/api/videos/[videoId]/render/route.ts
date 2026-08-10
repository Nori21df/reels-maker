import { NextResponse } from "next/server";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../lib/auth";
import { videoRenderService } from "../../../../../lib/generation";

export async function POST(request: Request, context: { params: Promise<{ videoId: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try {
    const force = new URL(request.url).searchParams.get("force") === "1";
    return NextResponse.json({ video: await videoRenderService.start(user.id, (await context.params).videoId, force) }, { status: 202 });
  }
  catch (error) { return NextResponse.json({ error: error instanceof DomainError ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Render could not start" }, { status: error instanceof DomainError ? 400 : 500 }); }
}
