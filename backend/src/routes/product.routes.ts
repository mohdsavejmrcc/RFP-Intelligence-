import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requireRoles } from '../middleware/authorize';
import { upload } from '../middleware/upload';
import * as productController from '../controllers/product.controller';

const router = Router();

router.use(authenticate);

router.get('/versions', productController.listVersions);
router.get('/capabilities', productController.listCapabilities);
router.get('/source-documents', productController.listSourceDocuments);

router.post(
  '/versions',
  requireRoles('super_admin', 'admin'),
  productController.createVersion
);
router.post(
  '/versions/clone',
  requireRoles('super_admin', 'admin'),
  productController.cloneVersion
);
router.post(
  '/versions/:id/publish',
  requireRoles('super_admin', 'admin'),
  productController.publishVersion
);
router.post(
  '/versions/:id/restore',
  requireRoles('super_admin', 'admin'),
  productController.restoreVersion
);
router.post(
  '/versions/:id/clean',
  requireRoles('super_admin', 'admin'),
  productController.cleanCatalog
);
router.post(
  '/modules',
  requireRoles('super_admin', 'admin'),
  productController.upsertModule
);
router.post(
  '/capabilities',
  requireRoles('super_admin', 'admin'),
  productController.upsertCapability
);
router.delete(
  '/capabilities/:id',
  requireRoles('super_admin', 'admin'),
  productController.deactivateCapability
);
router.post(
  '/import',
  requireRoles('super_admin', 'admin'),
  productController.importCatalog
);
router.post(
  '/process-document',
  requireRoles('super_admin', 'admin'),
  upload.single('file'),
  productController.processDocument
);
router.post(
  '/seed',
  requireRoles('super_admin', 'admin'),
  productController.seedBaseline
);

export default router;
