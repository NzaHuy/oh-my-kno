import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap/configure-app';
import { parseApiEnv } from './config/env';

async function bootstrap(): Promise<void> {
  const env = parseApiEnv();
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  configureApp(app, env);
  app.enableShutdownHooks();

  await app.listen(env.PORT);
}

void bootstrap();
