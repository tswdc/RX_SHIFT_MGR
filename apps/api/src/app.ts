import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { logger } from './lib/logger';
import { fetchGraphProfile } from './lib/msal';
import type { ProfileFetcher } from './modules/auth/directoryProfile';
import { prisma } from './lib/prisma';
import { authenticate } from './middleware/authenticate';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { requireTerms } from './middleware/requireTerms';
import { authRouter } from './modules/auth/auth.routes';
import {
  mailConsentRouter,
  publicMailConsentRouter,
} from './modules/mail-consent/mailConsent.routes';
import { createEntraTokenVerifier, type TokenVerifier } from './modules/auth/tokenVerifier';
import { cronRouter } from './jobs/cron.routes';
import { auditTrail } from './modules/audit/audit.middleware';
import { auditRouter } from './modules/audit/audit.routes';
import { analyticsRouter } from './modules/analytics/analytics.routes';
import { assignmentsRouter } from './modules/assignments/assignments.routes';
import { personnelRouter } from './modules/personnel/personnel.routes';
import { schedulerRouter } from './modules/scheduler/scheduler.routes';
import { shiftTagsRouter } from './modules/shift-tags/shiftTags.routes';
import { shiftsRouter } from './modules/shifts/shifts.routes';
import { publicSwapsRouter, swapsRouter } from './modules/swaps/swaps.routes';

export interface AppDependencies {
  /** Override Entra ID token verification (tests). */
  verifyToken?: TokenVerifier;
  /** Override the Graph /me lookup used for the department check (tests). */
  fetchProfile?: ProfileFetcher;
  /** Override AZURE_AD_ALLOWED_PATTERN (tests). */
  allowedPattern?: RegExp | undefined;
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
  // The SPA signs in through Microsoft Entra ID (MSAL fetches from login.microsoftonline.com).
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'connect-src': ["'self'", 'https://login.microsoftonline.com'],
          'img-src': ["'self'", 'data:', 'blob:'],
        },
      },
    }),
  );
  app.use(
    cors({
      origin: [env.APP_BASE_URL, ...env.CORS_ALLOWED_ORIGINS],
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(
    pinoHttp({
      logger,
      // The cron secret may travel in the query string: never write it to the logs.
      serializers: {
        req: (req: { url?: string; [k: string]: unknown }) => ({
          ...req,
          url: req.url?.replace(/([?&]key=)[^&]*/i, '$1[redacted]'),
        }),
      },
    }),
  );

  app.get('/api/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok' });
  });

  // Scheduled-job triggers for hosts that cannot run node-cron (guarded by CRON_SECRET).
  app.use('/api/cron', cronRouter);

  // Email-link swap responses: no sign-in, so a tighter limit against token guessing.
  app.use(
    '/api/public/swaps',
    rateLimit({
      windowMs: 15 * 60_000,
      limit: 30,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    }),
    publicSwapsRouter,
  );

  // Microsoft redirects the browser here after mailbox consent (no bearer token).
  app.use(
    '/api/mail-consent/callback',
    rateLimit({
      windowMs: 15 * 60_000,
      limit: 30,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    }),
    publicMailConsentRouter,
  );

  const api = express.Router();
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: env.API_RATE_LIMIT_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
    }),
  );
  api.use(
    authenticate(verifyToken, {
      autoProvision: env.AZURE_AD_AUTO_PROVISION,
      profileGate: {
        fetchProfile: deps.fetchProfile ?? fetchGraphProfile,
        allowedPattern: deps.allowedPattern ?? env.AZURE_AD_ALLOWED_PATTERN,
        refreshMs: env.PROFILE_REFRESH_HOURS * 3_600_000,
      },
    }),
  );
  api.use(auditTrail);
  api.use('/auth', authRouter);
  api.use(requireTerms);
  api.use('/personnel', personnelRouter);
  api.use('/shift-tags', shiftTagsRouter);
  api.use('/shifts', shiftsRouter);
  api.use('/assignments', assignmentsRouter);
  api.use('/scheduler', schedulerRouter);
  api.use('/swaps', swapsRouter);
  api.use('/analytics', analyticsRouter);
  api.use('/audit', auditRouter);
  api.use('/mail-consent', mailConsentRouter);

  app.use('/api', api);

  // Single-process hosting (e.g. Plesk/Passenger): serve the built web app from
  // the API when apps/web/dist exists. Behind a reverse proxy that serves the
  // static files itself, the directory is simply absent and this is skipped.
  const webDist = resolveWebDist();
  if (webDist) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api(\/|$)).*/, (_req, res, next) => {
      res.sendFile(path.join(webDist, 'index.html'), (err) => err && next(err));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

function resolveWebDist(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.WEB_DIST_DIR,
    path.resolve(here, '../../web/dist'), // apps/api/dist -> apps/web/dist
    path.resolve(here, '../../../web/dist'), // apps/api/src/app.ts (dev)
  ];
  return candidates.find((dir): dir is string => !!dir && existsSync(path.join(dir, 'index.html')));
}
