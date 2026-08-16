import { getConfig } from "@faceless/config";
import { db } from "@faceless/db";
import { createConfiguredPerceptualEvaluator, PerceptualQualityService } from "@faceless/intelligence";
import { createConfiguredStorage, PublishService } from "@faceless/pipeline";
import { BullQueueBroker, queueNames, redisConnection, toBullJobId } from "@faceless/queue";
import { Queue } from "bullmq";

const args = process.argv.slice(2);
const command = args.find((value) => !value.startsWith("--")) ?? "status";
const limit = Math.min(3, Math.max(1, Number(option("limit") ?? "3")));
let queues: BullQueueBroker | undefined;

async function main() {
  const account = await db.socialAccount.findFirst({
    where: { platform: { equals: "youtube", mode: "insensitive" } },
    include: { user: { select: { name: true, email: true } } },
    orderBy: { updatedAt: "desc" },
  });
  if (!account) throw new Error("YOUTUBE_ACCOUNT_NOT_CONNECTED");

  if (command === "status") {
    const [jobs, posts] = await Promise.all([
      db.publishJob.findMany({ where: { socialAccountId: account.id }, include: { videoProject: { select: { title: true } } }, orderBy: { updatedAt: "desc" }, take: 10 }),
      db.publishedPost.findMany({ where: { socialAccountId: account.id }, orderBy: { publishedAt: "desc" }, take: 10 }),
    ]);
    print({ accountId: account.id, user: account.user, jobs: jobs.map((job) => ({ id: job.id, videoProjectId: job.videoProjectId, title: job.videoProject.title, status: job.status, externalPostId: job.externalPostId, errorCode: job.errorCode, errorMessage: job.errorMessage, updatedAt: job.updatedAt })), posts });
    return;
  }

  if (command === "queue-state" || command === "retry") {
    const connection = redisConnection(getConfig().REDIS_URL);
    const queue = new Queue(queueNames.publish, { connection });
    try {
      const ids = ["cmsnpdkkb0017uxgsclk9crm4", "cmsnpdkjx000xuxgsptjy89cg"];
      const states = [];
      for (const videoProjectId of ids) {
        const id = `publish:${videoProjectId}:${account.id}:${account.platform}`;
        const job = await queue.getJob(toBullJobId(id));
        const before = job ? await job.getState() : "missing";
        if (command === "retry" && job) {
          if (before === "failed") await job.retry();
          else if (before === "delayed") await job.promote();
        }
        states.push({ videoProjectId, state: job ? await job.getState() : "missing", before, attemptsMade: job?.attemptsMade, failedReason: job?.failedReason });
      }
      print({ states });
    } finally {
      await queue.close();
      connection.disconnect();
    }
    return;
  }

  const projects = await readyUnpublishedProjects(account.userId, account.id);
  if (command === "qa") {
    const channel = await db.channel.findFirst({ where: { userId: account.userId }, orderBy: { createdAt: "asc" } });
    if (!channel) throw new Error("CHANNEL_NOT_FOUND");
    const storage = createConfiguredStorage();
    const evaluator = new PerceptualQualityService(createConfiguredPerceptualEvaluator(storage));
    const results = [];
    for (const project of projects.slice(0, limit)) {
      const evaluation = await evaluator.evaluate(account.userId, channel.id, project.id);
      results.push({ videoProjectId: project.id, title: project.title, revision: project.revision, status: evaluation.status, outcome: evaluation.outcome, score: evaluation.overallScore, evaluator: evaluation.evaluator });
    }
    print({ accountId: account.id, evaluated: results });
    return;
  }

  if (command === "queue") {
    const accepted = projects.filter((project) => project.perceptualEvaluations.some((evaluation) => evaluation.revision === project.revision && evaluation.status === "COMPLETE" && evaluation.outcome === "ACCEPT")).slice(0, limit);
    if (!accepted.length) throw new Error("NO_READY_VIDEO_WITH_ACCEPTED_QA");
    queues = new BullQueueBroker(getConfig().REDIS_URL);
    const publishing = new PublishService(queues);
    const queued = [];
    for (const project of accepted) {
      const result = await publishing.publishNow(project.id, account.id, account.platform, { source: "operator-request", requestedAt: new Date().toISOString() });
      queued.push({ videoProjectId: project.id, title: project.title, queued: result });
    }
    print({ accountId: account.id, privacyStatus: getConfig().YOUTUBE_PRIVACY_STATUS, queued });
    return;
  }

  throw new Error(`UNKNOWN_COMMAND:${command}`);
}

async function readyUnpublishedProjects(userId: string, socialAccountId: string) {
  const projects = await db.videoProject.findMany({
    where: { status: "READY", finalAssetId: { not: null }, series: { userId } },
    include: { perceptualEvaluations: true, publishJobs: { where: { socialAccountId } } },
    orderBy: { updatedAt: "desc" },
  });
  const published = new Set((await db.publishedPost.findMany({ where: { socialAccountId }, select: { videoProjectId: true } })).map((post) => post.videoProjectId));
  return projects.filter((project) => !published.has(project.id) && !project.publishJobs.some((job) => !["FAILED", "REAUTH_REQUIRED", "CANCELLED"].includes(job.status)));
}

function option(name: string) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

function print(value: unknown) {
  console.log(JSON.stringify({ ok: true, command, ...value as object }, null, 2));
}

void main().catch((error) => {
  console.error(JSON.stringify({ ok: false, command, error: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
}).finally(async () => {
  await queues?.close();
  await db.$disconnect();
});
