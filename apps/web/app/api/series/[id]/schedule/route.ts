import { NextResponse } from "next/server";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../lib/auth";
import { schedulingService } from "../../../../../lib/generation";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser(); if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const input = await request.json().catch(() => null) as { automationEnabled?: unknown; generationFrequency?: unknown } | null;
  if (!input || typeof input.automationEnabled !== "boolean" || typeof input.generationFrequency !== "string") return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  try { const series = await schedulingService.configure(user.id, (await context.params).id, { automationEnabled: input.automationEnabled, generationFrequency: input.generationFrequency as "manual" | "daily" | "weekly" }); return NextResponse.json({ series }); }
  catch (error) { return NextResponse.json({ error: error instanceof DomainError ? error.code : "INTERNAL_ERROR", message: error instanceof Error ? error.message : "Schedule update failed" }, { status: error instanceof DomainError && error.code === "SERIES_NOT_FOUND" ? 404 : 400 }); }
}