import { Request, Response } from 'express';
import * as adminService from '../services/admin.service';
import { writeAuditLog } from '../services/audit.service';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/response';
import {
  auditLogsQuerySchema,
  updateAiConfigSchema,
} from '../validators/admin.validators';

export const getDashboard = asyncHandler(async (_req: Request, res: Response) => {
  const data = await adminService.getAdminDashboard();
  return sendSuccess(res, data);
});

export const getSystemHealth = asyncHandler(async (_req: Request, res: Response) => {
  const data = await adminService.getSystemHealth();
  return sendSuccess(res, data);
});

export const getAuditLogs = asyncHandler(async (req: Request, res: Response) => {
  const query = auditLogsQuerySchema.parse(req.query);
  const result = await adminService.listAuditLogs(query);
  return sendPaginated(res, result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
  });
});

export const getAiConfig = asyncHandler(async (_req: Request, res: Response) => {
  const config = await adminService.getAiConfig();
  return sendSuccess(res, { config });
});

export const updateAiConfig = asyncHandler(async (req: Request, res: Response) => {
  const body = updateAiConfigSchema.parse(req.body);
  const config = await adminService.updateAiConfig(req.user!.id, body);

  await writeAuditLog({
    action: 'ai_config.update',
    resourceType: 'ai_configuration',
    resourceId: config.id,
    actorId: req.user!.id,
    metadata: body,
    req,
  });

  return sendSuccess(res, { config }, 'AI configuration updated');
});

export const getProcessingJobs = asyncHandler(async (req: Request, res: Response) => {
  const page = req.query.page ? Number(req.query.page) : 1;
  const limit = req.query.limit ? Number(req.query.limit) : 20;
  const status = req.query.status as string | undefined;
  const result = await adminService.listProcessingJobs({ page, limit, status });
  return sendPaginated(res, result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
  });
});
