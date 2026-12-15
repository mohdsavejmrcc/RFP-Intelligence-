import { Router } from 'express';
import * as actionItemController from '../controllers/actionItem.controller';
import { authenticate } from '../middleware/authenticate';
import { requirePermissions } from '../middleware/authorize';
import { upload } from '../middleware/upload';
import { PERMISSIONS } from '../constants/roles';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions(PERMISSIONS.ACTION_ITEMS_READ),
  actionItemController.list
);
router.post(
  '/',
  requirePermissions(PERMISSIONS.ACTION_ITEMS_MANAGE),
  actionItemController.create
);
router.patch(
  '/:id',
  requirePermissions(PERMISSIONS.ACTION_ITEMS_MANAGE),
  actionItemController.update
);
router.post(
  '/:id/evidence',
  requirePermissions(PERMISSIONS.ACTION_ITEMS_MANAGE),
  upload.single('file'),
  actionItemController.addEvidence
);

export default router;
