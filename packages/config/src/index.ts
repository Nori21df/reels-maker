import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1).default("postgresql://faceless:faceless@localhost:5432/faceless?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
  LOCAL_STORAGE_ROOT: z.string().default("./data/storage"),
  MOCK_AI: z.string().default("true").transform((value) => value === "true"),
  GENERATION_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(10),
  RENDER_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(1),
  PUBLISH_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(3),
  ANALYTICS_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
  MAX_VIDEO_COST_USD: z.coerce.number().positive().default(5),
  MAX_USER_DAILY_COST_USD: z.coerce.number().positive().default(25),
  MAX_USER_MONTHLY_COST_USD: z.coerce.number().positive().default(250),
});

export type AppConfig = z.infer<typeof envSchema>;
let cached: AppConfig | undefined;

export function getConfig(): AppConfig {
  cached ??= envSchema.parse(process.env);
  return cached;
}

export function parseConfig(input: Record<string, string | undefined>): AppConfig {
  return envSchema.parse(input);
}

