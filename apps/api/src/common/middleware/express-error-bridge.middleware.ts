import { HttpStatus } from '@nestjs/common';
import { type NextFunction, type Response } from 'express';
import { ERROR_CODES } from '../errors/error-codes';
import { formatErrorEnvelope } from '../errors/format-error-envelope';
import { getOrCreateRequestId, type RequestWithId } from './request-id.middleware';

interface BodyParserError {
  type?: unknown;
}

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

  if (errorType === 'entity.parse.failed') {
    const requestId = getOrCreateRequestId(req, res);
    res.status(HttpStatus.BAD_REQUEST).json(
      formatErrorEnvelope({
        statusCode: HttpStatus.BAD_REQUEST,
        code: ERROR_CODES.BAD_REQUEST,
        message: 'Malformed JSON request body.',
        requestId,
      }),
    );
    return;
  }

  if (errorType === 'entity.too.large') {
    const requestId = getOrCreateRequestId(req, res);
    res.status(HttpStatus.PAYLOAD_TOO_LARGE).json(
      formatErrorEnvelope({
        statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        code: ERROR_CODES.PAYLOAD_TOO_LARGE,
        message: 'Request payload exceeds the 5 MB limit.',
        requestId,
      }),
    );
    return;
  }

  next(err);
}
