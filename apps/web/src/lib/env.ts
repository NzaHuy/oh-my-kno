import { z } from 'zod';

export const webServerEnvSchema = z.object({
  API_INTERNAL_URL: z
    .string()
    .url('API_INTERNAL_URL must be a valid URL (e.g. http://localhost:4000)')
    .refine(
      (url) => url.startsWith('http://') || url.startsWith('https://'),
      'API_INTERNAL_URL must use http:// or https://',
    )
    .transform((url) => url.replace(/\/+$/, '')),
});

export type WebServerEnv = z.infer<typeof webServerEnvSchema>;

export function parseWebServerEnv(
  rawEnv: Record<string, string | undefined> = process.env,
): WebServerEnv {
  const parsed = webServerEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid Web environment configuration:\n${issues}`);
  }
  return parsed.data;
}
