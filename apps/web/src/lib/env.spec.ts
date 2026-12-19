import { describe, expect, it } from 'vitest';
import { parseWebServerEnv } from './env';

describe('parseWebServerEnv', () => {
  it('parses a valid API_INTERNAL_URL and strips trailing slashes', () => {
    const env = parseWebServerEnv({
      API_INTERNAL_URL: 'http://localhost:4000///',
    });

    expect(env.API_INTERNAL_URL).toBe('http://localhost:4000');
  });

  it('fails fast when API_INTERNAL_URL is missing', () => {
    expect(() => parseWebServerEnv({})).toThrowError(/Invalid Web environment configuration/);
    expect(() => parseWebServerEnv({})).toThrowError(/API_INTERNAL_URL/);
  });

  it('fails fast when API_INTERNAL_URL is not a valid URL', () => {
    expect(() => parseWebServerEnv({ API_INTERNAL_URL: 'localhost:4000' })).toThrowError(
      /API_INTERNAL_URL/,
    );
  });
});
