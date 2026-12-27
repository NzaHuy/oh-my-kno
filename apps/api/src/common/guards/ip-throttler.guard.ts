import { type ExecutionContext, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import { type Response } from 'express';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/error-codes';
import { getOrCreateRequestId, type RequestWithId } from '../middleware/request-id.middleware';

@Injectable()
export class IpThrottlerGuard extends ThrottlerGuard {
  private readonly securityLogger = new Logger(IpThrottlerGuard.name);

  protected override async throwThrottlingException(
    context: ExecutionContext,
    _throttlerLimitDetail: ThrottlerLimitDetail,
  ): Promise<void> {
    const http = context.switchToHttp();
    const request = http.getRequest<RequestWithId>();
    const response = http.getResponse<Response>();
    const requestId = getOrCreateRequestId(request, response);

    this.securityLogger.warn(
      `[${requestId}] Rate limit exceeded: ${request.ip ?? 'unknown'} ${request.method} ${request.originalUrl}`,
    );

    throw new AppException({
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: ERROR_CODES.RATE_LIMITED,
      message: 'Too many requests. Please try again later.',
    });
  }
}
