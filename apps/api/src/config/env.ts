import { z } from 'zod';

const NODE_ENV_VALUES = ['development', 'test', 'production'] as const;

export const apiEnvSchema = z.object({
  NODE_ENV: z.enum(NODE_ENV_VALUES).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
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
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;

const OFFLINE_OPENAPI_ENV: ApiEnv = {
  NODE_ENV: 'development',
  PORT: 4000,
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
