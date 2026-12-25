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
    CORS_ORIGIN: z.string().trim().optional().default(''),
    CORS_ORIGINS: z.string().trim().optional(),
    JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters.'),
    JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET must be at least 16 characters.'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    FIREBASE_PROJECT_ID: z.string().trim().min(1).optional(),
    FIREBASE_CLIENT_EMAIL: z.string().trim().email().optional(),
    FIREBASE_PRIVATE_KEY: z.string().min(1).optional(),
    FIREBASE_WEB_API_KEY: z.string().trim().min(1).optional(),
    GOOGLE_PLAY_PACKAGE_NAME: z.string().trim().min(1).default('com.tweovoice.app'),
    GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL: z.string().trim().email().optional(),
    GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY: z.string().min(1).optional(),
    GOOGLE_PLAY_RTDN_TOKEN: z.string().trim().min(16).optional(),
    STORAGE_PROVIDER: z.enum(['local', 's3']).default('local'),
    LOCAL_STORAGE_DIR: z.string().trim().min(1).default('storage'),
    PUBLIC_API_BASE_URL: z.string().trim().url().optional(),
    S3_ENDPOINT: z.string().trim().url().optional(),
    S3_BUCKET: z.string().trim().min(1).optional(),
    S3_REGION: z.string().trim().min(1).default('us-east-1'),
    S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
    S3_PUBLIC_BASE_URL: z.string().trim().url().optional(),
    LIVEKIT_URL: z
      .string()
      .trim()
      .default('ws://localhost:7880')
      .refine((url) => {
        try {
          const parsed = new URL(url);
          return parsed.protocol === 'ws:' || parsed.protocol === 'wss:';
        } catch {
          return false;
        }
      }, 'LIVEKIT_URL must be a valid ws:// or wss:// URL.'),
    LIVEKIT_API_URL: z.string().trim().url().optional(),
    LIVEKIT_API_KEY: z.string().trim().default('devkey'),
    LIVEKIT_API_SECRET: z.string().trim().default('secret'),
    LIVEKIT_WEBHOOK_SECRET: z.string().trim().optional(),
    LIVEKIT_SYNC_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => val === 'true'),
    REDIS_URL: z
      .string()
      .trim()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined))
      .refine((url) => {
        if (!url) return true;
        try {
          const parsed = new URL(url);
          return parsed.protocol === 'redis:' || parsed.protocol === 'rediss:';
        } catch {
          return false;
        }
      }, 'REDIS_URL must be a valid redis:// or rediss:// URL.'),
    REDIS_KEY_PREFIX: z.string().trim().min(1).max(32).default('tweo'),
    REDIS_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
    REDIS_REQUIRED: z
      .enum(['true', 'false'])
      .optional()
      .transform((val) => val === 'true'),
    PUBLIC_APP_LINK_BASE_URL: z.string().trim().url().default('https://yourapp.com'),
    ROOM_CREATED_TTL_SECONDS: z.coerce.number().int().min(30).max(86400).default(900),
    ROOM_IDLE_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(1800),
    ROOM_EMPTY_GRACE_SECONDS: z.coerce.number().int().min(30).max(86400).default(300),
    ROOM_HOST_RECONNECT_GRACE_SECONDS: z.coerce.number().int().min(10).max(3600).default(120),
    ROOM_PENDING_JOIN_TTL_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
    ROOM_HEARTBEAT_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(300).default(20),
    ROOM_PRESENCE_TTL_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
    ROOM_RECONNECT_GRACE_SECONDS: z.coerce.number().int().min(10).max(1800).default(60),
    ROOM_PRESENCE_SWEEP_INTERVAL_MS: z.coerce.number().int().min(0).max(300000).default(10000),
    MODERATOR_CAN_PUBLISH_AUDIO: z
      .enum(['true', 'false'])
      .default('true')
      .transform((val) => val === 'true'),
    ROOM_MAX_INVITATION_USES_DEFAULT: z.coerce.number().int().min(1).max(500).default(10),
    ALLOW_EVENT_HOST_MULTI_ROOM: z
      .enum(['true', 'false'])
      .default('true')
      .transform((val) => val === 'true'),
    EVENT_HOST_MAX_ACTIVE_ROOMS: z.coerce.number().int().min(1).max(20).default(5),
    ROOM_SWEEP_INTERVAL_MS: z.coerce.number().int().min(0).max(3600000).default(60000),
    MAX_FAMILIES_OWNED_PER_USER: z.coerce.number().int().min(1).max(50).default(3),
    MAX_FAMILIES_JOINED_PER_USER: z.coerce.number().int().min(1).max(100).default(15),
    MAX_SPACES_OWNED_PER_USER: z.coerce.number().int().min(1).max(200).default(25),
    SESSION_EMPTY_GRACE_SECONDS: z.coerce.number().int().min(10).max(86400).default(300),
    ROOM2_RATE_LIMIT_MAX_ACTIONS: z.coerce.number().int().min(5).max(500).default(60),
    ROOM2_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
  })
  .superRefine((val, ctx) => {
    const rawCors = (val.CORS_ORIGINS ?? val.CORS_ORIGIN)
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    if (rawCors.includes('*')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGIN'],
        message:
          "Wildcard '*' is not allowed with credentialed CORS. Specify explicit HTTP(S) origins.",
      });
    } else {
      for (const origin of rawCors) {
        try {
          const parsedOrigin = new URL(origin);

          if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['CORS_ORIGIN'],
              message: `CORS origin "${origin}" must use http:// or https://.`,
            });
          }
        } catch {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['CORS_ORIGIN'],
            message: `CORS origin "${origin}" is not a valid URL.`,
          });
        }
      }
    }

    if (val.NODE_ENV === 'production' && !val.FIREBASE_PROJECT_ID) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FIREBASE_PROJECT_ID'],
        message: 'FIREBASE_PROJECT_ID is required in production for Firebase ID token verification.',
      });
    }
    if (
      (val.FIREBASE_CLIENT_EMAIL && !val.FIREBASE_PRIVATE_KEY) ||
      (!val.FIREBASE_CLIENT_EMAIL && val.FIREBASE_PRIVATE_KEY)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FIREBASE_CLIENT_EMAIL'],
        message: 'Provide both FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY together.',
      });
    }
    if (
      (val.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL && !val.GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY) ||
      (!val.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL && val.GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL'],
        message: 'Provide both GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL and GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY together.',
      });
    }
    if (val.FIREBASE_PRIVATE_KEY) {
      const normalizedKey = val.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n').trim();
      if (!normalizedKey.includes('PRIVATE KEY')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['FIREBASE_PRIVATE_KEY'],
          message: 'FIREBASE_PRIVATE_KEY must be a PEM-formatted private key.',
        });
      }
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
    if (val.NODE_ENV === 'production' && val.LIVEKIT_SYNC_ENABLED) {
      if (val.LIVEKIT_API_KEY === 'devkey') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['LIVEKIT_API_KEY'],
          message: 'LIVEKIT_API_KEY cannot remain default "devkey" in production when LIVEKIT_SYNC_ENABLED=true.',
        });
      }
      if (val.LIVEKIT_API_SECRET === 'secret' || val.LIVEKIT_API_SECRET.length < 16) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['LIVEKIT_API_SECRET'],
          message:
            'LIVEKIT_API_SECRET must be a strong non-default secret (>=16 chars) in production when LIVEKIT_SYNC_ENABLED=true.',
        });
      }
    }
    if (val.REDIS_REQUIRED && !val.REDIS_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'REDIS_URL is required when REDIS_REQUIRED=true.',
      });
    }
    if (val.ROOM_PRESENCE_TTL_SECONDS < val.ROOM_HEARTBEAT_INTERVAL_SECONDS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ROOM_PRESENCE_TTL_SECONDS'],
        message: 'ROOM_PRESENCE_TTL_SECONDS must be greater than or equal to ROOM_HEARTBEAT_INTERVAL_SECONDS.',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

export interface EnvDiagnosticEntry {
  name: string;
  category: 'server' | 'database' | 'redis' | 'auth' | 'firebase' | 'livekit' | 'storage' | 'rooms';
  configured: boolean;
  required: boolean;
  note: string;
}

export function getAllowedCorsOrigins(env: Pick<AppEnv, 'CORS_ORIGIN' | 'CORS_ORIGINS'>): string[] {
  return (env.CORS_ORIGINS ?? env.CORS_ORIGIN)
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/**
 * Returns non-secret configuration presence summary for development diagnostics.
 * Never returns environment variable values, secrets, credentials, or keys.
 */
export function getEnvDiagnosticSummary(env: AppEnv): EnvDiagnosticEntry[] {
  const isProd = env.NODE_ENV === 'production';
  const isS3 = env.STORAGE_PROVIDER === 's3';
  const isLiveKitSync = Boolean(env.LIVEKIT_SYNC_ENABLED);

  return [
    { name: 'NODE_ENV', category: 'server', configured: Boolean(env.NODE_ENV), required: true, note: 'Runtime mode' },
    { name: 'HOST', category: 'server', configured: Boolean(env.HOST), required: false, note: 'HTTP bind host' },
    { name: 'PORT', category: 'server', configured: Boolean(env.PORT), required: false, note: 'HTTP bind port' },
    { name: 'LOG_LEVEL', category: 'server', configured: Boolean(env.LOG_LEVEL), required: false, note: 'Pino log level' },
    {
      name: 'CORS_ORIGIN',
      category: 'server',
      configured: Boolean(env.CORS_ORIGINS ?? env.CORS_ORIGIN),
      required: false,
      note: 'Optional explicit web origins; not required for native mobile clients',
    },
    { name: 'DATABASE_URL', category: 'database', configured: Boolean(env.DATABASE_URL), required: true, note: 'PostgreSQL connection URI' },
    { name: 'REDIS_URL', category: 'redis', configured: Boolean(env.REDIS_URL), required: Boolean(env.REDIS_REQUIRED), note: 'Redis URL for temporary presence, heartbeats, and Pub/Sub' },
    { name: 'REDIS_KEY_PREFIX', category: 'redis', configured: Boolean(env.REDIS_KEY_PREFIX), required: false, note: 'Environment namespace prefix for Redis keys' },
    { name: 'JWT_ACCESS_SECRET', category: 'auth', configured: Boolean(env.JWT_ACCESS_SECRET), required: true, note: 'Access token signing secret' },
    { name: 'JWT_REFRESH_SECRET', category: 'auth', configured: Boolean(env.JWT_REFRESH_SECRET), required: true, note: 'Refresh token secret' },
    { name: 'JWT_ACCESS_TTL_SECONDS', category: 'auth', configured: true, required: false, note: 'Access JWT TTL' },
    { name: 'JWT_REFRESH_TTL_DAYS', category: 'auth', configured: true, required: false, note: 'Refresh session TTL' },
    {
      name: 'FIREBASE_PROJECT_ID',
      category: 'firebase',
      configured: Boolean(env.FIREBASE_PROJECT_ID),
      required: isProd,
      note: 'Firebase Admin ID token verification project',
    },
    {
      name: 'FIREBASE_CLIENT_EMAIL',
      category: 'firebase',
      configured: Boolean(env.FIREBASE_CLIENT_EMAIL),
      required: false,
      note: 'Firebase Admin service account email (outside GCP ADC)',
    },
    {
      name: 'FIREBASE_PRIVATE_KEY',
      category: 'firebase',
      configured: Boolean(env.FIREBASE_PRIVATE_KEY),
      required: false,
      note: 'Firebase Admin private key paired with client email',
    },
    {
      name: 'FIREBASE_WEB_API_KEY',
      category: 'firebase',
      configured: Boolean(env.FIREBASE_WEB_API_KEY),
      required: false,
      note: 'Optional / unused by Firebase Admin SDK in MVP',
    },
    {
      name: 'LIVEKIT_URL',
      category: 'livekit',
      configured: Boolean(env.LIVEKIT_URL),
      required: isLiveKitSync,
      note: 'LiveKit signaling WebSocket URL',
    },
    {
      name: 'LIVEKIT_API_URL',
      category: 'livekit',
      configured: Boolean(env.LIVEKIT_API_URL),
      required: false,
      note: 'Optional HTTP(S) REST override for LiveKit RoomServiceClient',
    },
    {
      name: 'LIVEKIT_API_KEY',
      category: 'livekit',
      configured: Boolean(env.LIVEKIT_API_KEY) && env.LIVEKIT_API_KEY !== 'devkey',
      required: isProd && isLiveKitSync,
      note: 'LiveKit API key (placeholder devkey active when sync disabled)',
    },
    {
      name: 'LIVEKIT_API_SECRET',
      category: 'livekit',
      configured: Boolean(env.LIVEKIT_API_SECRET) && env.LIVEKIT_API_SECRET !== 'secret',
      required: isProd && isLiveKitSync,
      note: 'LiveKit API secret',
    },
    {
      name: 'LIVEKIT_WEBHOOK_SECRET',
      category: 'livekit',
      configured: Boolean(env.LIVEKIT_WEBHOOK_SECRET),
      required: false,
      note: 'Optional webhook secret override (defaults to LIVEKIT_API_SECRET)',
    },
    {
      name: 'LIVEKIT_SYNC_ENABLED',
      category: 'livekit',
      configured: env.LIVEKIT_SYNC_ENABLED !== undefined,
      required: false,
      note: 'Enables server-to-LiveKit RoomService RPC calls',
    },
    {
      name: 'STORAGE_PROVIDER',
      category: 'storage',
      configured: Boolean(env.STORAGE_PROVIDER),
      required: false,
      note: 'Custom avatar uploads disabled in MVP; s3 required in production until storage refactored',
    },
    { name: 'S3_ENDPOINT', category: 'storage', configured: Boolean(env.S3_ENDPOINT), required: isS3, note: 'Object storage endpoint' },
    { name: 'S3_BUCKET', category: 'storage', configured: Boolean(env.S3_BUCKET), required: isS3, note: 'Object storage bucket' },
    { name: 'PUBLIC_APP_LINK_BASE_URL', category: 'rooms', configured: Boolean(env.PUBLIC_APP_LINK_BASE_URL), required: false, note: 'Base URL for invite deep links' },
  ];
}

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
