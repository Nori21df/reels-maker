import { NextResponse } from "next/server";
import { db } from "@faceless/db";
import { DomainError } from "@faceless/shared";
import { getApiUser } from "../../../../../lib/auth";
import { publishService } from "../../../../../lib/social";

export async function GET(request: Request, context: { params: Promise<{ videoId: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const { videoId } = await context.params;
  const project = await db.videoProject.findFirst({ where: { id: videoId, series: { userId: user.id } }, include: { series: true } });
  if (!project) return NextResponse.json({ error: "VIDEO_NOT_FOUND" }, { status: 404 });
  const jobs = await db.publishJob.findMany({
    where: { videoProjectId: videoId },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: { id: true, platform: true, status: true, externalPostId: true, publishedAt: true, updatedAt: true, errorCode: true, errorMessage: true },
  });
  return NextResponse.json({ jobs: jobs.map((job) => ({ ...job, publishedAt: job.publishedAt?.toISOString() ?? null, updatedAt: job.updatedAt.toISOString() })) });
}

export async function POST(request: Request, context: { params: Promise<{ videoId: string }> }) {
  const user = await getApiUser();
  if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  const { videoId } = await context.params;
  const body = await request.json().catch(() => null) as { socialAccountId?: string } | null;
  const socialAccountId = body?.socialAccountId;
  if (!socialAccountId) return NextResponse.json({ error: "SOCIAL_ACCOUNT_REQUIRED" }, { status: 400 });
  const project = await db.videoProject.findFirst({ where: { id: videoId, series: { userId: user.id } }, include: { series: true } });
  if (!project) return NextResponse.json({ error: "VIDEO_NOT_FOUND" }, { status: 404 });
  if (project.status !== "READY" || !project.finalAssetId) return NextResponse.json({ error: "VIDEO_NOT_READY", message: "Render the video before publishing" }, { status: 409 });
  const account = await db.socialAccount.findFirst({ where: { id: socialAccountId, userId: user.id } });
  if (!account) return NextResponse.json({ error: "SOCIAL_ACCOUNT_NOT_FOUND" }, { status: 404 });
  try {
    const accepted = await publishService.publishNow(project.id, account.id, account.platform);
    if (!accepted) return NextResponse.json({ error: "PUBLISH_ALREADY_QUEUED" }, { status: 409 });
    return NextResponse.json({ jobId: `publish:${project.id}:${account.id}:${account.platform}`, published: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof DomainError ? error.code : "PUBLISH_UNAVAILABLE", message: error instanceof Error ? error.message : "Publish failed" }, { status: error instanceof DomainError ? 400 : 503 });
  }
}