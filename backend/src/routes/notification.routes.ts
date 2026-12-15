import { Router } from 'express';
import * as workspaceUserController from '../controllers/workspaceUser.controller';
import { authenticate } from '../middleware/authenticate';

const router = Router();
router.use(authenticate);

router.get('/', workspaceUserController.listNotifications);
router.patch('/:id/read', workspaceUserController.markNotificationRead);
router.post('/read-all', workspaceUserController.markAllRead);
router.delete('/:id', workspaceUserController.deleteNotification);

export default router;
