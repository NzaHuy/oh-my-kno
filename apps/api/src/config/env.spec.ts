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
    expect(env.TRUST_PROXY_HOPS).toBe(0);
    expect(env.CORS_ORIGIN).toEqual(['http://localhost:3000', 'http://127.0.0.1:3000']);
    expect(env.RATE_LIMIT_TTL_MS).toBe(60_000);
    expect(env.RATE_LIMIT_MAX).toBe(100);
  });

  it('parses comma-separated CORS_ORIGIN, TRUST_PROXY_HOPS, and rate limit overrides', () => {
    const env = parseApiEnv({
      ...VALID_ENV,
      NODE_ENV: 'production',
      TRUST_PROXY_HOPS: '2',
      CORS_ORIGIN: 'https://app.example.com, https://admin.example.com',
      RATE_LIMIT_TTL_MS: '30000',
      RATE_LIMIT_MAX: '50',
    });

    expect(env.TRUST_PROXY_HOPS).toBe(2);
    expect(env.CORS_ORIGIN).toEqual(['https://app.example.com', 'https://admin.example.com']);
    expect(env.RATE_LIMIT_TTL_MS).toBe(30_000);
    expect(env.RATE_LIMIT_MAX).toBe(50);
  });

  it('requires CORS_ORIGIN in production', () => {
    expect(() =>
      parseApiEnv({
        ...VALID_ENV,
        NODE_ENV: 'production',
      }),
    ).toThrowError(/CORS_ORIGIN/);
  });

  it('rejects malformed or wildcard CORS_ORIGIN entries', () => {
    expect(() =>
      parseApiEnv({
        ...VALID_ENV,
        CORS_ORIGIN: '*',
      }),
    ).toThrowError(/CORS_ORIGIN/);

    expect(() =>
      parseApiEnv({
        ...VALID_ENV,
        CORS_ORIGIN: 'https://app.example.com/',
      }),
    ).toThrowError(/CORS_ORIGIN/);

    expect(() =>
      parseApiEnv({
        ...VALID_ENV,
        CORS_ORIGIN: 'https://app.example.com/subpath',
      }),
    ).toThrowError(/CORS_ORIGIN/);
  });

  it('rejects negative or non-integer TRUST_PROXY_HOPS', () => {
    expect(() =>
      parseApiEnv({
        ...VALID_ENV,
        TRUST_PROXY_HOPS: '-1',
      }),
    ).toThrowError(/TRUST_PROXY_HOPS/);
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
