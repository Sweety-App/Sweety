import { DatabaseError } from 'pg';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly fieldErrors?: Record<string, string>;
  readonly retryAfterSeconds?: number;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    fieldErrors?: Record<string, string>,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.fieldErrors = fieldErrors;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isPgError(error: unknown, pgCode?: string): error is DatabaseError {
  if (!(error instanceof DatabaseError)) return false;
  return pgCode ? error.code === pgCode : true;
}

export function mapPgError(
  error: unknown,
  uniqueConstraintMap: Record<
    string,
    { code?: string; message: string; fieldErrors?: Record<string, string> }
  > = {},
): never {
  if (error instanceof AppError) {
    throw error;
  }

  if (error instanceof DatabaseError) {
    if (error.code === '23505') {
      const mapped = error.constraint ? uniqueConstraintMap[error.constraint] : undefined;
      throw new AppError(
        409,
        mapped?.code ?? 'CONFLICT',
        mapped?.message ?? 'A conflicting record already exists.',
        mapped?.fieldErrors,
      );
    }
    if (error.code === '23503') {
      throw new AppError(400, 'INVALID_REFERENCE', 'Referenced resource does not exist.');
    }
    if (error.code === '23514') {
      throw new AppError(400, 'CONSTRAINT_VIOLATION', 'Request violates data constraints.');
    }
    if (error.code === '22P02') {
      throw new AppError(400, 'INVALID_IDENTIFIER', 'Malformed identifier or input format.');
    }
    if (error.code === '40001' || error.code === '40P01') {
      throw new AppError(409, 'TRANSACTION_CONFLICT', 'Concurrent update conflict. Please retry.');
    }
  }

  throw error;
}
