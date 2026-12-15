import { Router } from 'express';
import * as rfpController from '../controllers/rfp.controller';
import { authenticate } from '../middleware/authenticate';
import { requirePermissions } from '../middleware/authorize';
import { upload } from '../middleware/upload';
import { PERMISSIONS } from '../constants/roles';

const router = Router();
router.use(authenticate);

router.get('/', requirePermissions(PERMISSIONS.RFPS_READ), rfpController.listRfps);
router.post(
  '/upload',
  requirePermissions(PERMISSIONS.RFPS_CREATE),
  upload.single('file'),
  rfpController.uploadRfp
);
router.get('/gaps', requirePermissions(PERMISSIONS.COMPLIANCE_READ), rfpController.getGaps);
router.post(
  '/gaps/actions',
  requirePermissions(PERMISSIONS.ACTION_ITEMS_MANAGE),
  rfpController.createGapAction
);

router.get('/:id', requirePermissions(PERMISSIONS.RFPS_READ), rfpController.getRfp);
router.post(
  '/:id/analyze',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  rfpController.analyzeRfp
);
router.get(
  '/:id/pointers',
  requirePermissions(PERMISSIONS.RFPS_READ),
  rfpController.listPointers
);
router.post(
  '/:id/pointers',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  rfpController.createPointer
);
router.patch(
  '/:id/pointers/:pointerId',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  rfpController.updatePointer
);
router.delete(
  '/:id/pointers/:pointerId',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  rfpController.deletePointer
);
router.post(
  '/:id/reprocess',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  rfpController.reprocessPointers
);
router.post(
  '/:id/confirm-match',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  rfpController.confirmMatch
);
router.get(
  '/:id/requirements',
  requirePermissions(PERMISSIONS.RFPS_READ),
  rfpController.getRequirements
);
router.get(
  '/:id/summary',
  requirePermissions(PERMISSIONS.COMPLIANCE_READ),
  rfpController.getSummary
);
router.get(
  '/:id/compliance-report',
  requirePermissions(PERMISSIONS.REPORTS_EXPORT),
  rfpController.getComplianceReport
);
router.get(
  '/:id/gap-review',
  requirePermissions(PERMISSIONS.REPORTS_EXPORT),
  rfpController.getGapReview
);
router.post(
  '/:id/gap-review/import',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  upload.single('file'),
  rfpController.importGapReview
);
router.post(
  '/:id/rematch-gaps',
  requirePermissions(PERMISSIONS.RFPS_ANALYZE),
  rfpController.rematchGaps
);

export default router;
