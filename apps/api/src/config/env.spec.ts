import { describe, expect, it } from 'vitest';
import { parseApiEnv } from './env';

const VALID_ENV = {
  NODE_ENV: 'test',
  PORT: '4000',
  DATABASE_URL: 'postgresql://ohmykno:ohmykno@localhost:5432/ohmykno',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'oh-my-kno-local',
  S3_ACCESS_KEY_ID: 'ohmykno-local-key',
  S3_SECRET_ACCESS_KEY: 'ohmykno-local-secret',
};

describe('parseApiEnv', () => {
  it('parses valid runtime environment variables and coerces PORT', () => {
    const env = parseApiEnv(VALID_ENV);

    expect(env.NODE_ENV).toBe('test');
    expect(env.PORT).toBe(4000);
    expect(env.DATABASE_URL).toBe(VALID_ENV.DATABASE_URL);
    expect(env.S3_BUCKET).toBe('oh-my-kno-local');
  });

  it('fails fast with descriptive errors when required variables are missing', () => {
    expect(() => parseApiEnv({})).toThrowError(/Invalid API environment configuration/);
    expect(() => parseApiEnv({})).toThrowError(/DATABASE_URL/);
    expect(() => parseApiEnv({})).toThrowError(/S3_ENDPOINT/);
  });

  it('rejects an invalid S3_ENDPOINT URL', () => {
    expect(() =>
      parseApiEnv({
        ...VALID_ENV,
        S3_ENDPOINT: 'not-a-url',
      }),
    ).toThrowError(/S3_ENDPOINT/);
  });

  it('bypasses runtime secret requirements when OPENAPI_GENERATION=true', () => {
    const env = parseApiEnv({ OPENAPI_GENERATION: 'true' });

    expect(env.PORT).toBe(4000);
    expect(env.DATABASE_URL).toContain('offline');
  });
});
