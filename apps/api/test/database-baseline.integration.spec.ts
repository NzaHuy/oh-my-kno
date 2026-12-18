import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/database/migrate';
import { acquireTestPostgres, type TestPostgresInstance } from './helpers/postgres';

describe('Drizzle baseline migration (integration)', () => {
  let pgInstance: TestPostgresInstance;
  let pool: Pool;

  beforeAll(async () => {
    pgInstance = await acquireTestPostgres();
    await runMigrations(pgInstance.databaseUrl);
    pool = new Pool({ connectionString: pgInstance.databaseUrl });
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
    if (pgInstance) {
      await pgInstance.stop();
    }
  });

  it('enables unaccent and pg_trgm extensions', async () => {
    const result = await pool.query<{ extname: string }>(
      `SELECT extname FROM pg_extension WHERE extname IN ('unaccent', 'pg_trgm') ORDER BY extname`,
    );

    expect(result.rows.map((row) => row.extname)).toEqual(['pg_trgm', 'unaccent']);
  });

  it('normalizes Vietnamese diacritics and đ/Đ via f_unaccent_vi', async () => {
    const result = await pool.query<{ normalized: string }>(
      `SELECT public.f_unaccent_vi('Đại học Bách Khoa - Đề thi thử đường đi') AS normalized`,
    );

    expect(result.rows[0]?.normalized).toBe('Dai hoc Bach Khoa - De thi thu duong di');
  });
});
