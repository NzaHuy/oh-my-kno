import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap/configure-app';
import { API_ENV } from '../src/config/config.module';
import { OFFLINE_OPENAPI_ENV } from '../src/config/env';
import { PG_POOL } from '../src/database/database.module';

describe('GET /api/health (integration)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(API_ENV)
      .useValue(OFFLINE_OPENAPI_ENV)
      .overrideProvider(PG_POOL)
      .useValue(null)
      .compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    configureApp(app, OFFLINE_OPENAPI_ENV);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns 200 OK with liveness payload', async () => {
    const response = await request(app.getHttpServer()).get('/api/health').expect(200);

    expect(response.headers['content-type']).toMatch(/application\/json/);
    expect(response.headers['x-request-id']).toMatch(/^req_/);
    expect(response.body).toEqual({
      status: 'ok',
      timestamp: expect.any(String),
    });
    expect(Number.isNaN(Date.parse(response.body.timestamp as string))).toBe(false);
  });
});
