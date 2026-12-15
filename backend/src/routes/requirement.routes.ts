import { Router } from 'express';
import * as rfpController from '../controllers/rfp.controller';
import { authenticate } from '../middleware/authenticate';
import { requirePermissions } from '../middleware/authorize';
import { PERMISSIONS } from '../constants/roles';

const router = Router();
router.use(authenticate);

router.get(
  '/:id',
  requirePermissions(PERMISSIONS.COMPLIANCE_READ),
  rfpController.getRequirement
);
router.get(
  '/:id/evidence',
  requirePermissions(PERMISSIONS.COMPLIANCE_READ),
  rfpController.getEvidence
);
router.patch(
  '/:id/assessment',
  requirePermissions(PERMISSIONS.COMPLIANCE_OVERRIDE),
  rfpController.overrideAssessment
);
router.post(
  '/:id/reassess',
  requirePermissions(PERMISSIONS.COMPLIANCE_REVIEW),
  rfpController.reassess
);

export default router;
