import { getConfig } from "@faceless/config";
import { startWorker } from "./runtime";
startWorker("analytics", getConfig().ANALYTICS_WORKER_CONCURRENCY);

