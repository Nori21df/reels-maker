import { NextResponse } from "next/server";
import { seriesService } from "@faceless/db";
import { seriesInputSchema, SeriesNotFoundError } from "@faceless/shared";
import { getApiUser } from "../../../../lib/auth";

export const dynamic = "force-dynamic";

function notFound(error: unknown) {
  return error instanceof SeriesNotFoundError
    ? NextResponse.json({ error: error.code }, { status: 404 })
    : NextResponse.json({ error: "INTERNAL_ERROR" }, { status: 500 });
}

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try { return NextResponse.json({ series: await seriesService.get(user.id, (await context.params).id) }); }
  catch (error) { return notFound(error); }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const parsed = seriesInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "VALIDATION_ERROR", fields: parsed.error.flatten().fieldErrors }, { status: 400 });
  try { return NextResponse.json({ series: await seriesService.update(user.id, (await context.params).id, parsed.data) }); }
  catch (error) { return notFound(error); }
}

export async function DELETE(_: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  try { await seriesService.remove(user.id, (await context.params).id); return new Response(null, { status: 204 }); }
  catch (error) { return notFound(error); }
}

