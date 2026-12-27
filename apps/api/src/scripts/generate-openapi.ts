import 'reflect-metadata';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AppModule } from '../app.module';
import { ErrorResponseDto } from '../common/errors/error-response.dto';

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    const sorted: Record<string, unknown> = {};
    for (const [key, val] of entries) {
      sorted[key] = sortKeysDeep(val);
    }
    return sorted;
  }
  return value;
}

async function generateOpenApi(): Promise<void> {
  process.env.OPENAPI_GENERATION = 'true';

  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'warn'],
  });
  app.setGlobalPrefix('api');

  const config = new DocumentBuilder()
    .setTitle('oh-my-kno API')
    .setDescription('Personal study workspace and quiz platform API')
    .setVersion('1.0.0')
    .build();

  const rawDocument = SwaggerModule.createDocument(app, config, {
    extraModels: [ErrorResponseDto],
  });
  const document = cleanupOpenApiDoc(rawDocument);
  const deterministicDocument = sortKeysDeep(document);

  const outputPath = path.resolve(__dirname, '../../openapi.json');
  await fs.writeFile(outputPath, `${JSON.stringify(deterministicDocument, null, 2)}\n`, 'utf8');

  await app.close();
}

generateOpenApi().catch((error: unknown) => {
  console.error('Failed to generate OpenAPI specification:', error);
  process.exit(1);
});
