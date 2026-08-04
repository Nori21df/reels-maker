import { NextResponse } from "next/server";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../lib/auth";
import { generationService } from "../../../../../lib/generation";

export const dynamic = "force-dynamic";

export async function POST(_: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try {
    const video = await generationService.start(user.id, (await context.params).id);
    return NextResponse.json({ video }, { status: 202 });
  } catch (error) {
    const code = error instanceof DomainError ? error.code : "INTERNAL_ERROR";
    const status = code === "SERIES_NOT_FOUND" ? 404 : code === "SERIES_PAUSED" ? 409 : code === "QUEUE_UNAVAILABLE" ? 503 : 500;
    return NextResponse.json({ error: code, message: error instanceof Error ? error.message : "Could not start generation" }, { status });
  }
}
