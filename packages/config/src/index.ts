import { z } from "zod";

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8080),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  NATS_URL: z.string().default("nats://localhost:4222"),
  JWT_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  MASTER_KEY: z.string().min(32),
  DEFAULT_TENANT_ID: z.string().default("default"),
  MULTI_TENANT: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default("NativeOffice <noreply@localhost>"),
  S3_ENDPOINT: z.string().default("http://localhost:9000"),
  S3_ACCESS_KEY: z.string().default("minioadmin"),
  S3_SECRET_KEY: z.string().default("minioadmin"),
  S3_BUCKET: z.string().default("nativeoffice"),
  S3_REGION: z.string().default("us-east-1"),
  GATEWAY_INTERNAL_URL: z.string().default("http://localhost:8090"),
  PUBLIC_WS_URL: z.string().default("ws://localhost:8090/ws"),
  PUBLIC_API_URL: z.string().default("http://localhost:8080"),
  SCHEDULER_LLM_BASE_URL: z.string().optional(),
  SCHEDULER_LLM_API_KEY: z.string().optional(),
  SCHEDULER_LLM_MODEL: z.string().default("gpt-4o-mini"),
  SCHEDULER_DAILY_TOKEN_CAP: z.coerce.number().default(500000),
  APPROVAL_TTL_SECONDS: z.coerce.number().default(600),
  OUTBOX_TTL_HOURS: z.coerce.number().default(72),
  OUTBOX_MAX_PER_BOT: z.coerce.number().default(200),
  DEFAULT_TIMEZONE: z.string().default("Asia/Shanghai"),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(raw: Record<string, string | undefined> = process.env as Record<string, string | undefined>): AppEnv {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${msg}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === "production") {
    if (env.S3_ACCESS_KEY === "minioadmin" || env.S3_SECRET_KEY === "minioadmin") {
      throw new Error("Set non-default S3 credentials in production");
    }
    if (env.JWT_SECRET.length < 32 || env.JWT_REFRESH_SECRET.length < 32 || env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
      throw new Error("Set distinct access and refresh token secrets of at least 32 characters in production");
    }
  }
  return env;
}
