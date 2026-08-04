import { NextResponse } from "next/server";
import { getConfig } from "@faceless/config";
import { getApiUser } from "../../../../../lib/auth";
import { createYoutubeOAuthProvider } from "../../../../../lib/social";

export async function GET(request: Request) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const provider = getConfig().SOCIAL_PROVIDER;
  const origin = new URL(request.url).origin;
  if (provider === "mock") {
    const state = encodeURIComponent(user.id);
    return NextResponse.json({ mode: "mock", authorizeUrl: `/api/social/oauth/callback?code=mock&state=${state}` });
  }
  try {
    return NextResponse.json({ mode: "youtube", authorizeUrl: createYoutubeOAuthProvider(origin).authorizeUrl(user.id) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "OAuth is not configured" }, { status: 500 });
  }
}
