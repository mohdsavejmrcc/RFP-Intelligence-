import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { ApiError } from '../utils/ApiError';
import { env } from '../config/env';

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof ZodError) {
    const flat = err.flatten();
    const fieldMessages = Object.entries(flat.fieldErrors).flatMap(([field, msgs]) =>
      (msgs || []).map((msg) => `${field}: ${msg}`)
    );
    const formMessages = flat.formErrors || [];
    const message =
      [...fieldMessages, ...formMessages].join(' · ') || 'Validation failed';
    return res.status(400).json({
      success: false,
      message,
      code: 'VALIDATION_ERROR',
      details: flat,
    });
  }

  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      code: err.code,
      details: err.details,
    });
  }

  console.error('[UnhandledError]', err);

  return res.status(500).json({
    success: false,
    message: env.isProd ? 'Internal server error' : String(err),
    code: 'INTERNAL_ERROR',
  });
}
