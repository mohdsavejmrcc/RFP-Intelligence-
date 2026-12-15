import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import mongoSanitize from 'express-mongo-sanitize';
import { env } from './config/env';
import routes from './routes';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requestId } from './middleware/requestId';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(requestId);
  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin.split(',').map((o) => o.trim()),
      credentials: true,
    })
  );
  app.use(morgan(env.isProd ? 'combined' : 'dev'));
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  app.use(mongoSanitize());

  // Local UI polling (RFP status, product context) easily exceeds a tight global
  // cap; keep production protection but never lock users out of sign-in.
  app.use(
    rateLimit({
      windowMs: env.rateLimitWindowMs,
      max: env.isProd ? env.rateLimitMax : Math.max(env.rateLimitMax, 5000),
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) =>
        /\/auth\/(login|refresh|tenneo\/session|me)$/.test(req.path) ||
        req.path === '/health' ||
        req.path.endsWith('/health'),
      message: {
        success: false,
        message: 'Too many requests, please try again later',
        code: 'RATE_LIMIT',
      },
    })
  );

  app.use(env.apiPrefix, routes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
