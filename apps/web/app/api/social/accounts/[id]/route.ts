import { NextResponse } from "next/server";
import { getApiUser } from "../../../../../lib/auth";
import { socialAccountService } from "../../../../../lib/social";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const { id } = await context.params;
  try {
    await socialAccountService.disconnect(user.id, id);
    return NextResponse.json({ disconnected: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Disconnect failed" }, { status: 404 });
  }
}
