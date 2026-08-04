import { NextResponse } from "next/server";
import { getApiUser } from "../../../../lib/auth";
import { socialAccountService } from "../../../../lib/social";

export async function GET() {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  return NextResponse.json({ accounts: await socialAccountService.list(user.id) });
}
