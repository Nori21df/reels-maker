import { getConfig } from "@faceless/config";
import { startWorker } from "./runtime";
startWorker("generation", getConfig().GENERATION_WORKER_CONCURRENCY);

