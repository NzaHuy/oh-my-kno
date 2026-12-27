import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { type Response } from 'express';
import { API_ENV } from '../../config/config.module';
import { type ApiEnv } from '../../config/env';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/error-codes';
import { getOrCreateRequestId, type RequestWithId } from '../middleware/request-id.middleware';

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function getHeader(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): { present: boolean; value?: string; duplicated: boolean } {
  const raw = headers[name];
  if (raw === undefined) {
    return { present: false, duplicated: false };
  }
  if (Array.isArray(raw)) {
    return { present: true, duplicated: true };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { present: false, duplicated: false };
  }
  return { present: true, value: trimmed.toLowerCase(), duplicated: false };
}

@Injectable()
export class CsrfGuard implements CanActivate {
  private readonly logger = new Logger(CsrfGuard.name);
  private readonly allowedOrigins: Set<string>;

  constructor(@Inject(API_ENV) env: ApiEnv) {
    this.allowedOrigins = new Set(env.CORS_ORIGIN.map((origin) => origin.toLowerCase()));
  }

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<Response>();

    if (SAFE_HTTP_METHODS.has(request.method.toUpperCase())) {
      return true;
    }

    const secFetchSite = getHeader(request.headers, 'sec-fetch-site');
    const origin = getHeader(request.headers, 'origin');
    const cookie = getHeader(request.headers, 'cookie');

    if (secFetchSite.duplicated || origin.duplicated) {
      this.reject(request, response, 'duplicate security headers');
    }

    if (origin.present && (!origin.value || !this.allowedOrigins.has(origin.value))) {
      this.reject(request, response, `disallowed Origin "${origin.value ?? ''}"`);
    }

    if (secFetchSite.present) {
      if (secFetchSite.value === 'same-origin' || secFetchSite.value === 'none') {
        return true;
      }
      this.reject(request, response, `disallowed Sec-Fetch-Site "${secFetchSite.value ?? ''}"`);
    }

    if (origin.present) {
      return true;
    }

    if (cookie.present) {
      this.reject(request, response, 'missing Sec-Fetch-Site and Origin on cookie request');
    }

    return true;
  }

  private reject(request: RequestWithId, response: Response, reason: string): never {
    const requestId = getOrCreateRequestId(request, response);
    this.logger.warn(
      `[${requestId}] CSRF blocked (${reason}): ${request.ip ?? 'unknown'} ${request.method} ${request.originalUrl}`,
    );
    throw new AppException({
      statusCode: HttpStatus.FORBIDDEN,
      code: ERROR_CODES.CSRF_FORBIDDEN,
      message: 'Cross-site request blocked.',
    });
  }
}
