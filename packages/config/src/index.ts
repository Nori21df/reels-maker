import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1).default("postgresql://faceless:faceless@localhost:5432/faceless?schema=public"),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),
  STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
  LOCAL_STORAGE_ROOT: z.string().default("./data/storage"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().default("faceless"),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.string().default("true").transform((value) => value === "true"),
  MOCK_AI: z.string().default("true").transform((value) => value === "true"),
  AI_LLM_PROVIDER: z.enum(["mock", "openai", "openrouter"]).default("mock"),
  AI_IMAGE_PROVIDER: z.enum(["cloudflare", "nvidia-nim"]).default("cloudflare"),
  AI_TTS_PROVIDER: z.enum(["mock", "omnivoice-local", "openai"]).default(process.platform === "win32" ? "omnivoice-local" : "mock"),
  SOCIAL_PROVIDER: z.enum(["mock", "youtube"]).default("mock"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  YOUTUBE_API_KEY: z.string().optional(),
  YOUTUBE_PRIVACY_STATUS: z.enum(["private", "unlisted", "public"]).default("private"),
  SOCIAL_OAUTH_REDIRECT_URL: z.string().url().optional(),
  TOKEN_ENCRYPTION_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().min(1).default("gpt-5.6-sol"),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_MODEL: z.string().min(1).default("openrouter/free"),
  CLOUDFLARE_ACCOUNT_ID: z.string().optional(),
  CLOUDFLARE_API_KEY: z.string().optional(),
  CLOUDFLARE_IMAGE_MODEL: z.literal("@cf/black-forest-labs/flux-2-klein-4b").default("@cf/black-forest-labs/flux-2-klein-4b"),
  NVIDIA_NIM_KEY: z.string().optional(),
  NVIDIA_NIM_IMAGE_MODEL: z.literal("black-forest-labs/flux.2-klein-4b").default("black-forest-labs/flux.2-klein-4b"),
  OPENAI_TTS_MODEL: z.string().min(1).default("gpt-4o-mini-tts"),
  OMNIVOICE_TTS_URL: z.string().url().default("http://127.0.0.1:8100"),
  OMNIVOICE_TTS_MODEL: z.string().min(1).default("k2-fsa/OmniVoice"),
  SUBTITLE_ALIGNMENT_PROVIDER: z.enum(["faster-whisper-local"]).default("faster-whisper-local"),
  SUBTITLE_ALIGNMENT_URL: z.string().url().default("http://127.0.0.1:8102"),
  SUBTITLE_ALIGNMENT_MODEL: z.string().min(1).default("small.en"),
  FFMPEG_PATH: z.string().min(1).default("ffmpeg"),
  FFPROBE_PATH: z.string().min(1).default("ffprobe"),
  OPENAI_INPUT_COST_PER_MILLION: z.coerce.number().nonnegative().default(5),
  OPENAI_OUTPUT_COST_PER_MILLION: z.coerce.number().nonnegative().default(30),
  GENERATION_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(10),
  RENDER_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(1),
  PUBLISH_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(3),
  ANALYTICS_WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
  MAX_VIDEO_COST_USD: z.coerce.number().positive().default(5),
  MAX_USER_DAILY_COST_USD: z.coerce.number().positive().default(25),
  MAX_USER_MONTHLY_COST_USD: z.coerce.number().positive().default(250),
  AI_CIRCUIT_OPEN_MS: z.coerce.number().int().positive().default(30_000),
  AI_IMAGE_MAX_CONCURRENCY: z.coerce.number().int().positive().default(3),
  IMAGE_GENERATION_ATTEMPTS: z.coerce.number().int().positive().default(4),
  IMAGE_GENERATION_BACKOFF_MS: z.coerce.number().int().positive().default(15_000),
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
