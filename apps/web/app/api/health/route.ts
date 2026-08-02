import { NextResponse } from "next/server";
import { checkDatabase } from "@faceless/db";
import { checkRedis } from "@faceless/queue";

export const runtime = "nodejs";

export async function GET() {
  const startedAt = Date.now();
  const checks = await Promise.allSettled([checkDatabase(), checkRedis()]);
  const database = checks[0].status === "fulfilled" ? "ok" : "unavailable";
  const redis = checks[1].status === "fulfilled" ? "ok" : "unavailable";
  const status = database === "ok" && redis === "ok" ? "ok" : "degraded";
  return NextResponse.json({ status, service: "faceless-web", timestamp: new Date().toISOString(), latencyMs: Date.now() - startedAt, checks: { database, redis } }, { status: status === "ok" ? 200 : 503 });
}

