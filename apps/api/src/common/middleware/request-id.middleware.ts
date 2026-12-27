import { randomUUID } from 'node:crypto';
import { type NextFunction, type Request, type Response } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';

export interface RequestWithId extends Request {
  requestId?: string;
}

export function generateRequestId(): string {
  return `req_${randomUUID()}`;
}

export function getOrCreateRequestId(req: RequestWithId, res: Response): string {
  if (req.requestId && req.requestId.length > 0) {
    return req.requestId;
  }

  const requestId = generateRequestId();
  req.requestId = requestId;
  if (!res.headersSent) {
    res.setHeader(REQUEST_ID_HEADER, requestId);
  }
  return requestId;
}

export function requestIdMiddleware(req: RequestWithId, res: Response, next: NextFunction): void {
  const requestId = generateRequestId();
  req.requestId = requestId;
  res.setHeader(REQUEST_ID_HEADER, requestId);
  next();
}
