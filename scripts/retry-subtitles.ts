import { getConfig } from "@faceless/config";
import { db } from "@faceless/db";
import { SubtitleGenerationService } from "@faceless/pipeline";
import { BullQueueBroker } from "@faceless/queue";

const videoProjectId = process.argv[2];
if (!videoProjectId) throw new Error("VIDEO_ID_REQUIRED");
let queues: BullQueueBroker | undefined;

async function main() {
  const project = await db.videoProject.findUnique({ where: { id: videoProjectId }, include: { series: true } });
  if (!project) throw new Error("VIDEO_NOT_FOUND");
  queues = new BullQueueBroker(getConfig().REDIS_URL);
  const updated = await new SubtitleGenerationService(queues).start(project.series.userId, project.id);
  console.log(JSON.stringify({ ok: true, videoProjectId, status: updated.status }, null, 2));
}

void main().finally(async () => { await queues?.close(); await db.$disconnect(); });
