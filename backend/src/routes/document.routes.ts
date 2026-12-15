import { Router } from 'express';
import * as documentController from '../controllers/document.controller';
import { authenticate } from '../middleware/authenticate';
import { requirePermissions } from '../middleware/authorize';
import { upload } from '../middleware/upload';
import { PERMISSIONS } from '../constants/roles';

const router = Router();

router.use(authenticate);

router.get(
  '/categories',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.listCategories
);

router.get(
  '/processing/summary',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.getProcessingSummary
);

router.get(
  '/folders',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.listFolders
);

router.post(
  '/folders',
  requirePermissions(PERMISSIONS.DOCUMENTS_UPLOAD),
  documentController.createFolder
);

router.post(
  '/upload',
  requirePermissions(PERMISSIONS.DOCUMENTS_UPLOAD),
  upload.array('files', 20),
  documentController.uploadDocuments
);

router.post(
  '/bulk-delete',
  requirePermissions(PERMISSIONS.DOCUMENTS_DELETE),
  documentController.bulkDelete
);

router.get(
  '/',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.listDocuments
);

router.get(
  '/:id',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.getDocument
);

router.get(
  '/:id/status',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.getDocumentStatus
);

router.get(
  '/:id/versions',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.getVersions
);

router.get(
  '/:id/preview',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.previewDocument
);

router.get(
  '/:id/download',
  requirePermissions(PERMISSIONS.DOCUMENTS_READ),
  documentController.downloadDocument
);

router.post(
  '/:id/replace',
  requirePermissions(PERMISSIONS.DOCUMENTS_UPLOAD),
  upload.single('file'),
  documentController.replaceDocument
);

router.post(
  '/:id/reprocess',
  requirePermissions(PERMISSIONS.DOCUMENTS_PROCESS),
  documentController.reprocessDocument
);

router.delete(
  '/:id',
  requirePermissions(PERMISSIONS.DOCUMENTS_DELETE),
  documentController.deleteDocument
);

export default router;
