import {
  ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { type Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES, type ErrorCodeInput, type ErrorDetail } from '../errors/error-codes';
import { defaultErrorCodeForStatus, formatErrorEnvelope } from '../errors/format-error-envelope';
import { getOrCreateRequestId, type RequestWithId } from '../middleware/request-id.middleware';
import { createValidationExceptionFromZodError } from '../pipes/zod-validation.pipe';

const GENERIC_INTERNAL_ERROR_MESSAGE = 'An unexpected error occurred.';

function extractHttpExceptionMessage(exception: HttpException): string {
  const response = exception.getResponse();
  if (typeof response === 'string') {
    return response;
  }
  if (typeof response === 'object' && response !== null && 'message' in response) {
    const rawMessage = (response as { message: unknown }).message;
    if (typeof rawMessage === 'string') {
      return rawMessage;
    }
    if (Array.isArray(rawMessage) && rawMessage.every((item) => typeof item === 'string')) {
      return rawMessage.join('; ');
    }
  }
  return exception.message;
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<RequestWithId>();
    const response = ctx.getResponse<Response>();
    const requestId = getOrCreateRequestId(request, response);

    if (exception instanceof AppException) {
      this.sendErrorResponse(request, response, requestId, {
        statusCode: exception.getStatus(),
        code: exception.code,
        message: exception.message,
        details: exception.details,
        meta: exception.meta,
        stack: exception.stack,
      });
      return;
    }

    if (exception instanceof ZodValidationException) {
      const validationException = createValidationExceptionFromZodError(exception.getZodError());
      this.sendErrorResponse(request, response, requestId, {
        statusCode: validationException.getStatus(),
        code: validationException.code,
        message: validationException.message,
        details: validationException.details,
      });
      return;
    }

    if (exception instanceof ThrottlerException) {
      this.logger.warn(
        `[${requestId}] Rate limit exceeded: ${request.ip ?? 'unknown'} ${request.method} ${request.originalUrl}`,
      );
      this.sendErrorResponse(request, response, requestId, {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: ERROR_CODES.RATE_LIMITED,
        message: 'Too many requests. Please try again later.',
      });
      return;
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      this.sendErrorResponse(request, response, requestId, {
        statusCode,
        code: defaultErrorCodeForStatus(statusCode),
        message: extractHttpExceptionMessage(exception),
        stack: exception.stack,
      });
      return;
    }

    this.logger.error(
      `[${requestId}] Unhandled exception: ${request.method} ${request.originalUrl}`,
      exception instanceof Error ? exception.stack : String(exception),
    );

    const envelope = formatErrorEnvelope({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: ERROR_CODES.INTERNAL_ERROR,
      message: GENERIC_INTERNAL_ERROR_MESSAGE,
      requestId,
    });
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(envelope);
  }

  private sendErrorResponse(
    request: RequestWithId,
    response: Response,
    requestId: string,
    payload: {
      statusCode: number;
      code: ErrorCodeInput;
      message: string;
      details?: ErrorDetail[];
      meta?: Record<string, unknown>;
      stack?: string;
    },
  ): void {
    const isServerError = payload.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR;
    if (isServerError) {
      this.logger.error(
        `[${requestId}] ${request.method} ${request.originalUrl} -> ${payload.statusCode} ${payload.code}`,
        payload.stack,
      );
    }

    const envelope = formatErrorEnvelope({
      statusCode: payload.statusCode,
      code: payload.code,
      message: isServerError ? GENERIC_INTERNAL_ERROR_MESSAGE : payload.message,
      details: isServerError ? undefined : payload.details,
      meta: isServerError ? undefined : payload.meta,
      requestId,
    });
    response.status(payload.statusCode).json(envelope);
  }
}
