import { type INestApplication } from '@nestjs/common';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { type ApiEnv } from '../config/env';
import { expressErrorBridgeMiddleware } from '../common/middleware/express-error-bridge.middleware';
import { requestIdMiddleware } from '../common/middleware/request-id.middleware';

export const MAX_JSON_BODY_SIZE = '5mb';

export function configureApp(app: INestApplication, env: ApiEnv): void {
  const expressApp = app.getHttpAdapter().getInstance() as Express;

  expressApp.set('trust proxy', env.TRUST_PROXY_HOPS);
  expressApp.disable('x-powered-by');
  expressApp.use(requestIdMiddleware);
  expressApp.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      crossOriginResourcePolicy: { policy: 'same-origin' },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts:
        env.NODE_ENV === 'production'
          ? {
              maxAge: 31_536_000,
              includeSubDomains: true,
            }
          : false,
    }),
  );

  app.enableCors({
    origin: env.CORS_ORIGIN,
    credentials: true,
  });

  expressApp.use(express.json({ limit: MAX_JSON_BODY_SIZE }));
  expressApp.use(expressErrorBridgeMiddleware);
  app.setGlobalPrefix('api');
}
