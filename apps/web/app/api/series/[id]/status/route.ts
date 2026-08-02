import { NextResponse } from "next/server";
import { seriesService } from "@faceless/db";
import { seriesStatusSchema, SeriesNotFoundError } from "@faceless/shared";
import { getApiUser } from "../../../../../lib/auth";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const parsed = seriesStatusSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  try { return NextResponse.json({ series: await seriesService.setPaused(user.id, (await context.params).id, parsed.data.paused) }); }
  catch (error) {
    if (error instanceof SeriesNotFoundError) return NextResponse.json({ error: error.code }, { status: 404 });
    return NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
  }
}

