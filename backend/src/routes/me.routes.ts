import { Router } from 'express';
import * as workspaceUserController from '../controllers/workspaceUser.controller';
import { authenticate } from '../middleware/authenticate';
import { avatarUpload } from '../middleware/upload';

const router = Router();
router.use(authenticate);

router.get('/workspace', workspaceUserController.getWorkspaceBootstrap);
router.get('/profile', workspaceUserController.getProfile);
router.patch('/profile', workspaceUserController.updateProfile);
router.post(
  '/avatar',
  avatarUpload.single('file'),
  workspaceUserController.uploadAvatar
);
router.delete('/avatar', workspaceUserController.deleteAvatar);
router.get('/avatar/file', workspaceUserController.getAvatarFile);

router.get('/preferences', workspaceUserController.getPreferences);
router.patch('/preferences', workspaceUserController.updatePreferences);

router.post('/change-password', workspaceUserController.changePassword);

export default router;
