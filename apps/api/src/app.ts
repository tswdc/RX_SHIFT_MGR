import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { logger } from './lib/logger';
import { prisma } from './lib/prisma';
import { authenticate } from './middleware/authenticate';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './modules/auth/auth.routes';
import { createEntraTokenVerifier, type TokenVerifier } from './modules/auth/tokenVerifier';
import { personnelRouter } from './modules/personnel/personnel.routes';

export interface AppDependencies {
  /** Override Entra ID token verification (tests). */
  verifyToken?: TokenVerifier;
}

export function createApp(deps: AppDependencies = {}): Express {
  const app = express();

  const verifyToken =
    deps.verifyToken ??
    createEntraTokenVerifier({
      tenantId: env.AZURE_AD_TENANT_ID,
      audiences: [env.AZURE_AD_API_AUDIENCE, env.AZURE_AD_API_CLIENT_ID],
      requiredScope: env.AZURE_AD_API_SCOPE,
    });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: [env.APP_BASE_URL, ...env.CORS_ALLOWED_ORIGINS],
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(pinoHttp({ logger }));

  app.get('/api/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: env.API_RATE_LIMIT_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    }),
  );
  api.use(authenticate(verifyToken, { autoProvision: env.AZURE_AD_AUTO_PROVISION }));
  api.use('/auth', authRouter);
  api.use('/personnel', personnelRouter);
  // Phase 3: /shift-tags, /shifts, /assignments, /scheduler, /swaps, /analytics.

  app.use('/api', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
