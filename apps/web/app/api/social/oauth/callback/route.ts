import { NextResponse } from "next/server";
import { getConfig } from "@faceless/config";
import { getApiUser } from "../../../../../lib/auth";
import { createYoutubeOAuthProvider, socialAccountService } from "../../../../../lib/social";

export async function GET(request: Request) {
  const user = await getApiUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const error = searchParams.get("error");
  if (state && state !== user.id) return NextResponse.json({ error: "OAUTH_STATE_MISMATCH" }, { status: 403 });
  if (error || !code) return NextResponse.redirect(new URL("/videos?oauth=error", request.url));
  try {
    if (getConfig().SOCIAL_PROVIDER === "mock") {
      await socialAccountService.connect(user.id, "youtube", {
        externalAccountId: `mock-channel-${user.id}`,
        accessToken: "mock-access-token",
        refreshToken: "mock-refresh-token",
        expiresAt: new Date(Date.now() + 3_600_000),
        scope: ["youtube.upload", "youtube.readonly"],
        providerMetadata: { channelTitle: "Mock YouTube channel", channelId: "mock-channel" },
      });
    } else {
      const origin = new URL(request.url).origin;
      const provider = createYoutubeOAuthProvider(origin);
      const tokens = await provider.exchangeCode(code);
      const channel = await provider.me(tokens.accessToken);
      await socialAccountService.connect(user.id, "youtube", {
        externalAccountId: channel.id,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        scope: ["youtube.upload", "youtube.readonly"],
        providerMetadata: { channelTitle: channel.title, channelId: channel.id },
      });
    }
    return NextResponse.redirect(new URL("/videos?oauth=connected", request.url));
  } catch (error) {
    return NextResponse.redirect(new URL(`/videos?oauth=error&message=${encodeURIComponent(error instanceof Error ? error.message : "Connection failed")}`, request.url));
  }
}
