import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { CsrfGuard } from './common/guards/csrf.guard';
import { IpThrottlerGuard } from './common/guards/ip-throttler.guard';
import { AppZodValidationPipe } from './common/pipes/zod-validation.pipe';
import { API_ENV, ConfigModule } from './config/config.module';
import { type ApiEnv } from './config/env';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    ConfigModule,
    ThrottlerModule.forRootAsync({
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => ({
        throttlers: [
          {
            ttl: env.RATE_LIMIT_TTL_MS,
            limit: env.RATE_LIMIT_MAX,
          },
        ],
      }),
    }),
    DatabaseModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useClass: AppZodValidationPipe,
    },
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: IpThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: CsrfGuard,
    },
  ],
})
export class AppModule {}
