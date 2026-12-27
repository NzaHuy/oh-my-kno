import { HttpStatus } from '@nestjs/common';
import {
  ERROR_CODES,
  type ErrorCode,
  type ErrorCodeInput,
  type ErrorDetail,
  type ErrorEnvelope,
} from './error-codes';

export interface FormatErrorEnvelopeInput {
  statusCode: number;
  code: ErrorCodeInput;
  message: string;
  requestId: string;
  details?: ErrorDetail[];
  meta?: Record<string, unknown>;
}

export function formatErrorEnvelope(input: FormatErrorEnvelopeInput): ErrorEnvelope {
  const envelope: ErrorEnvelope = {
    statusCode: input.statusCode,
    code: input.code,
    message: input.message,
    requestId: input.requestId,
  };

  if (input.details && input.details.length > 0) {
    envelope.details = input.details;
  }

  if (input.meta && Object.keys(input.meta).length > 0) {
    envelope.meta = input.meta;
  }

  return envelope;
}

export function defaultErrorCodeForStatus(statusCode: number): ErrorCode {
  switch (statusCode) {
    case HttpStatus.BAD_REQUEST:
      return ERROR_CODES.BAD_REQUEST;
    case HttpStatus.UNAUTHORIZED:
      return ERROR_CODES.UNAUTHORIZED;
    case HttpStatus.FORBIDDEN:
      return ERROR_CODES.FORBIDDEN;
    case HttpStatus.NOT_FOUND:
      return ERROR_CODES.NOT_FOUND;
    case HttpStatus.CONFLICT:
      return ERROR_CODES.CONFLICT;
    case HttpStatus.PAYLOAD_TOO_LARGE:
      return ERROR_CODES.PAYLOAD_TOO_LARGE;
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return ERROR_CODES.VALIDATION_ERROR;
    case HttpStatus.TOO_MANY_REQUESTS:
      return ERROR_CODES.RATE_LIMITED;
    default:
      return statusCode >= 500 ? ERROR_CODES.INTERNAL_ERROR : ERROR_CODES.BAD_REQUEST;
  }
}
