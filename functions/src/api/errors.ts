/**
 * The error envelope (05 §5.4).
 *
 * The closed set of codes is the contract; the app switches on `code` and never
 * on `message`. Nothing here may emit HTML — Express's default error page would
 * reach the phone as an unparseable body on the one code path that matters
 * least and is hit most.
 */

import type { Request, Response, NextFunction } from 'express';
import type { ApiErrorCode, ApiErrorResponse } from '@holo/shared';

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  NOT_FOUND: 404,
  BAD_REQUEST: 400,
  INTERNAL: 500,
};

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    message: string,
    /** Logged, never sent: the client must not learn why something is hidden. */
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get status(): number {
    return STATUS_BY_CODE[this.code];
  }

  toBody(): ApiErrorResponse {
    return { error: { code: this.code, message: this.message } };
  }
}

/**
 * A draft or unpublished entity is reported exactly like one that does not
 * exist: the API does not reveal that it exists (05 §5.4).
 */
export function notFound(message = 'Not found'): ApiError {
  return new ApiError('NOT_FOUND', message);
}

export function badRequest(message: string): ApiError {
  return new ApiError('BAD_REQUEST', message);
}

export function sendError(res: Response, error: ApiError): void {
  res.status(error.status).type('application/json').json(error.toBody());
}

/** Wraps an async handler so a rejection reaches the error middleware. */
export function asyncHandler(
  handler: (req: Request, res: Response) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

/** Last route: an unknown path is a 404 in the contract's own envelope. */
export function notFoundHandler(_req: Request, res: Response): void {
  sendError(res, notFound('No such endpoint'));
}

/**
 * Turns anything thrown into the documented envelope.
 *
 * An unexpected error is logged with its detail and answered with a generic
 * `INTERNAL`: the phone gets a code it can switch on, and the stack stays in
 * the emulator log where it is useful.
 */
export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (res.headersSent) return;

  if (error instanceof ApiError) {
    if (error.code === 'INTERNAL') console.error('[api] internal error', error.detail ?? error);
    sendError(res, error);
    return;
  }

  console.error('[api] unhandled error', error);
  sendError(res, new ApiError('INTERNAL', 'Internal error'));
}
