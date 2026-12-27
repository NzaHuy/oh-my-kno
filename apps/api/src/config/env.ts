import { z } from 'zod';

const NODE_ENV_VALUES = ['development', 'test', 'production'] as const;
const DEFAULT_DEV_CORS_ORIGIN = 'http://localhost:3000,http://127.0.0.1:3000';
const DEFAULT_DEV_CORS_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

function parseOriginList(raw: string): { origins: string[]; invalidEntry?: string } {
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    return { origins: [], invalidEntry: raw };
  }

  const origins: string[] = [];
  for (const entry of entries) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(entry);
    } catch {
      return { origins: [], invalidEntry: entry };
    }

    const isHttpOrigin = parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';
    if (!isHttpOrigin || parsedUrl.origin !== entry) {
      return { origins: [], invalidEntry: entry };
    }

    if (!origins.includes(entry)) {
      origins.push(entry);
    }
  }

  return { origins };
}

export const apiEnvSchema = z
  .object({
    NODE_ENV: z.enum(NODE_ENV_VALUES).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    CORS_ORIGIN: z.string().optional(),
    RATE_LIMIT_TTL_MS: z.coerce.number().int().min(1).default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    S3_ENDPOINT: z
      .string()
      .url('S3_ENDPOINT must be a valid URL')
      .refine(
        (url) => url.startsWith('http://') || url.startsWith('https://'),
        'S3_ENDPOINT must use http:// or https://',
      ),
    S3_REGION: z.string().min(1, 'S3_REGION is required'),
    S3_BUCKET: z.string().min(1, 'S3_BUCKET is required'),
    S3_ACCESS_KEY_ID: z.string().min(1, 'S3_ACCESS_KEY_ID is required'),
    S3_SECRET_ACCESS_KEY: z.string().min(1, 'S3_SECRET_ACCESS_KEY is required'),
  })
  .superRefine((data, ctx) => {
    const rawCorsOrigin = data.CORS_ORIGIN?.trim();
    if (data.NODE_ENV === 'production' && !rawCorsOrigin) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGIN'],
        message: 'CORS_ORIGIN is required in production',
      });
      return;
    }

    const effectiveCorsOrigin = rawCorsOrigin || DEFAULT_DEV_CORS_ORIGIN;
    const { invalidEntry } = parseOriginList(effectiveCorsOrigin);
    if (invalidEntry !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['CORS_ORIGIN'],
        message: `Invalid origin "${invalidEntry}". Expected exact http:// or https:// origin without trailing slash or path.`,
      });
    }
  })
  .transform((data) => {
    const rawCorsOrigin = data.CORS_ORIGIN?.trim() || DEFAULT_DEV_CORS_ORIGIN;
    const { origins } = parseOriginList(rawCorsOrigin);
    return {
      ...data,
      CORS_ORIGIN: origins,
    };
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const OFFLINE_OPENAPI_ENV: ApiEnv = {
  NODE_ENV: 'development',
  PORT: 4000,
  TRUST_PROXY_HOPS: 0,
  CORS_ORIGIN: DEFAULT_DEV_CORS_ORIGINS,
  RATE_LIMIT_TTL_MS: 60_000,
  RATE_LIMIT_MAX: 100,
  DATABASE_URL: 'postgresql://offline:offline@localhost:5432/offline',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'offline-bucket',
  S3_ACCESS_KEY_ID: 'offline-key',
  S3_SECRET_ACCESS_KEY: 'offline-secret',
};

export function isOpenApiGenerationMode(
  rawEnv: Record<string, string | undefined> = process.env,
): boolean {
  return rawEnv.OPENAPI_GENERATION === 'true';
}

export function parseApiEnv(rawEnv: Record<string, string | undefined> = process.env): ApiEnv {
  if (isOpenApiGenerationMode(rawEnv)) {
    return OFFLINE_OPENAPI_ENV;
  }

  const parsed = apiEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid API environment configuration:\n${issues}`);
  }

  return parsed.data;
}
