import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  type INestApplication,
  InternalServerErrorException,
  NotFoundException,
  Patch,
  PayloadTooLargeException,
  Post,
  Put,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { createZodDto, ZodValidationException } from 'nestjs-zod';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap/configure-app';
import { AppException } from '../src/common/errors/app.exception';
import { ErrorResponseDto } from '../src/common/errors/error-response.dto';
import { API_ENV } from '../src/config/config.module';
import { type ApiEnv, OFFLINE_OPENAPI_ENV } from '../src/config/env';
import { PG_POOL } from '../src/database/database.module';

const testBodySchema = z
  .object({
    title: z.string().min(3),
    count: z.number().int().positive(),
  })
  .refine((data) => !(data.title === 'bad' && data.count === 1), {
    message: 'Root combination is invalid',
  });

class TestBodyDto extends createZodDto(testBodySchema) {}

@Controller('_security-test')
class SecurityTestController {
  @Get('ping')
  ping(): { ok: true } {
    return { ok: true };
  }

  @Post('echo')
  echo(@Body() body: TestBodyDto): TestBodyDto {
    return body;
  }

  @Put('echo')
  putEcho(): { ok: true } {
    return { ok: true };
  }

  @Patch('echo')
  patchEcho(): { ok: true } {
    return { ok: true };
  }

  @Delete('echo')
  deleteEcho(): { ok: true } {
    return { ok: true };
  }

  @Get('boom')
  boom(): never {
    throw new Error('secret database password leaked');
  }

  @Get('http-500')
  http500(): never {
    throw new InternalServerErrorException('internal stack detail');
  }

  @Get('app-500')
  app500(): never {
    throw new AppException({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_ERROR',
      message: 'sensitive internal message',
      details: [{ field: 'secret', code: 'LEAK', message: 'internal detail' }],
      meta: { sql: 'SELECT * FROM users' },
    });
  }

  @Get('conflict')
  conflict(): never {
    throw new AppException({
      statusCode: HttpStatus.CONFLICT,
      code: 'CONFLICT_VERSION_MISMATCH',
      message: 'Document version mismatch.',
      meta: { currentVersion: 5 },
    });
  }

  @Get('bad-request')
  badRequest(): never {
    throw new BadRequestException(['first problem', 'second problem']);
  }

  @Get('not-found')
  notFound(): never {
    throw new NotFoundException('Item not found.');
  }

  @Get('zod-exception')
  zodException(): never {
    const parsed = z.string().min(5).safeParse('ab');
    throw new ZodValidationException(parsed.error);
  }

  @Get('throttler-exception')
  throttlerException(): never {
    throw new ThrottlerException();
  }

  @Get('http-unauthorized')
  httpUnauthorized(): never {
    throw new UnauthorizedException('Missing token.');
  }

  @Get('http-forbidden')
  httpForbidden(): never {
    throw new ForbiddenException('Access denied.');
  }

  @Get('http-conflict')
  httpConflict(): never {
    throw new ConflictException('Already exists.');
  }

  @Get('http-payload-too-large')
  httpPayloadTooLarge(): never {
    throw new PayloadTooLargeException('Too big.');
  }

  @Get('http-unprocessable')
  httpUnprocessable(): never {
    throw new UnprocessableEntityException('Invalid state.');
  }

  @Get('http-too-many')
  httpTooMany(): never {
    throw new HttpException('Slow down.', HttpStatus.TOO_MANY_REQUESTS);
  }

  @Get('http-teapot')
  httpTeapot(): never {
    throw new HttpException('I am a teapot.', HttpStatus.I_AM_A_TEAPOT);
  }
}

async function createTestApp(envOverrides: Partial<ApiEnv> = {}): Promise<INestApplication> {
  const env: ApiEnv = {
    ...OFFLINE_OPENAPI_ENV,
    ...envOverrides,
  };

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [SecurityTestController],
  })
    .overrideProvider(API_ENV)
    .useValue(env)
    .overrideProvider(PG_POOL)
    .useValue(null)
    .compile();

  const app = moduleRef.createNestApplication({ bodyParser: false });
  configureApp(app, env);
  await app.init();
  return app;
}

