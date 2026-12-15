import { Router } from 'express';
import * as adminController from '../controllers/admin.controller';
import { authenticate } from '../middleware/authenticate';
import { requirePermissions, requireRoles } from '../middleware/authorize';
import { PERMISSIONS } from '../constants/roles';

const router = Router();

router.use(authenticate);

router.get(
  '/dashboard',
  requirePermissions(PERMISSIONS.ANALYTICS_READ),
  adminController.getDashboard
);

router.get('/system-health', requireRoles('super_admin', 'admin'), adminController.getSystemHealth);

router.get(
  '/audit-logs',
  requirePermissions(PERMISSIONS.AUDIT_READ),
  adminController.getAuditLogs
);

router.get(
  '/ai-config',
  requirePermissions(PERMISSIONS.AI_CONFIG_MANAGE),
  adminController.getAiConfig
);

router.patch(
  '/ai-config',
  requirePermissions(PERMISSIONS.AI_CONFIG_MANAGE),
  adminController.updateAiConfig
);

router.get(
  '/processing-jobs',
  requirePermissions(PERMISSIONS.DOCUMENTS_PROCESS),
  adminController.getProcessingJobs
);

export default router;
