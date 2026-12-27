import { HttpException, HttpStatus } from '@nestjs/common';
import { type ErrorCode, type ErrorDetail } from './error-codes';

export interface AppExceptionOptions {
  statusCode: HttpStatus | number;
  code: ErrorCode | (string & {});
  message: string;
  details?: ErrorDetail[];
  meta?: Record<string, unknown>;
}

export class AppException extends HttpException {
  readonly code: ErrorCode | (string & {});
  readonly details?: ErrorDetail[];
  readonly meta?: Record<string, unknown>;

  constructor(options: AppExceptionOptions) {
    super(
      {
        statusCode: options.statusCode,
        code: options.code,
        message: options.message,
      },
      options.statusCode,
    );
    this.code = options.code;
    if (options.details && options.details.length > 0) {
      this.details = options.details;
    }
    if (options.meta && Object.keys(options.meta).length > 0) {
      this.meta = options.meta;
    }
  }
}
