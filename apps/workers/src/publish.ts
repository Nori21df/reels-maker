import { getConfig } from "@faceless/config";
import { startWorker } from "./runtime";
startWorker("publish", getConfig().PUBLISH_WORKER_CONCURRENCY);

