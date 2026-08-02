import { getConfig } from "@faceless/config";
import { startWorker } from "./runtime";
startWorker("render", getConfig().RENDER_WORKER_CONCURRENCY);

