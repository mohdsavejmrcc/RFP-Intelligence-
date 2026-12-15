import { Router } from 'express';
import * as userController from '../controllers/user.controller';
import { authenticate } from '../middleware/authenticate';
import { requirePermissions } from '../middleware/authorize';
import { PERMISSIONS } from '../constants/roles';

const router = Router();

router.use(authenticate);

router.get(
  '/',
  requirePermissions(PERMISSIONS.USERS_READ),
  userController.listUsers
);
router.post(
  '/',
  requirePermissions(PERMISSIONS.USERS_MANAGE),
  userController.createUser
);
router.get(
  '/:id',
  requirePermissions(PERMISSIONS.USERS_READ),
  userController.getUser
);
router.patch(
  '/:id',
  requirePermissions(PERMISSIONS.USERS_MANAGE),
  userController.updateUser
);
router.delete(
  '/:id',
  requirePermissions(PERMISSIONS.USERS_MANAGE),
  userController.deleteUser
);

export default router;
