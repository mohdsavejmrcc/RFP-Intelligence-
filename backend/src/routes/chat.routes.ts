import { Router } from 'express';
import * as chatController from '../controllers/chat.controller';
import { authenticate } from '../middleware/authenticate';
import { requirePermissions } from '../middleware/authorize';
import { PERMISSIONS } from '../constants/roles';

const router = Router();
router.use(authenticate);
router.use(requirePermissions(PERMISSIONS.CHAT_USE));

router.post('/', chatController.ask);
router.get('/suggested', chatController.suggested);
router.get('/search', chatController.searchConversations);
router.get('/conversations', chatController.listConversations);
router.post('/conversations', chatController.createConversation);
router.get('/conversations/:id', chatController.getConversation);
router.patch('/conversations/:id', chatController.updateConversation);
router.post('/conversations/:id/pin', chatController.pinConversation);
router.post('/conversations/:id/archive', chatController.archiveConversation);
router.post('/conversations/:id/restore', chatController.restoreConversation);
router.delete('/conversations/:id', chatController.deleteConversation);
router.get('/conversations/:id/export', chatController.exportConversation);

export default router;
