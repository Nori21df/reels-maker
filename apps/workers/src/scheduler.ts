import "./env";
import { getConfig } from "@faceless/config";
import { SeriesSchedulingService } from "@faceless/pipeline";
import { BullQueueBroker } from "@faceless/queue";
import { logger } from "@faceless/shared";

const config = getConfig();
const scheduler = new SeriesSchedulingService(new BullQueueBroker(config.REDIS_URL));
const interval = setInterval(() => void scheduler.runDue().then((result) => result.claimed && logger.info(result, "scheduler.due_claimed")).catch((error) => logger.error({ error: String(error) }, "scheduler.failed")), 60_000);
void scheduler.runDue();
process.once("SIGTERM", () => clearInterval(interval));
process.once("SIGINT", () => clearInterval(interval));