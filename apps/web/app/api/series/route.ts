import { NextResponse } from "next/server";
import { seriesService } from "@faceless/db";
import { seriesInputSchema } from "@faceless/shared";
import { getApiUser } from "../../../lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return NextResponse.json({ series: await seriesService.list(user.id) });
}

export async function POST(request: Request) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const parsed = seriesInputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "VALIDATION_ERROR", fields: parsed.error.flatten().fieldErrors }, { status: 400 });
  const series = await seriesService.create(user.id, parsed.data);
  return NextResponse.json({ series }, { status: 201 });
}

