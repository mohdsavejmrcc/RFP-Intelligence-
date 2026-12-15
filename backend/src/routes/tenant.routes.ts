import { Router } from 'express';
import { env } from '../config/env';

/**
 * Public tenant-by-code shape expected by tenneo-auth-plugin.
 * v9beta.tenneo.com currently serves the LMS SPA for /api/v1/tenant/*,
 * so local/dev resolves from TENNEO_* env instead.
 */
const router = Router();

router.get('/public/tenants/by-code/:code', (req, res) => {
  const requested = String(req.params.code ?? '').trim();
  const tenantId = env.tenneoTenantId.trim();
  const tenantCode = env.tenneoTenantCode.trim() || tenantId;
  const clientCode = env.tenneoClientId.trim();

  if (!tenantId || !clientCode) {
    res.status(503).json({
      success: false,
      message: 'Tenneo tenant bridge is not configured (TENNEO_TENANT_ID / TENNEO_CLIENT_ID).',
    });
    return;
  }

  const allowed = new Set(
    [tenantCode, tenantId].map((v) => v.toLowerCase()).filter(Boolean),
  );
  if (!allowed.has(requested.toLowerCase())) {
    res.status(404).json({
      success: false,
      message: `Unknown tenant code: ${requested}`,
    });
    return;
  }

  res.json({
    success: true,
    data: {
      id: tenantId,
      clientCode,
      code: tenantCode || tenantId,
    },
  });
});

export default router;
