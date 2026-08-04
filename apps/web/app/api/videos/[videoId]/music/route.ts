import { NextResponse } from "next/server";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../lib/auth";
import { musicService } from "../../../../../lib/generation";

function failure(error: unknown) { return NextResponse.json({ error: error instanceof DomainError ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Music update failed" }, { status: error instanceof DomainError ? 400 : 500 }); }

export async function POST(request: Request, context: { params: Promise<{ videoId: string }> }) {
  const user = await getApiUser(); if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const body = await request.json().catch(() => null) as { trackId?: unknown } | null;
  if (!body || typeof body.trackId !== "string" || !body.trackId) return NextResponse.json({ error: "INVALID_MUSIC_TRACK" }, { status: 400 });
  try { return NextResponse.json(await musicService.assign(user.id, (await context.params).videoId, body.trackId)); } catch (error) { return failure(error); }
}

export async function DELETE(_: Request, context: { params: Promise<{ videoId: string }> }) {
  const user = await getApiUser(); if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try { return NextResponse.json(await musicService.clear(user.id, (await context.params).videoId)); } catch (error) { return failure(error); }
}