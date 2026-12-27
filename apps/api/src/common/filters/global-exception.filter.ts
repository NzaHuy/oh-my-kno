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
import { ERROR_CODES } from '../errors/error-codes';
import { defaultErrorCodeForStatus, formatErrorEnvelope } from '../errors/format-error-envelope';
import { getOrCreateRequestId, type RequestWithId } from '../middleware/request-id.middleware';
import { mapZodIssuesToDetails } from '../pipes/zod-validation.pipe';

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
      const statusCode = exception.getStatus();
      if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(
          `[${requestId}] ${request.method} ${request.originalUrl} -> ${statusCode} ${exception.code}`,
          exception.stack,
        );
      }

      const envelope = formatErrorEnvelope({
        statusCode,
        code: exception.code,
        message:
          statusCode >= HttpStatus.INTERNAL_SERVER_ERROR
            ? GENERIC_INTERNAL_ERROR_MESSAGE
            : exception.message,
        details: exception.details,
        meta: exception.meta,
        requestId,
      });
      response.status(statusCode).json(envelope);
      return;
    }

    if (exception instanceof ZodValidationException) {
      const envelope = formatErrorEnvelope({
        statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
        code: ERROR_CODES.VALIDATION_ERROR,
        message: 'Validation failed.',
        details: mapZodIssuesToDetails(exception.getZodError()),
        requestId,
      });
      response.status(HttpStatus.UNPROCESSABLE_ENTITY).json(envelope);
      return;
    }

    if (exception instanceof ThrottlerException) {
      this.logger.warn(
        `[${requestId}] Rate limit exceeded: ${request.ip ?? 'unknown'} ${request.method} ${request.originalUrl}`,
      );
      const envelope = formatErrorEnvelope({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: ERROR_CODES.RATE_LIMITED,
        message: 'Too many requests. Please try again later.',
        requestId,
      });
      response.status(HttpStatus.TOO_MANY_REQUESTS).json(envelope);
      return;
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const code = defaultErrorCodeForStatus(statusCode);
      const message =
        statusCode >= HttpStatus.INTERNAL_SERVER_ERROR
          ? GENERIC_INTERNAL_ERROR_MESSAGE
          : extractHttpExceptionMessage(exception);

      if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(
          `[${requestId}] ${request.method} ${request.originalUrl} -> ${statusCode} ${code}`,
          exception.stack,
        );
      }

      const envelope = formatErrorEnvelope({
        statusCode,
        code,
        message,
        requestId,
      });
      response.status(statusCode).json(envelope);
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
}
