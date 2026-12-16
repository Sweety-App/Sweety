import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().trim().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z
      .string()
      .trim()
      .refine(
        (url) => url.startsWith('postgres://') || url.startsWith('postgresql://'),
        'DATABASE_URL must be a valid PostgreSQL connection URI.',
      ),
    CORS_ORIGIN: z.string().trim().min(1).default('http://localhost:3001'),
    CORS_ORIGINS: z.string().trim().min(1).optional(),
    JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters.'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters.'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    OTP_PROVIDER: z.enum(['dev', 'sms', 'firebase']).default('dev'),
    OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(30),
    OTP_MAX_REQUESTS_PER_WINDOW: z.coerce.number().int().min(1).max(20).default(5),
    OTP_WINDOW_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    SMS_PROVIDER_URL: z.string().trim().url().optional(),
    SMS_PROVIDER_API_KEY: z.string().trim().min(8).optional(),
    SMS_SENDER_ID: z.string().trim().min(2).max(16).default('Cadence'),
    FIREBASE_PROJECT_ID: z.string().trim().min(1).optional(),
    FIREBASE_WEB_API_KEY: z.string().trim().min(1).optional(),
    STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
    LOCAL_STORAGE_DIR: z.string().trim().min(1).default('storage'),
    PUBLIC_API_BASE_URL: z.string().trim().url().optional(),
    S3_ENDPOINT: z.string().trim().url().optional(),
    S3_BUCKET: z.string().trim().min(1).optional(),
    S3_REGION: z.string().trim().min(1).default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
    S3_PUBLIC_BASE_URL: z.string().trim().url().optional(),
    LIVEKIT_URL: z.string().trim().default('ws://localhost:7880'),
    LIVEKIT_API_URL: z.string().trim().url().optional(),
    LIVEKIT_API_KEY: z.string().trim().default('devkey'),
    LIVEKIT_API_SECRET: z.string().trim().default('secret'),
    LIVEKIT_WEBHOOK_SECRET: z.string().trim().optional(),
    LIVEKIT_SYNC_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => val === 'true'),
    PUBLIC_APP_LINK_BASE_URL: z.string().trim().url().default('https://yourapp.com'),
    ROOM_CREATED_TTL_SECONDS: z.coerce.number().int().min(30).max(86400).default(900),
    ROOM_IDLE_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(1800),
    ROOM_EMPTY_GRACE_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
    ROOM_HOST_RECONNECT_GRACE_SECONDS: z.coerce.number().int().min(10).max(3600).default(120),
    ROOM_PENDING_JOIN_TTL_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
    ROOM_MAX_INVITATION_USES_DEFAULT: z.coerce.number().int().min(1).max(500).default(10),
    ALLOW_EVENT_HOST_MULTI_ROOM: z
      .enum(['true', 'false'])
      .default('true')
      .transform((val) => val === 'true'),
    EVENT_HOST_MAX_ACTIVE_ROOMS: z.coerce.number().int().min(1).max(20).default(5),
    ROOM_SWEEP_INTERVAL_MS: z.coerce.number().int().min(0).max(3600000).default(60000),
  })
  .superRefine((val, ctx) => {
    if (val.NODE_ENV === 'production' && val.OTP_PROVIDER === 'dev') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OTP_PROVIDER'],
        message: 'Development OTP adapter cannot be enabled in production.',
      });
    }
    if (val.OTP_PROVIDER === 'sms' && (!val.SMS_PROVIDER_URL || !val.SMS_PROVIDER_API_KEY)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OTP_PROVIDER'],
        message: 'SMS_PROVIDER_URL and SMS_PROVIDER_API_KEY are required when OTP_PROVIDER=sms.',
      });
    }
    if (val.OTP_PROVIDER === 'firebase' && !val.FIREBASE_PROJECT_ID) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FIREBASE_PROJECT_ID'],
        message: 'FIREBASE_PROJECT_ID is required when OTP_PROVIDER=firebase.',
      });
    }
    if (val.NODE_ENV === 'production' && val.STORAGE_PROVIDER === 'local') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['STORAGE_PROVIDER'],
        message: 'Local filesystem object storage cannot be enabled in production.',
      });
    }
    if (
      val.STORAGE_PROVIDER === 's3' &&
      (!val.S3_ENDPOINT || !val.S3_BUCKET || !val.S3_ACCESS_KEY_ID || !val.S3_SECRET_ACCESS_KEY)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['STORAGE_PROVIDER'],
        message:
          'S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY are required when STORAGE_PROVIDER=s3.',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(raw: Record<string, string | undefined>): AppEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