describe('HTTP security headers, error envelope, CSRF guard, and rate limiting (integration)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('security headers, requestId, and CORS', () => {
    it('sets hardened API Helmet headers, ignores client X-Request-Id, and omits HSTS outside production', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/health')
        .set('X-Request-Id', 'spoofed-client-id')
        .expect(200);

      expect(response.headers['x-request-id']).toMatch(
        /^req_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      expect(response.headers['x-request-id']).not.toBe('spoofed-client-id');
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['referrer-policy']).toBe('no-referrer');
      expect(response.headers['content-security-policy']).toBe(
        "default-src 'none';frame-ancestors 'none'",
      );
      expect(response.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(response.headers['strict-transport-security']).toBeUndefined();
    });

    it('emits HSTS in production mode', async () => {
      const prodApp = await createTestApp({
        NODE_ENV: 'production',
        CORS_ORIGIN: ['https://app.example.com'],
      });
      try {
        const response = await request(prodApp.getHttpServer()).get('/api/health').expect(200);
        expect(response.headers['strict-transport-security']).toContain('max-age=31536000');
      } finally {
        await prodApp.close();
      }
    });

    it('allows whitelisted CORS origins with credentials and omits header for unknown origins', async () => {
      const allowed = await request(app.getHttpServer())
        .get('/api/health')
        .set('Origin', 'http://localhost:3000')
        .expect(200);

      expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:3000');
      expect(allowed.headers['access-control-allow-credentials']).toBe('true');

      const disallowed = await request(app.getHttpServer())
        .get('/api/health')
        .set('Origin', 'https://evil.example.com')
        .expect(200);

      expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('global error envelope', () => {
    it('returns 400 BAD_REQUEST envelope for malformed JSON bodies', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Sec-Fetch-Site', 'same-origin')
        .set('Content-Type', 'application/json')
        .send('{invalid json')
        .expect(400);

      expect(response.body).toEqual({
        statusCode: 400,
        code: 'BAD_REQUEST',
        message: 'Malformed JSON request body.',
        requestId: response.headers['x-request-id'],
      });
      expect(response.body).not.toHaveProperty('details');
      expect(response.body).not.toHaveProperty('meta');
    });

    it('returns 413 PAYLOAD_TOO_LARGE envelope for JSON payloads exceeding 5 MB', async () => {
      const oversizedPayload = JSON.stringify({
        title: 'big',
        count: 1,
        padding: 'x'.repeat(5 * 1024 * 1024 + 1024),
      });

      const response = await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Sec-Fetch-Site', 'same-origin')
        .set('Content-Type', 'application/json')
        .send(oversizedPayload)
        .expect(413);

      expect(response.body).toEqual({
        statusCode: 413,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the 5 MB limit.',
        requestId: response.headers['x-request-id'],
      });
    });

    it('returns 415 UNSUPPORTED_MEDIA_TYPE envelope for unsupported JSON charset', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Sec-Fetch-Site', 'same-origin')
        .set('Content-Type', 'application/json; charset=iso-8859-1')
        .send('{"title":"hello","count":1}')
        .expect(415);

      expect(response.body).toEqual({
        statusCode: 415,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Unsupported request charset.',
        requestId: response.headers['x-request-id'],
      });
    });

    it('returns 422 VALIDATION_ERROR envelope with UPPER_SNAKE_CASE Zod details', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Sec-Fetch-Site', 'same-origin')
        .send({ title: 'ab', count: -1 })
        .expect(422);

      expect(response.body.statusCode).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.message).toBe('Validation failed.');
      expect(response.body.requestId).toBe(response.headers['x-request-id']);
      expect(response.body.details).toEqual([
        {
          field: 'title',
          code: 'TOO_SMALL',
          message: expect.any(String),
        },
        {
          field: 'count',
          code: 'TOO_SMALL',
          message: expect.any(String),
        },
      ]);
    });

    it('uses _root as field name for root-level Zod validation issues', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Sec-Fetch-Site', 'same-origin')
        .send({ title: 'bad', count: 1 })
        .expect(422);

      expect(response.body.statusCode).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details).toEqual([
        {
          field: '_root',
          code: 'CUSTOM',
          message: 'Root combination is invalid',
        },
      ]);
    });

    it('normalizes direct ZodValidationException into 422 VALIDATION_ERROR envelope', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/_security-test/zod-exception')
        .expect(422);

      expect(response.body.statusCode).toBe(422);
      expect(response.body.code).toBe('VALIDATION_ERROR');
      expect(response.body.details[0]).toMatchObject({
        field: '_root',
        code: 'TOO_SMALL',
      });
    });

    it('preserves custom code and meta on AppException (e.g. 409 CONFLICT_VERSION_MISMATCH)', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/_security-test/conflict')
        .expect(409);

      expect(response.body).toEqual({
        statusCode: 409,
        code: 'CONFLICT_VERSION_MISMATCH',
        message: 'Document version mismatch.',
        meta: { currentVersion: 5 },
        requestId: response.headers['x-request-id'],
      });
    });

    it('maps standard NestJS HttpExceptions into the unified envelope', async () => {
      const badReq = await request(app.getHttpServer())
        .get('/api/_security-test/bad-request')
        .expect(400);
      expect(badReq.body).toEqual({
        statusCode: 400,
        code: 'BAD_REQUEST',
        message: 'first problem; second problem',
        requestId: badReq.headers['x-request-id'],
      });

      const notFound = await request(app.getHttpServer())
        .get('/api/_security-test/not-found')
        .expect(404);
      expect(notFound.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Item not found.',
        requestId: notFound.headers['x-request-id'],
      });

      const statusCases = [
        { path: '/api/_security-test/http-unauthorized', status: 401, code: 'UNAUTHORIZED' },
        { path: '/api/_security-test/http-forbidden', status: 403, code: 'FORBIDDEN' },
        { path: '/api/_security-test/http-conflict', status: 409, code: 'CONFLICT' },
        {
          path: '/api/_security-test/http-payload-too-large',
          status: 413,
          code: 'PAYLOAD_TOO_LARGE',
        },
        { path: '/api/_security-test/http-unprocessable', status: 422, code: 'VALIDATION_ERROR' },
        { path: '/api/_security-test/http-too-many', status: 429, code: 'RATE_LIMITED' },
        { path: '/api/_security-test/http-teapot', status: 418, code: 'BAD_REQUEST' },
      ];
      for (const testCase of statusCases) {
        const res = await request(app.getHttpServer()).get(testCase.path).expect(testCase.status);
        expect(res.body.statusCode).toBe(testCase.status);
        expect(res.body.code).toBe(testCase.code);
        expect(ErrorResponseDto.schema.safeParse(res.body).success).toBe(true);
      }

      const throttled = await request(app.getHttpServer())
        .get('/api/_security-test/throttler-exception')
        .expect(429);
      expect(throttled.body).toEqual({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many requests. Please try again later.',
        requestId: throttled.headers['x-request-id'],
      });
    });

    it('returns 404 NOT_FOUND envelope for unknown routes', async () => {
      const response = await request(app.getHttpServer()).get('/api/does-not-exist').expect(404);

      expect(response.body.statusCode).toBe(404);
      expect(response.body.code).toBe('NOT_FOUND');
      expect(response.body.requestId).toBe(response.headers['x-request-id']);
    });

    it('masks internal error details and stack traces for 500 responses', async () => {
      for (const path of [
        '/api/_security-test/boom',
        '/api/_security-test/http-500',
        '/api/_security-test/app-500',
      ]) {
        const response = await request(app.getHttpServer()).get(path).expect(500);
        expect(response.body).toEqual({
          statusCode: 500,
          code: 'INTERNAL_ERROR',
          message: 'An unexpected error occurred.',
          requestId: response.headers['x-request-id'],
        });
        expect(response.body).not.toHaveProperty('details');
        expect(response.body).not.toHaveProperty('meta');
      }
    });
  });

  describe('Sec-Fetch-Site CSRF guard', () => {
    it('allows safe GET requests without Sec-Fetch-Site or Origin', async () => {
      await request(app.getHttpServer()).get('/api/_security-test/ping').expect(200, { ok: true });
    });

    it('rejects cross-site and same-site Sec-Fetch-Site mutating requests with 403 CSRF_FORBIDDEN', async () => {
      for (const fetchSite of ['cross-site', 'same-site', 'unexpected']) {
        const response = await request(app.getHttpServer())
          .post('/api/_security-test/echo')
          .set('Sec-Fetch-Site', fetchSite)
          .send({ title: 'hello', count: 1 })
          .expect(403);

        expect(response.body).toEqual({
          statusCode: 403,
          code: 'CSRF_FORBIDDEN',
          message: 'Cross-site request blocked.',
          requestId: response.headers['x-request-id'],
        });
      }

      for (const method of ['put', 'patch', 'delete'] as const) {
        const response = await request(app.getHttpServer())
          [method]('/api/_security-test/echo')
          .set('Sec-Fetch-Site', 'cross-site')
          .expect(403);

        expect(response.body.code).toBe('CSRF_FORBIDDEN');
      }
    });

    it('allows same-origin and none Sec-Fetch-Site requests when Origin is absent or whitelisted', async () => {
      await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Sec-Fetch-Site', 'same-origin')
        .set('Origin', 'http://localhost:3000')
        .send({ title: 'hello', count: 1 })
        .expect(201, { title: 'hello', count: 1 });

      await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Sec-Fetch-Site', 'none')
        .send({ title: 'hello', count: 1 })
        .expect(201, { title: 'hello', count: 1 });
    });

    it('rejects foreign Origin even when Sec-Fetch-Site is same-origin or none', async () => {
      for (const fetchSite of ['same-origin', 'none']) {
        const response = await request(app.getHttpServer())
          .post('/api/_security-test/echo')
          .set('Sec-Fetch-Site', fetchSite)
          .set('Origin', 'https://attacker.example.com')
          .send({ title: 'hello', count: 1 })
          .expect(403);

        expect(response.body.code).toBe('CSRF_FORBIDDEN');
      }
    });

    it('handles missing Sec-Fetch-Site using Origin and Cookie strictness', async () => {
      await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Origin', 'http://127.0.0.1:3000')
        .send({ title: 'hello', count: 1 })
        .expect(201);

      const foreignOrigin = await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Origin', 'https://attacker.example.com')
        .send({ title: 'hello', count: 1 })
        .expect(403);
      expect(foreignOrigin.body.code).toBe('CSRF_FORBIDDEN');

      const cookieWithoutHeaders = await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .set('Cookie', 'access_token=abc')
        .send({ title: 'hello', count: 1 })
        .expect(403);
      expect(cookieWithoutHeaders.body.code).toBe('CSRF_FORBIDDEN');

      await request(app.getHttpServer())
        .post('/api/_security-test/echo')
        .send({ title: 'hello', count: 1 })
        .expect(201);
    });
  });

  describe('rate limiting and TRUST_PROXY_HOPS', () => {
    it('enforces rate limit per trusted client IP with Retry-After and skips /api/health', async () => {
      const throttledApp = await createTestApp({
        TRUST_PROXY_HOPS: 2,
        RATE_LIMIT_TTL_MS: 60_000,
        RATE_LIMIT_MAX: 2,
      });

      try {
        // First 2 requests from client 198.51.100.1 (with spoofed leftmost hop 203.0.113.99)
        const first = await request(throttledApp.getHttpServer())
          .get('/api/_security-test/ping')
          .set('X-Forwarded-For', '203.0.113.1, 198.51.100.1, 192.0.2.1')
          .expect(200);
        expect(first.headers['x-ratelimit-limit']).toBe('2');
        expect(first.headers['x-ratelimit-remaining']).toBe('1');

        await request(throttledApp.getHttpServer())
          .get('/api/_security-test/ping')
          .set('X-Forwarded-For', '203.0.113.2, 198.51.100.1, 192.0.2.1')
          .expect(200);

        // 3rd request from same trusted IP (even with different spoofed leftmost IP) is blocked
        const blocked = await request(throttledApp.getHttpServer())
          .get('/api/_security-test/ping')
          .set('X-Forwarded-For', '203.0.113.3, 198.51.100.1, 192.0.2.1')
          .expect(429);

        expect(blocked.headers['retry-after']).toBeDefined();
        expect(blocked.body).toEqual({
          statusCode: 429,
          code: 'RATE_LIMITED',
          message: 'Too many requests. Please try again later.',
          requestId: blocked.headers['x-request-id'],
        });

        // Different trusted client IP still gets its own bucket
        await request(throttledApp.getHttpServer())
          .get('/api/_security-test/ping')
          .set('X-Forwarded-For', '203.0.113.3, 198.51.100.2, 192.0.2.1')
          .expect(200);

        // /api/health is exempt from throttling
        for (let i = 0; i < 4; i += 1) {
          await request(throttledApp.getHttpServer()).get('/api/health').expect(200);
        }
      } finally {
        await throttledApp.close();
      }
    });
  });
});
