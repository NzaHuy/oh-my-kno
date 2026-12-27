import { HttpStatus } from '@nestjs/common';
import { createZodValidationPipe } from 'nestjs-zod';
import { ZodError } from 'zod';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES, type ErrorDetail } from '../errors/error-codes';

export function mapZodIssuesToDetails(error: unknown): ErrorDetail[] {
  if (!(error instanceof ZodError)) {
    return [];
  }

  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.map(String).join('.') : '_root',
    code: issue.code.toUpperCase(),
    message: issue.message,
  }));
}

export function createValidationExceptionFromZodError(error: unknown): AppException {
  return new AppException({
    statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
    code: ERROR_CODES.VALIDATION_ERROR,
    message: 'Validation failed.',
    details: mapZodIssuesToDetails(error),
  });
}

export const AppZodValidationPipe = createZodValidationPipe({
  createValidationException: createValidationExceptionFromZodError,
});
