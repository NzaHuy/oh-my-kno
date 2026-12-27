import { HttpStatus } from '@nestjs/common';
import { type NextFunction, type Response } from 'express';
import { ERROR_CODES, type ErrorCodeInput } from '../errors/error-codes';
import { formatErrorEnvelope } from '../errors/format-error-envelope';
import { getOrCreateRequestId, type RequestWithId } from './request-id.middleware';

export const MAX_JSON_BODY_SIZE_MB = 5;
export const MAX_JSON_BODY_SIZE = `${MAX_JSON_BODY_SIZE_MB}mb`;

interface BodyParserError {
  type?: unknown;
}

const BODY_PARSER_ERROR_MAP: Record<
  string,
  { statusCode: number; code: ErrorCodeInput; message: string }
> = {
  'entity.parse.failed': {
    statusCode: HttpStatus.BAD_REQUEST,
    code: ERROR_CODES.BAD_REQUEST,
    message: 'Malformed JSON request body.',
  },
  'entity.too.large': {
    statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
    code: ERROR_CODES.PAYLOAD_TOO_LARGE,
    message: `Request payload exceeds the ${MAX_JSON_BODY_SIZE_MB} MB limit.`,
  },
  'charset.unsupported': {
    statusCode: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    code: 'UNSUPPORTED_MEDIA_TYPE',
    message: 'Unsupported request charset.',
  },
  'encoding.unsupported': {
    statusCode: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
    code: 'UNSUPPORTED_MEDIA_TYPE',
    message: 'Unsupported content encoding.',
  },
  'request.aborted': {
    statusCode: HttpStatus.BAD_REQUEST,
    code: ERROR_CODES.BAD_REQUEST,
    message: 'Request body was aborted before completion.',
  },
};

export function expressErrorBridgeMiddleware(
  err: unknown,
  req: RequestWithId,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const errorType =
    typeof err === 'object' && err !== null ? (err as BodyParserError).type : undefined;
  const mapping = typeof errorType === 'string' ? BODY_PARSER_ERROR_MAP[errorType] : undefined;

  if (mapping) {
    const requestId = getOrCreateRequestId(req, res);
    res.status(mapping.statusCode).json(
      formatErrorEnvelope({
        statusCode: mapping.statusCode,
        code: mapping.code,
        message: mapping.message,
        requestId,
      }),
    );
    return;
  }

  next(err);
}
