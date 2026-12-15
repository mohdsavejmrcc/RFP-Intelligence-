import { Router } from 'express';
import authRoutes from './auth.routes';
import userRoutes from './user.routes';
import adminRoutes from './admin.routes';
import documentRoutes from './document.routes';
import chatRoutes from './chat.routes';
import rfpRoutes from './rfp.routes';
import requirementRoutes from './requirement.routes';
import actionItemRoutes from './actionItem.routes';
import meRoutes from './me.routes';
import notificationRoutes from './notification.routes';
import productRoutes from './product.routes';
import tenantRoutes from './tenant.routes';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({
    success: true,
    message: 'API healthy',
    data: {
      status: 'ok',
      phase: 10,
      timestamp: new Date().toISOString(),
    },
  });
});

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/users/me', meRoutes);
router.use('/admin', adminRoutes);
router.use('/documents', documentRoutes);
router.use('/chat', chatRoutes);
router.use('/rfps', rfpRoutes);
router.use('/requirements', requirementRoutes);
router.use('/action-items', actionItemRoutes);
router.use('/notifications', notificationRoutes);
router.use('/product', productRoutes);
router.use('/tenant', tenantRoutes);

export default router;
