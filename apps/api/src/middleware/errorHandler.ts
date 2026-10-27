import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { ApiErrorBody } from '@rx/shared';
import { MulterError } from 'multer';
import { AppError, notFound } from '../lib/errors';
import { Prisma } from '../generated/prisma/client';

interface DriverCause {
  originalCode?: string;
  originalMessage?: string;
}

function driverCause(error: Prisma.PrismaClientKnownRequestError): DriverCause | undefined {
  const meta = error.meta as { driverAdapterError?: { cause?: DriverCause } } | undefined;
  return meta?.driverAdapterError?.cause;
}

/** Translate database errors (including our rule-enforcing triggers) into HTTP errors. */
function fromPrismaError(error: Prisma.PrismaClientKnownRequestError): AppError | undefined {
  const cause = driverCause(error);
  switch (error.code) {
    case 'P2002':
      return new AppError(
        409,
        'ALREADY_EXISTS',
        'A record with the same unique value already exists',
        {
          constraint: cause?.originalMessage,
        },
      );
    case 'P2025':
      return notFound();
    case 'P2003':
      return new AppError(409, 'IN_USE', 'The record is referenced by other records');
  }
  if (cause?.originalCode === '23514') {
    // Check constraints and the business-rule triggers in the init migration.
    return new AppError(
      409,
      'RULE_VIOLATION',
      cause.originalMessage ?? 'A business rule was violated',
    );
  }
  return undefined;
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`No route for ${req.method} ${req.path}`));
};

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  let appError: AppError | undefined;

  if (err instanceof AppError) appError = err;
  else if (err instanceof Prisma.PrismaClientKnownRequestError) appError = fromPrismaError(err);
  else if (err instanceof MulterError) {
    appError =
      err.code === 'LIMIT_FILE_SIZE'
        ? new AppError(413, 'FILE_TOO_LARGE', 'The uploaded file is too large')
        : new AppError(400, 'UPLOAD_FAILED', err.message);
  } else if (err instanceof SyntaxError && 'body' in err) {
    appError = new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }

  if (!appError) {
    req.log.error({ err }, 'Unhandled error');
    appError = new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  } else if (appError.status >= 500) {
    req.log.error({ err }, appError.message);
  }

  const body: ApiErrorBody = {
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined && { details: appError.details }),
    },
  };
  res.status(appError.status).json(body);
};
