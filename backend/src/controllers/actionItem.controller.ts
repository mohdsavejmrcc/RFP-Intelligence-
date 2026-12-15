import { Request, Response } from 'express';
import { z } from 'zod';
import * as actionItemService from '../services/actionItem.service';
import { asyncHandler } from '../utils/asyncHandler';
import { sendPaginated, sendSuccess } from '../utils/response';
import { ApiError } from '../utils/ApiError';

export const list = asyncHandler(async (req: Request, res: Response) => {
  const query = z
    .object({
      status: z.string().optional(),
      rfpId: z.string().optional(),
      page: z.coerce.number().optional(),
      limit: z.coerce.number().optional(),
    })
    .parse(req.query);
  const result = await actionItemService.listActionItems(req.user!, query);
  return sendPaginated(res, result.items, {
    page: result.page,
    limit: result.limit,
    total: result.total,
  });
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      title: z.string().min(2),
      description: z.string().min(2),
      rfpId: z.string().optional(),
      requirementId: z.string().optional(),
      assignedTo: z.string().optional(),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      dueDate: z.string().optional(),
    })
    .parse(req.body);
  const item = await actionItemService.createActionItem(req.user!, body);
  return sendSuccess(res, { item }, 'Action item created', 201);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  const body = z
    .object({
      title: z.string().optional(),
      description: z.string().optional(),
      assignedTo: z.string().nullable().optional(),
      priority: z.enum(['critical', 'high', 'medium', 'low']).optional(),
      dueDate: z.string().nullable().optional(),
      status: z
        .enum(['Open', 'In Progress', 'Under Review', 'Completed', 'Closed'])
        .optional(),
      comment: z.string().optional(),
    })
    .parse(req.body);
  const item = await actionItemService.updateActionItem(
    req.user!,
    req.params.id,
    body
  );
  return sendSuccess(res, { item }, 'Action item updated');
});

export const addEvidence = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) throw ApiError.badRequest('Evidence file required');
  const item = await actionItemService.addEvidenceAndReassess(
    req.user!,
    req.params.id,
    req.file
  );
  return sendSuccess(res, { item }, 'Evidence uploaded and reassessment triggered');
});
