import type { RequestHandler } from 'express';
import { hasRecentSignIn, recordAudit } from './audit.service';

const SIGN_IN_WINDOW_MS = 30 * 60_000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Records, for the signed-in user, every successful state-changing request and
 * one SIGN_IN per 30 minutes (the SPA calls /auth/me right after login).
 * Mount after `authenticate`. The action key is the matched route template
 * ("POST /swaps/:id/cancel"), so no request bodies or tokens are stored.
 */
export const auditTrail: RequestHandler = (req, res, next) => {
  res.on('finish', () => {
    const user = req.user;
    if (!user) return;
    const ok = res.statusCode >= 200 && res.statusCode < 400;
    if (!ok) return;
    const actor = {
      userId: user.id,
      actorEmail: user.email,
      actorName: user.fullName,
      ipAddress: req.ip ?? null,
      statusCode: res.statusCode,
    };

    if (req.method === 'GET' && req.baseUrl === '/api/auth' && req.route?.path === '/me') {
      void hasRecentSignIn(user.id, SIGN_IN_WINDOW_MS).then((recent) =>
        recent ? undefined : recordAudit({ ...actor, action: 'SIGN_IN' }),
      );
      return;
    }
    if (SAFE_METHODS.has(req.method)) return;

    const routePath = typeof req.route?.path === 'string' ? req.route.path : '';
    const base = req.baseUrl.replace(/^\/api/, '');
    const entityId = typeof req.params.id === 'string' ? req.params.id : null;
    void recordAudit({
      ...actor,
      action: `${req.method} ${base}${routePath === '/' ? '' : routePath}`,
      entityId,
    });
  });
  next();
};
